// Multi-week standings, rollover and the manual final prize entitlements.
import { z } from "zod";
import type { State } from "./competition";
import { allocatePrizes, prizeSplit } from "./format";
import { sponsors, prizePool } from "./sponsors";
import { finished } from "./tournaments";
import { requireState } from "./validation";

export const seriesId = (key: string) =>
  (key.replace(/[^0-9a-f]/g, "") + "000000").slice(0, 6);
export const newSeries = z.strictObject({
  name: z.string().trim().min(2).max(40),
  split: prizeSplit,
  sponsors: sponsors.optional(),
});
const standing = z.strictObject({
  name: z.string(),
  wins: z.int().nonnegative(),
  frames: z.int().nonnegative(),
  lost: z.int().nonnegative(),
});
const place = standing.extend({
  place: z.int().positive(),
  amount: z.int().nonnegative(),
});
export const publicSeries = newSeries.extend({
  id: z.string().regex(/^[a-f0-9]{6}$/),
  tournaments: z.array(z.string()),
  phase: z.enum(["Open", "Settled"]),
  pot: z.int().nonnegative(),
  standings: z.array(standing),
  prizeFee: z.int().min(0).max(2000).optional(),
  carry: z.int().nonnegative().optional(),
  carryIn: z.int().nonnegative().optional(),
  places: z.array(place).optional(),
});
export type Series = z.infer<typeof publicSeries> & {
  players: string[];
  settlements?: {
    player: string;
    name: string;
    place: number;
    amount: number;
    state: "Manual payment due";
    items?: string[];
  }[];
};

// Account ids keep two players with the same display name distinct across weeks.
export function standings(events: readonly State[]) {
  const rows = new Map<string, z.infer<typeof standing> & { player: string }>();
  for (const event of events)
    for (const match of event.fixtures) {
      if (match.status !== "Approved" || match.outcome === "Vacancy") continue;
      const sides = (["a", "b"] as const).map((side, i) => {
        if (match.empty?.includes(side) || match.seats[i] < 0) return undefined;
        const player = event.seats[match.seats[i]];
        if (!player) return undefined;
        const row = rows.get(player) ?? {
          player,
          name: match[side],
          wins: 0,
          frames: 0,
          lost: 0,
        };
        row.name = match[side];
        rows.set(player, row);
        return row;
      });
      const winning = match.advance ?? (match.x > match.y ? "a" : "b");
      const win = sides[winning === "a" ? 0 : 1];
      if (win) win.wins++;
      if (match.outcome !== "Bye" && match.outcome !== "Walkover") {
        if (sides[0]) {
          sides[0].frames += match.x;
          sides[0].lost += match.y;
        }
        if (sides[1]) {
          sides[1].frames += match.y;
          sides[1].lost += match.x;
        }
      }
    }
  return [...rows.values()].sort(
    (a, b) =>
      b.wins - a.wins ||
      b.frames - b.lost - (a.frames - a.lost) ||
      a.player.localeCompare(b.player),
  );
}

// Recomputing the finished pools makes retries and later settlement operations idempotent.
export function refreshSeries(
  series: Series,
  events: readonly State[],
): Series {
  requireState(series.phase === "Open", "This series is already settled.");
  requireState(
    events.length === series.tournaments.length &&
      events.every((e) => e.series === series.id),
    "A series tournament is missing.",
  );
  const rows = standings(
    [...events].sort(
      (a, b) => a.monday.localeCompare(b.monday) || a.id.localeCompare(b.id),
    ),
  );
  const prizeFee = series.prizeFee ?? events[0]?.format.fee ?? 0;
  requireState(
    events.every((e) => e.format.fee === prizeFee),
    "Use the first week's entry fee for every tournament in this series.",
  );
  const carryIn = events.reduce(
    (sum, e) => sum + (e.phase === "Complete" ? (e.format.carryIn ?? 0) : 0),
    0,
  );
  return {
    ...series,
    prizeFee,
    ...(carryIn ? { carryIn } : {}),
    tournaments: [...events]
      .sort(
        (a, b) => a.monday.localeCompare(b.monday) || a.id.localeCompare(b.id),
      )
      .map((e) => e.id),
    pot: events
      .filter((e) => e.phase === "Complete")
      .reduce((n, e) => n + prizePool(e.pot, e.format.sponsors), 0),
    standings: rows.map(({ player: _player, ...row }) => row),
    players: rows.map((r) => r.player),
  };
}

// A prize example for distinct series places; ties are fixed by settleSeries when play ends.
export function seriesPrizeTable(
  pool: number,
  split: readonly number[],
  fee = 100,
) {
  return allocatePrizes(
    pool,
    fee,
    split.map((share) => ({ share, people: 1 })),
  ).amounts;
}

// A tied group receives the combined percentages of all ranks it occupies.
export function settleSeries(series: Series, events: readonly State[]): Series {
  requireState(
    events.every((e) => finished(e.phase)),
    "Finish every tournament before settling the series.",
  );
  const next = refreshSeries(series, events);
  requireState(
    next.standings.length > 0,
    "There are no approved results in this series.",
  );
  const pool = prizePool(next.pot, next.sponsors, next.carryIn);
  const offers = [
    ...(next.sponsors ?? []),
    ...events
      .filter((e) => e.phase === "Complete")
      .flatMap((e) => e.format.sponsors ?? []),
  ];
  const groups: { share: number; people: number }[] = [];
  for (let i = 0; i < next.standings.length;) {
    const row = next.standings[i];
    let end = i + 1;
    while (
      end < next.standings.length &&
      next.standings[end].wins === row.wins &&
      next.standings[end].frames - next.standings[end].lost ===
        row.frames - row.lost
    )
      end++;
    const percent = next.split.slice(i, end).reduce((n, p) => n + p, 0);
    groups.push({ share: percent, people: end - i });
    i = end;
  }
  groups[0].share += next.split
    .slice(next.standings.length)
    .reduce((n, share) => n + share, 0);
  const { amounts, carry } = allocatePrizes(pool, next.prizeFee ?? 0, groups);
  const places: z.infer<typeof place>[] = [];
  groups.forEach(({ people }, i) => {
    const start = places.length;
    for (let j = 0; j < people; j++)
      places.push({
        ...next.standings[start + j],
        place: start + 1,
        amount: amounts[i],
      });
  });
  return {
    ...next,
    carry,
    phase: "Settled",
    places,
    settlements: places.map((p, i) => {
      const items = offers.flatMap((s) =>
        s.items
          .filter((item) => item.place === p.place)
          .map((item) => item.what + " × " + item.count),
      );
      return {
        ...(items.length ? { items } : {}),
        player: next.players[i],
        name: p.name,
        place: p.place,
        amount: p.amount,
        state: "Manual payment due",
      };
    }),
  };
}

// The public mirror never includes account ids or the private manual settlement ledger.
export const seriesBoard = (series: Series) => {
  const { players: _players, settlements: _settlements, ...rest } = series;
  return publicSeries.parse(
    Object.fromEntries(
      Object.entries(rest).filter(([key]) => key !== "lastOperation"),
    ),
  );
};
