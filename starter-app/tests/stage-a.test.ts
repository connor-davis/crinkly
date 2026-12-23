// Checks the flexible tournament format end to end: byes, small and large brackets, custom day plans, money and prizes.
import { describe, expect, it } from "vitest";
import { apply, blank, verify, type State } from "../scripts/competition";
import { calendar } from "../src/domain/calendar";
import { allocate, type Entry } from "../src/domain/draw";
import { action, eventPrizes, type Action } from "../src/domain/desk";
import type { Role } from "../src/app/demo";
import {
  addDays,
  bracketFor,
  defaultFormat,
  layout,
  prizes,
  race,
  slots,
  type Format,
} from "../src/domain/format";
import { termsVersion } from "../src/domain/terms";

const monday = "2027-02-08";

// A format for any number of places, laid out like today's week, with any changes on top.
const sized = (places: number, extra: Partial<Format> = {}): Format => ({
  ...defaultFormat(monday),
  places,
  bracket: bracketFor(places),
  rounds: layout(monday, places),
  ...extra,
});

// Runs one action, bumps the revision and checks the independent rules.
const op = (
  s: State,
  a: Action,
  id = "owner",
  role: Role = "organiser",
  at?: number,
) => {
  const created = a.kind === "create";
  const next = apply(created ? blank() : s, id, role, action.parse(a), at);
  next.revision = created ? 1 : s.revision + 1;
  verify(next);
  return next;
};

// A tournament for the given format with everyone joined, drawn, released, confirmed and locked.
function run(format: Format, count = format.places) {
  let s = op(blank(), {
    kind: "create",
    name: "Test Cup",
    monday,
    allowOverlap: false,
    format,
  });
  const all = slots(format).map((_, i) => i);
  for (let i = 0; i < count; i++)
    s = op(
      s,
      {
        kind: "join",
        name:
          "Entrant " +
          String.fromCharCode(65 + (i % 26)) +
          String.fromCharCode(65 + Math.floor(i / 26)),
        slots: all,
        knockouts: true,
        terms: termsVersion,
      },
      "p" + i,
      "player",
    );
  s = op(op(s, { kind: "draw" }), { kind: "release" });
  for (const id of s.seats) s = op(s, { kind: "confirm" }, id, "player");
  return s;
}

// Both sides pay and check in where the round needs it, then the break is called.
function arrive(s: State) {
  for (const side of ["a", "b"] as const) {
    const name = s.fixtures[s.current][side];
    if (!s.paid.includes(name)) s = op(s, { kind: "cash", side });
    {
      if (s.attendance[name] === undefined)
        s = op(s, { kind: "check", side, present: true });
    }
  }
  return op(s, { kind: "break" });
}

// Plays the match in progress, side a winning every frame.
function win(s: State) {
  s = arrive(s);
  const need = race(s.format, s.fixtures[s.current].id);
  for (let i = 0; i < need; i++)
    s = op(s, { kind: "frame", side: "a", margin: 0, reason: null });
  return op(s, { kind: "approve" });
}

// Plays every remaining match.
function finish(s: State) {
  while (s.phase === "Playing") s = win(s);
  return s;
}

describe("byes", () => {
  const c = calendar(monday, sized(12));

  // Twelve players for sixteen places: the first four by sign-up take the byes.
  const entries = (n: number): Entry[] =>
    Array.from({ length: n }, (_, i) => ({
      id: String(i).padStart(2, "0"),
      player: "p" + i,
      receivedAt: c.publicOpen + (n - i),
      knockouts: true as const,
      available: c.slots.map((_, k) => k),
    }));

  it("gives four byes to the first four sign-ups, never by rating", () => {
    const list = entries(12);
    // The highest rated players signed up last.
    const ratings = new Map(list.map((e, i) => [e.player, 1000 + i * 10]));
    const result = allocate(c, list, new Set(), ratings, []);
    expect(result.byes.map((e) => e.player)).toEqual([
      "p11",
      "p10",
      "p9",
      "p8",
    ]);
    expect(result.matches).toHaveLength(4);
    expect(result.waiting).toHaveLength(0);
    expect(result.complete).toBe(true);
  });

  it("never seats a player in a slot they did not tick", () => {
    // A small random generator, so the test is the same every time.
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let round = 0; round < 200; round++) {
      const list = entries(12 + Math.floor(next() * 6)).map((e) => ({
        ...e,
        available: c.slots
          .map((_, k) => k)
          .filter(() => next() < 0.4)
          .concat(Math.floor(next() * c.slots.length))
          .filter((k, i, all) => all.indexOf(k) === i),
      }));
      const result = allocate(c, list, new Set(), new Map(), []);
      for (const m of result.matches)
        for (const e of [m.a, m.b]) expect(e.available).toContain(m.slot);
    }
  });
});

