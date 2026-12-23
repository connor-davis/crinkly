// Checks the tournament format: ids, rounds, slots, fit warnings, knockout times and the prize split.
import { describe, expect, it } from "vitest";
import { calendar } from "../src/domain/calendar";
import {
  addDays,
  bestOf,
  bracketFor,
  checkFormat,
  defaultFormat,
  feedersOf,
  fits,
  format as schema,
  ids,
  knockoutTimes,
  layout,
  nextOf,
  prizes,
  race,
  roundOf,
  roundStart,
  slots,
  stages,
  type Format,
} from "../src/domain/format";

const monday = "2027-02-08";

// A time as "HH:MM" in South African time.
const clock = (ms: number) =>
  new Date(ms + 2 * 3600000).toISOString().slice(11, 16);

// A format for any number of places, laid out like today's week.
const sized = (places: number, extra: Partial<Format> = {}): Format => ({
  ...defaultFormat(monday),
  places,
  bracket: bracketFor(places),
  rounds: layout(monday, places),
  ...extra,
});

describe("organiser-assigned matches", () => {
  it("places the specified matches on each day and restarts table waves each day", () => {
    const f = defaultFormat(monday);
    f.balanced = true;
    f.split = [100];
    function assign(i: number, pairs: number[][]) {
      const r = f.rounds[i];
      const settings = pairs.map(([d, matches]) => ({
        date: addDays(monday, d),
        matches,
        start: "17:00",
        finish: "20:00",
        tables: 2,
        minutes: 45,
      }));
      const { matches, ...first } = settings[0];
      expect(matches).toBeGreaterThan(0);
      Object.assign(r, first, { days: settings.map((s) => s.date), settings });
    }
    assign(0, [
      [0, 5],
      [1, 3],
    ]);
    assign(1, [
      [2, 1],
      [3, 3],
    ]);
    const plan = checkFormat(f, monday);
    expect(slots(plan).map((s) => s.matches)).toEqual([2, 2, 1, 2, 1]);
    expect(
      knockoutTimes(plan)
        .slice(0, 4)
        .map((s) => [s.id, s.date, s.time]),
    ).toEqual([
      ["QF1", addDays(monday, 2), "17:00"],
      ["QF2", addDays(monday, 3), "17:00"],
      ["QF3", addDays(monday, 3), "17:00"],
      ["QF4", addDays(monday, 3), "17:45"],
    ]);
    assign(1, [
      [2, 1],
      [3, 2],
    ]);
    expect(() => checkFormat(f, monday)).toThrow(/Assign each match/);
    assign(1, [
      [2, 1],
      [5, 3],
    ]);
    expect(() => checkFormat(f, monday)).toThrow(/before/);
  });
});

describe("the default format", () => {
  it("is valid and has today's shape", () => {
    const f = schema.parse(defaultFormat(monday));
    expect(f.places).toBe(16);
    expect(f.fee).toBe(100);
    expect(f.split).toEqual([70, 30]);
    expect(f.rounds.map((r) => r.race)).toEqual([2, 3, 3, 4]);
    expect(fits(f, 16)).toEqual([]);
  });

  it("equals today's calendar times", () => {
    const c = calendar(monday);
    // Eight qualifiers: two a night at 17:00 and 18:30, Monday to Thursday.
    expect(
      c.slots.map((q) => new Date(q.at + 7200000).toISOString().slice(5, 16)),
    ).toEqual([
      "02-08T17:00",
      "02-08T18:30",
      "02-09T17:00",
      "02-09T18:30",
      "02-10T17:00",
      "02-10T18:30",
      "02-11T17:00",
      "02-11T18:30",
    ]);
    expect(c.slots.map((q) => q.arrival - q.at)).toEqual(
      Array(8).fill(1800000),
    );
    // Friday: the seven knockout kickoffs, and the end of the night.
    expect(c.knockouts.map((k) => clock(k.at))).toEqual([
      "17:30",
      "18:10",
      "18:50",
      "19:30",
      "20:10",
      "20:55",
      "21:40",
    ]);
    expect(clock(c.playEnd)).toBe("22:40");
    expect(clock(c.venueClose)).toBe("23:00");
    // The roll call before the first knockout is at its 17:30 start.
    expect(c.knockouts[0].arrival).toBe(
      Date.parse("2027-02-12T17:30:00+02:00"),
    );
    // The registration windows are relative to the Monday and do not change.
    expect(c.priorityOpen).toBe(Date.parse("2027-02-01T12:00:00+02:00"));
    expect(c.close).toBe(Date.parse("2027-02-04T20:00:00+02:00"));
  });
});

