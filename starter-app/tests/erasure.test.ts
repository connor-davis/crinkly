// Checks POPIA erasure from end to end: a player asks, an organiser confirms, the worker wipes in batches,
// and a full scan finds no trace of the name or email, while results and ratings still add up under the uid.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  deleteDoc,
  doc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { workerRules } from "../scripts/worker-rules";
import {
  boardPath,
  eventPath,
  historyPath,
  memberPath,
  ratingsPath,
  statementPath,
  tournamentPath,
} from "../src/app/paths";
import { apply, blank, verify, type State } from "../src/domain/competition";
import type { Action } from "../src/domain/desk";
import { forget, formerPlayer } from "../src/domain/erasure";
import { rebuild } from "../src/domain/standings";
import { tournamentId } from "../src/domain/tournaments";
import { race } from "../src/domain/format";
import {
  checkPublication,
  processRequest,
  publicBoard,
} from "../src/processor/organiser";
import { findTraces, runErasure } from "../src/processor/erasure";
import { termsVersion } from "../src/domain/terms";

// Opens a test project with the given rules.
async function open(rules: string, project: string) {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: project,
    firestore: { host: "127.0.0.1", port: 18588, rules },
  });
  await env.clearFirestore();
  return env;
}

// A signed-in Google account for a user id.
const asUser = (env: RulesTestEnvironment, uid: string) =>
  env
    .authenticatedContext(uid, {
      email_verified: true,
      email: uid + "@example.test",
      firebase: { sign_in_provider: "google.com", identities: {} },
    })
    .firestore() as unknown as Firestore;

// The background worker. It is not a member.
const asWorker = (env: RulesTestEnvironment) =>
  env
    .authenticatedContext("robot", {
      crinklyProcessor: true,
      email_verified: false,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;

// Reads every document the app could keep, with rules off, as one string. Used to look for traces.
async function everything(env: RulesTestEnvironment) {
  const rows: string[] = [];
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const name of [
      "tournaments",
      "series",
      "publicSeries",
      "history",
      "publicCompetitions",
      "requests",
      "operations",
      "members",
      "statements",
      "noShowWarnings",
      "clubAudit",
      "club",
      "erasureAudit",
      "advanceReceipts",
      "pushSubscriptions",
    ])
      for (const d of (await db.collection(name).get()).docs)
        rows.push(d.ref.path + " " + JSON.stringify(d.data()));
    for (const group of [
      "entries",
      "views",
      "applications",
      "audit",
      "messages",
    ])
      for (const d of (await db.collectionGroup(group).get()).docs)
        rows.push(d.ref.path + " " + JSON.stringify(d.data()));
  });
  return rows;
}