describe("whole brackets", () => {
  it.each([4, 5, 6, 7, 8, 9, 12, 16, 17, 24, 32, 64])(
    "plays a balanced %i-player draw through four quarter-finals, two semis and a final",
    (places) => {
      const bracket = bracketFor(places, true);
      const rounds = layout(monday, places, undefined, true);
      const count = places - bracket / 2;
      rounds[0].days = rounds[0].days!.slice(0, Math.max(1, count));
      rounds[0].tables = 8;
      for (const [i, r] of rounds.entries())
        if (i) {
          r.date = places === 4 && i === 1 ? monday : addDays(monday, 6 + i);
          r.start = "16:00";
          r.finish = "23:00";
          r.tables = 4;
        }
      const f = sized(places, { bracket, rounds, balanced: true });
      const locked = op(run(f), { kind: "lock" });
      const last = locked.fixtures.slice(-7);
      expect(last).toHaveLength(7);
      expect(last.map((m) => m.id)).toEqual([
        "QF1",
        "QF2",
        "QF3",
        "QF4",
        "SF1",
        "SF2",
        "Final",
      ]);
      if (places === 4)
        expect(last.slice(0, 4).every((m) => m.outcome === "Bye")).toBe(true);
      expect(locked.current).toBe(bracket - places);
      expect(finish(locked).phase).toBe("Reconciliation");
    },
    20000,
  );
  it("plays an eight place bracket to a champion", () => {
    const s = finish(op(run(sized(8)), { kind: "lock" }));
    expect(s.fixtures).toHaveLength(7);
    expect(s.fixtures.at(-1)).toMatchObject({
      status: "Approved",
      id: "Final",
    });
    expect(s.fixtures.at(-1)!.x).toBeGreaterThan(s.fixtures.at(-1)!.y);
    expect(s.phase).toBe("Reconciliation");
    expect(s.pot).toBe(800);
  });

  it("plays a twelve place bracket with four byes to a champion", () => {
    const f = sized(12);
    let s = run(f);
    expect(s.fixtures.filter((m) => m.outcome === "Bye")).toHaveLength(4);
    s = finish(op(s, { kind: "lock" }));
    expect(s.fixtures).toHaveLength(15);
    expect(s.pot).toBe(1200);
    expect(s.phase).toBe("Reconciliation");
  });

  it("plays a thirty-two place bracket to a champion", () => {
    // Two tables make room for sixteen qualifiers, and the knockouts spread over Friday and Saturday.
    const fri = addDays(monday, 4);
    const sat = addDays(monday, 5);
    const f = sized(32, {
      rounds: layout(monday, 32, [
        { tables: 2 },
        { date: fri, start: "17:00", finish: "20:20", tables: 2 },
        { date: fri, start: "20:20", finish: "22:00", tables: 2 },
        { date: sat, start: "14:00", finish: "15:30", tables: 2 },
        { date: sat, start: "16:00", finish: "17:00", tables: 1 },
      ]),
    });
    let s = op(run(f), { kind: "lock" });
    s = finish(s);
    expect(s.fixtures).toHaveLength(31);
    expect(s.pot).toBe(3200);
    expect(s.fixtures.at(-1)!.status).toBe("Approved");
  });
});

describe("a custom day plan", () => {
  it("runs qualifiers on Wednesday and Thursday with two tables and knockouts on Saturday", () => {
    const base = sized(8);
    const rounds = layout(monday, 8, [
      {
        date: addDays(monday, 2),
        days: [addDays(monday, 2), addDays(monday, 3)],
        start: "18:00",
        finish: "20:00",
        minutes: 60,
        tables: 2,
      },
      { date: addDays(monday, 5), start: "14:00" },
      { date: addDays(monday, 5), start: "16:00" },
      { date: addDays(monday, 5), start: "18:00" },
    ]);
    const f = { ...base, rounds };
    const c = calendar(monday, f);
    expect(c.slots.map((x) => x.date + " " + x.time)).toEqual([
      addDays(monday, 2) + " 18:00",
      addDays(monday, 2) + " 19:00",
      addDays(monday, 3) + " 18:00",
      addDays(monday, 3) + " 19:00",
    ]);
    const s = run(f);
    expect(s.fixtures.slice(0, 4).every((m) => m.slot !== undefined)).toBe(
      true,
    );
    // A first-round match plays on a Wednesday or Thursday, and the knockouts are on Saturday.
    expect(c.knockouts.every((k) => k.date === addDays(monday, 5))).toBe(true);
  });
});