describe("ids and the bracket", () => {
  it("keeps today's ids and order for sixteen places", () => {
    const f = defaultFormat(monday);
    expect(ids(f)).toEqual([
      ..."12345678".split("").map((n) => "Q" + n),
      "QF1",
      "QF2",
      "QF3",
      "QF4",
      "SF1",
      "SF2",
      "Final",
    ]);
    expect(stages(f).map((s) => s.ids)).toEqual([
      ["Q1", "Q4", "Q5", "Q8", "Q3", "Q2", "Q7", "Q6"],
      ["QF1", "QF2", "QF3", "QF4"],
      ["SF1", "SF2"],
      ["Final"],
    ]);
    expect(feedersOf(f, "QF3")).toEqual(["Q3", "Q2"]);
    expect(nextOf(f, "Q6")).toEqual({ id: "QF4", side: "b" });
    expect(nextOf(f, "Final")).toBeUndefined();
    expect(roundOf(f, 7)).toBe(0);
    expect(roundOf(f, 8)).toBe(1);
    expect(roundOf(f, 14)).toBe(3);
    expect(roundStart(f, 2)).toBe(12);
    expect(race(f, "Q3")).toBe(2);
    expect(race(f, "SF2")).toBe(3);
    expect(bestOf(f, "Final")).toBe(7);
  });

  it("has bracket - 1 matches and round names by size", () => {
    expect(bracketFor(4)).toBe(4);
    expect(bracketFor(5)).toBe(8);
    expect(bracketFor(17)).toBe(32);
    expect(bracketFor(64)).toBe(64);
    const f = sized(64);
    expect(ids(f)).toHaveLength(63);
    expect(f.rounds.map((r) => r.name)).toEqual([
      "Qualifiers",
      "Last 32",
      "Last 16",
      "Quarter-finals",
      "Semi-finals",
      "Final",
    ]);
    expect(ids(f).slice(32, 34)).toEqual(["L32-1", "L32-2"]);
    expect(ids(f)).toContain("L16-8");
    expect(new Set(ids(f)).size).toBe(63);
  });

  it("feeds every match exactly once", () => {
    for (const places of [4, 8, 12, 16, 32, 64]) {
      const f = sized(places);
      const all = ids(f);
      const fed = all
        .slice(0, -1)
        .map((id) => nextOf(f, id)!)
        .map((n) => n.id + n.side);
      expect(new Set(fed).size).toBe(all.length - 1);
    }
  });
});

describe("slots", () => {
  it("steps each day by the match length while the match still ends in time", () => {
    const f = defaultFormat(monday);
    expect(slots(f).map((s) => s.date + " " + s.time)).toEqual(
      [0, 1, 2, 3].flatMap((n) => [
        addDays(monday, n) + " 17:00",
        addDays(monday, n) + " 18:30",
      ]),
    );
  });

  it("works for a custom plan: Wed and Thu, two tables, 60 minutes", () => {
    const f = sized(16);
    f.rounds[0] = {
      ...f.rounds[0],
      date: addDays(monday, 2),
      days: [addDays(monday, 2), addDays(monday, 3)],
      start: "18:00",
      finish: "21:00",
      minutes: 60,
      tables: 2,
    };
    f.rounds[1] = { ...f.rounds[1], date: addDays(monday, 5) };
    f.rounds[2] = { ...f.rounds[2], date: addDays(monday, 5) };
    f.rounds[3] = { ...f.rounds[3], date: addDays(monday, 5) };
    const list = slots(f);
    expect(list).toHaveLength(6);
    // Two tables hold sixteen players in four slots, so three are spare.
    expect(fits(f, 16)).toEqual([]);
    const times = knockoutTimes(f);
    expect(times[0].date).toBe(addDays(monday, 5));
    expect(checkFormat(f, monday).rounds[0].tables).toBe(2);
    // The calendar follows the plan: arrival is half an hour after kickoff.
    const c = calendar(monday, f);
    expect(c.slots).toHaveLength(6);
    expect(c.slots[0].groupStart).toBe(c.slots[0].at);
    expect(c.slots[3].groupStart).toBe(c.slots[3].at - 3600000 * 0);
    expect(clock(c.slots[1].at)).toBe("19:00");
    expect(c.venueClose).toBe(
      Date.parse(addDays(monday, 5) + "T23:00:00+02:00"),
    );
  });

  it("runs knockout matches in waves of one per table", () => {
    const f = sized(16);
    f.rounds[1] = { ...f.rounds[1], tables: 2, minutes: 30, finish: "18:30" };
    const qf = knockoutTimes(f).filter((k) => k.round === 1);
    expect(qf.map((k) => k.time)).toEqual(["17:30", "17:30", "18:00", "18:00"]);
    expect(qf.every((k) => !k.late)).toBe(true);
  });
});

