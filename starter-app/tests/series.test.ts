// Checks sponsor limits, shared series places and retry-safe weekly rollover.
import { describe, expect, it } from "vitest";
import { blank, type State } from "../src/domain/competition";
import { action, eventPrizes } from "../src/domain/desk";
import { format, defaultFormat } from "../src/domain/format";
import {
  logoLimit,
  sponsors,
  prizePool,
  type Sponsor,
} from "../src/domain/sponsors";
import {
  standings,
  refreshSeries,
  settleSeries,
  seriesId,
  seriesBoard,
  seriesPrizeTable,
  type Series,
} from "../src/domain/series";
import { seriesNotices } from "../src/domain/notices";
import { personalRecords } from "../src/domain/statements";
import { night, decide } from "./helpers/matchNight";
import type { Match } from "../src/app/model";

export const offer: Sponsor = {
  name: "Local Shop",
  cash: 200,
  multiplier: 2,
  items: [{ what: "Meal voucher", count: 2, value: 50, place: 1 }],
};
const series = (): Series => ({
  id: "abcdef",
  name: "Winter Cup",
  tournaments: ["one", "two"],
  split: [70, 30],
  phase: "Open",
  pot: 0,
  standings: [],
  players: [],
});
const match = (change: Partial<Match> = {}): Match => ({
  id: "Q1",
  day: "Monday",
  time: "17:00",
  a: "Alice",
  b: "Bob",
  seats: [0, 1],
  x: 2,
  y: 1,
  status: "Approved",
  ...change,
});
const event = (
  id: string,
  fixtures: Match[],
  phase: State["phase"] = "Complete",
): State => ({
  ...blank(),
  id,
  monday: id === "one" ? "2027-02-08" : "2027-02-15",
  series: "abcdef",
  phase,
  pot: 100,
  seats: ["alice", "bob", "carol"],
  fixtures,
});

describe("sponsors", () => {
  it("keeps one fee throughout the series and protects carry-over from multipliers", () => {
    const one = event("one", [match()]);
    const two = event("two", [match()]);
    two.format.fee = 150;
    expect(() => refreshSeries(series(), [one, two])).toThrow(
      /first week's entry fee/,
    );
    expect(prizePool(1000, [offer], 40)).toBe(2240);
    expect(eventPrizes(1000, [70, 30], undefined, [offer], 100, 40).carry).toBe(
      40,
    );
  });
  it("multiplies the retained fees before adding sponsor cash and splits the full pool", () => {
    expect(
      prizePool(1000, [offer, { ...offer, multiplier: 1, cash: 100 }]),
    ).toBe(2300);
    expect(eventPrizes(1000, [70, 30], undefined, [offer])).toEqual({
      champion: 1500,
      runnerUp: 700,
      semi: 0,
      quarter: 0,
      carry: 0,
    });
  });
  it("allows one multiplier, refuses two and checks the format and action", () => {
    expect(sponsors.safeParse([offer, offer]).success).toBe(false);
    expect(
      sponsors.safeParse([offer, { ...offer, multiplier: 1 }]).success,
    ).toBe(true);
    expect(
      format.safeParse({
        ...defaultFormat("2027-02-08"),
        sponsors: [offer, offer],
      }).success,
    ).toBe(false);
    expect(
      action.safeParse({ kind: "sponsors", sponsors: [offer, offer] }).success,
    ).toBe(false);
  });
  it("bounds the encoded logo and refuses other MIME types and remote URLs", () => {
    const prefix = "data:image/webp;base64,";
    expect(
      sponsors.safeParse([
        { ...offer, logo: prefix + "A".repeat(logoLimit - prefix.length) },
      ]).success,
    ).toBe(true);
    expect(
      sponsors.safeParse([
        { ...offer, logo: prefix + "A".repeat(logoLimit - prefix.length + 1) },
      ]).success,
    ).toBe(false);
    for (const logo of [
      "data:image/svg+xml;base64,AAAA",
      "https://example.test/logo.png",
    ])
      expect(sponsors.safeParse([{ ...offer, logo }]).success).toBe(false);
  });
  it("bounds names, items, counts and whole-rand amounts", () => {
    for (const value of [
      { ...offer, cash: 1.5 },
      { ...offer, items: [{ what: "Cue", count: 100, place: 1 }] },
      { ...offer, items: Array(11).fill(offer.items[0]) },
    ])
      expect(sponsors.safeParse([value]).success).toBe(false);
    expect(
      sponsors.safeParse(Array(7).fill({ ...offer, multiplier: 1 })).success,
    ).toBe(false);
  });
  it("allows organiser sponsor edits before Playing and refuses them after lock", () => {
    const playing = night();
    const before = { ...playing, phase: "Confirmation" as const };
    expect(
      decide(before, { kind: "sponsors", sponsors: [offer] }).format.sponsors,
    ).toEqual([offer]);
    expect(() =>
      decide(playing, { kind: "sponsors", sponsors: [offer] }),
    ).toThrow(/before play/);
    expect(() =>
      decide(
        before,
        { kind: "sponsors", sponsors: [offer] },
        undefined,
        "p0",
        "player",
      ),
    ).toThrow();
  });
});

