// Tests the pure rules for sharing dates between tournaments and for POPIA erasure.
import { describe, expect, it } from "vitest";
import { apply, blank, type State } from "../src/domain/competition";
import {
  erasureBlock,
  forget,
  formerPlayer,
  scrubbed,
} from "../src/domain/erasure";
import {
  blocker,
  sharesDates,
  tournamentId,
  tournamentIdPattern,
} from "../src/domain/tournaments";
import type { Action } from "../src/domain/desk";
import { defaultFormat } from "../src/domain/format";
import { termsVersion } from "../src/domain/terms";

// A tournament that keeps its dates to itself.
const slot = (monday: string) => ({ monday, allowOverlap: false });

describe("tournament dates", () => {
  it("treats the same week and the next week as sharing dates", () => {
    expect(sharesDates(slot("2027-01-11"), slot("2027-01-11"))).toBe(true);

    // Next week's priority registration opens before this week's finals end.
    expect(sharesDates(slot("2027-01-11"), slot("2027-01-18"))).toBe(true);
  });

  it("treats tournaments two weeks apart as separate", () => {
    expect(sharesDates(slot("2027-01-11"), slot("2027-01-25"))).toBe(false);
  });

  it("blocks a clash unless both tournaments allow sharing", () => {
    const taken = [{ id: "a", monday: "2027-01-11", allowOverlap: false }];
    const open = [{ id: "b", monday: "2027-01-11", allowOverlap: true }];

    expect(
      blocker({ monday: "2027-01-11", allowOverlap: true }, taken)?.id,
    ).toBe("a");
    expect(
      blocker({ monday: "2027-01-11", allowOverlap: false }, open)?.id,
    ).toBe("b");
    expect(
      blocker({ monday: "2027-01-11", allowOverlap: true }, open),
    ).toBeUndefined();
    expect(
      blocker({ monday: "2027-01-25", allowOverlap: false }, taken),
    ).toBeUndefined();
  });
});

// Creates a tournament as an organiser. The others are the tournaments already running, and the
// archive is the finished ones.
const create = (
  monday: string,
  allowOverlap: boolean,
  others: State[] = [],
  archives: State[] = [],
  key = "0a1b2c3d-0000-4000-8000-000000000000",
) =>
  apply(
    blank(),
    "boss",
    "organiser",
    { kind: "create", name: "Cup " + monday, monday, allowOverlap },
    undefined,
    key,
    archives,
    undefined,
    others,
  );

describe("editing a tournament", () => {
  const event = create("2027-01-11", false);
  const monday = "2027-02-12";
  const plan = { monday, format: { ...defaultFormat(monday), fee: 175 } };
  const edit = { kind: "edit", name: "Weekend Cup", plan } as const;
  it("keeps the identity, checks other dates and protects series fees and allocated funds", () => {
    const changed = apply(event, "owner", "organiser", edit);
    expect(changed).toMatchObject({
      id: event.id,
      monday,
      name: edit.name,
      format: { fee: 175 },
      planRevision: 1,
    });
    expect(() => apply(event, "staff", "staff", edit)).toThrow();
    expect(() => apply(event, "p", "player", edit)).toThrow();
    expect(() =>
      apply(
        event,
        "owner",
        "organiser",
        edit,
        undefined,
        "test",
        [],
        undefined,
        [create(monday, false)],
      ),
    ).toThrow(/clash/);
    expect(() =>
      apply({ ...event, series: "aaa111" }, "owner", "organiser", edit),
    ).toThrow(/series entry fee/);
    expect(() =>
      apply(
        { ...event, format: { ...event.format, carryIn: 15 } },
        "owner",
        "organiser",
        edit,
      ),
    ).toThrow(/fund allocations/);
    expect(() =>
      apply(event, "owner", "organiser", edit, Date.parse("2027-02-13")),
    ).toThrow(/registration dates/);
  });
  it("locks the plan with the first entry, then locks name and sponsors at play", () => {
    const entered = apply(event, "one", "player", {
      kind: "join",
      terms: termsVersion,
      name: "Sam",
      knockouts: true,
      slots: [0],
    });
    expect(() => apply(entered, "owner", "organiser", edit)).toThrow(
      /first entry/,
    );
    const rename = { kind: "edit", name: "New Cup", sponsors: [] } as const;
    const changed = apply(entered, "owner", "organiser", {
      ...rename,
      sponsors: [],
    });
    expect(changed.entries).toEqual(entered.entries);
    expect(changed.name).toBe("New Cup");
    for (const phase of [
      "Playing",
      "Complete",
      "Cancelled",
      "Reconciliation",
      "Abandoned",
    ] as const)
      expect(() =>
        apply({ ...entered, phase }, "owner", "organiser", {
          ...rename,
          sponsors: [],
        }),
      ).toThrow(/before play/);
  });
});