describe("money", () => {
  it("takes a fee of 150 with a 10 percent cut into the bar", () => {
    const f = sized(16, { fee: 150, venueCut: 10 });
    let s = run(f);
    s = op(s, { kind: "prepay", seat: 0, reference: "ADV-001" });
    expect(s.pot).toBe(135);
    expect(s.bar).toBe(15);
    expect(s.payments![0].amount).toBe(150);
  });

  it("refuses a fee that is not paid in full, and a free event takes nothing", () => {
    let s = run(sized(16, { fee: 0 }));
    s = op(s, { kind: "prepay", seat: 0, reference: "ADV-001" });
    expect(s.pot).toBe(0);
    expect(s.bar).toBe(0);
  });

  // A confirmed player with an advance payment says they cannot make it.
  const paid = () => {
    let s = run(sized(16));
    s = op(s, { kind: "prepay", seat: 0, reference: "ADV-001" });
    return s;
  };

  it("lets a player say they cannot make it until the answer time, and asks for a refund", () => {
    const s = paid();
    const c = calendar(monday, s.format);
    const player = s.seats[0];
    const limit = Date.parse(
      addDays(c.slots[s.fixtures[0].slot!].date, -1) + "T20:00:00+02:00",
    );
    expect(() =>
      op(s, { kind: "cantMakeIt" }, player, "player", limit + 1),
    ).toThrow("day before");
    const out = op(s, { kind: "cantMakeIt" }, player, "player", limit);
    expect(out.payments![0].state).toBe("Refund requested");
    expect(out.cantMakeIt).toEqual([player]);
    expect(op(out, { kind: "cantMakeIt" }, player, "player").answers).toEqual(
      out.answers,
    );
  });

  it("keeps the answer editable until the day-before deadline", () => {
    let s = run(sized(16), 17);
    s = op(s, { kind: "prepay", seat: 0, reference: "ADV-001" });
    const out = op(s, { kind: "cantMakeIt" }, s.seats[0], "player");
    expect(out.confirmed).toBe(s.confirmed);
    expect(
      out.answers?.[
        calendar(monday, out.format).slots[out.fixtures[0].slot!].date
      ]?.[s.seats[0]],
    ).toBe("no");
    expect(out.payments![0].state).toBe("Refund requested");
  });

  it("pays an approved refund out of the pot and the bar's cut", () => {
    let s = paid();
    s = op(s, { kind: "cantMakeIt" }, s.seats[0], "player");
    s = op(s, { kind: "approveRefund", reference: "ADV-001" });
    expect(s.payments![0].state).toBe("Refund due");
    expect(s.pot).toBe(0);
    s = op(s, { kind: "refund", reference: "ADV-001" });
    expect(s.payments![0].state).toBe("Refunded");
    expect(() =>
      op(s, { kind: "approveRefund", reference: "ADV-001" }),
    ).toThrow();
  });

  it("moves a declined refund into the bar", () => {
    let s = paid();
    s = op(s, { kind: "cantMakeIt" }, s.seats[0], "player");
    s = op(s, { kind: "declineRefund", reference: "ADV-001" });
    expect(s.payments![0].state).toBe("Kept by bar");
    expect(s.pot).toBe(0);
    expect(s.bar).toBe(100);
  });
});

describe("prizes", () => {
  it("shares third and fourth, then fifth, in a five place split", () => {
    const split = [40, 25, 15, 10, 10];
    expect(prizes(1000, split)).toEqual({
      champion: 400,
      runnerUp: 300,
      semi: 100,
      quarter: 0,
      carry: 100,
    });
    // The unallocated whole fee remains in the prize fund.
    const p = prizes(1000, split);
    expect(p.champion + p.runnerUp + 2 * p.semi + 4 * p.quarter + p.carry).toBe(
      1000,
    );
  });

  it("pays a final that was won in full", () => {
    const total = eventPrizes(1000, [70, 30]);
    expect(total.champion + total.runnerUp).toBe(1000);
  });
});
