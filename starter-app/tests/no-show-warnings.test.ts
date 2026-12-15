// Checks when no-show warnings are created, and that corrections need a reason and an organiser.
import { describe, expect, it } from "vitest";
import { action } from "../src/domain/desk";
import { demoBoard } from "../src/app/demo";
import { apply, blank, project, type State } from "../src/domain/competition";
import {
  confirmedNoShows,
  correctWarningAction,
  noShowWarning,
  requireWarningCorrection,
  warningKey,
} from "../src/domain/noShowWarnings";
import { match } from "../src/app/model";

// Builds a playing week, with two chosen seats in one fixture.
function scenario(index: number, aSeat: number, bSeat: number): State {
  // Load the demo fixtures, each reset to scheduled.
  const fixtures = demoBoard.matches.map((fixture) =>
    match.parse({ ...fixture, status: "Scheduled", x: 0, y: 0 }),
  );

  // The two sides of the chosen fixture, and the seats they sit in.
  fixtures[index].seats = [aSeat, bSeat];
  const { a, b } = fixtures[index];

  // Sixteen fake players, each with a seat number.
  const seats = Array.from({ length: 16 }, (_, seat) => "player-" + seat);

  // One entry per side. Each can play on Friday.
  const entries = [aSeat, bSeat].map((seat, i) => ({
    id: "entry-" + seat,
    player: seats[seat],
    name: i === 0 ? a : b,
    sample: false,
    receivedAt: 0,
    available: [Math.floor(seat / 2)],
    knockouts: true as const,
  }));

  // The playing tournament that is returned.
  return {
    ...blank(),
    id: "2027-02-08-abc123",
    phase: "Playing",
    monday: "2027-02-08",
    current: index,
    entries,
    seats,
    fixtures,
  };
}

// Shortcut actions used by the tests below.
const approve = { kind: "approve" } as const;
const vacancy = { kind: "vacancy", reason: "Verified roll call" } as const;

