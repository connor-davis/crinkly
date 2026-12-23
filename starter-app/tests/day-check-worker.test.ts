// Runs real processor deadlines against isolated Firestore rules, including receipts and restart checks.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDocFromServer,
  getDocsFromServer,
  collection,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { workerRules } from "../scripts/worker-rules";
import {
  supervise,
  verifyOrRecover,
  publicBoard,
  processRequest,
} from "../src/processor/organiser";
import { enqueueDeadline } from "../src/processor/deadlines";
import { decide, night } from "./helpers/matchNight";
import { tournamentPath } from "../src/app/paths";
import type { State } from "../src/domain/competition";

it("runs overdue day checks and cutoffs once, publishes receipts, and keeps new actions behind the trusted path", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  let state = night(100, 10, "2026-12-07");
  state = decide(state, { kind: "prepay", seat: 0, reference: "ADV-AUTO" });
  state.answers = {
    [state.monday]: Object.fromEntries(
      state.seats.map((uid) => [uid, "yes" as const]),
    ),
  };
  const machine = env
    .authenticatedContext("queue-worker", {
      crinklyProcessor: true,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;
  const person = (uid: string) =>
    env
      .authenticatedContext(uid, {
        email_verified: true,
        email: uid + "@example.test",
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore;
  let stop = () => {};
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const batch = db.batch();
      batch.set(db.doc("internal/processor"), {
        enabled: true,
        uid: "queue-worker",
      });
      batch.set(db.doc(tournamentPath(state.id)), state);
      batch.set(db.doc("publicCompetitions/" + state.id), publicBoard(state));
      for (const [uid, role] of [
        ["owner", "organiser"],
        ["staff", "staff"],
        ...state.entries.map((e) => [e.player, "player"]),
      ])
        batch.set(db.doc("members/" + uid), {
          role,
          email: uid + "@example.test",
        });
      await batch.commit();
    });
    const request = (uid: string, role: string, action: object) => ({
      uid,
      role,
      id: randomUUID(),
      week: state.monday,
      tournament: state.id,
      revision: 0,
      action,
      at: serverTimestamp(),
      pendingAt: serverTimestamp(),
    });
    // Players can submit their own answers; targeting another account or adding a target is denied.
    for (const kind of ["attend", "cantMakeIt", "standby", "skipStandby"]) {
      const uid =
        kind.includes("Standby") || kind === "standby"
          ? state.reserves![0]
          : state.seats[0];
      await assertSucceeds(
        setDoc(
          doc(person(uid), "requests/" + uid),
          request(uid, "player", { kind, date: state.monday }),
        ),
      );
      await env.withSecurityRulesDisabled((ctx) =>
        ctx
          .firestore()
          .doc("requests/" + uid)
          .delete(),
      );
      await assertFails(
        setDoc(
          doc(person(uid), "requests/other"),
          request("other", "player", { kind, date: state.monday }),
        ),
      );
      await assertFails(
        setDoc(
          doc(person(uid), "requests/" + uid),
          request(uid, "player", { kind, date: state.monday, target: "other" }),
        ),
      );
    }
    for (const uid of [state.seats[0], "staff", "owner"]) {
      const role =
        uid === "owner" ? "organiser" : uid === "staff" ? "staff" : "player";
      for (const action of [
        { kind: "dayCheck", date: state.monday },
        { kind: "autoSettle", fixture: "Q1" },
      ])
        await assertFails(
          setDoc(
            doc(person(uid), "requests/" + uid),
            request(uid, role, action),
          ),
        );
      await assertFails(
        setDoc(doc(person(uid), tournamentPath(state.id)), {
          ...state,
          answers: { [state.monday]: { [uid]: "yes" } },
        }),
      );
    }
    const reserve = {
      kind: "reserveHere",
      uid: state.reserves![0],
      date: state.monday,
    };
    await assertFails(
      setDoc(
        doc(person(state.seats[0]), "requests/" + state.seats[0]),
        request(state.seats[0], "player", reserve),
      ),
    );
    for (const uid of ["staff", "owner"]) {
      await assertSucceeds(
        setDoc(
          doc(person(uid), "requests/" + uid),
          request(uid, uid === "staff" ? "staff" : "organiser", reserve),
        ),
      );
      await env.withSecurityRulesDisabled((ctx) =>
        ctx
          .firestore()
          .doc("requests/" + uid)
          .delete(),
      );
    }

    // The actual snapshot scheduler catches up after a restart, using server-timestamped requests.
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        detach();
        reject(Error("Deadline worker did not finish"));
      }, 30000);
      const detach = onSnapshot(
        doc(machine, tournamentPath(state.id)),
        (snap) => {
          if (snap.get("phase") === "Reconciliation") {
            clearTimeout(timeout);
            detach();
            resolve();
          }
        },
        reject,
      );
      stop = supervise(
        machine,
        { worker: "queue-worker" },
        false,
        (message) => {
          if (message) {
            clearTimeout(timeout);
            detach();
            reject(Error(message));
          }
        },
      );
    });
    stop();
    await verifyOrRecover(machine);
    const after = (
      await getDocFromServer(doc(machine, tournamentPath(state.id)))
    ).data() as State;
    expect(
      after.fixtures.every(
        (m) => m.status === "Approved" && m.outcome === "Vacancy",
      ),
    ).toBe(true);
    expect(after.cutoffs).toEqual(["Q1", "Q2", "Final"]);
    expect([after.pot, after.bar]).toEqual([0, 100]);
    const receipts = await getDocsFromServer(
      query(collection(machine, "operations"), limit(100)),
    );
    expect(receipts.size).toBe(after.revision);
    expect(
      receipts.docs.every(
        (d) =>
          d.get("operator") === "queue-worker" &&
          d.get("uid") === "queue-worker",
      ),
    ).toBe(true);
    expect(
      receipts.docs.filter((d) => d.get("action.kind") === "dayCheck"),
    ).toHaveLength(5);
    expect(
      receipts.docs.filter((d) => d.get("action.kind") === "autoSettle"),
    ).toHaveLength(3);
    const warnings = await getDocsFromServer(
      query(collection(machine, "noShowWarnings"), limit(100)),
    );
    expect(warnings.size).toBe(4);
    // A fresh supervisor independently verifies publication and schedules no duplicate work.
    await verifyOrRecover(machine);
    expect(
      (await getDocFromServer(doc(machine, tournamentPath(state.id)))).get(
        "revision",
      ),
    ).toBe(after.revision);

    // A day-before replacement is named in its receipt, with both player identities.
    await env.clearFirestore();
    let replacement = night(0, 0, "2026-12-07");
    const from = replacement.seats[0];
    const uid = replacement.reserves![0];
    replacement.answers = {
      [replacement.monday]: {
        ...Object.fromEntries(
          replacement.seats.map((id) => [id, "yes" as const]),
        ),
        [from]: "no",
        [uid]: "standby",
      },
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      const seed = ctx.firestore();
      const batch = seed.batch();
      batch.set(seed.doc("internal/processor"), {
        enabled: true,
        uid: "queue-worker",
      });
      batch.set(seed.doc(tournamentPath(replacement.id)), replacement);
      batch.set(
        seed.doc("publicCompetitions/" + replacement.id),
        publicBoard(replacement),
      );
      await batch.commit();
    });
    const id = await enqueueDeadline(machine, "queue-worker", replacement, {
      kind: "dayCheck",
      date: replacement.monday,
    });
    expect(id).toBeTypeOf("string");
    await processRequest(
      machine,
      { worker: "queue-worker" },
      "queue-worker",
      id!,
      false,
    );
    const receipt = await getDocFromServer(doc(machine, "operations/" + id));
    expect(receipt.get("callups")).toEqual([
      { uid, from, date: replacement.monday, seat: 0, venue: false },
    ]);
    expect(receipt.get("freed")).toEqual([
      { uid: from, date: replacement.monday, seat: 0 },
    ]);
    await verifyOrRecover(machine);
  } finally {
    stop();
    await env.cleanup();
  }
}, 45000);

