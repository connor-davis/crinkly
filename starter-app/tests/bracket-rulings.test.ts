// Checks the organiser's bracket rulings: vacancies, byes, finals, abandoned events and credits.
import { describe, expect, it } from "vitest";
import { apply, blank, project, verify } from "../src/domain/competition";
import { calendar } from "../src/domain/calendar";
import { personalRecords } from "../src/domain/statements";
import { rebuild, topTen } from "../src/domain/standings";
import { deskView, eventPrizes, type Action } from "../src/domain/desk";
import type { Role } from "../src/app/demo";
import { termsVersion } from "../src/domain/terms";

// The sixteen fake players, named Player A to Player P.
const people = Array.from(
  { length: 16 },
  (_, i) => "Player " + String.fromCharCode(65 + i),
);
// The reason typed for each organiser ruling.
const reason = "Verified with the assigned official";
// The two sides of a match: a and b.
const sides = ["a", "b"] as const;
// The first tournament week.
const firstWeek = "2027-02-08";
// The second tournament week.
const secondWeek = "2027-02-22";
// The third tournament week.
const thirdWeek = "2027-03-08";
// A vacancy ruling with the standard reason.
const vacancy = { kind: "vacancy", reason } as const;

// Helper: a small wrapper around the tournament state. It applies each action and checks the result.
function run(state = blank()) {
  let s = state;

  // Apply one action as the given user and role, then check the result.
  const act = (
    a: Action,
    uid = "organiser",
    role: Role = "organiser",
    at?: number,
  ) => {
    // A new tournament starts from nothing. The state held is the latest finished one.
    const created = a.kind === "create";
    const after = apply(
      created ? blank() : s,
      uid,
      role,
      a,
      at,
      undefined,
      created && s.monday ? [s] : [],
    );
    verify(after);
    s = { ...after, revision: created ? 1 : s.revision + 1 };
  };
  return {
    get state() {
      return s;
    },
    get match() {
      return s.fixtures[s.current];
    },
    act,
    // Start a week, join everyone, draw, release, confirm and lock.
    playing(monday: string) {
      act({
        kind: "create",
        name: "Test Cup",
        monday,
        allowOverlap: false,
      });
      for (const [i, name] of people.entries())
        act(
          {
            kind: "join",
            name,
            slots: [Math.floor(i / 2)],
            knockouts: true,
            terms: termsVersion,
          },
          name,
          "player",
        );
      act({ kind: "draw" });
      act({ kind: "release" });
      for (const name of people) act({ kind: "confirm" }, name, "player");
      act({ kind: "lock" });
    },
    // Staff record whether one side arrived.
    arrive(side: "a" | "b", present: boolean) {
      act({ kind: "check", side, present }, "staff", "staff");
    },
    // Staff play the given number of frames, then the organiser approves.
    play(frames: number) {
      act({ kind: "break" }, "staff", "staff");
      for (let i = 0; i < frames; i++)
        act(
          { kind: "frame", side: "a", margin: 3, reason: null },
          "staff",
          "staff",
        );
      act({ kind: "approve" });
    },
  };
}

// Helper: play the eight qualifier matches. Some matches have both players absent.
function qualifiers(event: ReturnType<typeof run>) {
  for (let i = 0; i < 8; i++) {
    // Matches 0, 3 and 4 have both players absent.
    const absent = [0, 3, 4].includes(i);
    for (const side of sides) {
      // Each side pays, then arrives.
      event.act({
        kind: "prepay",
        seat: i * 2 + Number(side === "b"),
        reference: "REF-" + i + side,
      });
      event.arrive(side, !absent);
    }

    // Absent matches become vacancies. The others are played.
    if (absent) event.act(vacancy);
    else event.play(2);
  }
}

