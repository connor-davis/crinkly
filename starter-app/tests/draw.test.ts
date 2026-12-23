// Checks the calendar windows and the seat draw rules.
import { describe, it, expect } from "vitest";
import {
  calendar,
  eligibility,
  confirmationDeadline,
  regulation,
  times,
} from "../src/domain/calendar";
import { allocate, nextReserve } from "../src/domain/draw";
import {
  addDays,
  checkFormat,
  defaultFormat,
  feedersOf,
  fits,
  slots,
  stages,
} from "../src/domain/format";

// A fixed Monday, so every date in these tests stays the same.
const c = calendar("2027-02-08");

// All eight time slots in the week.
const all = [0, 1, 2, 3, 4, 5, 6, 7];
// Twenty fake entrants. Each is free for every slot and can play on Friday.
const entries = Array.from({ length: 20 }, (_, i) => ({
  player: "p" + i,
  id: "s" + i,
  available: all,
  knockouts: true as const,
  receivedAt: c.publicOpen + i,
}));
// Shortcut: run the draw on the given entries (all twenty by default).
const draw = (e = entries) => allocate(c, e, new Set(), new Map(), []);

describe("balanced tournament dates", () => {
  function plan(n: number, places = 16) {
    const f = defaultFormat(c.monday);
    f.balanced = true;
    f.places = places;
    f.rounds[0].days = Array.from({ length: n }, (_, i) =>
      addDays(c.monday, i),
    );
    f.rounds[0].tables = 2;
    f.rounds[0].start = "10:00";
    for (const round of f.rounds.slice(1)) round.date = addDays(c.monday, n);
    return f;
  }
  it("redistributes matches around a short evening and uses the right match clock", () => {
    const f = plan(3);
    const date = f.rounds[0].date;
    const day = {
      date,
      start: "14:00",
      finish: "14:30",
      tables: 1,
      minutes: 30,
    };
    f.rounds[0].settings = [day];
    const event = calendar(date, checkFormat(f, date));
    expect(
      f.rounds[0].days!.map((d) =>
        event.slots
          .filter((s) => s.date === d)
          .reduce((n, s) => n + s.matches, 0),
      ),
    ).toEqual([1, 4, 3]);
    expect(times(event, 4, { slot: 0 }).end).toBe(event.slots[0].at + 1800000);
    expect(regulation(event, 4, event.slots[0].at, { slot: 0 }).minutes).toBe(
      20,
    );
    expect(allocate(event, entries, new Set(), new Map(), []).complete).toBe(
      true,
    );
    for (const invalid of [
      [day, day],
      [{ ...day, date: addDays(date, 5) }],
      [{ ...day, minutes: 50 }],
    ]) {
      f.rounds[0].settings = invalid;
      expect(() => checkFormat(f, date)).toThrow();
    }
  });
  it("spreads eight matches over one to eight dates, including partial tables", () => {
    for (let n = 1; n <= 8; n++) {
      const f = checkFormat(plan(n), c.monday);
      const event = calendar(c.monday, f);
      const result = allocate(event, entries, new Set(), new Map(), []);
      expect(result.complete).toBe(true);
      expect(result.matches).toHaveLength(8);
      const counts = f.rounds[0].days!.map(
        (date) =>
          result.matches.filter((m) => event.slots[m.slot].date === date)
            .length,
      );
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      expect(Math.min(...counts)).toBeGreaterThan(0);
      if (n === 3) expect(counts).toEqual([3, 3, 2]);
      for (const [i, slot] of event.slots.entries())
        expect(result.matches.filter((m) => m.slot === i)).toHaveLength(
          slot.matches,
        );
    }
    expect(() => checkFormat(plan(9), c.monday)).toThrow(/at most 8/);
    const short = plan(1);
    short.rounds[0].start = "17:00";
    expect(fits(short, 16).join(" ")).toContain("only have room for 4");
  });
  it("keeps four quarter-finals, two semis and a final, splitting byes across the bracket", () => {
    const f = checkFormat(plan(4, 12), c.monday);
    expect(slots(f)).toHaveLength(4);
    expect(stages(f).map((r) => r.ids.length)).toEqual([8, 4, 2, 1]);
    const pairs = stages(f)[1].ids.map((id) => feedersOf(f, id));
    expect(new Set(pairs.flat()).size).toBe(8);
    for (const pair of pairs)
      expect(pair.filter((id) => Number(id.slice(1)) <= 4)).toHaveLength(1);
    expect(() => checkFormat(plan(5, 12), c.monday)).toThrow(/at most 4/);
    const split = stages(plan(8))[0].ids;
    for (let i = 1; i <= 8; i += 2)
      expect(split.slice(0, 4).includes("Q" + i)).not.toBe(
        split.slice(0, 4).includes("Q" + (i + 1)),
      );
  });
});

