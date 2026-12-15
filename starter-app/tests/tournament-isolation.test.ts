// Checks that one tournament's operation cannot touch another's records, and that overlapping dates need both sides' consent.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  serverTimestamp,
  Timestamp,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from "firebase/firestore";
import { expect, it, vi } from "vitest";
import { ownerRules } from "../scripts/owner-rules";
import {
  boardPath,
  eventPath,
  memberPath,
  registrationPath,
  tournamentPath,
} from "../src/app/paths";
import { calendar } from "../src/domain/calendar";
import { defaultFormat, slots } from "../src/domain/format";
import { tournamentId } from "../src/domain/tournaments";

// Two tournaments, with ids in the real format.
const a = "2027-02-08-aaaaaa";
const b = "2027-02-08-bbbbbb";

it("lets an operation for one tournament write only that tournament's records", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-isolation",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: readFileSync("firestore.rules", "utf8"),
    },
  });
  try {
    await env.clearFirestore();

    // The submitted request is pending, so the operation can match it.
    const pendingAt = Timestamp.now();
    const operationId = randomUUID();
    const action = { kind: "incident", reason: "Check the table" };
    const state = (id: string) => ({
      id,
      name: "Cup " + id.slice(-1),
      monday: "2027-02-08",
      allowOverlap: true,
      phase: "Registration",
      revision: 1,
      lastOperation: "older",
      pot: 0,
      format: defaultFormat("2027-02-08"),
      fixtures: [],
    });
    await env.withSecurityRulesDisabled(async (ctx) => {
      const admin = ctx.firestore();
      const batch = admin.batch();
      batch.set(admin.doc(memberPath("org")), {
        role: "organiser",
        email: "org@example.test",
      });
      batch.set(admin.doc("club/control"), {
        lastOperation: "older",
        revision: 0,
      });
      batch.set(admin.doc("requests/org"), {
        id: operationId,
        uid: "org",
        role: "organiser",
        week: "2027-02-08",
        tournament: a,
        revision: 1,
        action,
        pendingAt,
      });
      for (const id of [a, b])
        batch.set(admin.doc(tournamentPath(id)), state(id));
      await batch.commit();
    });

    // The organiser signs in and commits operation batches like the worker does.
    const org = env
      .authenticatedContext("org", {
        email: "org@example.test",
        email_verified: true,
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore;

    // An operation for tournament A, plus any extra writes to try.
    const operation = (extra: (batch: WriteBatch) => void) => {
      const batch = writeBatch(org);
      batch.set(doc(org, "club/control"), {
        lastOperation: operationId,
        revision: 0,
      });
      batch.set(doc(org, "operations/" + operationId), {
        uid: "org",
        role: "organiser",
        week: "2027-02-08",
        tournament: a,
        ownSeat: -1,
        fingerprint: "x",
        revision: 2,
        action,
        operator: "org",
        at: serverTimestamp(),
        submitted: pendingAt,
        warnings: [],
        statements: [],
        ratingHash: "",
      });
      batch.set(doc(org, tournamentPath(a)), {
        ...state(a),
        revision: 2,
        lastOperation: operationId,
      });
      extra(batch);
      return batch;
    };
    const view = (revision: number) => ({
      summary: "x",
      desk: { revision },
    });

    // Writes into tournament B alongside an operation for A are all refused.
    for (const attempt of [
      (batch: WriteBatch) =>
        batch.set(doc(org, eventPath(b) + "/views/organiser"), view(1)),
      (batch: WriteBatch) =>
        batch.set(doc(org, eventPath(b) + "/entries/org"), view(1)),
      (batch: WriteBatch) =>
        batch.set(doc(org, boardPath(b)), {
          published: true,
          id: b,
          name: "Cup b",
          monday: "2027-02-08",
          phase: "Registration",
          matches: [],
        }),
      (batch: WriteBatch) =>
        batch.set(doc(org, tournamentPath(b)), {
          ...state(b),
          revision: 2,
          lastOperation: operationId,
        }),
    ])
      await assertFails(operation(attempt).commit());

    // The same operation writing tournament A's own records is accepted.
    await assertSucceeds(
      operation((batch) =>
        batch.set(doc(org, eventPath(a) + "/views/organiser"), view(2)),
      ).commit(),
    );
  } finally {
    await env.cleanup();
  }
}, 30000);

