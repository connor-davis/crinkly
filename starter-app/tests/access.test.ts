// Checks the Firestore indexes and the access rules for each kind of user.
import {
  memberPath,
  handbookPath,
  communityPath,
  ratingsPath,
} from "../src/app/paths";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  limit,
  query,
  where,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  updateDoc,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { demoTournament } from "../src/app/demo";
import { termsVersion } from "../src/domain/terms";

it("keeps indexes for the queue, audit, officials and completed history", () => {
  const config = JSON.parse(readFileSync("firestore.indexes.json", "utf8"));
  for (const [collectionGroup, fieldPath, order] of [
    ["requests", "pendingAt", "ASCENDING"],
    ["audit", "revision", "DESCENDING"],
    ["members", "role", "ASCENDING"],
    ["history", "phase", "ASCENDING"],
    ["history", "monday", "DESCENDING"],
    ["tournaments", "phase", "ASCENDING"],
    ["publicCompetitions", "published", "ASCENDING"],
  ]) {
    expect(config.fieldOverrides).toContainEqual({
      collectionGroup,
      fieldPath,
      indexes: [{ queryScope: "COLLECTION", order }],
    });
  }

  // These collections must not have any extra indexes.
  for (const collectionGroup of [
    "operations",
    "internal",
    "publicCompetitions",
    "entries",
    "duties",
    "handbooks",
    "history",
    "tournaments",
    "views",
    "members",
    "club",
    "requests",
    "audit",
  ]) {
    expect(config.fieldOverrides).toContainEqual({
      collectionGroup,
      fieldPath: "*",
      indexes: [],
    });
  }
});