// Helper: play the qualifiers, then move the bracket on until one finalist is left.
function reachOneFinalist(event: ReturnType<typeof run>) {
  // Play the qualifiers first.
  qualifiers(event);
  expect(event.match).toMatchObject({
    id: "QF1",
    empty: ["a", "b"],
    hold: "Decision required",
  });

  // Staff cannot make a vacancy ruling. The organiser can.
  expect(() => event.act(vacancy, "staff", "staff")).toThrow();

  // The organiser rules the first match vacant. The bracket moves on to QF2.
  event.act(vacancy);
  expect(event.match).toMatchObject({
    id: "QF2",
    hold: "Bye review",
    empty: ["a"],
  });

  // A second vacancy on the same match is refused.
  expect(() => event.act(vacancy)).toThrow();

  // Side b is reported absent, so a decision is needed. Then the organiser rechecks it.
  event.arrive("b", false);
  expect(event.match.hold).toBe("Decision required");
  event.act({ kind: "recheck", side: "b", reason });
  expect(event.match.hold).toBe("Bye review");

  // The recheck preserves the approved bye path. Replay the genuine absence
  // separately in the branch that flows into a second empty feeder.
  // A copy of the event, used to test the bye ruling on its own.
  const branch = run(structuredClone(event.state));
  branch.act({ kind: "bye", reason });
  expect(branch.state.fixtures.find((m) => m.id === "QF2")).toMatchObject({
    outcome: "Bye",
    x: 0,
    y: 0,
    advance: "b",
  });

  // The genuine absence is recorded on the main event.
  event.act({ ...vacancy, absent: true });

  // Two semi-finals are played with everyone present.
  for (let i = 0; i < 2; i++) {
    for (const side of sides) event.arrive(side, true);
    event.play(3);
  }

  // SF1 has both places empty. The organiser rules it vacant, then plays on.
  expect(event.match).toMatchObject({ id: "SF1", empty: ["a", "b"] });
  event.act(vacancy);
  event.play(3);

  // The final has one empty place and waits for a decision.
  expect(event.match).toMatchObject({
    id: "Final",
    empty: ["a"],
    hold: "Decision required",
  });
}

