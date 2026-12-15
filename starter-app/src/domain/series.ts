// Multi-week standings, rollover and the manual final prize entitlements.
import { z } from "zod";
import type { State } from "./competition";
import { prizeSplit } from "./format";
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
  return {
    ...series,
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
export function seriesPrizeTable(pool: number, split: readonly number[]) {
  const amounts = split.map(
    (share) => Math.floor((pool * share) / 100 / 10) * 10,
  );
  amounts[0] += pool - amounts.reduce((n, amount) => n + amount, 0);
  return amounts;
}

// Shared competition ranks consume the shares of every occupied place. Unawarded shares and rounding go to first.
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
  const pool = prizePool(next.pot, next.sponsors);
  const offers = [
    ...(next.sponsors ?? []),
    ...events
      .filter((e) => e.phase === "Complete")
      .flatMap((e) => e.format.sponsors ?? []),
  ];
  const places: z.infer<typeof place>[] = [];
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
    const amount = Math.floor((pool * percent) / 100 / (end - i) / 10) * 10;
    for (let j = i; j < end; j++)
      places.push({ ...next.standings[j], place: i + 1, amount });
    i = end;
  }
  const remainder = pool - places.reduce((n, p) => n + p.amount, 0);
  const first = places.filter((p) => p.place === 1);
  // Equal firsts share the remainder; indivisible whole rand go in stable account order.
  first.forEach(
    (p, i) =>
      (p.amount +=
        Math.floor(remainder / first.length) +
        (i < remainder % first.length ? 1 : 0)),
  );
  return {
    ...next,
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