it("limits public reads, isolates duties and prevents official client writes", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");

  // Start the emulator project for the access checks.
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-test",
    firestore: { host: "127.0.0.1", port: 18588 },
  });
  try {
    // Four kinds of user: a signed-out visitor, a player, staff and the organiser.
    const guest = env.unauthenticatedContext().firestore();

    // Helper: a signed-in, verified user with the given name.
    const role = (name: string) =>
      env
        .authenticatedContext("demo-" + name, { email_verified: true })
        .firestore();

    // Create the three signed-in users.
    const player = role("player"),
      staff = role("staff"),
      organiser = role("organiser");

    // Unknown paths are closed to everyone, the organiser included.
    for (const path of [
      "unknown/check",
      "events/" + demoTournament + "/unrecognised/record",
    ]) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().doc(path).set({ private: "fixture" });
      });
      for (const client of [guest, player, staff, organiser]) {
        const ref = doc(client, path);
        await assertFails(getDoc(ref));
        await assertFails(getDocs(ref.parent));
        await assertFails(setDoc(doc(ref.parent, "new"), { value: true }));
        await assertFails(updateDoc(ref, { value: true }));
        await assertFails(deleteDoc(ref));
      }
    }

    // Sign-in challenge documents are private to everyone.
    for (const client of [guest, player, staff, organiser]) {
      await assertFails(getDoc(doc(client, "webauthnChallenges/private")));
      await assertFails(
        setDoc(doc(client, "webauthnChallenges/private"), {
          challenge: "fake",
        }),
      );
    }

    // A new applicant signs up with an email address.
    const email = "adult-test@example.test";
    const applicant = env
      .authenticatedContext("age-check", { email, email_verified: true })
      .firestore();
    const grant = doc(applicant, memberPath("age-check"));

    // An applicant cannot grant themselves membership without confirming they are an adult.
    await assertFails(setDoc(grant, { email, role: "player" }));
    await assertFails(
      setDoc(grant, { email, role: "player", adultConfirmed: false }),
    );

    // A valid race application, used by the checks below.
    const path = "events/race/applications/demo-player";
    const data = {
      available: ["Q2"],
      preferred: "Q2",
      knockouts: true,
      terms: termsVersion,
      receivedAt: serverTimestamp(),
    };

    // Set up an open registration window and a player membership, with rules off.
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "registrationWindows/race"), {
        open: true,
        priorityOpen: Timestamp.fromMillis(0),
        priorityClose: Timestamp.fromMillis(1),
        publicOpen: Timestamp.fromMillis(2),
        close: Timestamp.fromMillis(4102444800000),
        slots: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"],
      });
      await setDoc(doc(db, memberPath("demo-player")), {
        role: "player",
        priorOverflow: false,
      });
    });

    // Staff cannot file a player's application.
    await assertFails(setDoc(doc(staff, path), data));

    // Each bad field value must be refused, one at a time.
    for (const invalid of [
      { available: [] },
      { available: ["Q2", "Q2"] },
      { available: ["Q9"] },
      { preferred: "Q3" },
      { knockouts: false },
      { terms: "2020-01-01" },
      { receivedAt: Timestamp.fromMillis(100) },
      { role: "staff" },
      { priority: true },
    ]) {
      await assertFails(setDoc(doc(player, path), { ...data, ...invalid }));
    }

    // An application with no Terms version at all is refused too.
    const { terms: _terms, ...unsigned } = data;
    await assertFails(setDoc(doc(player, path), unsigned));

    // Two copies of the same write race. Only one may succeed.
    const results = await Promise.allSettled(
      [player, role("player")].map((p) => setDoc(doc(p, path), data)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await getDoc(doc(player, path))).data()?.available).toEqual(["Q2"]);

    // A player cannot delete their own application.
    await assertFails(deleteDoc(doc(player, path)));

    // Paths for the public board and this event's private pages.
    const board = "publicCompetitions/" + demoTournament;
    const base = "events/" + demoTournament;

    // Handbooks: only the organiser and staff (staff edition) can read them. Nobody can write.
    for (const edition of ["staff", "organiser", "ratings"]) {
      for (const client of [guest, player, staff, organiser]) {
        const ref = doc(client, handbookPath(edition));
        if (client === organiser || (client === staff && edition === "staff"))
          expect((await assertSucceeds(getDoc(ref))).get("edition")).toBe(
            edition,
          );
        else await assertFails(getDoc(ref));
        await assertFails(setDoc(ref, { edition, pages: "[]" }));
        await assertFails(deleteDoc(ref));
        await assertFails(getDocs(ref.parent));
      }
    }

    // The community invite code: only the organiser can set it, and only to a valid code.
    const community = communityPath;
    await assertFails(getDoc(doc(guest, community)));
    await assertFails(
      setDoc(doc(player, community), {
        code: "abcdefghijklmnopqrstuv",
        revision: 1,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      setDoc(doc(organiser, community), {
        code: "https://malformed.invalid",
        revision: 1,
        updatedAt: serverTimestamp(),
      }),
    );

    // Helper: read a document as the given user.
    const read = (client: typeof guest, path: string) =>
      getDoc(doc(client, path));

    // Visitors can read the public board, but not the list of all competitions.
    expect((await assertSucceeds(read(guest, board))).exists()).toBe(true);
    await assertFails(getDocs(collection(guest, "publicCompetitions")));

    // Published boards may be listed, fifty at a time at most. Nothing private is in them.
    const boards = (client: typeof guest, max: number) =>
      getDocs(
        query(
          collection(client, "publicCompetitions"),
          where("published", "==", true),
          limit(max),
        ),
      );
    for (const client of [guest, player, staff, organiser]) {
      await assertSucceeds(boards(client, 50));
      await assertFails(boards(client, 51));
    }
    await assertFails(
      getDocs(query(collection(guest, "publicCompetitions"), limit(50))),
    );

    // Private tournament states and the archive cannot be read, listed or written by clients.
    // These records are removed again at the end, so later suites do not find a broken tournament.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx
        .firestore()
        .doc("tournaments/" + demoTournament)
        .set({
          phase: "Playing",
          revision: 1,
        });
      await ctx
        .firestore()
        .doc("history/" + demoTournament)
        .set({
          phase: "Complete",
          monday: "2027-02-08",
        });
    });
    for (const client of [guest, player, staff]) {
      for (const path of ["tournaments", "history"]) {
        await assertFails(getDoc(doc(client, path + "/" + demoTournament)));
        await assertFails(getDocs(collection(client, path)));
        await assertFails(
          setDoc(doc(client, path + "/" + demoTournament), {
            phase: "Complete",
          }),
        );
      }
    }
    await assertFails(getDoc(doc(guest, "club/control")));
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const path of ["tournaments", "history"])
        await ctx
          .firestore()
          .doc(path + "/" + demoTournament)
          .delete();
    });

    await assertFails(read(guest, base + "/views/staff"));

    // Players can read only their own entry.
    await assertSucceeds(read(player, base + "/entries/demo-player"));
    await assertFails(read(player, base + "/entries/other"));

    // Views stay inside their own event. Staff see staff views only.
    await assertFails(read(staff, "events/another/views/staff"));
    await assertFails(read(staff, base + "/views/organiser"));
    await assertSucceeds(read(staff, base + "/views/staff"));
    await assertFails(read(player, base + "/views/staff"));
    await assertSucceeds(read(organiser, base + "/views/organiser"));

    // Ratings and audit records: only the organiser can read them, and nobody can write.
    for (const path of [ratingsPath, base + "/weeks/week/audit/id"]) {
      await assertSucceeds(read(organiser, path));
      for (const client of [guest, player, staff])
        await assertFails(read(client, path));
      await assertFails(setDoc(doc(organiser, path), { fake: true }));
    }

    // Nobody can change memberships or the board, or read confidential ratings.
    for (const client of [guest, player, staff, organiser]) {
      await assertFails(
        setDoc(doc(client, memberPath("demo-player")), {
          role: "organiser",
        }),
      );
      await assertFails(setDoc(doc(client, board), { published: true }));
      await assertFails(deleteDoc(doc(client, board)));
      await assertFails(read(client, "confidentialRatings/any"));
    }

    // The money requests: a player may say they cannot make it, and only the organiser rules on a refund.
    const tid = "2027-02-08-abc123";
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "tournaments/" + tid), {
        id: tid,
        phase: "Confirmation",
        current: 0,
      });
    });
    const send = (uid: string, kind: string, extra = {}) =>
      setDoc(doc(role(uid.slice(5)), "requests/" + uid), {
        uid,
        role: uid.slice(5),
        id: "00000000-0000-4000-8000-000000000000",
        week: "",
        tournament: tid,
        revision: 0,
        action: { kind, ...extra },
        pendingAt: serverTimestamp(),
        at: serverTimestamp(),
      });
    // Exercise Firestore directly, independently of the client command schema.
    const join = { name: "Morgan", slots: [0], preferred: 0, knockouts: true };
    await assertFails(send("demo-player", "join", join));
    await assertFails(
      send("demo-player", "join", { ...join, terms: "2020-01-01" }),
    );
    await assertSucceeds(
      send("demo-player", "join", { ...join, terms: termsVersion }),
    );
    await env.withSecurityRulesDisabled((ctx) =>
      deleteDoc(doc(ctx.firestore(), "requests/demo-player")),
    );
    await assertSucceeds(send("demo-player", "cantMakeIt"));
    await assertFails(send("demo-staff", "cantMakeIt"));
    await assertFails(send("demo-staff", "approveRefund", { reference: "R1" }));
    await assertFails(
      send("demo-player", "declineRefund", { reference: "R1" }),
    );
    await assertSucceeds(
      send("demo-organiser", "approveRefund", { reference: "R1" }),
    );
    await env.withSecurityRulesDisabled((ctx) =>
      deleteDoc(doc(ctx.firestore(), "requests/demo-organiser")),
    );
    await assertSucceeds(
      send("demo-organiser", "declineRefund", { reference: "R1" }),
    );
    // Leave nothing behind for the suites that share this emulator.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await deleteDoc(doc(db, "tournaments/" + tid));
      for (const uid of ["demo-player", "demo-staff", "demo-organiser"])
        await deleteDoc(doc(db, "requests/" + uid));
    });
  } finally {
    await env.cleanup();
  }
}, 20000);