// Each tournament's overlap setting, and whether the second one is accepted.
it.each([
  [false, false, false],
  [true, false, false],
  [false, true, false],
  [true, true, true],
])(
  "handles a second tournament on the same dates (first shares %s, second shares %s)",
  async (first, second, accepted) => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
    const env = await initializeTestEnvironment({
      projectId: "demo-crinkly-overlap",
      firestore: {
        host: "127.0.0.1",
        port: 18588,
        rules: ownerRules(readFileSync("firestore.rules", "utf8")),
      },
    });
    try {
      await env.clearFirestore();
      const root = "trials/owner/";
      const email = "nominee@example.test";
      const monday = "2027-02-08";
      const ids = [randomUUID(), randomUUID()];
      const tids = ids.map((id) => tournamentId(monday, id));

      // Seed the owner's access, and the boards the new tournaments will publish to.
      await env.withSecurityRulesDisabled(async (ctx) => {
        const admin = ctx.firestore();
        const batch = admin.batch();
        batch.set(admin.doc(root + "internal/access"), { ownerEmail: email });
        batch.set(admin.doc(root + "internal/setup"), { ownerEmail: email });
        batch.set(admin.doc(root + "publicSeries/abcdef"), {
          name: "Private series",
        });
        for (const edition of ["staff", "organiser"])
          batch.set(admin.doc(root + "handbooks/" + edition), {
            edition,
            pages: "[]",
          });
        batch.set(admin.doc(root + "publicCompetitions/installation"), {
          published: true,
          ready: false,
          demo: false,
        });
        await batch.commit();
      });
      const owner = env
        .authenticatedContext("owner", {
          email,
          email_verified: true,
          firebase: { sign_in_provider: "google.com", identities: {} },
        })
        .firestore() as unknown as Firestore;

      // The owner rehearsal keeps its public-shaped series private, including bounded list reads.
      await assertSucceeds(getDoc(doc(owner, root + "publicSeries/abcdef")));
      await assertFails(
        env
          .unauthenticatedContext()
          .firestore()
          .doc(root + "publicSeries/abcdef")
          .get(),
      );
      await assertFails(
        env
          .unauthenticatedContext()
          .firestore()
          .collection(root + "publicSeries")
          .limit(50)
          .get(),
      );

      // Switch the app into owner-trial mode, then start the checker.
      vi.stubEnv("MODE", "owner-trial");
      const { enrol, submit } = await import("../src/processor/requests");
      const { supervise } = await import("../src/processor/organiser");
      await enrol(owner, "owner", email, true);
      const checks: string[] = [];
      const stop = supervise(owner, "owner", true, (reason) =>
        checks.push(reason),
      );
      try {
        // The first tournament is always accepted.
        const create = (id: string, name: string, allowOverlap: boolean) =>
          submit(owner, "owner", {
            id,
            week: "",
            revision: 0,
            action: { kind: "create", name, monday, allowOverlap },
          });
        expect(await create(ids[0], "First Cup", first)).toEqual({
          revision: 1,
        });

        // The second is refused unless both sides allow sharing the dates.
        const result = create(ids[1], "Second Cup", second);
        if (accepted) {
          expect(await result).toEqual({ revision: 1 });
          await env.withSecurityRulesDisabled(async (ctx) => {
            const snap = await ctx
              .firestore()
              .doc(root + tournamentPath(tids[1]))
              .get();
            expect(snap.get("phase")).toBe("Registration");
          });
        } else {
          await expect(result).rejects.toThrow(
            "Those dates clash with First Cup.",
          );
          await env.withSecurityRulesDisabled(async (ctx) => {
            const snap = await ctx
              .firestore()
              .doc(root + tournamentPath(tids[1]))
              .get();
            expect(snap.exists).toBe(false);
          });
        }
        await vi.waitFor(() =>
          expect(checks.filter(Boolean), checks.join(",")).toEqual([]),
        );
      } finally {
        stop();
      }
    } finally {
      vi.unstubAllEnvs();
      await env.cleanup();
    }
  },
  60000,
);

