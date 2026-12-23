// Plays a two-week series of 12-place tournaments through the real rules and worker, from sign-up to the series payout.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import type { Role } from "../src/app/demo";
import { workerRules } from "../scripts/worker-rules";
import {
  checkPublication,
  processRequest,
  verifyOrRecover,
} from "../src/processor/organiser";
import { deliverDue } from "../src/processor/notify";
import { calendar, autoSettleGrace, times } from "../src/domain/calendar";
import type { State } from "../src/domain/competition";
import { clubActions, type Action } from "../src/domain/desk";
import {
  addDays,
  race,
  roundOf,
  roundStart,
  slots,
  type Format,
} from "../src/domain/format";
import { seriesId } from "../src/domain/series";
import type { Sponsor } from "../src/domain/sponsors";
import { tournamentId } from "../src/domain/tournaments";
import { termsVersion } from "../src/domain/terms";

const second = 1000,
  minute = 60000,
  hour = 3600000;

// The players are p0 to p14. The first twelve to sign up get places and the last three are reserves.
const names = [
  "Anna Botha",
  "Ben Naidoo",
  "Carla Smit",
  "Dumi Khumalo",
  "Elan Pretorius",
  "Fatima Cassim",
  "Gert Jacobs",
  "Hlengiwe Dube",
  "Ivan Petrov",
  "Jabu Mokoena",
  "Kim Lee",
  "Lerato Sithole",
  "Mpho Radebe",
  "Neil Hartley",
  "Ola Adeyemi",
];
const uids = names.map((_, i) => "p" + i);

// A one pixel picture, small enough for the sponsor logo rules.
const logo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

// Week one's sponsor doubles the pot. Week two's sponsor only adds cash.
const doubler: Sponsor = {
  name: "Waterfall Shop",
  logo,
  cash: 200,
  multiplier: 2,
  items: [
    { what: "Dinner for two", count: 2, place: 1 },
    { what: "Chalk", count: 12, value: 60, place: 3 },
  ],
};
const adder: Sponsor = {
  name: "Cue Kings",
  cash: 100,
  multiplier: 1,
  items: [{ what: "Cue case", count: 1, place: 2 }],
};

// A wall-clock moment in South African time.
const at = (date: string, time: string, ms = 0) =>
  Date.parse(date + "T" + time + ":00+02:00") + ms;

// The custom day plan: two qualifier nights on two tables, and the knockouts on Saturday.
function plan(monday: string, sponsors?: Sponsor[]): Format {
  const wed = addDays(monday, 2);
  const sat = addDays(monday, 5);
  return {
    game: "pool",
    places: 12,
    bracket: 16,
    rounds: [
      {
        name: "Qualifiers",
        race: 2,
        date: wed,
        days: [wed, addDays(monday, 3)],
        start: "17:00",
        finish: "19:00",
        minutes: 60,
        tables: 2,
      },
      {
        name: "Quarter-finals",
        race: 3,
        date: sat,
        start: "14:00",
        finish: "16:00",
        minutes: 60,
        tables: 2,
      },
      {
        name: "Semi-finals",
        race: 3,
        date: sat,
        start: "16:00",
        finish: "17:00",
        minutes: 60,
        tables: 2,
      },
      {
        name: "Final",
        race: 4,
        date: sat,
        start: "17:00",
        finish: "18:00",
        minutes: 60,
        tables: 1,
      },
    ],
    fee: 150,
    venueCut: 10,
    split: [40, 25, 15, 12, 8],
    ...(sponsors ? { sponsors } : {}),
    answerBy: "20:00",
  };
}

// What the test expects the series standings to be, worked out from the results it plays.
const ledger = new Map<string, { wins: number; f: number; a: number }>();
const row = (uid: string) => {
  if (!ledger.has(uid)) ledger.set(uid, { wins: 0, f: 0, a: 0 });
  return ledger.get(uid)!;
};
const result = (winner: string, loser: string, won: number, lost: number) => {
  Object.assign(row(winner), {
    wins: row(winner).wins + 1,
    f: row(winner).f + won,
    a: row(winner).a + lost,
  });
  Object.assign(row(loser), {
    f: row(loser).f + lost,
    a: row(loser).a + won,
  });
};
const walkover = (winner: string) => (row(winner).wins += 1);

// The sorted keys of a stored document.
const keys = (data: object) => Object.keys(data).sort();