// Tests for the calendar and its play windows.
describe("calendar", () => {
  it("uses Johannesburg local time and enforces windows", () => {
    // Each window time, in Johannesburg time (UTC+2).
    for (const [key, time] of Object.entries({
      priorityOpen: "01T12:00",
      priorityClose: "02T20:00",
      publicOpen: "03T12:00",
      close: "04T20:00",
      release: "05T12:00",
      swapDeadline: "07T18:00",
      lock: "07T20:00",
      playEnd: "12T22:40",
      venueClose: "12T23:00",
    }))
      expect(c[key as keyof typeof c]).toBe(
        Date.parse("2027-02-" + time + ":00+02:00"),
      );

    // The roll call before the first Friday match is at its 17:30 start.
    expect(c.knockouts[0].arrival).toBe(
      Date.parse("2027-02-12T17:30:00+02:00"),
    );

    // Just outside a window is refused. The start and end times are accepted.
    for (const [start, end, priority] of [
      [c.priorityOpen, c.priorityClose, true],
      [c.publicOpen, c.close, false],
    ] as const) {
      expect(() => eligibility(c, start - 1, priority)).toThrow();
      expect(() => eligibility(c, end + 1, priority)).toThrow();
      for (const at of [start, start + 1, end - 1, end])
        expect(eligibility(c, at, priority)).toBe(
          priority ? "priority" : "public",
        );
    }

    // The close time, and the Friday slot times.
    expect(c.close).toBe(Date.parse("2027-02-04T18:00Z"));
    expect(
      c.knockouts.map((k) => new Date(k.at).toISOString().slice(11, 16)),
    ).toEqual(["15:30", "16:10", "16:50", "17:30", "18:10", "18:55", "19:40"]);

    expect(calendar("2027-02-09").start).toBe(c.start + 86400000);
    expect(eligibility(c, c.priorityClose, true)).toBe("priority");
    expect(eligibility(c, c.publicOpen, true)).toBe("public");
    expect(() => eligibility(c, c.priorityClose + 1, true)).toThrow();
    expect(() => eligibility(c, c.priorityOpen, false)).toThrow();
    expect(() => eligibility(c, c.close + 1, false)).toThrow();

    // A player has one day to confirm their seat.
    expect(confirmationDeadline(c, c.release)).toBe(c.release + 86400000);
    expect(confirmationDeadline(c, c.swapDeadline - 1)).toBe(c.swapDeadline);
  });
});

