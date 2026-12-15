// The shapes and rules for matches, the public board and the event layout.
import { z } from "zod";

// One match on the board. The schema is strict, so unknown fields are rejected.
export const match = z
  .object({
    id: z.string(),
    day: z.string(),
    time: z.string(),
    a: z.string(),
    b: z.string(),
    x: z.number(),
    y: z.number(),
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
    matches: z.array(match),
    id: z.string().optional(),
    name: z.string().optional(),
    monday: z.iso.date().optional(),
    phase: z.string().optional(),
  })
  .strict();

// The TypeScript type of one match, taken from the match schema.
export type Match = z.infer<typeof match>;

// The stages of the event in order, with the match ids in each.
export const stages = [
  { name: "Qualifiers", ids: ["Q1", "Q4", "Q5", "Q8", "Q3", "Q2", "Q7", "Q6"] },
  { name: "Quarter-finals", ids: ["QF1", "QF2", "QF3", "QF4"] },
  { name: "Semi-finals", ids: ["SF1", "SF2"] },
  { name: "Final", ids: ["Final"] },
];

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

// How many wins a match needs, based on its round. Throws for an unknown match.
export function winsRequired(id: string) {
  if (/^Q[1-8]$/.test(id)) return 2;
  if (/^(QF[1-4]|SF[12])$/.test(id)) return 3;
  if (id === "Final") return 4;
  throw Error("Unknown match");
}

// The best-of length for a match: double the wins needed, minus one.
export const bestOf = (id: string) => winsRequired(id) * 2 - 1;