it("removes a player's details everywhere after confirmation, and keeps results under their id", async () => {
  const env = await open(
    readFileSync("firestore.rules", "utf8"),
    "demo-crinkly-erasure",
  );
  try {
    // An organiser, one staff member and sixteen players. Player 3 will ask to be removed.
    const players = Array.from({ length: 16 }, (_, i) => "member" + i);
    const accounts = ["owner", "staff", ...players];
    const role = (uid: string) =>
      uid === "owner" ? "organiser" : uid === "staff" ? "staff" : "player";
    const leaver = players[3];
    const leaverName = "Person D";
    const organiser = asUser(env, "owner");
    const read = async (path: string) =>
      (await getDocFromServer(doc(organiser, path))).data();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const batch = db.batch();
      batch.set(db.doc("publicCompetitions/installation"), {
        ready: true,
        demo: false,
      });
      for (const uid of accounts)
        batch.set(db.doc(memberPath(uid)), {
          role: role(uid),
          email: uid + "@example.test",
          ...(uid === leaver ? { name: "Dee Leaver" } : {}),
        });
      await batch.commit();
    });

    // Sends a request as a user, and has the organiser's browser process it.
    const send = async (uid: string, action: Action, state?: State) => {
      const db = asUser(env, uid);
      const id = randomUUID();
      await setDoc(doc(db, "requests/" + uid), {
        uid,
        id,
        week: state?.monday ?? "",
        ...(state ? { tournament: state.id } : {}),
        revision: state?.revision ?? 0,
        role: role(uid),
        action,
        pendingAt: serverTimestamp(),
        at: serverTimestamp(),
      });
      await processRequest(organiser, "owner", uid, id, true);
      return { id, request: (await read("requests/" + uid))! };
    };
    let leaverJoin = "";
    const monday = "2099-01-05";
    const create = await send("owner", {
      kind: "create",
      name: "Erasure Cup",
      monday,
      allowOverlap: false,
    });
    expect(create.request.result).toBe(1);
    const tid = tournamentId(monday, create.id);
    let state = (await read(tournamentPath(tid))) as State;

    // Sixteen players join and confirm, through the real processor.
    for (const [i, uid] of players.entries()) {
      const joined = await send(
        uid,
        {
          kind: "join",
          name: i === 3 ? leaverName : "Person " + String.fromCharCode(65 + i),
          slots: [Math.floor(i / 2)],
          knockouts: true,
          terms: termsVersion,
        },
        state,
      );
      expect(joined.request.error).toBeUndefined();
      if (i === 3) leaverJoin = joined.id;
      state = (await read(tournamentPath(tid))) as State;
    }
    for (const action of [{ kind: "draw" }, { kind: "release" }] as Action[]) {
      expect(
        (await send("owner", action, state)).request.error,
      ).toBeUndefined();
      state = (await read(tournamentPath(tid))) as State;
    }
    for (const uid of state.seats) {
      expect(
        (await send(uid, { kind: "confirm" }, state)).request.error,
      ).toBeUndefined();
      state = (await read(tournamentPath(tid))) as State;
    }

    // The player asks to be removed. Asking twice is refused, and so is a request from staff.
    const asked = await send(leaver, { kind: "forgetRequest" });
    expect(asked.request.error).toBeUndefined();
    expect((await read(memberPath(leaver)))?.erasureRequested).toBe(true);
    expect(
      (await send(leaver, { kind: "forgetRequest" })).request.error,
    ).toMatch(/already waiting/);
    // Staff may not ask. The rules refuse their request before it reaches the queue.
    await assertFails(
      setDoc(doc(asUser(env, "staff"), "requests/staff"), {
        uid: "staff",
        id: randomUUID(),
        week: "",
        revision: 0,
        role: "staff",
        action: { kind: "forgetRequest" },
        pendingAt: serverTimestamp(),
        at: serverTimestamp(),
      }),
    );

    // While the tournament is running the organiser's confirmation is refused, and says why.
    const refused = await send("owner", { kind: "forget", target: leaver });
    expect(refused.request.error).toMatch(/still entered in Erasure Cup/);
    expect((await read(memberPath(leaver)))?.erasing).toBeUndefined();

    // An organiser cannot confirm their own removal, nor remove staff or another organiser.
    expect(
      (await send("owner", { kind: "forget", target: "staff" })).request.error,
    ).toMatch(/Only a player/);
    expect(
      (await send("owner", { kind: "forget", target: "owner" })).request.error,
    ).toMatch(/Another organiser must confirm/);

    // The player takes the request back, then asks again. Cancelling is allowed until it is done.
    expect(
      (await send(leaver, { kind: "forgetCancel" })).request.error,
    ).toBeUndefined();
    expect((await read(memberPath(leaver)))?.erasureRequested).toBeUndefined();
    expect(
      (await send(leaver, { kind: "forgetRequest" })).request.error,
    ).toBeUndefined();

    // Play the tournament out. The matches are played locally, then the last results go through the worker.
    const advance = (action: Action, uid = "owner") => {
      const next = apply(state, uid, role(uid), action);
      next.revision = state.revision + 1;
      verify(next);
      state = next;
    };
    advance({ kind: "lock" });
    for (let i = 0; i < 15; i++) {
      if (i < 12)
        for (const side of ["a", "b"] as const) {
          if (i < 8 && !state.paid.includes(state.fixtures[i][side]))
            advance({ kind: "cash", side }, "staff");
          advance({ kind: "check", side, present: true }, "staff");
        }
      advance({ kind: "break" }, "staff");
      for (let f = 0; f < race(state.format, state.fixtures[i].id); f++)
        advance({ kind: "frame", side: "a", margin: 2, reason: null }, "staff");
      if (i < 14) advance({ kind: "approve" }, "staff");
    }
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const batch = db.batch();
      batch.set(db.doc(tournamentPath(tid)), state);
      batch.set(db.doc(boardPath(tid)), publicBoard(state));
      batch.set(db.doc(eventPath(tid) + "/views/prizes"), {
        monday: state.monday,
        pot: state.pot,
      });
      await batch.commit();
    });
    expect(
      (await send("staff", { kind: "approve" }, state)).request.error,
    ).toBe(undefined);
    state = (await read(tournamentPath(tid))) as State;
    const finish = await send("owner", { kind: "finish" }, state);
    expect(finish.request.error).toBeUndefined();
    state = (await read(tournamentPath(tid))) as State;
    expect(state.phase).toBe("Complete");

    // The name is on file in many places before the wipe.
    const before = await everything(env);
    expect(before.filter((r) => /Person D/i.test(r)).length).toBeGreaterThan(4);
    expect(
      before.filter((r) => r.includes(leaver + "@example.test")).length,
    ).toBeGreaterThan(2);
    const ratingBefore = (await read(ratingsPath))!;
    const history = (await read(historyPath(tid))) as State;
    const entry = history.entries.find((e) => e.player === leaver)!;
    const opponent = history.fixtures.find(
      (m) => m.a === leaverName || m.b === leaverName,
    )!;

    // The organiser confirms. The member is marked, and a job waits for the worker.
    const confirm = await send("owner", { kind: "forget", target: leaver });
    expect(confirm.request.error).toBeUndefined();
    expect((await read(memberPath(leaver)))?.erasing).toBe(true);
    expect((await read("club/erasure"))?.target).toBe(leaver);

    // A second removal cannot start while the first is running.
    await send(players[5], { kind: "forgetRequest" });
    expect(
      (await send("owner", { kind: "forget", target: players[5] })).request
        .error,
    ).toMatch(/Another removal is still running/);
    // While being removed the player cannot edit their profile or send requests.
    await assertFails(
      updateDoc(doc(asUser(env, leaver), memberPath(leaver)), {
        name: "Dee Again",
      }),
    );

    // Their saved devices and alerts are on file too, and so are another player's, which must stay.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("pushSubscriptions/" + leaver).set({
        endpoints: [
          {
            endpoint: "https://push.example/x",
            keys: { p256dh: "p", auth: "a" },
            createdAt: Timestamp.now(),
          },
        ],
      });
      for (const [uid, id] of [
        [leaver, "m1"],
        [leaver, "m2"],
        [players[5], "m1"],
      ])
        await db.doc("inbox/" + uid + "/messages/" + id).set({
          title: "Will you be there?",
          body: "",
          link: "/app/alerts",
          at: Timestamp.now(),
          read: false,
        });
    });

    // The worker wipes in tiny batches, so the job runs many batches.
    let batches = 0;
    await runErasure(organiser, { size: 4, afterBatch: () => void batches++ });
    expect(batches).toBeGreaterThan(3);

    // The member profile has exactly three fields, and nothing else.
    const member = (await read(memberPath(leaver)))!;
    expect(Object.keys(member).sort()).toEqual(["erased", "erasedAt", "role"]);
    expect(member).toMatchObject({ role: "player", erased: true });

    // One audit record, with ids and counts only. The job is closed.
    expect(await read("club/erasure")).toBeUndefined();
    const audit = (await read("erasureAudit/" + confirm.id))!;
    expect(audit).toMatchObject({
      uid: leaver,
      operator: "owner",
      operation: confirm.id,
    });
    expect(Object.keys(audit).sort()).toEqual([
      "at",
      "counts",
      "operation",
      "operator",
      "uid",
    ]);
    expect(audit.counts.states).toBe(2);
    expect(audit.counts.devices).toBe(1);
    expect(audit.counts.alerts).toBe(2);

    // A full scan finds no trace of the name or the email anywhere.
    const after = await everything(env);
    const scan = after.filter(
      (r) =>
        /Person D|Dee Leaver/i.test(r) ||
        r.includes(leaver + "@example.test") ||
        r.includes("statements/" + leaver) ||
        r.includes("applications/" + leaver) ||
        r.includes("entries/" + leaver) ||
        r.includes("pushSubscriptions/" + leaver) ||
        r.includes("inbox/" + leaver),
    );
    expect(scan).toEqual([]);
    expect(after.some((r) => r.startsWith("inbox/" + players[5] + "/"))).toBe(
      true,
    );

    // Everyone else keeps their name.
    expect(after.filter((r) => r.includes("Person E")).length).toBeGreaterThan(
      2,
    );

    // Results stay under the uid, and the ratings still add up.
    const scrubbed = (await read(historyPath(tid))) as State;
    expect(scrubbed.entries.find((e) => e.player === leaver)?.name).toBe(
      formerPlayer,
    );
    const played = scrubbed.fixtures.find((m) => m.id === opponent.id)!;
    expect([played.a, played.b]).toContain(formerPlayer);
    expect([played.x, played.y]).toEqual([opponent.x, opponent.y]);
    expect(scrubbed.entries.map((e) => e.player)).toEqual(
      history.entries.map((e) => e.player),
    );
    expect(entry.player).toBe(leaver);
    expect(await read(tournamentPath(tid))).toEqual(scrubbed);
    const ratingAfter = (await read(ratingsPath))!;
    const sum = (r: typeof ratingAfter) =>
      JSON.stringify(
        r.players
          .map((p: { value: number; frames: number }) => [p.value, p.frames])
          .sort(),
      );
    expect(sum(ratingAfter)).toBe(sum(ratingBefore));
    expect({ ...ratingAfter, players: 0 }).toEqual({
      ...ratingBefore,
      players: 0,
    });
    expect(ratingAfter.players.map((p: { name: string }) => p.name)).toContain(
      formerPlayer,
    );
    expect(rebuild([scrubbed]).report.players.length).toBe(
      ratingAfter.players.length,
    );
    expect(forget(scrubbed, leaver)).toBe(scrubbed);

    // Their receipts lost the guessable fingerprint. Everyone else's receipts keep a real hash.
    const receipts = after.filter((r) => r.startsWith("operations/"));
    const mine = receipts.filter((r) => r.includes('"uid":"' + leaver + '"'));
    expect(mine.length).toBeGreaterThan(1);
    expect(mine.every((r) => r.includes('"fingerprint":"erased"'))).toBe(true);
    expect(
      receipts.filter(
        (r) => !mine.includes(r) && r.includes('"fingerprint":"erased"'),
      ),
    ).toEqual([]);
    expect(audit.counts.fingerprints).toBe(mine.length);

    // A receipt of an erased member verifies. The same marker on anyone else's receipt does not.
    const joinReceipt = (await read("operations/" + leaverJoin))!;
    await checkPublication(
      organiser,
      leaverJoin,
      joinReceipt.revision,
      "anything",
    );
    const finishReceipt = (await read("operations/" + finish.id))!;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const ref = ctx.firestore().doc("operations/" + finish.id);
      await ref.update({ fingerprint: "erased" });
      await expect(
        checkPublication(
          organiser,
          finish.id,
          finishReceipt.revision,
          "erased",
        ),
      ).rejects.toThrow(/receipt does not match/);
      await ref.update({ fingerprint: "0".repeat(64) });
      await expect(
        checkPublication(
          organiser,
          finish.id,
          finishReceipt.revision,
          finishReceipt.fingerprint,
        ),
      ).rejects.toThrow(/receipt does not match/);
      await ref.update({ fingerprint: finishReceipt.fingerprint });

      // A receipt of the erased member with its old fingerprint left behind fails the full scan.
      const ref2 = ctx.firestore().doc("operations/" + leaverJoin);
      await ref2.update({ fingerprint: "a".repeat(64) });
    });
    expect(
      (
        await findTraces(
          organiser,
          { all: [], byTournament: {} },
          leaver,
          undefined,
          true,
        )
      ).some((p) => p.includes("operations/" + leaverJoin)),
    ).toBe(true);
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx
        .firestore()
        .doc("operations/" + leaverJoin)
        .update({ fingerprint: "erased" });
    });

    // The final check also finds a saved device or an alert left behind for the removed player.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("pushSubscriptions/" + leaver).set({ endpoints: [] });
      await db.doc("inbox/" + leaver + "/messages/late").set({ title: "x" });
    });
    const left = await findTraces(
      organiser,
      { all: [], byTournament: {} },
      leaver,
      undefined,
      true,
    );
    expect(left).toEqual(
      expect.arrayContaining([
        "pushSubscriptions/" + leaver,
        "inbox/" + leaver + "/messages/late",
      ]),
    );
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("pushSubscriptions/" + leaver).delete();
      await db.doc("inbox/" + leaver + "/messages/late").delete();
    });

    // The independent check of the saved records still passes, and the job cannot run twice.
    await checkPublication(organiser);
    expect(await runErasure(organiser)).toBe(false);
    expect((await read("erasureAudit/" + confirm.id))?.counts).toEqual(
      audit.counts,
    );

    // A removed member is no longer a player: they cannot enter, nor use any player screen.
    const gone = asUser(env, leaver);
    await assertFails(getDocFromServer(doc(gone, "club/community")));
    await assertFails(
      setDoc(doc(gone, "requests/" + leaver), {
        uid: leaver,
        id: randomUUID(),
        week: "",
        revision: 0,
        role: "player",
        action: { kind: "forgetRequest" },
        pendingAt: serverTimestamp(),
        at: serverTimestamp(),
      }),
    );
    await assertFails(
      setDoc(doc(gone, memberPath(leaver)), {
        email: leaver + "@example.test",
        role: "player",
        adultConfirmed: true,
      }),
    );
  } finally {
    await env.clearFirestore();
    await env.cleanup();
  }
}, 240000);