// The registration window is written only when the tournament is created, from its own calendar, and closed later.
it("lets the worker open a registration window on create and close it when registration ends", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-window",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: readFileSync("firestore.rules", "utf8"),
    },
  });
  try {
    await env.clearFirestore();
    const monday = "2027-02-08";
    const suffix = "abc123";
    const tid = monday + "-" + suffix;
    const c = calendar(monday);
    const at = (ms: number) => Timestamp.fromMillis(ms);

    // A window exactly as the calendar sets it, plus a way to spoil one field.
    const window = (change: Record<string, unknown> = {}) => ({
      monday,
      open: true,
      priorityOpen: at(c.priorityOpen),
      priorityClose: at(c.priorityClose),
      publicOpen: at(c.publicOpen),
      close: at(c.close),
      slots: slots(defaultFormat(monday)).map((_, i) => "Q" + (i + 1)),
      ...change,
    });
    const pendingAt = Timestamp.now();
    const org = env
      .authenticatedContext("org", {
        email: "org@example.test",
        email_verified: true,
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore;
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx
        .firestore()
        .doc(memberPath("org"))
        .set({ role: "organiser", email: "org@example.test" });
    });

    // Saves the request the operation answers, then builds the operation's batch.
    const operation = async (
      id: string,
      action: Record<string, unknown>,
      revision: number,
      phase: string,
      extra: (batch: WriteBatch) => void,
    ) => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const admin = ctx.firestore();
        await admin.doc("requests/org").set({
          id,
          uid: "org",
          role: "organiser",
          week: "",
          ...(action.kind === "create" ? {} : { tournament: tid }),
          revision: 0,
          action,
          pendingAt,
        });
        await admin
          .doc("club/control")
          .set({ lastOperation: "older", revision: 0 });
      });
      const batch = writeBatch(org);
      batch.set(doc(org, "club/control"), { lastOperation: id, revision: 0 });
      batch.set(doc(org, "operations/" + id), {
        uid: "org",
        role: "organiser",
        week: monday,
        tournament: tid,
        ownSeat: -1,
        fingerprint: "x",
        revision,
        action,
        operator: "org",
        at: serverTimestamp(),
        submitted: pendingAt,
        warnings: [],
        statements: [],
        ratingHash: "",
      });
      batch.set(doc(org, tournamentPath(tid)), {
        id: tid,
        name: "Cup",
        monday,
        allowOverlap: false,
        phase,
        revision,
        lastOperation: id,
        pot: 0,
        bar: 0,
        format: defaultFormat(monday),
        fixtures: [],
      });
      extra(batch);
      return batch;
    };
    const create = { kind: "create", name: "Cup", monday, allowOverlap: false };
    const first = suffix + "0000-4000-8000-000000000000";

    // Anything that departs from the calendar, or is not an open window, is refused.
    for (const bad of [
      window({ publicOpen: at(c.publicOpen + 3600000) }),
      window({ close: at(c.close - 1) }),
      window({ priorityOpen: at(c.priorityOpen - 86400000) }),
      window({ open: false }),
      window({ monday: "2027-02-15" }),
      { ...window(), applicant: "x" },
    ])
      await assertFails(
        (
          await operation(first, create, 1, "Registration", (batch) =>
            batch.set(doc(org, registrationPath(tid)), bad),
          )
        ).commit(),
      );

    // A window for some other tournament cannot ride on this operation.
    await assertFails(
      (
        await operation(first, create, 1, "Registration", (batch) =>
          batch.set(doc(org, registrationPath(monday + "-ffffff")), window()),
        )
      ).commit(),
    );

    // The create operation opens the window.
    await assertSucceeds(
      (
        await operation(first, create, 1, "Registration", (batch) =>
          batch.set(doc(org, registrationPath(tid)), window()),
        )
      ).commit(),
    );

    // Anyone may read it while it is open.
    const guest = env.unauthenticatedContext().firestore();
    await assertSucceeds(
      getDoc(doc(guest as unknown as Firestore, registrationPath(tid))),
    );

    // A later operation cannot rewrite it, or close it while the tournament is still in registration.
    const later = { kind: "incident", reason: "Check the table" };
    const second = "5e5e5e5e-0000-4000-8000-000000000000";
    await assertFails(
      (
        await operation(second, later, 2, "Registration", (batch) =>
          batch.update(doc(org, registrationPath(tid)), { open: false }),
        )
      ).commit(),
    );
    await assertFails(
      (
        await operation(second, later, 2, "Draw review", (batch) =>
          batch.update(doc(org, registrationPath(tid)), {
            open: false,
            close: at(c.close + 86400000),
          }),
        )
      ).commit(),
    );

    // Once the tournament leaves registration, the window may be closed, and only closed.
    await assertSucceeds(
      (
        await operation(second, later, 2, "Draw review", (batch) =>
          batch.update(doc(org, registrationPath(tid)), { open: false }),
        )
      ).commit(),
    );

    // A closed window is no longer public.
    await assertFails(
      getDoc(doc(guest as unknown as Firestore, registrationPath(tid))),
    );
  } finally {
    await env.cleanup();
  }
}, 30000);
