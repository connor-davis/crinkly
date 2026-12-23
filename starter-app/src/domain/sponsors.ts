// Sponsor offers and the cash pool promised to the players.
import { z } from "zod";

export const logoLimit = 40 * 1024;
export const sponsor = z.strictObject({
  name: z.string().trim().min(2).max(40),
  logo: z
    .string()
    .max(logoLimit)
    .regex(/^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/)
    .optional(),
  cash: z.int().min(0).max(100000),
  multiplier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  items: z
    .array(
      z.strictObject({
        what: z.string().trim().min(2).max(60),
        count: z.int().min(1).max(99),
        value: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
        place: z.union([z.int().min(1).max(5), z.literal("series")]),
      }),
    )
    .max(10),
});

export const sponsors = z
  .array(sponsor)
  .max(6)
  .refine(
    (rows) => rows.filter((s) => s.multiplier > 1).length <= 1,
    "Only one sponsor may multiply the pot.",
  );
export type Sponsor = z.infer<typeof sponsor>;

// Cash sponsorship is added after the multiplier, which applies only to retained entry fees.
export function sponsorship(rows: readonly Sponsor[] = []) {
  return {
    cash: rows.reduce((n, s) => n + s.cash, 0),
    multiplier: rows.find((s) => s.multiplier > 1)?.multiplier ?? 1,
  };
}
export function prizePool(
  pot: number,
  rows: readonly Sponsor[] = [],
  carryIn = 0,
) {
  const { cash, multiplier } = sponsorship(rows);
  return pot * multiplier + cash + carryIn;
}
