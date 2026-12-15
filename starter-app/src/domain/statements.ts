// Builds the private statement each player sees: their entry fee and any prize.
import { z } from "zod";
import type { State } from "./competition";
import { eventPrizes, receiptReference } from "./desk";

// A private, per-account projection. No participant list, contact details,
// other players' references, internal approvals or private ratings.
// The entry fee part of a statement. The amount is always 100.
const fee = z.strictObject({
  amount: z.literal(100),
  reference: receiptReference,
  channel: z.enum(["Advance cash", "Match-day cash", "Entry credit"]),
  state: z.enum([
    "Received",
    "Refund due",
    "Refunded",
    "Choice due",
    "Credited",
  ]),
  receivedAt: z.int().optional(),
});

// The prize part of a statement. It is a Champion or Runner-up prize.
const award = z.strictObject({
  place: z.enum(["Champion", "Runner-up"]),
  amount: z.int().nonnegative(),
});

// One player's statement for one week. It needs a fee, a prize, or both.
export const statement = z
  .strictObject({
    revision: z.int().positive(),
    fee: fee.optional(),
    award: award.optional(),
  })
  .refine((row) => !!(row.fee || row.award));

// All statements, keyed by tournament id (its Monday date, then six hex digits).
export const statements = z.record(
  z.string().regex(/^\d{4}-\d\d-\d\d(-[0-9a-f]{6})?$/),
  statement,
);

// The shape of one statement, as a TypeScript type.
export type Statement = z.infer<typeof statement>;

// A published award is an entitlement. It never certifies cash disbursement.
// Builds each player's fee and prize records from the competition state.
export function personalRecords(s: State) {
  const records = new Map<string, Omit<Statement, "revision">>();

  // Step 1: add a fee record for every payment from a real (not sample) entrant.
  for (const payment of s.payments ?? []) {
    const entry = s.entries.find((e) => e.player === payment.player);
    if (!entry || entry.sample) continue;
    records.set(payment.player, {
      fee: {
        amount: 100,
        reference: payment.reference,
        state: payment.state,
        channel: payment.credit
          ? "Entry credit"
          : payment.reference.startsWith("CASH-")
            ? "Match-day cash"
            : "Advance cash",
        ...(payment.receivedAt === undefined
          ? {}
          : { receivedAt: payment.receivedAt }),
      },
    });
  }

  // Step 2: add prize records, but only once the competition is complete and the final is approved.
  const final = s.fixtures.at(-1);
  if (
    s.phase === "Complete" &&
    final?.id === "Final" &&
    final.status === "Approved" &&
    final.outcome !== "Vacancy"
  ) {
    // Work out how the pot is split between the champion and runner-up.
    const split = eventPrizes(s.pot, final);
    // The winner is the side that advanced. If that is not set, the higher score wins.
    const winning = final.advance ?? (final.x > final.y ? "a" : "b");
    for (const side of ["a", "b"] as const) {
      // In a walkover only the winner gets a record.
      if (side !== winning && final.outcome === "Walkover") continue;
      // Find the real entrant for this side of the final.
      const entrant = s.entries.find(
        (e) => e.name === final[side] && s.seats.includes(e.player),
      );
      if (!entrant || entrant.sample) continue;
      records.set(entrant.player, {
        ...records.get(entrant.player),
        award:
          side === winning
            ? { place: "Champion", amount: split.champion }
            : { place: "Runner-up", amount: split.runnerUp },
      });
    }
  }

  // Give back one record per player, holding their fee and prize where they have them.
  return records;
}