// Builds a small finished tournament with two players, and every kind of record that can name them.
async function seedClub(env: RulesTestEnvironment) {
  const tid = "2027-01-11-abcdef";
  const state = {
    ...blank(),
    id: tid,
    name: "Seed Cup",
    monday: "2027-01-11",
    phase: "Complete" as const,
    lastOperation: "op-join",
    entries: [
      { player: "u1", name: "Al Smith", sample: false },
      { player: "u2", name: "Alice Jones", sample: false },
    ] as State["entries"],
    fixtures: [
      {
        id: "Q1",
        day: "Mon",
        time: "17:00",
        a: "Al Smith",
        b: "Alice Jones",
        x: 2,
        y: 1,
        status: "Approved" as const,
      },
    ],
    attendance: { "Al Smith": true, "Alice Jones": true },
    activity: ["Al Smith joined", "Alice Jones joined"],
  };
  const desk = (note: string) => ({
    summary: "2027-01-11 · Complete",
    desk: { ...state, activity: [note], revision: 3 },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const batch = db.batch();
    batch.set(db.doc("internal/processor"), { uid: "robot", enabled: true });
    batch.set(db.doc("publicCompetitions/installation"), {
      ready: true,
      demo: false,
    });
    batch.set(db.doc(memberPath("boss")), {
      role: "organiser",
      email: "boss@example.test",
    });
    batch.set(db.doc(memberPath("u1")), {
      role: "player",
      email: "al@example.test",
      name: "Al Smith",
      picture: "",
    });
    batch.set(db.doc(memberPath("u2")), {
      role: "player",
      email: "alice@example.test",
      name: "Alice Jones",
    });
    batch.set(db.doc(tournamentPath(tid)), state);
    batch.set(db.doc(historyPath(tid)), state);
    batch.set(db.doc(boardPath(tid)), {
      published: true,
      id: tid,
      name: "Seed Cup",
      monday: state.monday,
      phase: "Complete",
      matches: state.fixtures,
    });
    batch.set(db.doc(eventPath(tid) + "/entries/u1"), desk("Al Smith in"));
    batch.set(
      db.doc(eventPath(tid) + "/entries/u2"),
      desk("Al Smith beat Alice"),
    );
    batch.set(
      db.doc(eventPath(tid) + "/views/organiser"),
      desk("al smith paid"),
    );
    batch.set(db.doc(eventPath(tid) + "/applications/u1"), {
      available: ["Q1"],
    });
    batch.set(db.doc(eventPath(tid) + "/weeks/2027-01-11/audit/op-join"), {
      description: "Entry received · Al Smith",
      reason: "",
      role: "player",
      actor: "al@example.test",
      revision: 1,
    });
    batch.set(db.doc("operations/op-join"), {
      uid: "u1",
      role: "player",
      week: "2027-01-11",
      tournament: tid,
      action: { kind: "join", name: "Al Smith", slots: [0], knockouts: true },
      fingerprint: "e".repeat(64),
      revision: 1,
    });
    batch.set(db.doc("clubAudit/club-1"), {
      description: "Role changed · player · al@example.test",
      actor: "boss@example.test",
      revision: 1,
    });
    batch.set(db.doc("noShowWarnings/" + tid + "_Q1_a"), {
      tournament: tid,
      player: "u1",
      name: "Al Smith",
      side: "a",
    });
    for (const folder of ["series", "publicSeries"])
      batch.set(db.doc(folder + "/abcdef"), {
        id: "abcdef",
        name: "Winter Cup",
        phase: "Open",
        pot: 100,
        tournaments: [tid],
        ...(folder === "series" ? { players: ["u1"] } : {}),
        standings: [{ name: "Al Smith", wins: 2, frames: 4, lost: 1 }],
      });
    batch.set(db.doc(statementPath("u1")), { [tid]: { revision: 3 } });
    await batch.commit();
  });
  return tid;
}