// An unexpected fault in one request is rejected on its own, so it never blocks the queue.
it("rejects a request that throws an unexpected error instead of pausing the queue", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  const { fixtures: _gone, ...broken } = night(0, 0, "2026-12-07");
  const machine = env
    .authenticatedContext("queue-worker", {
      crinklyProcessor: true,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;
  let stop = () => {};
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const batch = db.batch();
      batch.set(db.doc("internal/processor"), {
        enabled: true,
        uid: "queue-worker",
      });
      batch.set(db.doc(tournamentPath(broken.id)), broken);
      batch.set(db.doc("requests/queue-worker"), {
        uid: "queue-worker",
        role: "organiser",
        id: randomUUID(),
        week: broken.monday,
        tournament: broken.id,
        revision: broken.revision,
        action: { kind: "dayCheck", date: broken.monday },
        at: new Date(),
        pendingAt: new Date(),
      });
      await batch.commit();
    });
    const messages: string[] = [];
    stop = supervise(
      machine,
      { worker: "queue-worker" },
      false,
      (message) => message && messages.push(message),
    );
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error("not rejected")), 15000);
      const detach = onSnapshot(
        doc(machine, "requests/queue-worker"),
        (snap) => {
          if (snap.get("error") && !snap.get("pendingAt")) {
            clearTimeout(timeout);
            detach();
            resolve();
          }
        },
      );
    });
    const handled = await getDocFromServer(
      doc(machine, "requests/queue-worker"),
    );
    expect(handled.get("error")).toMatch(/could not be processed/);
    expect(messages).toEqual([]);
  } finally {
    stop();
    await env.cleanup();
  }
}, 45000);
