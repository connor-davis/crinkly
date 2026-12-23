// Checks that cash and prize money are recorded for the right people, and that private money data stays private.
import {
  memberPath,
  statementPath,
  ratingsPath,
  tournamentPath,
  boardPath,
  eventPath,
} from "../src/app/paths";
import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assertFails,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  type Firestore,
} from "firebase/firestore";
import { workerRules } from "../scripts/worker-rules";
import { apply, blank, verify, type State } from "../src/domain/competition";
import {
  processRequest,
  publicBoard,
  checkPublication,
} from "../src/processor/organiser";
import { race } from "../src/domain/format";
import { type Action } from "../src/domain/desk";
import { termsVersion } from "../src/domain/terms";

it("publishes assigned cash, automatic ratings and private final awards with a non-member worker", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");

  // Start a test project in the emulator for this run.
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });

  // Helper: a signed-in Google account for a user id.
  const user = (uid: string) =>
    env
      .authenticatedContext(uid, {
        email_verified: true,
        email: uid + "@example.test",
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore;

  // Helper: the background worker. It is not a tournament member.
  const machine = env
    .authenticatedContext("robot", {
      crinklyProcessor: true,
      email_verified: false,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;

  // The organiser, two staff members and sixteen players.
  const accounts = [
    "owner",
    "staff",
    "other",
    ...Array.from({ length: 16 }, (_, i) => "member" + i),
  ];
  const role = (uid: string) =>
    uid === "owner"
      ? "organiser"
      : uid === "staff" || uid === "other"
        ? "staff"
        : "player";

  // A Monday far in the future, used as the tournament date.
  const monday = "2099-01-05";

  // Helper: the statement document for a player.
  const statement = (uid: string) => statementPath(uid);

  // Helper: read a document straight from the server, not the local cache.
  const read = async (db: Firestore, path: string) =>
    (await getDocFromServer(doc(db, path))).data();

  // Helper: send a request as a user. The returned function runs the worker and reads the answer.
  const send = async (uid: string, state: State, action: Action) => {
    const db = user(uid);
    const id = randomUUID();
    await setDoc(doc(db, "requests/" + uid), {
      uid,
      id,
      week: state.monday,
      tournament: state.id,
      revision: state.revision,
      role: role(uid),
      action,
      pendingAt: serverTimestamp(),
      at: serverTimestamp(),
    });
    return async () => {
      await processRequest(machine, { worker: "robot" }, uid, id, false);
      return read(db, "requests/" + uid);
    };
  };

  // Helper: save the tournament and its public data, with rules off.
  const seed = async (state: State) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const batch = db.batch();
      batch.set(db.doc(tournamentPath(state.id)), state);
      batch.set(db.doc(boardPath(state.id)), publicBoard(state));
      batch.set(db.doc(eventPath(state.id) + "/views/prizes"), {
        monday: state.monday,
        pot: state.pot,
      });
      batch.set(db.doc("internal/processor"), {
        uid: "robot",
        enabled: true,
      });
      for (const uid of accounts)
        batch.set(db.doc(memberPath(uid)), {
          role: role(uid),
          email: uid + "@example.test",
        });
      await batch.commit();
    });

  // The local copy of the tournament, kept in step with the emulator.
  let state = blank();

  // Helper: apply one action, bump the revision and check the result.
  const advance = (action: Action, uid = "owner") => {
    const created = action.kind === "create";
    const next = apply(created ? blank() : state, uid, role(uid), action);
    next.revision = created ? 1 : state.revision + 1;
    verify(next);
    state = next;
  };
  try {
    await env.clearFirestore();

    // Set up the tournament, with sixteen players joined, drawn and confirmed.
    advance({
      kind: "create",
      name: "Money Cup",
      monday,
      allowOverlap: false,
    });
    accounts.slice(3).forEach((uid, i) =>
      advance(
        {
          kind: "join",
          name: "Person " + String.fromCharCode(i + 65),
          slots: [Math.floor(i / 2)],
          knockouts: true,
          terms: termsVersion,
        },
        uid,
      ),
    );
    advance({ kind: "draw" });
    advance({ kind: "release" });
    for (const uid of state.seats) advance({ kind: "confirm" }, uid);

    // Save the state to the emulator, with its public board.
    await seed(state);

    // A cash payment for seat 6, under reference CW-006.
    const charge = { kind: "prepay", seat: 6, reference: "CW-006" } as const;
    // The player cannot record their own cash payment.
    await assertFails(send(state.seats[6], state, charge));

    // Handles for the player's statement and the people who can see it.
    const reference = statement(state.seats[6]);
    const payer = user(state.seats[6]);
    const owner = user("owner");

    // Staff record the cash. The worker then processes it.
    const cash = await send("staff", state, charge);
    expect((await cash())?.result).toBe(state.revision + 1);
    state = (await read(machine, tournamentPath(state.id))) as State;

    // The pot is 100 and nobody has attended yet.
    expect(state.pot).toBe(100);
    expect(state.attendance).toEqual({});

    // The fee is recorded as received.
    const fee = (await read(payer, reference))![state.id].fee;
    expect(fee).toMatchObject({
      channel: "Advance cash",
      reference: "CW-006",
      state: "Received",
      amount: 100,
    });

    // Owner, staff, another player and a signed-out visitor cannot read the statement.
    for (const db of [
      owner,
      user("staff"),
      user(state.seats[0]),
      env.unauthenticatedContext().firestore() as unknown as Firestore,
    ])
      await assertFails(read(db, reference));

    // A player cannot write their own award.
    await assertFails(
      setDoc(doc(payer, reference), {
        [state.id]: { award: { amount: 1600 } },
      }),
    );

    // Prepare the last provisional frame using only synthetic participants.
    advance({ kind: "lock" });
    for (let i = 0; i < 15; i++) {
      if (i < 12)
        for (const side of ["a", "b"] as const) {
          if (i < 8 && !state.paid.includes(state.fixtures[i][side]))
            advance({ kind: "cash", side });
          advance({ kind: "check", side, present: true });
        }
      advance({ kind: "break" });
      for (let f = 0; f < race(state.format, state.fixtures[i].id); f++)
        advance({ kind: "frame", side: "a", margin: 2, reason: null });
      if (i < 14) advance({ kind: "approve" });
    }
    await seed(state);

    // Staff approve the last match. The worker then publishes the ratings.
    const final = await send("staff", state, { kind: "approve" });
    expect((await final())?.result).toBe(state.revision + 1);
    state = (await read(machine, tournamentPath(state.id))) as State;

    // The owner can read the ratings, and staff cannot.
    const ratings = ratingsPath;
    const verified = (await read(owner, ratings))!;
    expect(verified).toMatchObject({
      week: monday,
      revision: state.revision,
      played: 15,
      rated: 38,
    });
    await assertFails(read(user("staff"), ratings));

    // Tamper with the saved ratings. The check must catch it, and finishing must be refused.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const ref = ctx.firestore().doc(ratings);
      await ref.update({ rated: 0 });
      await expect(checkPublication(machine)).rejects.toThrow(/saved ratings/);
      const premature = await send("owner", state, { kind: "finish" });
      expect((await premature())?.error).toMatch(/history changed/);
      await ref.set(verified);
    });

    // Finish the tournament, then check the final awards.
    const finish = await send("owner", state, { kind: "finish" });
    expect((await finish())?.result).toBe(state.revision + 1);

    // Each finalist gets the award on their own statement.
    for (const side of ["a", "b"] as const) {
      const uid = state.entries.find(
        (entry) => entry.name === state.fixtures[14][side],
      )!.player;
      const report = (await read(user(uid), statement(uid)))![state.id];
      expect(report.award).toEqual(
        side === "a"
          ? { amount: 1100, place: "Champion" }
          : { amount: 500, place: "Runner-up" },
      );
      expect(report.fee.amount).toBe(100);
    }

    // The fee is unchanged after finishing.
    expect((await read(payer, reference))![state.id].fee).toEqual(fee);

    // The final independent check must pass.
    await checkPublication(machine);
  } finally {
    await env.clearFirestore();
    await env.cleanup();
  }
}, 60000);