it("resumes after an interruption and finishes once, with one audit record", async () => {
  const env = await open(
    workerRules(readFileSync("firestore.rules", "utf8")),
    "demo-crinkly-timetable",
  );
  try {
    const tid = await seedClub(env);
    const machine = asWorker(env);
    const player = asUser(env, "u1");
    const boss = asUser(env, "boss");
    const read = async (path: string) =>
      (await getDocFromServer(doc(machine, path))).data();

    // Ask, then confirm, as people would. The worker is the only processor.
    const send = async (
      db: Firestore,
      uid: string,
      action: Action,
      r: string,
    ) => {
      const id = randomUUID();
      await setDoc(doc(db, "requests/" + uid), {
        uid,
        id,
        week: "",
        revision: 0,
        role: r,
        action,
        pendingAt: serverTimestamp(),
        at: serverTimestamp(),
      });
      await processRequest(machine, { worker: "robot" }, uid, id, false);
      return { id, request: (await read("requests/" + uid))! };
    };
    expect(
      (await send(player, "u1", { kind: "forgetRequest" }, "player")).request
        .error,
    ).toBeUndefined();
    // A player in an open series stays until it settles.
    const open = await send(
      boss,
      "boss",
      { kind: "forget", target: "u1" },
      "organiser",
    );
    expect(open.request.error).toMatch(/Settle the series first/);
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const folder of ["series", "publicSeries"])
        await ctx
          .firestore()
          .doc(folder + "/abcdef")
          .update({ phase: "Settled" });
    });
    const confirm = await send(
      boss,
      "boss",
      { kind: "forget", target: "u1" },
      "organiser",
    );
    expect(confirm.request.error).toBeUndefined();

    // The worker stops between batches, as if it crashed.
    await expect(
      runErasure(machine, {
        size: 2,
        afterBatch: (n) => {
          if (n === 2) throw Error("crash");
        },
      }),
    ).rejects.toThrow("crash");
    const midway = (await read("club/erasure"))!;
    expect(midway.target).toBe("u1");
    expect(await read("erasureAudit/" + confirm.id)).toBeUndefined();
    expect((await read(memberPath("u1")))?.erasing).toBe(true);
    const progress = JSON.stringify(midway.counts);

    // A restart picks the job up and finishes it. The counts carry on from where they stopped.
    expect(await runErasure(machine, { size: 2 })).toBe(true);
    expect(await read("club/erasure")).toBeUndefined();
    const audit = (await read("erasureAudit/" + confirm.id))!;
    expect(audit.counts.states).toBe(2);
    expect(audit.counts.statements).toBe(1);
    expect(audit.counts.fingerprints).toBe(2);
    expect((await read("operations/op-join"))?.fingerprint).toBe("erased");
    expect(audit.counts.entries).toBeGreaterThan(0);
    expect(progress).not.toBe("{}");
    expect(Object.keys((await read(memberPath("u1")))!).sort()).toEqual([
      "erased",
      "erasedAt",
      "role",
    ]);

    // Exactly one audit record exists, and running again does nothing.
    expect(await runErasure(machine)).toBe(false);
    await env.withSecurityRulesDisabled(async (ctx) => {
      expect(
        (await ctx.firestore().collection("erasureAudit").get()).size,
      ).toBe(1);
    });
    const rows = await everything(env);
    expect(rows.filter((r) => /Al Smith|al@example/i.test(r))).toEqual([]);
    expect(
      rows.filter((r) => r.includes("Alice Jones")).length,
    ).toBeGreaterThan(4);
    expect(await read(tournamentPath(tid))).toEqual(
      await read(historyPath(tid)),
    );
  } finally {
    await env.clearFirestore();
    await env.cleanup();
  }
}, 120000);