// Tests for when no-show warnings are created.
describe("confirmed no-show warnings", () => {
  it("records one warning only on approval, even after qualifier attendance resets", () => {
    // Side b is marked absent. Approval should create one warning.
    const before = scenario(7, 14, 15);
    const fixture = before.fixtures[7];
    before.attendance = { [fixture.a]: true, [fixture.b]: false };
    fixture.status = "Provisional";
    fixture.outcome = "Walkover";
    fixture.advance = "a";

    // Before approval, there is no warning.
    expect(confirmedNoShows(before, before, approve)).toEqual([]);

    // Approval creates the warning, and the attendance then resets.
    const after = apply(before, "lead", "organiser", approve);
    expect(after.attendance).toEqual({});
    const warnings = confirmedNoShows(before, after, approve);
    expect(warnings).toEqual([
      {
        tournament: before.id,
        week: before.monday,
        fixture: "Q8",
        side: "b",
        player: "player-15",
        name: fixture.b,
        seat: 15,
      },
    ]);

    // The key combines the week, the fixture and the side.
    expect(warningKey(warnings[0])).toBe("2027-02-08-abc123_Q8_b");

    // Once approved, the warning is not made again.
    expect(confirmedNoShows(after, after, approve)).toEqual([]);
  });

  it("records both Friday absences in an approved vacancy and omits samples", () => {
    // Friday vacancy with both players absent.
    const before = scenario(8, 0, 7);
    const fixture = before.fixtures[8];
    fixture.hold = "Vacant";
    before.attendance = { [fixture.a]: false, [fixture.b]: false };
    const after = apply(before, "lead", "organiser", vacancy);
    expect(
      confirmedNoShows(before, after, vacancy).map(({ player }) => player),
    ).toEqual(["player-0", "player-7"]);

    // A sample entry does not create a warning.
    before.entries[1].sample = true;
    expect(
      confirmedNoShows(before, after, vacancy).map(({ player }) => player),
    ).toEqual(["player-0"]);
  });

  it("warns the verified absent semi-finalist and excludes the other empty place", () => {
    // Semi-final: side a is an empty place and side b is absent.
    const before = scenario(12, 0, 7);
    const fixture = before.fixtures[12];
    fixture.hold = "Bye review";
    fixture.empty = ["a"];
    fixture.a = "Vacant";
    before.attendance = { [fixture.b]: true };

    // Only the verified absent player gets a warning.
    const decision = { ...vacancy, absent: true } as const;
    expect(
      confirmedNoShows(
        before,
        apply(before, "lead", "organiser", decision),
        decision,
      ),
    ).toMatchObject([{ fixture: "SF1", side: "b", player: "player-7" }]);
  });

  it("requires an explicit verified absence for a real finalist", () => {
    // The final: a real finalist must be marked absent to get a warning.
    const before = scenario(14, 0, 7);
    before.fixtures[14].empty = ["a"];
    before.fixtures[14].a = "Vacant";

    // A final review with no winner.
    const review = {
      kind: "finalReview",
      reason: "Reviewed final",
      winner: null,
    } as const;

    // Mark player b as absent. Without that, the review is refused.
    const verified = action.parse({ ...review, absent: ["b"] });
    expect(() => apply(before, "lead", "organiser", review)).toThrow();
    expect(
      confirmedNoShows(
        before,
        apply(before, "lead", "organiser", verified),
        verified,
      ),
    ).toMatchObject([{ fixture: "Final", side: "b", player: "player-7" }]);

    // Marking the wrong player absent is refused.
    expect(() =>
      apply(before, "lead", "organiser", { ...review, absent: ["a"] }),
    ).toThrow();

    // The same player listed twice is refused by the schema.
    expect(action.safeParse({ ...review, absent: ["b", "b"] }).success).toBe(
      false,
    );

    // With both places empty, there is no warning.
    before.fixtures[14].empty = ["a", "b"];
    before.fixtures[14].b = "Vacant";
    expect(
      confirmedNoShows(
        before,
        apply(before, "lead", "organiser", review),
        review,
      ),
    ).toEqual([]);
  });

  it("does not warn a player whose verified arrival was corrected before approval", () => {
    // Both players paid, and neither was marked present.
    const before = scenario(0, 0, 1);
    const fixture = before.fixtures[0];
    before.paid = [fixture.a, fixture.b];
    before.attendance = { [fixture.a]: false, [fixture.b]: false };
    fixture.hold = "Vacant";
    const correction = {
      kind: "recheck",
      side: "a",
      reason: "Verified arrival",
    } as const;

    // A verified arrival for side a corrects it. That must clear the warning.
    const corrected = apply(before, "lead", "organiser", correction);
    expect(confirmedNoShows(before, corrected, correction)).toEqual([]);
    expect(
      confirmedNoShows(
        corrected,
        apply(corrected, "lead", "organiser", approve),
        approve,
      ),
    ).toMatchObject([{ side: "b" }]);
  });

  it("validates reasoned organiser corrections and keeps the warning out of desks", () => {
    const before = scenario(0, 0, 1);
    // A warning as it would be stored, with an operation id.
    const warning = noShowWarning.parse({
      tournament: "2026-12-07-abc123",
      week: "2026-12-07",
      fixture: "Q1",
      side: "b",
      player: "player-1",
      name: before.fixtures[0].b,
      seat: 1,
      operation: "43194a2d-964b-4e0f-a49f-4ab98cd8fe44",
    });
    const key = warningKey(warning);

    // A correction needs a reason.
    const correction = correctWarningAction.parse({
      kind: "correctWarning",
      warning: key,
      reason: "  Checked the sign-in sheet  ",
    });

    // The saved reason has its spaces trimmed. A blank reason is refused.
    expect(correction.reason).toBe("Checked the sign-in sheet");
    expect(
      correctWarningAction.safeParse({ ...correction, reason: "   " }).success,
    ).toBe(false);

    // Only an organiser can correct a warning, and not the one who raised it.
    expect(() => requireWarningCorrection("staff", warning, key)).toThrow();
    expect(() => requireWarningCorrection("player", warning, key)).toThrow();
    expect(() =>
      requireWarningCorrection(
        "organiser",
        { ...warning, correctedBy: warning.operation },
        key,
      ),
    ).toThrow();
    expect(() =>
      requireWarningCorrection("organiser", warning, key),
    ).not.toThrow();

    // Correcting a warning does not change the tournament state.
    expect(apply(before, "lead", "organiser", correction)).toEqual(before);

    // Warnings stay hidden from staff and players.
    expect(project(before, "staff", "staff-user")).not.toHaveProperty(
      "warnings",
    );
    expect(project(before, "player", warning.player)).not.toHaveProperty(
      "warnings",
    );
  });
});
