// No-show warnings: records when a player does not turn up, and lets an organiser fix a mistake.
import { z } from "zod";
import type { Action } from "./desk";
import type { Role } from "../app/demo";
import type { State } from "./competition";
import { requireState } from "./validation";
import { idPattern } from "./format";

// A warning id looks like "2026-12-07-1a2b3c_Q1_a": the tournament, the match and the side.
// The tournament id (not just the week) keeps two tournaments in the same week apart.
export const warningId = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}_(?:Q\d{1,2}|L(?:16|32)-\d{1,2}|QF[1-4]|SF[12]|Final)_[ab]$/,
  );

// The request an organiser sends to correct a warning. A reason is needed, for the record.
export const correctWarningAction = z.strictObject({
  kind: z.literal("correctWarning"),
  warning: warningId,
  reason: z.string().trim().min(3).max(240),
});

// The sides absent in a final. Both can be absent, but at least one must be listed.
export const confirmedFinalAbsences = z
  .array(z.enum(["a", "b"]))
  .min(1)
  .max(2)
  // Each side can only be listed once.
  .refine((sides) => new Set(sides).size === sides.length);

// The data for a correction, as a TypeScript type.
export type WarningCorrection = z.infer<typeof correctWarningAction>;

// One stored no-show warning. It keeps the operation that made it and any correction.
export const noShowWarning = z.strictObject({
  tournament: z.string().regex(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/),
  week: z.iso.date(),
  fixture: z.string().regex(idPattern),
  side: z.enum(["a", "b"]),
  player: z.string().min(1).max(128),
  name: z.string().min(2).max(28),
  seat: z.int().min(0).max(63),
  operation: z.uuid(),
  correctedBy: z.uuid().optional(),
});

// The stored warning type, as a TypeScript type.
export type NoShowWarning = z.infer<typeof noShowWarning>;

// A warning without its operation id or correction, used while it is being made.
type Warning = Omit<NoShowWarning, "operation" | "correctedBy">;

// Makes the unique key for a warning, such as "2026-12-07-1a2b3c_Q1_a".
// Only one active warning can exist for the same key.
export const warningKey = ({ tournament, fixture, side }: Warning) =>
  `${tournament}_${fixture}_${side}`;

// Compares the competition before and after an action, and finds new no-shows.
// It only looks at approved walkovers and vacancies, where a player did not play.
export function confirmedNoShows(
  before: State,
  after: State,
  action: Action,
): Warning[] {
  // Only these actions can confirm a no-show. Other actions give no warnings.
  if (
    action.kind !== "approve" &&
    action.kind !== "vacancy" &&
    action.kind !== "finalReview" &&
    action.kind !== "autoSettle"
  )
    return [];

  // Look at the match that was being played before the action.
  const position = before.current;
  const match = before.fixtures[position];
  const result = after.fixtures[position];

  // Stop if the match was not being played, or was not finished as a walkover or vacancy.
  if (
    before.phase !== "Playing" ||
    before.monday !== after.monday ||
    !match ||
    match.status === "Approved" ||
    result?.id !== match.id ||
    (action.kind !== "autoSettle" &&
      (result.status !== "Approved" ||
        (result.outcome !== "Walkover" && result.outcome !== "Vacancy"))) ||
    (action.kind === "autoSettle" &&
      !after.cutoffs?.includes(match.id) &&
      !after.callups?.slice(before.callups?.length ?? 0).some((c) => c.venue))
  )
    return [];

  // Check each side of the match for an absence.
  return (["a", "b"] as const).flatMap((side) => {
    const name = match[side];

    // A side is absent when marked on the final review, or when attendance says so.
    const absent =
      action.kind === "autoSettle"
        ? before.attendance[name] !== true
        : action.kind === "finalReview"
          ? action.absent?.includes(side)
          : before.attendance[name] === false ||
            (action.kind === "vacancy" &&
              action.absent &&
              match.empty?.length === 1);

    // Skip empty seats, present players, and the side that advanced in a walkover.
    if (
      match.empty?.includes(side) ||
      !absent ||
      (result.outcome === "Walkover" &&
        result.advance === side &&
        result[side] === name)
    )
      return [];

    // The absent player must be on the entry list, and must not be a sample entry.
    const entry = before.entries.find((entry) => entry.name === name);
    requireState(entry, "The absent player is missing from the entry list.");
    if (entry.sample) return [];

    // Check the player's seat matches the seat stored on the match they were in.
    const seat = before.seats.indexOf(entry.player);
    requireState(
      seat >= 0 && seat === match.seats[side === "a" ? 0 : 1],
      "The absent player could not be matched to a confirmed place.",
    );
    return [
      {
        tournament: before.id,
        week: before.monday,
        fixture: match.id,
        side,
        player: entry.player,
        name,
        seat,
      },
    ];
  });
}

// Checks that a correction is allowed. Only organisers can correct, and only an active warning.
export function requireWarningCorrection(
  role: Role,
  existing: NoShowWarning | undefined,
  key: string,
) {
  // Refuse anyone who is not an organiser.
  requireState(role === "organiser", "Only organisers can correct a warning.");

  // The warning must exist, match the key, and not be corrected already.
  requireState(
    existing && warningKey(existing) === key && !existing.correctedBy,
    "This warning is no longer active.",
  );
}