it("lets a player only change their own name and photo, and lets only a confirmed removal rewrite records", async () => {
  const env = await open(
    readFileSync("firestore.rules", "utf8"),
    "demo-crinkly-erasure",
  );
  try {
    const tid = await seedClub(env);
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx
        .firestore()
        .doc(memberPath("gone"))
        .set({ role: "player", erased: true, erasedAt: new Date() });
    });
    const al = asUser(env, "u1");
    const boss = asUser(env, "boss");
    const gone = asUser(env, "gone");

    // A player cannot mark themselves, someone else, or anything on a profile except name and photo.
    await assertFails(
      updateDoc(doc(al, memberPath("u1")), { erasureRequested: true }),
    );
    await assertFails(
      updateDoc(doc(al, memberPath("u2")), { erasureRequested: true }),
    );
    await assertFails(updateDoc(doc(al, memberPath("u1")), { erased: true }));
    await assertFails(
      updateDoc(doc(al, memberPath("u1")), { role: "organiser" }),
    );
    await assertFails(
      setDoc(doc(al, memberPath("u1")), {
        role: "player",
        erased: true,
        erasedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      updateDoc(doc(al, memberPath("u1")), { name: "Al S." }),
    );

    // A removed member cannot be edited back, by them or by an organiser.
    await assertFails(
      updateDoc(doc(gone, memberPath("gone")), { name: "Back" }),
    );
    await assertFails(
      updateDoc(doc(gone, memberPath("gone")), { erased: false }),
    );
    await assertFails(
      updateDoc(doc(boss, memberPath("gone")), { erased: false }),
    );
    await assertFails(
      updateDoc(doc(boss, memberPath("gone")), { name: "Back" }),
    );

    // With no confirmed removal, not even an organiser can rewrite an audit record, a receipt or a state.
    await assertFails(
      updateDoc(doc(boss, "clubAudit/club-1"), { description: "Changed" }),
    );
    await assertFails(
      updateDoc(doc(boss, "operations/op-join"), {
        action: { kind: "join", name: "X Y" },
      }),
    );
    await assertFails(
      updateDoc(doc(boss, eventPath(tid) + "/weeks/2027-01-11/audit/op-join"), {
        actor: "x",
      }),
    );
    await assertFails(
      updateDoc(doc(boss, tournamentPath(tid)), { activity: ["x"] }),
    );
    await assertFails(deleteDoc(doc(boss, statementPath("u1"))));
    await assertFails(deleteDoc(doc(boss, eventPath(tid) + "/entries/u1")));

    // A non-forget operation (here a role change) cannot start a job or rewrite audit records alongside it.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("requests/boss").set({
        uid: "boss",
        id: "11111111-1111-4111-8111-111111111111",
        week: "",
        revision: 0,
        role: "organiser",
        action: { kind: "role", target: "u2", role: "staff" },
        pendingAt: new Date(),
      });
      await db.doc("club/control").set({ lastOperation: "old", revision: 0 });
    });
    const id = "11111111-1111-4111-8111-111111111111";
    const batch = writeBatch(boss);
    batch.set(doc(boss, "club/control"), { lastOperation: id, revision: 1 });
    batch.set(doc(boss, "operations/" + id), {
      uid: "boss",
      role: "organiser",
      week: "",
      ownSeat: -1,
      fingerprint: "x",
      revision: 1,
      action: { kind: "role", target: "u2", role: "staff" },
      operator: "boss",
      at: serverTimestamp(),
      submitted: new Date(),
    });
    batch.set(doc(boss, "club/erasure"), {
      target: "u2",
      operation: id,
      operator: "boss",
      at: serverTimestamp(),
      stage: 1,
      counts: {},
    });
    await assertFails(batch.commit());

    // Once a removal is confirmed (a job exists), names may be replaced for that job only, and nothing may be added.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc("club/erasure").set({
        target: "u1",
        operation: "op-forget",
        operator: "boss",
        at: new Date(),
        stage: 1,
        counts: {},
      });
      await ctx.firestore().doc(memberPath("u1")).update({ erasing: true });
    });
    await assertSucceeds(
      updateDoc(doc(boss, "clubAudit/club-1"), {
        description: "Role changed · player · Former player",
      }),
    );
    await assertFails(
      updateDoc(doc(boss, "clubAudit/club-1"), { extra: "new field" }),
    );
    await assertFails(
      updateDoc(doc(boss, "clubAudit/club-1"), { revision: 9 }),
    );
    await assertFails(
      updateDoc(doc(boss, tournamentPath(tid)), { phase: "Playing" }),
    );
    await assertSucceeds(
      updateDoc(doc(boss, "operations/op-join"), {
        action: {
          kind: "join",
          name: "Former player",
          slots: [0],
          knockouts: true,
        },
      }),
    );
    await assertFails(
      updateDoc(doc(boss, "operations/op-join"), {
        action: { kind: "role", target: "u1", role: "organiser" },
      }),
    );

    // A fingerprint may change only from a real hash to "erased", and only on the target's receipts.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db
        .doc("operations/op-join")
        .update({ fingerprint: "b".repeat(64) });
      await db.doc("operations/op-other").set({
        uid: "u2",
        action: { kind: "join", name: "Alice Jones" },
        fingerprint: "c".repeat(64),
      });
    });
    await assertFails(
      updateDoc(doc(boss, "operations/op-join"), {
        fingerprint: "d".repeat(64),
      }),
    );
    await assertFails(
      updateDoc(doc(boss, "operations/op-other"), { fingerprint: "erased" }),
    );
    await assertSucceeds(
      updateDoc(doc(boss, "operations/op-join"), { fingerprint: "erased" }),
    );
    await assertFails(
      updateDoc(doc(boss, "operations/op-join"), {
        fingerprint: "b".repeat(64),
      }),
    );

    // Only the target's own records may be deleted, and an ordinary player cannot do it at all.
    await assertSucceeds(deleteDoc(doc(boss, statementPath("u1"))));
    await assertFails(deleteDoc(doc(boss, statementPath("u2"))));
    await assertFails(deleteDoc(doc(al, eventPath(tid) + "/entries/u1")));

    // The erased profile must be bare, and being removed blocks the player's own edits.
    await assertFails(
      updateDoc(doc(al, memberPath("u1")), { name: "Al Again" }),
    );
    await assertFails(
      setDoc(doc(boss, memberPath("u1")), {
        role: "player",
        erased: true,
        erasedAt: serverTimestamp(),
        email: "al@example.test",
      }),
    );
  } finally {
    await env.clearFirestore();
    await env.cleanup();
  }
}, 60000);