// Tests for the organiser's bracket rulings.
describe("organiser bracket rulings", () => {
  it("passes confirmed vacancies through multiple rounds and awards a solo finalist the full pot", () => {
    const event = run();
    event.playing(firstWeek);
    reachOneFinalist(event);

    // The finalist is side b of the final.
    const finalist = event.match.b;

    // A copy of the report before the final ruling, to compare later.
    const played = rebuild([event.state]).report;

    // A final ruling: side b wins. Staff and bad combinations are refused first.
    const decision = { kind: "finalReview", winner: "b", reason } as const;
    expect(() => event.act(decision, "staff", "staff")).toThrow();
    expect(() =>
      event.act({ ...decision, winner: "a", absent: ["b"] }),
    ).toThrow();
    expect(() => event.act({ ...decision, absent: ["a"] })).toThrow();

    // The ruling is refused one millisecond before the Friday slot, and accepted at it.
    const start = calendar(firstWeek).knockouts[6].at;
    expect(() =>
      event.act(decision, "organiser", "organiser", start - 1),
    ).toThrow();
    event.act(decision, "organiser", "organiser", start);

    // The final becomes a walkover, and side b advances.
    expect(event.match).toMatchObject({
      outcome: "Walkover",
      advance: "b",
      x: 0,
      y: 0,
    });

    // The six players who never arrived for their qualifiers gave no notice, so their R600 went to the bar.
    expect(event.state.bar).toBe(600);
    expect(event.state.pot).toBe(1000);

    // A walkover final still pays the split of what is left: the winner 700, and the absent runner-up 300.
    expect(
      eventPrizes(event.state.pot, event.state.format.split, event.match),
    ).toEqual({
      champion: 700,
      runnerUp: 300,
      semi: 0,
      quarter: 0,
      carry: 0,
    });

    // The report is the same as before the final ruling.
    expect(rebuild([event.state]).report).toEqual(played);

    // Nobody is in the top ten until the event finishes.
    expect(topTen([event.state])).toEqual([]);
    event.act({ kind: "finish" });

    // Only the champion has an award. The empty runner-up place goes to the champion.
    expect(
      [...personalRecords(event.state).values()].flatMap((row) =>
        row.award ? [row.award] : [],
      ),
    ).toEqual([{ place: "Champion", amount: 1000 }]);

    // The finalist is ranked first with one title.
    expect(topTen([event.state])).toEqual([
      { rank: 1, name: finalist, titles: 1 },
    ]);
  });

  it("abandons with no title and reconciles each payer once, preserving an unused credit across events", () => {
    const event = run();
    event.playing(firstWeek);
    reachOneFinalist(event);

    // Side b of the final is a late no-show.
    const lateNoShow = event.match.b;

    // The report before the ruling, to compare later.
    const before = rebuild([event.state]).report;

    // A final with no winner and no absence is refused. Then one with an absence is accepted.
    expect(() =>
      event.act({ kind: "finalReview", winner: null, reason }),
    ).toThrow();

    // The organiser rules the final abandoned, with side b absent.
    event.act({ kind: "finalReview", winner: null, absent: ["b"], reason });
    expect(event.match).toMatchObject({
      status: "Approved",
      outcome: "Vacancy",
      x: 0,
      y: 0,
    });
    expect(event.state.pot).toBe(0);
    expect(event.state.bar).toBe(600);

    // Nobody wins a title in an abandoned event.
    expect(
      eventPrizes(event.state.pot, event.state.format.split, event.match),
    ).toEqual({
      champion: 0,
      runnerUp: 0,
      semi: 0,
      quarter: 0,
      carry: 0,
    });

    // The report is unchanged by the ruling.
    expect(rebuild([event.state]).report).toEqual(before);

    // Every entry has a payment row, and each payer settles once.
    // The six who skipped their qualifier gave no notice, so the bar kept their fees.
    const rows = event.state.payments!;
    expect(rows).toHaveLength(16);
    expect(rows.filter((p) => p.state === "Kept by bar")).toHaveLength(6);

    // No award is given.
    expect(
      [...personalRecords(event.state).values()].some((row) => row.award),
    ).toBe(false);

    // The no-show player is due a refund. Two payers are marked as no-shows.
    expect(personalRecords(event.state).get(lateNoShow)?.fee?.state).toBe(
      "Refund due",
    );
    expect(rows.find((p) => p.player === lateNoShow)).toMatchObject({
      state: "Refund due",
      settlement: "No show",
    });
    expect(rows.filter((p) => p.settlement === "No show")).toHaveLength(2);

    // The no-show player cannot choose a settlement.
    expect(() =>
      event.act(
        { kind: "settlementChoice", choice: "Credit" },
        lateNoShow,
        "player",
      ),
    ).toThrow();

    // A player who attended chooses how to settle.
    const attendee = rows.find((p) => p.state === "Choice due")!;
    expect(
      deskView.parse(project(event.state, "player", attendee.player))
        .mySettlement,
    ).toBe("Choose");
    expect(project(event.state, "player", attendee.player)).not.toHaveProperty(
      "ledger",
    );
    expect(project(event.state, "staff", "staff")).not.toHaveProperty(
      "creditBalances",
    );
    // The event cannot finish or start a new week until everyone is settled.
    expect(() => event.act({ kind: "finish" })).toThrow();
    expect(() =>
      event.act({
        kind: "create",
        name: "Next Cup",
        monday: secondWeek,
        allowOverlap: false,
      }),
    ).toThrow();

    // The attendee takes the credit, and then cannot take a refund instead.
    event.act(
      { kind: "settlementChoice", choice: "Credit" },
      attendee.player,
      "player",
    );
    expect(() =>
      event.act(
        { kind: "settlementChoice", choice: "Refund" },
        attendee.player,
        "player",
      ),
    ).toThrow();

    // The attendee now has a credit.
    expect(project(event.state, "player", attendee.player)).toMatchObject({
      myCredit: true,
      mySettlement: "Credit",
    });

    // The organiser records refunds for the remaining choices.
    for (const payment of event.state.payments!.filter(
      (p) => p.state === "Choice due",
    ))
      event.act({
        kind: "recordSettlement",
        choice: "Refund",
        reference: payment.reference,
        reason,
      });

    // Each refund is paid once.
    for (const payment of event.state.payments!.filter(
      (p) => p.state === "Refund due",
    ))
      event.act({ kind: "refund", reference: payment.reference });

    // A refund cannot be paid twice.
    expect(() =>
      event.act({
        kind: "refund",
        reference: rows.find((p) => p.state === "Refund due")!.reference,
      }),
    ).toThrow();

    // The event finishes as abandoned.
    event.act({ kind: "finish" });
    expect(event.state.phase).toBe("Abandoned");
    expect(personalRecords(event.state).get(attendee.player)?.fee?.state).toBe(
      "Credited",
    );
    expect(personalRecords(event.state).get(lateNoShow)?.fee?.state).toBe(
      "Refunded",
    );
    expect(topTen([event.state])).toEqual([]);

    // Keep a copy of the finished event, to compare later.
    const archive = structuredClone(event.state);

    // A second week starts. The credit carries over, but the no-show does not.
    event.playing(secondWeek);
    expect(event.state.prior).toContain(attendee.player);
    expect(event.state.prior).not.toContain(lateNoShow);
    expect(event.state.pot).toBe(0);
    expect(project(event.state, "player", attendee.player)).toMatchObject({
      priority: true,
      myCredit: true,
    });

    // Paying again into the same seat with a copied credit must be refused.
    const seat = event.state.seats.indexOf(attendee.player);
    expect(() =>
      event.act({ kind: "prepay", seat, reference: "COPY-CREDIT" }),
    ).toThrow();

    // Cancel the second week, then start a third.
    event.act({ kind: "cancel", reason });
    event.playing(thirdWeek);
    expect(project(event.state, "player", attendee.player)).toMatchObject({
      priority: false,
      myCredit: true,
    });

    // In the third week, the attendee sits in a new seat.
    const currentSeat = event.state.seats.indexOf(attendee.player);
    const fixture = Math.floor(currentSeat / 2);
    const side = currentSeat % 2 ? "b" : "a";

    // A cash receipt is refused for a player who already has a credit.
    expect(() =>
      event.act(
        {
          kind: "attendance",
          fixture,
          side,
          present: true,
          cashReceived: true,
        },
        "staff",
        "staff",
      ),
    ).toThrow();

    // The attendance is accepted without cash.
    event.act(
      { kind: "attendance", fixture, side, present: true },
      "staff",
      "staff",
    );
    expect(event.state.pot).toBe(100);
    expect(event.state.credits).toEqual([]);
    expect(event.state.payments).toMatchObject([
      {
        player: attendee.player,
        credit: { week: firstWeek },
        state: "Received",
      },
    ]);

    // Tampering with the credits must fail verification.
    const tampered = structuredClone(event.state);
    tampered.credits = archive.credits;
    expect(() => verify(tampered)).toThrow();

    // Recording the same attendance twice is refused.
    expect(() =>
      event.act(
        { kind: "attendance", fixture, side, present: true },
        "staff",
        "staff",
      ),
    ).toThrow();

    // A seat cannot be paid for twice.
    expect(() =>
      event.act({ kind: "prepay", seat: currentSeat, reference: "PAY-AGAIN" }),
    ).toThrow();
    expect(event.state.pot).toBe(100);

    // The old archive is still valid.
    verify(archive);
  });

  it("reconciles a final with two empty feeders without recording phantom absences", () => {
    const event = run();
    event.playing(firstWeek);

    // Play the qualifiers, then move the bracket on until the final.
    qualifiers(event);
    while (event.match.id !== "Final") {
      const m = event.match;
      if (event.state.current < 12) {
        for (const side of sides)
          if (!m.empty?.includes(side)) event.arrive(side, false);
      }
      event.act(vacancy);
    }

    // The final has both places empty.
    expect(event.match.empty).toEqual(["a", "b"]);

    // Marking both empty places absent is refused.
    expect(() =>
      event.act({
        kind: "finalReview",
        winner: null,
        absent: ["a", "b"],
        reason,
      }),
    ).toThrow();

    // A ruling with no absences is accepted, and nothing is recorded as absent.
    event.act({ kind: "finalReview", winner: null, reason });
    expect(event.state.rulingAbsences).toBeUndefined();
    expect(event.state.pot).toBe(0);

    // Changing the final's advance must fail verification.
    const tampered = structuredClone(event.state);
    tampered.fixtures.at(-1)!.advance = "a";
    expect(() => verify(tampered)).toThrow();
  });
});
