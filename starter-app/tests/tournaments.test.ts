// Tests the pure rules for sharing dates between tournaments and for POPIA erasure.
import { describe, expect, it } from "vitest";
import { blank } from "../src/domain/competition";
import { forget, formerPlayer } from "../src/domain/erasure";
import { blocker, sharesDates } from "../src/domain/tournaments";

describe("tournament dates", () => {
  it("treats the same week and the next week as sharing dates", () => {
    expect(sharesDates("2027-01-11", "2027-01-11")).toBe(true);

    // Next week's priority registration opens before this week's finals end.
    expect(sharesDates("2027-01-11", "2027-01-18")).toBe(true);
  });

  it("treats tournaments two weeks apart as separate", () => {
    expect(sharesDates("2027-01-11", "2027-01-25")).toBe(false);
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
});