describe("fit warnings", () => {
  it("warn when the qualifiers do not fit the days", () => {
    const f = sized(32);
    expect(fits(f, 32)[0]).toMatch(
      /need 16 matches but the days only have room for 8/,
    );
  });

  it("count byes as free", () => {
    // Twelve places in a sixteen bracket play only four real qualifiers.
    expect(realNeed(12)).toBe(4);
    expect(fits(sized(12), 12)).toEqual([]);
  });

  it("warn when a knockout round runs past its finish", () => {
    const f = sized(16);
    f.rounds[1] = { ...f.rounds[1], minutes: 60 };
    expect(fits(f, 16).join(" ")).toMatch(
      /Quarter-finals would run until 21:30 but must finish by 20:10/,
    );
  });

  it("accepts a weekend start, nonconsecutive dates across months and separate entry windows", () => {
    const start = "2027-02-13";
    const f = defaultFormat(start);
    f.registration = {
      priorityOpen: "2027-01-02",
      priorityClose: "2027-01-02",
      publicOpen: "2027-01-06",
      close: "2027-02-11",
    };
    f.rounds[0].days = [start, "2027-02-20", "2027-02-27", "2027-03-06"];
    for (const r of f.rounds.slice(1)) r.date = "2027-03-13";
    const c = calendar(start, checkFormat(f, start));
    expect(c.priorityOpen).toBe(Date.parse("2027-01-02T12:00+02:00"));
    expect(c.priorityClose).toBe(Date.parse("2027-01-02T20:00+02:00"));
    expect(c.publicOpen).toBe(Date.parse("2027-01-06T12:00+02:00"));
    expect(c.close).toBe(Date.parse("2027-02-11T20:00+02:00"));
    expect(c.release).toBe(Date.parse("2027-02-12T12:00+02:00"));
    expect(c.lock).toBe(Date.parse("2027-02-12T20:00+02:00"));
    for (const patch of [
      { priorityClose: "2027-01-01" },
      { publicOpen: "2027-01-02" },
      { close: "2027-01-05" },
      { close: "2027-02-12" },
    ])
      expect(() =>
        checkFormat(
          { ...f, registration: { ...f.registration, ...patch } },
          start,
        ),
      ).toThrow(/registration/i);
  });

  it("refuse a bad format with the reason", () => {
    const f = sized(16);
    expect(() => checkFormat({ ...f, bracket: 8 }, monday)).toThrow();
    expect(() => checkFormat({ ...f, split: [60, 30] }, monday)).toThrow();
    expect(() => checkFormat({ ...f, fee: 5000 }, monday)).toThrow();
    expect(() =>
      checkFormat(
        { ...f, rounds: f.rounds.map((r) => ({ ...r, date: "2027-03-30" })) },
        monday,
      ),
    ).toThrow();
    const crowded = sized(32);
    expect(() => checkFormat(crowded, monday)).toThrow();
  });
});

describe("prizes", () => {
  it("never asks for a top-up across fees, cuts and shared places", () => {
    for (const fee of [0, 1, 75, 100, 150, 2000])
      for (const parts of [
        [70, 30],
        [40, 25, 15, 10, 10],
        [0, 0, 50, 50],
      ])
        for (let pool = 0; pool <= 4200; pool += 37) {
          const { champion, runnerUp, semi, quarter, carry } = prizes(
            pool,
            parts,
            fee,
          );
          expect(
            [champion, runnerUp, semi, quarter].every(
              (n) => n >= 0 && n % (fee || 1) === 0,
            ),
          ).toBe(true);
          expect(carry).toBeGreaterThanOrEqual(0);
          expect(champion + runnerUp + 2 * semi + 4 * quarter + carry).toBe(
            pool,
          );
        }
  });
  it("splits a two place pool and uses whole entry fees", () => {
    expect(prizes(1600, [70, 30])).toEqual({
      champion: 1100,
      runnerUp: 500,
      semi: 0,
      quarter: 0,
      carry: 0,
    });
  });

  it("shares third and fourth, and fifth, using an R50 fee", () => {
    // 5 places: 40, 25, 15, 10, 10 of R2 000.
    const p = prizes(2000, [40, 25, 15, 10, 10], 50);
    expect(p.runnerUp).toBe(500);
    // Third and fourth share 25%: R250 each.
    expect(p.semi).toBe(250);
    // The four quarter-final losers share 10%: R50 each.
    expect(p.quarter).toBe(50);
    expect(p.champion + p.runnerUp + 2 * p.semi + 4 * p.quarter).toBe(2000);
    expect(p.champion).toBe(800);
  });

  it("keeps leftover cash in the prize fund", () => {
    const p = prizes(1005, [50, 20, 15, 10, 5]);
    expect(p.runnerUp).toBe(200);
    expect(p.semi).toBe(100);
    expect(p.quarter).toBe(0);
    expect(p.champion).toBe(500);
    expect(p.carry).toBe(105);
    expect(prizes(0, [100])).toEqual({
      champion: 0,
      runnerUp: 0,
      semi: 0,
      quarter: 0,
      carry: 0,
    });
    expect(() => prizes(-1, [100])).toThrow();
  });
});

// How many real qualifier matches a number of places plays.
function realNeed(places: number) {
  const f = sized(places);
  return f.bracket / 2 - (f.bracket - places);
}