describe("series", () => {
  it("uses deterministic six-hex ids", () =>
    expect(seriesId("aabbcc00-0000-4000-8000-000000000001")).toBe("aabbcc"));
  it("ranks by wins then frame difference and ignores vacancies and pending matches", () => {
    const rows = standings([
      event("one", [
        match(),
        match({ id: "Q2", a: "Carol", seats: [2, 1], x: 2, y: 0 }),
        match({ status: "Scheduled" }),
        match({ outcome: "Vacancy", x: 0, y: 0 }),
      ]),
    ]);
    expect(rows.map((r) => [r.name, r.wins, r.frames, r.lost])).toEqual([
      ["Carol", 1, 2, 0],
      ["Alice", 1, 2, 1],
      ["Bob", 0, 1, 4],
    ]);
  });
  it("counts byes and walkovers as wins with no frames", () => {
    const rows = standings([
      event("one", [
        match({
          outcome: "Bye",
          advance: "a",
          empty: ["b"],
          seats: [0, -1],
          x: 0,
          y: 0,
        }),
        match({ outcome: "Walkover", advance: "b", x: 0, y: 0 }),
      ]),
    ]);
    expect(rows.map((r) => [r.name, r.wins, r.frames, r.lost])).toEqual([
      ["Alice", 1, 0, 0],
      ["Bob", 1, 0, 0],
    ]);
  });
  it("adds two final sponsored pools once and does not roll an unfinished or abandoned week over", () => {
    const one = {
      ...event("one", [match()]),
      format: { ...defaultFormat("2027-02-08"), sponsors: [offer] },
    };
    const two = event("two", [match()]);
    const next = refreshSeries(series(), [two, one]);
    expect(next.pot).toBe(500);
    expect(settleSeries(series(), [two, one]).settlements?.[0].items).toEqual([
      "Meal voucher × 2",
    ]);
    expect(refreshSeries(next, [two, one])).toEqual(next);
    expect(
      refreshSeries(series(), [one, { ...two, phase: "Playing" }]).pot,
    ).toBe(400);
    expect(
      refreshSeries(series(), [one, { ...two, phase: "Abandoned" }]).pot,
    ).toBe(400);
  });
  it("refuses settlement while one week is open and after settlement", () => {
    const events = [
      event("one", [match()]),
      event("two", [match()], "Playing"),
    ];
    expect(() => settleSeries(series(), events)).toThrow(
      /Finish every tournament/,
    );
    events[1].phase = "Complete";
    expect(() => settleSeries(settleSeries(series(), events), events)).toThrow(
      /already settled/,
    );
  });
  it("shares tied places equally in entry fee units", () => {
    const events = [
      event("one", [match({ x: 2, y: 0 })]),
      event("two", [match({ x: 0, y: 2 })]),
    ];
    expect(seriesPrizeTable(1000, [40, 30, 15, 10, 5], 50)).toEqual([
      400, 300, 150, 100, 50,
    ]);
    const next = settleSeries(series(), events);
    expect(next.places?.map((r) => [r.place, r.amount])).toEqual([
      [1, 100],
      [1, 100],
    ]);
    expect(next.settlements?.map((r) => r.state)).toEqual([
      "Manual payment due",
      "Manual payment due",
    ]);
    expect(seriesNotices(next)).toHaveLength(2);
    expect(seriesNotices(next)[0].link).toBe("/app/series/abcdef");
    expect(seriesBoard(next)).not.toHaveProperty("players");
    expect(seriesBoard(next)).not.toHaveProperty("settlements");
  });
  it("keeps tied firsts equal and carries over the unpayable balance", () => {
    const events = [
      { ...event("one", [match()]), pot: 101 },
      { ...event("two", [match({ x: 1, y: 2 })]), pot: 108 },
    ];
    const settled = settleSeries(series(), events);
    expect(settled.places?.map((p) => [p.place, p.amount])).toEqual([
      [1, 100],
      [1, 100],
    ]);
    expect(settled.settlements?.reduce((n, p) => n + p.amount, 0)).toBe(200);
    expect(settled.carry).toBe(9);
  });
  it("does not issue a weekly award in a series", () => {
    const s = event("one", [match({ id: "Final" })]);
    s.entries = [
      {
        player: "alice",
        name: "Alice",
        sample: false,
        id: "entry",
        receivedAt: 0,
        knockouts: true,
        available: [0],
      },
    ];
    expect(personalRecords(s).size).toBe(0);
  });
});