describe("creating a tournament", () => {
  it("makes the id from the Monday and the request id, so a retry makes the same one", () => {
    const first = create("2027-01-11", false);
    expect(first.id).toBe("2027-01-11-0a1b2c");
    expect(first.id).toMatch(tournamentIdPattern);
    expect(create("2027-01-11", false).id).toBe(first.id);
    expect(
      tournamentId("2027-01-11", "ffeedd99-0000-4000-8000-000000000000"),
    ).toBe("2027-01-11-ffeedd");
    expect(first).toMatchObject({
      name: "Cup 2027-01-11",
      allowOverlap: false,
      phase: "Registration",
      revision: 0,
    });
  });

  it("only lets an organiser create, on any weekday", () => {
    const make = (role: "staff" | "organiser", monday: string) =>
      apply(blank(), "x", role, {
        kind: "create",
        name: "Cup",
        monday,
        allowOverlap: false,
      });
    expect(() => make("staff", "2027-01-11")).toThrow();
    expect(make("organiser", "2027-01-12").monday).toBe("2027-01-12");
  });

  it("refuses a clash when either side keeps its dates to itself, naming the other tournament", () => {
    const running = (allowOverlap: boolean) => ({
      ...create("2027-01-11", allowOverlap),
      name: "Winter Cup",
    });

    // The new one refuses sharing.
    expect(() => create("2027-01-18", false, [running(true)])).toThrow(
      "Those dates clash with Winter Cup.",
    );

    // The running one refuses sharing.
    expect(() => create("2027-01-18", true, [running(false)])).toThrow(
      "Those dates clash with Winter Cup.",
    );

    // Both agree to share.
    expect(create("2027-01-18", true, [running(true)]).monday).toBe(
      "2027-01-18",
    );

    // Two weeks apart never clash, and a finished tournament never blocks.
    expect(create("2027-01-25", false, [running(false)]).phase).toBe(
      "Registration",
    );
    expect(
      create("2027-01-11", false, [
        { ...running(false), phase: "Complete" as const },
      ]).phase,
    ).toBe("Registration");
  });

  it("carries priority places and credits from the most recently finished tournament", () => {
    const finished = (monday: string, reserve: string, credit?: string) =>
      ({
        ...blank(),
        monday,
        phase: "Complete" as const,
        reserves: [reserve],
        entries: [
          {
            id: reserve,
            name: reserve,
            player: reserve,
            sample: false,
            receivedAt: 1,
            knockouts: true as const,
            available: [0],
          },
        ],
        ...(credit ? { credits: [{ player: credit, week: monday }] } : {}),
      }) as State;
    const older = finished("2026-12-07", "old-reserve");
    const newer = finished("2026-12-21", "new-reserve", "holder");

    // Order does not matter. The latest Monday wins.
    for (const archives of [
      [older, newer],
      [newer, older],
    ]) {
      const next = create("2027-01-11", false, [], archives);
      // Reserves and credit holders both keep priority.
      expect(next.prior).toEqual(["new-reserve", "holder"]);
      expect(next.credits).toEqual(newer.credits);
    }

    // With nothing finished there is nothing to carry.
    expect(create("2027-01-11", false).prior).toEqual([]);
    expect(create("2027-01-11", false).credits).toBeUndefined();
  });

  it("gives carried credits to only one new tournament, so a credit is never used twice", () => {
    const done = {
      ...blank(),
      id: "2026-12-21-aaaaaa",
      monday: "2026-12-21",
      phase: "Complete" as const,
      credits: [{ player: "holder", week: "2026-12-21" }],
    } as State;

    // The first new tournament takes the credit and records where it came from.
    const first = create("2027-01-11", false, [], [done]);
    expect(first.credits).toEqual(done.credits);
    expect(first.carriedFrom).toBe(done.id);

    // A second one made while the first is still running gets nothing.
    const second = create("2027-02-08", false, [first], [done]);
    expect(second.credits).toBeUndefined();
    expect(second.prior).toEqual([]);
    expect(second.carriedFrom).toBeUndefined();
  });

  it("checks the club-wide role change against every unfinished tournament", () => {
    const entered = (phase: State["phase"]) =>
      ({
        ...create("2027-01-11", false),
        phase,
        entries: [{ player: "pat", name: "Pat", sample: false }],
      }) as unknown as State;
    const change: Action = { kind: "role", target: "pat", role: "staff" };
    const run = (others: State[]) =>
      apply(
        blank(),
        "boss",
        "organiser",
        change,
        undefined,
        undefined,
        [],
        undefined,
        others,
      );

    // Pat is entered in a tournament that has not finished.
    expect(() => run([entered("Registration")])).toThrow(
      "A registered player must finish the tournament first.",
    );

    // Once it is over, the change goes ahead.
    expect(() => run([entered("Complete")])).not.toThrow();
    expect(() => run([])).not.toThrow();
  });
});

