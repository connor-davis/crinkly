// The shapes and rules for matches, the public board and the event layout.
import { z } from "zod";
import { format } from "../domain/format";

// One match on the board. The schema is strict, so unknown fields are rejected.
export const match = z
  .object({
    id: z.string(),
    day: z.string(),
    time: z.string(),
    // The new kickoff of a match an organiser moved. The planned time applies without it.
    startsAt: z.int().positive().optional(),
    // How often this match was moved, so each move is its own message.
    moves: z.int().positive().optional(),
    a: z.string(),
    b: z.string(),
    x: z.number(),
    y: z.number(),
    // The draw seats of the two players, or -1 where no player is there yet.
    seats: z.tuple([z.int().min(-1).max(63), z.int().min(-1).max(63)]),
    // For a first-round match, the qualifier slot it is played in. A bye has none.
    slot: z.int().min(0).max(63).optional(),
    status: z.enum(["Approved", "Scheduled", "Provisional"]),
    empty: z
      .array(z.enum(["a", "b"]))
      .max(2)
      .optional(),
    legacyBestOf: z.literal(5).optional(),
    outcome: z.enum(["Time", "Lag", "Walkover", "Vacancy", "Bye"]).optional(),
    hold: z
      .enum([
        "Lag in progress",
        "Suspended",
        "Vacant",
        "Bye review",
        "Decision required",
      ])
      .optional(),
    advance: z.enum(["a", "b"]).optional(),
  })
  .strict();

// The public board: the matches, plus the tournament id, name, date and phase.
export const board = z
  .object({
    published: z.literal(true),
    bannerVersion: z.int().positive().optional(),
    planRevision: z.int().positive().optional(),
    matches: z.array(match),
    id: z.string().optional(),
    name: z.string().optional(),
    monday: z.iso.date().optional(),
    phase: z.string().optional(),
    // The format of the tournament: places, rounds, dates, fee and prize split.
    format: format.optional(),
    pot: z.int().nonnegative().optional(),
    series: z
      .string()
      .regex(/^[a-f0-9]{6}$/)
      .optional(),
  })
  .strict();

// The TypeScript type of one match, taken from the match schema.
export type Match = z.infer<typeof match>;

// The menu links for each role. Each pair is a path and its label.
export const areas = {
  player: [
    ["/player", "Overview"],
    ["/player/entry", "Tournament"],
    ["/player/tournaments", "Tournaments"],
    ["/player/register", "Registration"],
    ["/player/fixtures", "My fixtures"],
    ["/player/swaps", "Swaps"],
    ["/player/receipts", "Receipts and winnings"],
  ],
  staff: [
    ["/staff", "Overview"],
    ["/staff/table", "Match desk"],
    ["/staff/attendance", "Attendance"],
    ["/staff/scoring", "Scoring"],
    ["/staff/incidents", "Incidents"],
  ],
  organiser: [
    ["/organiser", "Overview"],
    ["/organiser/tournament", "Tournament"],
    ["/organiser/users", "Users"],
    ["/organiser/draw", "Draw"],
    ["/organiser/payments", "Payments"],
    ["/organiser/review", "Review"],
    ["/organiser/ratings", "Ratings"],
    ["/organiser/audit", "Audit"],
  ],
} as const;