// What a guest may read of a tournament or series: no money ledger, no accounts, no ratings.
const boardKeys = [
  "format",
  "id",
  "matches",
  "monday",
  "name",
  "phase",
  "pot",
  "published",
  "series",
];
const privateWords = [
  '"bar"',
  '"payments"',
  '"paid"',
  '"credits"',
  '"answers"',
  '"cantMakeIt"',
  '"reserveHere"',
  '"callups"',
  '"freed"',
  '"attendance"',
  '"settlements"',
  '"players"',
  '"entries"',
  "rating",
  "Kept by bar",
  "Refund",
];

it("plays a two-week series of 12-place tournaments with byes, reserves, no-shows and sponsors to a settled series", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  const machine = env
    .authenticatedContext("robot", {
      crinklyProcessor: true,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;
  const guest = env
    .unauthenticatedContext()
    .firestore() as unknown as Firestore;
  const person = (uid: string) =>
    env
      .authenticatedContext(uid, {
        email_verified: true,
        email: uid + "@example.test",
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore;
  const read = async (path: string) =>
    (await getDocFromServer(doc(machine, path))).data();
  const state = async (tid: string) =>
    (await read("tournaments/" + tid)) as State;

  // Sends one request at a chosen server time, and lets the real worker handle it.
  async function send(
    uid: string,
    role: Role,
    action: Action,
    time: number,
    tid?: string,
    refused?: RegExp,
    id = randomUUID(),
  ) {
    const club = (clubActions as readonly string[]).includes(action.kind);
    const current = club || !tid ? undefined : await state(tid);
    const stamp = Timestamp.fromMillis(time);
    await env.withSecurityRulesDisabled((ctx) =>
      ctx
        .firestore()
        .doc("requests/" + uid)
        .set({
          uid,
          role,
          id,
          week: current?.monday ?? "",
          revision: current?.revision ?? 0,
          ...(current ? { tournament: tid } : {}),
          action,
          at: stamp,
          pendingAt: stamp,
        }),
    );
    await processRequest(machine, { worker: "robot" }, uid, id, false);
    const answer = (await read("requests/" + uid))!;
    if (refused) expect(answer.error, action.kind).toMatch(refused);
    else expect(answer.error, uid + " " + action.kind).toBeUndefined();
    return id;
  }
  const owner = (action: Action, time: number, tid?: string, no?: RegExp) =>
    send("owner", "organiser", action, time, tid, no);
  const staff = (action: Action, time: number, tid: string, no?: RegExp) =>
    send("staff", "staff", action, time, tid, no);
  const player = (
    uid: string,
    action: Action,
    time: number,
    tid: string,
    no?: RegExp,
  ) => send(uid, "player", action, time, tid, no);
  const robot = (action: Action, time: number, tid: string, no?: RegExp) =>
    send("robot", "organiser", action, time, tid, no);

  // The inbox titles of one player, as the worker saved them.
  const inbox = async (uid: string) =>
    (
      await getDocsFromServer(
        query(collection(machine, "inbox/" + uid + "/messages"), limit(200)),
      )
    ).docs
      .map((d) => d.get("title") as string)
      .sort();
  const deliver = async (tid: string, now: number) =>
    deliverDue(machine, undefined, [await state(tid)], now);

  // Staff record one side's arrival, taking the fee in cash when it has not been paid yet.
  async function checkIn(
    tid: string,
    index: number,
    side: "a" | "b",
    time: number,
  ) {
    const s = await state(tid);
    const name = s.fixtures[index][side];
    const paid = s.paid.includes(name);
    if (s.attendance[name] !== true)
      await staff(
        {
          kind: "attendance",
          fixture: index,
          side,
          present: true,
          ...(paid ? {} : { cashReceived: true as const }),
        },
        time,
        tid,
      );
    else if (!paid) await staff({ kind: "cash", side }, time, tid);
  }

  // Staff run the match that is up next: check-ins, first break, every frame, approval.
  // Returns the time of the approval, and records the result for the expected standings.
  async function playMatch(
    tid: string,
    winner: "a" | "b",
    lost: number,
    after = 0,
  ) {
    const s = await state(tid);
    const index = s.current;
    const m = s.fixtures[index];
    const t = times(calendar(s.monday, s.format), index, m);
    await checkIn(tid, index, "a", t.arrival - 25 * minute);
    await checkIn(tid, index, "b", t.arrival - 25 * minute + second);
    const start = Math.max(t.kickoff + 6 * minute, after);
    await staff({ kind: "break" }, start, tid);
    const loser = winner === "a" ? "b" : "a";
    const needed = race(s.format, m.id);
    for (let n = 0; n < lost + needed; n++)
      await staff(
        {
          kind: "frame",
          side: n < lost ? loser : winner,
          margin: 1,
          reason: null,
        },
        start + (n + 1) * second,
        tid,
      );
    await staff({ kind: "approve" }, start + 20 * minute, tid);
    const [first, other] = m.seats.map((seat) => s.seats[seat]);
    result(
      winner === "a" ? first : other,
      winner === "a" ? other : first,
      needed,
      lost,
    );
    return start + 20 * minute;
  }

  // The knockout days. Empty places are settled by the worker, everything else is played by staff.
  async function knockouts(
    tid: string,
    script: Record<string, ["a" | "b", number]>,
    from: number,
  ) {
    const f = (await state(tid)).format;
    let clock = from;
    for (let r = 1; r < f.rounds.length; r++) {
      const round = f.rounds[r];
      const roll = at(round.date, round.start) - 25 * minute;
      const first = await state(tid);
      for (let i = roundStart(f, r); i < roundStart(f, r + 1); i++)
        for (const [n, side] of (["a", "b"] as const).entries())
          if (
            !first.fixtures[i].empty?.includes(side) &&
            first.fixtures[i].seats[n] >= 0
          )
            await checkIn(tid, i, side, roll + i * second);
      for (;;) {
        const s = await state(tid);
        if (s.phase !== "Playing" || roundOf(f, s.current) !== r) break;
        const m = s.fixtures[s.current];
        if (m.empty?.length) {
          const here = m.empty.includes("a") ? 1 : 0;
          clock = Math.max(
            at(round.date, round.start) + autoSettleGrace + 1,
            clock + minute,
          );
          await robot({ kind: "autoSettle", fixture: m.id }, clock, tid);
          walkover(s.seats[m.seats[here]]);
        } else {
          const [winner, lost] = script[m.id] ?? [
            m.id.length % 2 ? "a" : "b",
            m.id.length % 2 ? 0 : 1,
          ];
          clock = await playMatch(tid, winner, lost, clock + minute);
        }
      }
    }
    return clock;
  }

  // Everyone's qualifier places are in tick-boxes the draw must respect: no player sits in a slot they did not tick.
  async function assertTicked(tid: string) {
    const s = await state(tid);
    const open = slots(s.format).length;
    for (const [i, m] of s.fixtures.entries()) {
      if (i >= s.fixtures.length / 2) break;
      if (m.outcome === "Bye" && m.status === "Approved" && i < 4) {
        expect(m.slot, m.id).toBeUndefined();
        expect(m.seats[1]).toBe(-1);
        continue;
      }
      expect(m.slot, m.id).toBeGreaterThanOrEqual(0);
      expect(m.slot).toBeLessThan(open);
      for (const seat of m.seats) {
        const entry = s.entries.find((e) => e.player === s.seats[seat])!;
        expect(entry.available, m.id + " " + entry.name).toContain(m.slot);
      }
    }
  }

  // Players enter, then the organiser draws, publishes and locks the week.
  async function openWeek(
    monday: string,
    format: Format,
    entrants: { uid: string; slots: number[] }[],
    extra: Partial<Extract<Action, { kind: "create" }>>,
    sponsors?: Sponsor[],
  ) {
    const c = calendar(monday, format);
    const key = await owner(
      {
        kind: "create",
        name: "Winter Cup",
        monday,
        allowOverlap: false,
        format,
        ...extra,
      },
      c.priorityOpen - minute,
    );
    const tid = tournamentId(monday, key);
    if (sponsors)
      await owner({ kind: "sponsors", sponsors }, c.priorityOpen, tid);
    for (const [n, e] of entrants.entries())
      await player(
        e.uid,
        {
          kind: "join",
          name: names[uids.indexOf(e.uid)],
          slots: e.slots,
          knockouts: true,
          terms: termsVersion,
        },
        c.publicOpen + hour + n * second,
        tid,
      );
    await owner({ kind: "draw" }, c.close + minute, tid);
    await owner({ kind: "release" }, c.release, tid);
    for (const [n, uid] of (await state(tid)).seats.entries())
      await player(
        uid,
        { kind: "confirm" },
        c.release + hour + n * second,
        tid,
      );
    await owner({ kind: "lock" }, c.lock, tid);
    return { tid, key, c };
  }

  // Marks byes as wins in the expected standings.
  const countByes = async (tid: string) => {
    const s = await state(tid);
    for (const m of s.fixtures)
      if (m.outcome === "Bye" && m.status === "Approved")
        walkover(s.seats[m.seats[0]]);
  };

  // Rating review, then the organiser reconciles the week.
  async function finishWeek(tid: string, time: number) {
    await owner({ kind: "rebuild" }, time, tid);
    await owner({ kind: "finish" }, time + second, tid);
  }

  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("internal/processor").set({ uid: "robot", enabled: true });
      await db
        .doc("members/owner")
        .set({ role: "organiser", email: "owner@example.test" });
      await db
        .doc("members/staff")
        .set({ role: "staff", email: "staff@example.test" });
      for (const uid of uids)
        await db
          .doc("members/" + uid)
          .set({ role: "player", email: uid + "@example.test" });
    });

    // ---------------------------------------------------------------- Week one
    const m1 = "2027-03-01";
    const [tue, wed, thu, fri, sat] = [1, 2, 3, 4, 5].map((n) =>
      addDays(m1, n),
    );
    const week1 = plan(m1);
    // Twelve places, four byes. Byes go to the first four to sign up, so they tick every slot but never need one.
    // Wednesday slot 0 holds p4 to p7, Thursday slot 2 holds p8 to p11.
    // Reserves: p12 and p13 can play Wednesday, p14 can play Thursday.
    const ticks = (i: number) =>
      i < 4
        ? [0, 1, 2, 3]
        : i < 8
          ? [0, 1]
          : i < 12
            ? [2]
            : i === 12
              ? [0]
              : i === 13
                ? [0, 1]
                : [2, 3];
    const one = await openWeek(
      m1,
      week1,
      uids.map((uid, i) => ({ uid, slots: ticks(i) })),
      { newSeries: { name: "Winter Cup", split: [40, 25, 15, 12, 8] } },
      [doubler],
    );
    const { tid: t1 } = one;
    const sid = seriesId(one.key);
    let s = await state(t1);
    const group = (ids: string[]) => [...ids].sort();
    expect(group(s.seats.slice(0, 4))).toEqual(["p0", "p1", "p2", "p3"]);
    expect(s.reserves).toEqual(["p12", "p13", "p14"]);
    expect(
      s.fixtures.filter((m) => m.outcome === "Bye").map((m) => m.id),
    ).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    expect(s.fixtures.slice(4, 8).map((m) => m.slot)).toEqual([0, 0, 2, 2]);

    // Who is in each real qualifier, side a first. The draw pairs the players of each slot.
    const side = (i: number) => s.fixtures[i].seats.map((n) => s.seats[n]);
    const [q5, q6, q7, q8] = [4, 5, 6, 7].map(side);
    expect(group([...q5, ...q6])).toEqual(["p4", "p5", "p6", "p7"]);
    expect(group([...q7, ...q8])).toEqual(["p10", "p11", "p8", "p9"]);
    // The cast. The first Wednesday player cannot make it, the first of Q6 stays silent.
    const [cant, stays] = q5;
    const [silent, plays] = q6;
    const [arrives, gone] = q7;
    const [noShow, freedAtCheck] = q8;
    await assertTicked(t1);
    await countByes(t1);

    // Monday: staff take three advance payments (cut R15, net R135 each).
    for (const uid of [cant, silent, gone])
      await staff(
        {
          kind: "prepay",
          seat: s.seats.indexOf(uid),
          reference: "ADV-" + uid.toUpperCase(),
        },
        at(m1, "10:00", Number(uid.slice(1))),
        t1,
      );
    s = await state(t1);
    expect([s.pot, s.bar]).toEqual([405, 45]);

    // Tuesday noon: the Wednesday check asks the four players and the two reserves who ticked Wednesday, and nobody else.
    await deliver(t1, at(tue, "12:00", second));
    for (const uid of [...q5, ...q6])
      expect(await inbox(uid)).toEqual(["Will you be there?"]);
    for (const uid of ["p12", "p13"])
      expect(await inbox(uid)).toEqual(["Can you stand by?"]);
    for (const uid of [...s.seats.slice(0, 4), ...q7, ...q8, "p14"])
      expect(await inbox(uid)).toEqual([]);

    // Players answer. One cannot make it, and staff cannot approve the refund; only the organiser can.
    await player(cant, { kind: "cantMakeIt" }, at(tue, "13:00"), t1);
    await player(stays, { kind: "attend", date: wed }, at(tue, "13:10"), t1);
    await player(plays, { kind: "attend", date: wed }, at(tue, "13:20"), t1);
    await player("p12", { kind: "standby", date: wed }, at(tue, "13:30"), t1);
    await player("p13", { kind: "standby", date: wed }, at(tue, "13:40"), t1);
    s = await state(t1);
    expect(s.payments!.find((p) => p.player === cant)!.state).toBe(
      "Refund requested",
    );
    const reference = "ADV-" + cant.toUpperCase();
    await staff(
      { kind: "approveRefund", reference },
      at(tue, "13:50"),
      t1,
      /refund request/,
    );
    await owner({ kind: "approveRefund", reference }, at(tue, "14:00"), t1);
    s = await state(t1);
    expect([s.pot, s.bar]).toEqual([270, 30]);

    await deliver(t1, at(tue, "18:00"));
    await deliver(t1, at(tue, "18:05"));
    expect(await inbox(silent)).toEqual([
      "Confirm your place for tomorrow",
      "Will you be there?",
    ]);

    // The deadline is 20:00. The worker refuses to run the check early, and late answers are refused too.
    await robot(
      { kind: "dayCheck", date: wed },
      at(tue, "20:00"),
      t1,
      /deadline has not passed/,
    );
    await player(
      silent,
      { kind: "attend", date: wed },
      at(tue, "20:30"),
      t1,
      /Answer from noon/,
    );
    await robot({ kind: "dayCheck", date: wed }, at(tue, "20:00", 1), t1);
    s = await state(t1);

    // The first standby reserve takes the freed place. The silent player never answered: p13 takes it and the net R135 goes to the bar.
    expect([
      s.seats[s.fixtures[4].seats[0]],
      s.seats[s.fixtures[5].seats[0]],
    ]).toEqual(["p12", "p13"]);
    expect([s.fixtures[4].a, s.fixtures[5].a]).toEqual([names[12], names[13]]);
    expect(s.reserves).toEqual(["p14"]);
    expect(s.callups!.map((x) => [x.uid, x.from, x.venue])).toEqual([
      ["p12", cant, false],
      ["p13", silent, false],
    ]);
    expect(s.freed!.map((x) => x.uid)).toEqual([cant, silent]);
    expect(
      Object.fromEntries(s.payments!.map((p) => [p.player, p.state])),
    ).toEqual({
      [cant]: "Refund due",
      [silent]: "Kept by bar",
      [gone]: "Received",
    });
    expect([s.pot, s.bar]).toEqual([135, 165]);
    await assertTicked(t1);

    // Tuesday evening: "You're in", "place freed" and "refund approved" reach the inbox, once.
    await deliver(t1, at(tue, "20:05"));
    await deliver(t1, at(tue, "20:06"));
    expect(await inbox("p12")).toEqual(["Can you stand by?", "You're in"]);
    expect(await inbox("p13")).toEqual(["Can you stand by?", "You're in"]);
    expect(await inbox(cant)).toEqual([
      "Refund approved",
      "Will you be there?",
      "Your place was freed",
    ]);
    expect(await inbox(silent)).toEqual([
      "Confirm your place for tomorrow",
      "Will you be there?",
      "Your place was freed",
    ]);
    expect(await inbox(stays)).toEqual(["Will you be there?"]);

    // Wednesday noon: the Thursday check. Three say yes. One and the reserve p14 stay silent.
    await deliver(t1, at(wed, "12:00", second));
    for (const uid of [...q7, ...q8])
      expect(await inbox(uid)).toEqual(["Will you be there?"]);
    expect(await inbox("p14")).toEqual(["Can you stand by?"]);
    for (const [n, uid] of [arrives, gone, noShow].entries())
      await player(uid, { kind: "attend", date: thu }, at(wed, "13:00", n), t1);

    // Wednesday night: p12 beats the opponent 2-1, and Q6's second player beats p13 2-0. Everyone pays cash at check-in.
    const first = await playMatch(t1, "a", 1);
    await playMatch(t1, "b", 0, first);
    s = await state(t1);
    expect(
      s.fixtures.slice(4, 6).map((m) => [m.a, m.b, m.x, m.y, m.status]),
    ).toEqual([
      [names[12], names[Number(stays.slice(1))], 2, 1, "Approved"],
      [names[13], names[Number(plays.slice(1))], 0, 2, "Approved"],
    ]);
    expect([s.pot, s.bar]).toEqual([675, 225]);

    await deliver(t1, at(wed, "18:00"));
    expect(await inbox("p14")).toEqual([
      "Can you stand by tomorrow?",
      "Can you stand by?",
    ]);
    expect(await inbox(arrives)).toEqual(["Will you be there?"]);

    // Wednesday 20:00: Thursday's check. One place gave no answer, so it is freed and no standby reserve fits.
    await player(
      freedAtCheck,
      { kind: "cantMakeIt" },
      at(wed, "20:30"),
      t1,
      /Answer from noon/,
    );
    await robot({ kind: "dayCheck", date: thu }, at(wed, "20:00", 1), t1);
    s = await state(t1);
    expect(s.freed!.map((x) => x.uid)).toEqual([cant, silent, freedAtCheck]);
    expect(s.fixtures[7].empty).toEqual(["b"]);
    expect(s.reserves).toEqual(["p14"]);
    await deliver(t1, at(wed, "20:05"));
    expect(await inbox(freedAtCheck)).toEqual([
      "Confirm your place for tomorrow",
      "Will you be there?",
      "Your place was freed",
    ]);

    // Thursday. One arrives and pays. The reserve p14 turns up and staff tick "Reserves here". The other never arrives.
    await checkIn(t1, 6, "a", at(thu, "16:50"));
    await staff(
      { kind: "reserveHere", uid: "p14", date: thu },
      at(thu, "17:05"),
      t1,
    );
    await robot(
      { kind: "autoSettle", fixture: "Q7" },
      at(thu, "17:40"),
      t1,
      /arrival cutoff/,
    );
    await robot({ kind: "autoSettle", fixture: "Q7" }, at(thu, "17:40", 1), t1);
    s = await state(t1);
    expect(s.seats[s.fixtures[6].seats[1]]).toBe("p14");
    expect(s.callups!.at(-1)).toMatchObject({
      uid: "p14",
      from: gone,
      venue: true,
    });
    expect(s.payments!.find((p) => p.player === gone)!.state).toBe(
      "Kept by bar",
    );
    // The no-show prepaid R150: the cut R15 was already with the bar, and the net R135 moves from the pot to the bar.
    expect([s.pot, s.bar]).toEqual([675, 375]);
    await assertTicked(t1);

    // p14 pays at the table and wins 2-1. Nobody comes for Q8, so the worker settles it as a vacancy.
    await checkIn(t1, 6, "b", at(thu, "17:41"));
    const q7End = await playMatch(t1, "b", 1, at(thu, "17:42"));
    await robot({ kind: "autoSettle", fixture: "Q8" }, q7End + minute, t1);
    s = await state(t1);
    expect(s.fixtures[7]).toMatchObject({
      status: "Approved",
      outcome: "Vacancy",
    });
    expect(s.fixtures[9]).toMatchObject({
      id: "QF2",
      b: "Vacant",
      empty: ["b"],
      hold: "Bye review",
    });
    expect([s.pot, s.bar]).toEqual([810, 390]);
    expect(s.cutoffs).toEqual(["Q7", "Q8"]);

    // The activity feed says why the worker settled Q8 by itself.
    expect(s.activity?.[0]).toContain(
      "Settled automatically · nobody arrived, the place is carried on",
    );

    // Friday check for the knockouts, then Saturday. QF2 is a bye, settled by the worker.
    await robot({ kind: "dayCheck", date: sat }, at(fri, "20:00", 1), t1);
    expect((await state(t1)).completedChecks).toEqual([wed, thu, sat]);
    const end1 = await knockouts(
      t1,
      {
        QF1: ["a", 1],
        QF3: ["b", 0],
        QF4: ["a", 2],
        SF1: ["b", 2],
        SF2: ["b", 0],
        Final: ["a", 2],
      },
      at(sat, "14:00"),
    );
    s = await state(t1);
    expect(s.phase).toBe("Reconciliation");
    expect(s.fixtures[9]).toMatchObject({
      id: "QF2",
      outcome: "Bye",
      status: "Approved",
    });
    expect(s.fixtures.map((m) => m.id)).toEqual([
      ...["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"],
      ...["QF1", "QF2", "QF3", "QF4", "SF1", "SF2", "Final"],
    ]);
    const final = s.fixtures[14];
    expect([final.a, final.b, final.x, final.y]).toEqual([
      names[12],
      names[14],
      4,
      2,
    ]);
    expect([s.pot, s.bar]).toEqual([1350, 450]);

    // The organiser hands the R150 back by hand and marks it, then reconciles.
    await owner({ kind: "refund", reference }, end1 + minute, t1);
    await finishWeek(t1, end1 + 2 * minute);
    s = await state(t1);
    expect(s.phase).toBe("Complete");
    expect(
      Object.fromEntries(s.payments!.map((p) => [p.player, p.state])),
    ).toMatchObject({
      [cant]: "Refunded",
      [silent]: "Kept by bar",
      [gone]: "Kept by bar",
      p12: "Received",
      p14: "Received",
    });
    expect(s.payments).toHaveLength(13);
    // R1950 came in, R150 went back, and the rest is the pot plus the bar.
    expect(s.payments!.reduce((n, p) => n + p.amount, 0) - 150).toBe(
      s.pot + s.bar,
    );
    // The pool: R1350 doubled and R200 of sponsor cash, which is also what the series holds.
    expect((await read("series/" + sid))!.pot).toBe(2900);
    await assertTicked(t1);

    // Only the two real absences were warned: the replaced no-show and the player who never came. Nobody else.
    const warned = await getDocsFromServer(
      query(collection(machine, "noShowWarnings"), limit(100)),
    );
    expect(warned.docs.map((d) => [d.id, d.get("player")]).sort()).toEqual([
      [t1 + "_Q7_b", gone],
      [t1 + "_Q8_a", noShow],
    ]);

    // ---------------------------------------------------------------- Week two
    const m2 = "2027-03-08";
    const [tue2, wed2, thu2, fri2, sat2] = [1, 2, 3, 4, 5].map((n) =>
      addDays(m2, n),
    );
    const week2 = plan(m2);
    const ticks2 = (i: number) =>
      i < 4 ? [0] : i < 6 ? [1] : i < 8 ? [0, 1] : [2, 3];
    const two = await openWeek(
      m2,
      week2,
      uids.slice(0, 12).map((uid, i) => ({ uid, slots: ticks2(i) })),
      { series: sid },
      [adder],
    );
    const { tid: t2 } = two;
    await assertTicked(t2);
    await countByes(t2);
    s = await state(t2);
    expect(s.series).toBe(sid);
    expect(s.format.sponsors).toEqual([adder]);
    await staff(
      { kind: "prepay", seat: s.seats.indexOf("p7"), reference: "ADV-W2-P7" },
      at(m2, "10:00"),
      t2,
    );

    // Two qualifier nights. Everyone asked says yes, nobody is freed, nobody is a no-show.
    for (const [date, before] of [
      [wed2, tue2],
      [thu2, wed2],
    ]) {
      s = await state(t2);
      const asked = s.fixtures
        .slice(0, 8)
        .filter(
          (m) =>
            m.status === "Scheduled" && slots(s.format)[m.slot!].date === date,
        )
        .flatMap((m) => m.seats.map((seat) => s.seats[seat]));
      expect(asked).toHaveLength(4);
      await deliver(t2, at(before, "12:00", second));
      for (const [n, uid] of asked.entries()) {
        expect(await inbox(uid)).toContain("Will you be there?");
        await player(uid, { kind: "attend", date }, at(before, "13:00", n), t2);
      }
      await robot({ kind: "dayCheck", date }, at(before, "20:00", 1), t2);
      let clock = 0;
      while (true) {
        s = await state(t2);
        const m = s.fixtures[s.current];
        if (s.current >= 8 || slots(s.format)[m.slot!].date !== date) break;
        clock = await playMatch(
          t2,
          s.current % 2 ? "b" : "a",
          s.current % 2,
          clock,
        );
      }
    }
    s = await state(t2);
    expect(s.callups ?? []).toHaveLength(0);
    expect(s.freed ?? []).toHaveLength(0);
    await robot({ kind: "dayCheck", date: sat2 }, at(fri2, "20:00", 1), t2);
    const end2 = await knockouts(t2, {}, at(sat2, "14:00"));
    await finishWeek(t2, end2 + minute);
    s = await state(t2);
    expect(s.phase).toBe("Complete");
    expect([s.pot, s.bar]).toEqual([1620, 180]);
    expect(
      Object.values(s.payments!).every((p) => p.state === "Received"),
    ).toBe(true);
    expect((await read("series/" + sid))!.pot).toBe(2900 + 1620 + 100);
    expect(
      (
        await getDocsFromServer(
          query(collection(machine, "noShowWarnings"), limit(100)),
        )
      ).size,
    ).toBe(2);

    // ---------------------------------------------------------------- Series
    expect((await read("publicSeries/" + sid))!.phase).toBe("Open");
    await owner({ kind: "settleSeries", series: sid }, at(sat2, "19:30"));
    const series = (await read("series/" + sid))!;
    expect(series.phase).toBe("Settled");
    expect(series.pot).toBe(4620);
    expect(series.tournaments).toEqual([t1, t2]);

    // The expected places, worked out from the results played above: wins, then frame difference, ties share.
    const table = [...ledger]
      .map(([uid, r]) => ({ uid, wins: r.wins, diff: r.f - r.a }))
      .sort(
        (x, y) =>
          y.wins - x.wins || y.diff - x.diff || x.uid.localeCompare(y.uid),
      );
    const split = [40, 25, 15, 12, 8];
    const fractions: { ids: string[]; fraction: number }[] = [];
    const expected = new Map<string, { place: number; amount: number }>();
    for (let i = 0; i < table.length;) {
      let end = i + 1;
      while (
        end < table.length &&
        table[end].wins === table[i].wins &&
        table[end].diff === table[i].diff
      )
        end++;
      const share = split.slice(i, end).reduce((n, p) => n + p, 0);
      const exact = (30 * share) / (100 * (end - i));
      fractions.push({
        ids: table.slice(i, end).map((r) => r.uid),
        fraction: exact % 1,
      });
      for (let j = i; j < end; j++)
        expected.set(table[j].uid, {
          place: i + 1,
          amount: Math.floor(exact) * 150,
        });
      i = end;
    }
    const firsts = table.filter((r) => expected.get(r.uid)!.place === 1);
    expect(firsts).toHaveLength(1);
    let remaining =
      4620 - [...expected.values()].reduce((n, p) => n + p.amount, 0);
    for (const { ids, fraction } of fractions.sort(
      (a, b) => b.fraction - a.fraction,
    )) {
      if (fraction && remaining >= ids.length * 150)
        for (const uid of ids) {
          expected.get(uid)!.amount += 150;
          remaining -= 150;
        }
    }
    expect(series.carry).toBe(remaining);
    expect(series.prizeFee).toBe(150);
    expect(table.length).toBe(12 + 3);
    expect(
      Object.fromEntries(
        series.settlements.map(
          (r: { player: string; place: number; amount: number }) => [
            r.player,
            { place: r.place, amount: r.amount },
          ],
        ),
      ),
    ).toEqual(Object.fromEntries(expected));
    expect(
      series.settlements.reduce(
        (n: number, r: { amount: number }) => n + r.amount,
        0,
      ),
    ).toBe(4620 - remaining);
    const items: Record<number, string> = {
      1: "Dinner for two × 2",
      2: "Cue case × 1",
      3: "Chalk × 12",
    };
    for (const r of series.settlements)
      expect(r.items, r.name).toEqual(
        items[r.place] ? [items[r.place]] : undefined,
      );
    for (const r of series.settlements)
      expect(
        (await read("statements/" + r.player))!["series-" + sid].award.amount,
      ).toBe(r.amount);

    // ------------------------------------------------------- What the public sees
    for (const tid of [t1, t2]) {
      const board = (
        await getDocFromServer(doc(guest, "publicCompetitions/" + tid))
      ).data()!;
      expect(keys(board)).toEqual(boardKeys);
      const text = JSON.stringify(board);
      for (const word of privateWords) expect(text, word).not.toContain(word);
      expect(board.matches).toHaveLength(15);
      expect(board.series).toBe(sid);
      for (const m of board.matches)
        expect(
          keys(m).every((k) =>
            [
              "a",
              "advance",
              "b",
              "day",
              "empty",
              "hold",
              "id",
              "outcome",
              "seats",
              "slot",
              "status",
              "time",
              "x",
              "y",
            ].includes(k),
          ),
        ).toBe(true);
    }
    const open = (
      await getDocFromServer(doc(guest, "publicCompetitions/" + t1))
    ).data()!;
    expect(open.format.sponsors[0].logo).toBe(logo);
    expect(open.format.sponsors[0].multiplier).toBe(2);
    const publicSeries = (
      await getDocFromServer(doc(guest, "publicSeries/" + sid))
    ).data()!;
    expect(publicSeries.carry).toBe(remaining);
    expect(keys(publicSeries)).toEqual([
      "carry",
      "id",
      "name",
      "phase",
      "places",
      "pot",
      "prizeFee",
      "split",
      "standings",
      "tournaments",
    ]);
    const seriesText = JSON.stringify(publicSeries);
    for (const word of privateWords)
      expect(seriesText, word).not.toContain(word);
    for (const uid of uids) expect(seriesText).not.toContain('"' + uid + '"');
    expect(publicSeries.pot).toBe(4620);
    for (const path of [
      "tournaments/" + t1,
      "series/" + sid,
      "club/ratings",
      "statements/" + cant,
      "inbox/" + cant + "/messages/x",
      "noShowWarnings/" + t1 + "_Q7_b",
    ])
      await assertFails(getDocFromServer(doc(guest, path)));
    for (const path of [
      "tournaments/" + t1,
      "series/" + sid,
      "club/ratings",
      "statements/" + cant,
      "inbox/" + cant + "/messages/x",
    ])
      await assertFails(getDocFromServer(doc(person("p0"), path)));
    await assertSucceeds(
      getDocFromServer(doc(person(cant), "statements/" + cant)),
    );
    expect(
      (await getDocFromServer(doc(person(cant), "statements/" + cant))).get(
        t1 + ".fee.state",
      ),
    ).toBe("Refunded");

    // The independent checks agree with everything above.
    await checkPublication(machine);
    await verifyOrRecover(machine);
  } finally {
    await env.cleanup();
  }
}, 900000);