describe("erasure", () => {
  // A small state with two players, a match between them and some notes.
  const state = () => ({
    ...blank(),
    monday: "2027-01-11",
    phase: "Complete" as const,
    entries: [
      { player: "u1", name: "Al Smith", sample: false },
      { player: "u2", name: "Alice Jones", sample: false },
    ] as ReturnType<typeof blank>["entries"],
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
    activity: [
      "al smith joined",
      "Alice Jones paid R100",
      "Al Smith beat Alice Jones",
    ],
  });

  it("replaces the player's name everywhere and keeps their results", () => {
    const after = forget(state(), "u1");

    expect(after.entries[0]).toMatchObject({
      player: "u1",
      name: formerPlayer,
    });
    expect(after.fixtures[0]).toMatchObject({
      a: formerPlayer,
      b: "Alice Jones",
      x: 2,
      y: 1,
    });
    expect(after.activity).toEqual([
      formerPlayer + " joined",
      "Alice Jones paid R100",
      formerPlayer + " beat Alice Jones",
    ]);
    expect(JSON.stringify(after)).not.toMatch(/al smith/i);
  });

  it("leaves other players and untouched states alone", () => {
    const before = state();

    // "Al" is not a whole word inside "Alice", so Alice keeps her name.
    expect(JSON.stringify(forget(before, "u1"))).toContain("Alice Jones");
    expect(forget(before, "nobody")).toBe(before);
  });

  it("does not change the original state", () => {
    const before = state();
    forget(before, "u1");
    expect(before.entries[0].name).toBe("Al Smith");
  });

  it("replaces the name in name-keyed maps and the email wherever it appears", () => {
    const before = { ...state(), attendance: { "Al Smith": true } };
    expect(forget(before, "u1").attendance).toEqual({ [formerPlayer]: true });
    const swapped = scrubbed(
      { actor: "Al.Smith@Example.test", note: "al smith left" },
      { names: ["Al Smith"], email: "al.smith@example.test" },
    );
    expect(swapped.value).toEqual({
      actor: formerPlayer,
      note: formerPlayer + " left",
    });
    expect(swapped.changed).toBe(true);
  });

  it("gives a second removed player a different label, so names stay unique", () => {
    const first = forget(state(), "u1");
    const second = forget(first, "u2");
    expect(second.entries.map((e) => e.name)).toEqual([
      formerPlayer,
      formerPlayer + " 2",
    ]);
  });

  it("blocks removal while entered, owed money or holding a credit", () => {
    const ledger = (extra: object, phase = "Complete") => ({
      name: "Cup",
      phase,
      entries: [{ player: "u1" }],
      ...extra,
    });
    expect(erasureBlock("u1", [ledger({}, "Playing")], [])).toMatch(
      /still entered in Cup/,
    );
    expect(
      erasureBlock(
        "u1",
        [],
        [ledger({ payments: [{ player: "u1", state: "Refund due" }] })],
      ),
    ).toMatch(/payment still to settle/);
    expect(
      erasureBlock(
        "u1",
        [],
        [ledger({ payments: [{ player: "u1", state: "Choice due" }] })],
      ),
    ).toMatch(/payment still to settle/);
    expect(
      erasureBlock("u1", [], [ledger({ credits: [{ player: "u1" }] })]),
    ).toMatch(/unused entry credit/);
    expect(
      erasureBlock(
        "u1",
        [],
        [ledger({ payments: [{ player: "u1", state: "Received" }] })],
      ),
    ).toBeUndefined();
  });
});
