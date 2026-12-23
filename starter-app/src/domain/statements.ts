// Builds the private statement each player sees: their entry fee and any prize.
import { z } from "zod";
import type { State } from "./competition";
import { eventPrizes, receiptReference } from "./desk";
import { roundOf, roundSize } from "./format";

// A private, per-account projection. No participant list, contact details,
// other players' references, internal approvals or private ratings.
// The entry fee part of a statement: what the player paid, in whole rand.
const fee = z.strictObject({
  amount: z.int().nonnegative(),
  reference: receiptReference,
  channel: z.enum(["Advance cash", "Match-day cash", "Entry credit"]),
  state: z.enum([
    "Received",
    "Refund requested",
    "Kept by bar",
    "Moved to prize fund",
    "Refund due",
    "Refunded",
    "Choice due",
    "Credited",
  ]),
  receivedAt: z.int().optional(),
});

// The prize part of a statement: the place the player finished in, and the prize money.
const award = z.strictObject({
  place: z.union([
    z.enum(["Champion", "Runner-up", "Semi-finalist", "Quarter-finalist"]),
    z.string().regex(/^Series place [1-9][0-9]*$/),
  ]),
  amount: z.int().nonnegative(),
  items: z.array(z.string()).optional(),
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
  z.string().regex(/^(?:\d{4}-\d\d-\d\d(-[0-9a-f]{6})?|series-[0-9a-f]{6})$/),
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
        amount: payment.amount,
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
    !s.series &&
    s.phase === "Complete" &&
    final?.id === "Final" &&
    final.status === "Approved" &&
    final.outcome !== "Vacancy"
  ) {
    // Work out how the pot is split between the places.
    const split = eventPrizes(
      s.pot,
      s.format.split,
      final,
      s.format.sponsors,
      s.format.fee,
      s.format.carryIn,
    );
    // A prize goes to the real entrant of a side, and never to a sample entry. Places that pay nothing are skipped.
    const given: {
      player: string;
      place: NonNullable<Statement["award"]>["place"];
      amount: number;
    }[] = [];
    const award = (
      m: (typeof s.fixtures)[number],
      side: "a" | "b",
      place: NonNullable<Statement["award"]>["place"],
      amount: number,
    ) => {
      const entrant = s.entries.find(
        (e) => e.name === m[side] && s.seats.includes(e.player),
      );
      if (!entrant || m.empty?.includes(side)) return;
      given.push({ player: entrant.player, place, amount });
    };

    // The winner is the side that advanced. If that is not set, the higher score wins.
    const winning = final.advance ?? (final.x > final.y ? "a" : "b");
    award(final, winning, "Champion", split.champion);
    award(final, winning === "a" ? "b" : "a", "Runner-up", split.runnerUp);

    // The losers of the semi-finals and the quarter-finals share their places.
    const loser = (m: (typeof s.fixtures)[number]) =>
      (m.advance ?? (m.x > m.y ? "a" : "b")) === "a" ? "b" : "a";
    for (const m of s.fixtures) {
      if (m.status !== "Approved" || m.outcome === "Vacancy") continue;
      const size = roundSize(
        s.format,
        roundOf(s.format, s.fixtures.indexOf(m)),
      );
      if (size === 2) award(m, loser(m), "Semi-finalist", split.semi);
      if (size === 4) award(m, loser(m), "Quarter-finalist", split.quarter);
    }

    // A place nobody reached, such as the runner-up of a final with an empty side, goes to the champion.
    const total =
      split.champion + split.runnerUp + 2 * split.semi + 4 * split.quarter;
    const champion = given.find((g) => g.place === "Champion");
    if (champion)
      champion.amount += total - given.reduce((n, g) => n + g.amount, 0);
    for (const { player, place, amount } of given) {
      if (s.entries.find((e) => e.player === player)?.sample) continue;
      const numbers =
        place === "Champion"
          ? [1]
          : place === "Runner-up"
            ? [2]
            : place === "Semi-finalist"
              ? [3, 4]
              : [5];
      const items = (s.format.sponsors ?? []).flatMap((sponsor) =>
        sponsor.items
          .filter(
            (item) =>
              typeof item.place === "number" && numbers.includes(item.place),
          )
          .map((item) => item.what + " × " + item.count),
      );
      if (amount || items.length)
        records.set(player, {
          ...records.get(player),
          award: { place, amount, ...(items.length ? { items } : {}) },
        });
    }
  }

  // Give back one record per player, holding their fee and prize where they have them.
  return records;
}