// Tests for the seat draw itself.
describe("draw", () => {
  // Past meetings: only played ones count, and only ones already held.
  it("charges only past played meetings, one recency penalty and actual missed preferences", () => {
    const [a, b] = entries;

    // A short history between two players.
    const history = [
      {
        a: a.player,
        b: b.player,
        played: true,
        eventStart: c.start - 28 * 86400000,
      },
      {
        a: b.player,
        b: a.player,
        played: true,
        eventStart: c.start - 14 * 86400000,
      },
      { a: a.player, b: b.player, played: false, eventStart: c.start - 1 },
      { a: b.player, b: a.player, played: true, eventStart: c.start },
      { a: a.player, b: b.player, played: true, eventStart: c.start + 1 },
    ];

    // Two players who can both only play slot 0.
    const pair = [
      { ...a, available: [0] },
      { ...b, available: [0] },
    ];
    const ratings = new Map([
      [a.player, 1625],
      [b.player, 1510],
    ]);

    // Check the cost of this pairing.
    const result = allocate(c, pair, new Set(), ratings, history);
    expect(result.currentCost).toBe(115 + 2 * 250 + 150);

    // Players with fewer choices. The first one prefers slot 0.
    const constrained = [
      { ...a, available: [0, 1], preferred: 0 },
      { ...b, available: [0] },
      { ...entries[2], available: [0] },
      { ...entries[3], available: [1] },
    ];

    // The draw fits all four players and nobody waits.
    expect(draw(constrained).currentCost).toBe(75);
    expect(draw(constrained).waiting).toHaveLength(0);
  });

  // Everyone claims the same slot at the same time, so ids decide the order.
  it("keeps tied claim order stable with more than sixteen priority reserves and no available alternatives", () => {
    const claims = entries.map((e, i) => ({
      ...e,
      id: String(i).padStart(2, "0"),
      available: [0],
      receivedAt: c.priorityOpen,
    }));
    const prior = new Set(claims.map((e) => e.player));
    const run = () => allocate(c, claims, prior, new Map(), []);
    const original = run();
    // The first two get seats. The rest wait, in id order.
    expect(original.waiting.map((e) => e.id)).toEqual(
      claims.slice(2).map((e) => e.id),
    );

    // Reversing the input must not change the result.
    claims.reverse();
    expect(run()).toEqual(original);

    // Nobody else can take slot 1, so no reserve is offered.
    expect(nextReserve(original.waiting, 1)).toBeUndefined();
  });

  // The last three players arrive later and can only use slot 0.
  it("orders new claims, respects hard availability and replays deterministically", () => {
    const input = entries.map((e, i) => ({
      ...e,
      available: i >= 17 ? [0] : all,
      receivedAt: i >= 17 ? c.priorityOpen + 20 - i : e.receivedAt,
    }));

    // Players who were already in a previous round.
    const prior = new Set(["p17", "p18", "p19"]);
    const run = () => allocate(c, input, prior, new Map(), []);
    const result = run();

    // The field is complete. The two latest claims take the first seats.
    expect(result.complete).toBe(true);
    expect(
      result.seats
        .slice(0, 2)
        .map((e) => e!.player)
        .sort(),
    ).toEqual(["p18", "p19"]);

    // p17 waits first. p14 is the reserve for slot 1.
    expect(result.waiting[0].player).toBe("p17");
    expect(nextReserve(result.waiting, 1)?.player).toBe("p14");

    // Replaying with reversed input must give the same result.
    input.reverse();
    expect(run()).toEqual(result);
  });

  // Duplicate entries are refused, and small fields still give safe previews.
  it("rejects duplicates and returns incomplete previews safely", () => {
    expect(() => draw([entries[0], entries[0]])).toThrow();

    // Try small fields. The draw is complete only from sixteen players.
    for (const count of [0, 1, 8, 15, 16, 20]) {
      const result = draw(entries.slice(0, count));
      expect(result.complete).toBe(count >= 16);
      // Everyone is either seated or waiting. A player left alone in a match cannot play, so waits.
      const seated = new Set(
        result.seats.filter(Boolean).map((e) => e!.player),
      );
      expect(seated.size + result.waiting.length).toBe(count);
      expect(seated.size % 2).toBe(0);
      if (count >= 16) expect(result.waiting).toHaveLength(count - 16);
    }
  });

  // Mixed ratings should lower the total cost without dropping anyone.
  it("decreases pairing cost without losing an entrant", () => {
    const result = allocate(
      c,
      entries,
      new Set(),
      new Map(entries.map((e, i) => [e.player, 1300 + (i % 2) * 400])),
      [],
    );
    expect(result.currentCost).toBeLessThan(result.originalCost);
    expect(result.waiting.map((e) => e.player)).toEqual([
      "p16",
      "p17",
      "p18",
      "p19",
    ]);
  });
});
