// Runs the organiser's night tools and the automatic lock through the real worker and database rules.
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
  serverTimestamp,
  setDoc,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { workerRules } from "../scripts/worker-rules";
import {
  processRequest,
  publicBoard,
  verifyOrRecover,
} from "../src/processor/organiser";
import { enqueueDeadline } from "../src/processor/deadlines";
import { decide, night } from "./helpers/matchNight";
import { boardPath, tournamentPath } from "../src/app/paths";
import { board } from "../src/app/model";
import { dateOf, race } from "../src/domain/format";
import type { State } from "../src/domain/competition";
import type { Action } from "../src/domain/desk";

const minute = 60000;
const soon = () => Math.ceil(Date.now() / minute) * minute;

it("locks, settles, takes back and moves a match, with every step published and checked", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-test",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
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
  const worker = { worker: "queue-worker" };

  // A confirmed draw from a past week, with its matches moved to start an hour from now.
  const start = night(100, 10, "2026-12-07");
  start.phase = "Confirmation";
  for (const [i, m] of start.fixtures.entries())
    m.startsAt = soon() + (i + 1) * 60 * minute;
  const saved = async (event = start) =>
    (
      await getDocFromServer(doc(machine, tournamentPath(event.id)))
    ).data() as State;
  const seed = (state: State) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc(tournamentPath(state.id)).set(state);
      await db
        .doc("publicCompetitions/" + state.id)
        .set(publicBoard(state) as object);
    });
  const request = (
    role: string,
    uid: string,
    action: object,
    revision = 0,
    event = start,
  ) => ({
    uid,
    role,
    id: randomUUID(),
    week: event.monday,
    tournament: event.id,
    revision,
    action,
    at: serverTimestamp(),
    pendingAt: serverTimestamp(),
  });

  // The operation that caused the no-show warning, read past the rules because the worker cannot.
  const warning = async () => {
    let operation: unknown;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const found = await ctx
        .firestore()
        .doc("noShowWarnings/" + start.id + "_Q1_a")
        .get();
      operation = found.get("operation");
      withdrawn = found.get("correctedBy") !== undefined;
    });
    return operation;
  };
  let withdrawn = false;

  // The organiser sends an action, and the worker handles it. A refusal comes back as its message.
  const owner = async (action: Action, event = start) => {
    const { revision } = await saved(event);
    const body = request("organiser", "owner", action, revision, event);
    await assertSucceeds(setDoc(doc(person("owner"), "requests/owner"), body));
    await processRequest(machine, worker, "owner", body.id, false);
    const done = await getDocFromServer(doc(machine, "requests/owner"));
    await verifyOrRecover(machine);
    return done.get("error") as string | undefined;
  };
  const system = async (action: Action) => {
    const id = await enqueueDeadline(
      machine,
      "queue-worker",
      await saved(),
      action,
    );
    await processRequest(machine, worker, "queue-worker", id!, false);
    const done = await getDocFromServer(doc(machine, "requests/queue-worker"));
    await verifyOrRecover(machine);
    return done.get("error") as string | undefined;
  };

  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const batch = db.batch();
      batch.set(db.doc("internal/processor"), {
        enabled: true,
        uid: "queue-worker",
      });
      for (const [uid, role] of [
        ["owner", "organiser"],
        ["staff", "staff"],
        ...start.entries.map((e) => [e.player, "player"]),
      ])
        batch.set(db.doc("members/" + uid), {
          role,
          email: uid + "@example.test",
        });
      await batch.commit();
    });
    await seed(start);

    // Nobody but the processor may send the automatic lock, and only organisers may use the night tools.
    for (const [uid, role] of [
      ["owner", "organiser"],
      ["staff", "staff"],
      [start.seats[0], "player"],
    ])
      await assertFails(
        setDoc(
          doc(person(uid), "requests/" + uid),
          request(role, uid, { kind: "autoLock" }),
        ),
      );
    for (const [uid, role] of [
      ["staff", "staff"],
      [start.seats[0], "player"],
    ])
      for (const action of [
        { kind: "retime", startsAt: soon(), reason: "Late" },
        { kind: "reopen", reason: "Late" },
      ])
        await assertFails(
          setDoc(
            doc(person(uid), "requests/" + uid),
            request(role, uid, action),
          ),
        );
    await assertFails(
      setDoc(
        doc(machine, "requests/queue-worker"),
        request("organiser", "queue-worker", { kind: "autoLock", extra: 1 }),
      ),
    );

    // The draw locks by itself.
    expect(await system({ kind: "autoLock" })).toBeUndefined();
    expect((await saved()).phase).toBe("Playing");

    // Both players said they would come and miss the cutoff, so the worker settles the match and warns them.
    const past = await saved();
    past.answers = {
      [dateOf(past.fixtures[0].startsAt!)]: Object.fromEntries(
        past.seats.map((uid) => [uid, "yes" as const]),
      ),
    };
    past.fixtures[0].startsAt = soon() - 60 * minute;
    await seed(past);
    expect(await system({ kind: "autoSettle", fixture: "Q1" })).toBeUndefined();
    const first = await warning();
    expect(first).toBeTypeOf("string");
    expect((await saved()).current).toBe(1);

    // The organiser takes it back and moves everything still to play.
    expect(
      await owner({ kind: "reopen", reason: "The phone was flat" }),
    ).toBeUndefined();

    // The warning for that no-show is withdrawn in the same step.
    expect(await warning()).toBe(first);
    expect(withdrawn).toBe(true);
    const startsAt = soon() + 5 * minute;
    expect(
      await owner({
        kind: "retime",
        startsAt,
        all: true,
        reason: "Play it now",
      }),
    ).toBeUndefined();
    const moved = await saved();
    expect(moved).toMatchObject({ current: 0, phase: "Playing" });
    expect(moved.fixtures.every((m) => m.startsAt! >= startsAt)).toBe(true);

    // The public board shows the new time, in the shape every phone accepts.
    const shown = board.parse(
      (
        await getDocFromServer(doc(person(start.seats[0]), boardPath(start.id)))
      ).data(),
    );
    expect(shown.matches).toEqual(moved.fixtures);

    // A second no-show in the same match replaces the first warning instead of stopping the worker.
    moved.fixtures[0].startsAt = soon() - 60 * minute;
    await seed(moved);
    expect(await system({ kind: "autoSettle", fixture: "Q1" })).toBeUndefined();
    const second = await warning();
    expect(second).toBeTypeOf("string");
    expect(second).not.toBe(first);
    expect(withdrawn).toBe(false);

    // A refused move changes nothing.
    const before = await saved();
    expect(
      await owner({ kind: "retime", startsAt: 60000, reason: "Wrong year" }),
    ).toContain("from now");
    expect(await saved()).toEqual(before);

    // The venue closes for good with one match decided and the next one on the table.
    // The stop, the refunds and the ratings all pass the database rules and the check after it.
    let halfway = night(100, 10, start.monday);
    const staff = (a: Action) =>
      (halfway = decide(halfway, a, undefined, "staff", "staff"));
    const seat = (fixture: number) => {
      for (const side of ["a", "b"] as const)
        staff({
          kind: "attendance",
          fixture,
          side,
          present: true,
          cashReceived: true,
        });
      staff({ kind: "break" });
    };
    const frame = {
      kind: "frame",
      side: "a",
      margin: 2,
      reason: null,
    } as const;
    seat(0);
    while (halfway.fixtures[0].x < race(halfway.format, "Q1")) staff(frame);
    staff({ kind: "approve" });
    const { length } = halfway.frames;
    seat(1);
    staff(frame);
    staff({ ...frame, side: "b" });
    await seed({ ...halfway, id: start.id, revision: before.revision + 1 });

    // A second tournament runs too. Both save the one rating table, and the full check accepts that.
    const other = {
      ...halfway,
      id: "2026-12-14-ffeedd",
      monday: "2026-12-14",
      format: { ...halfway.format, carryIn: 40 },
    };
    await seed(other);
    const undo = { kind: "correction", reason: "Wrong side" } as const;
    expect(await owner(undo)).toBeUndefined();
    expect(await owner(undo, other)).toBeUndefined();

    // A table that no receipt vouches for still stops the queue.
    const table = async (change: object) =>
      env.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().doc("club/ratings").update(change);
      });
    await table({ rated: 999 });
    await expect(verifyOrRecover(machine)).rejects.toThrow(
      "do not match the replay",
    );

    // The second one stops too, and gives the knocked-out player's fee to the prize fund, less the venue cut.
    // The fund also gets back what this event had taken from it.
    expect(
      await owner(
        { kind: "cancel", reason: "Venue closed", fees: "fund" },
        other,
      ),
    ).toBeUndefined();
    expect(await saved(other)).toMatchObject({ pot: 0, bar: 10, fundFees: 90 });
    // The organiser's money page shows the amount that really moved.
    const desk = await getDocFromServer(
      doc(person("owner"), "events/" + other.id + "/views/organiser"),
    );
    expect(desk.get("desk.fundFees")).toBe(90);
    const fund = async () =>
      (await getDocFromServer(doc(machine, "club/prizeFund"))).get("balance");
    expect(await fund()).toBe(130);

    // Paying a refund afterwards leaves the fund alone.
    const { reference } = (await saved(other)).payments!.find(
      (p) => p.state === "Refund due",
    )!;
    expect(await owner({ kind: "refund", reference }, other)).toBeUndefined();
    expect(await fund()).toBe(130);
    expect(
      await owner({ kind: "cancel", reason: "Venue closed" }),
    ).toBeUndefined();
    const stopped = await saved();
    expect(stopped).toMatchObject({ phase: "Cancelled", pot: 0, bar: 100 });
    expect(stopped.payments!.map((p) => p.state).sort()).toEqual([
      "Kept by bar",
      "Refund due",
      "Refund due",
      "Refund due",
    ]);
    const get = async (path: string) =>
      (await getDocFromServer(doc(machine, path))).data();
    expect(await get("history/" + start.id)).toEqual(stopped);
    expect(await get(boardPath(start.id))).toMatchObject({
      phase: "Cancelled",
      matches: [],
    });
    expect(await get("club/ratings")).toMatchObject({ rated: 2 * length });
  } finally {
    await env.cleanup();
  }
}, 45000);
