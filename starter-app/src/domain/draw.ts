// The draw engine. It places players into the eight first-round slots and balances the pairs.
import { z } from "zod";
import { eligibility, type Calendar } from "./calendar";

// One of the eight first-round slots, numbered 0 to 7.
const slot = z.int().min(0).max(7);

// One player's sign-up for the draw. The schema refuses extra or repeated fields.
export const registration = z.strictObject({
  id: z.string().min(1),
  player: z.string().min(1),
  receivedAt: z.int(),
  friday: z.literal(true),
  available: z
    .array(slot)
    .min(1)
    .max(8)
    .refine((a) => new Set(a).size === a.length),
  preferred: slot.optional(),
});
// The shape of one entry in the draw.
export type Entry = z.infer<typeof registration>;

// Past pairings between two players, used to avoid repeat matches.
export type History = {
  a: string;
  b: string;
  eventStart: number;
  played: boolean;
}[];

// One seat in the draw. It holds an entry, or null when the seat is empty.
type Seat = Entry | null;

// Makes a key for a pair of players. The names are sorted, so the order does not matter.
const pair = (a: string, b: string) => JSON.stringify([a, b].sort());

// Builds the draw. It places as many players as it can, then balances the pairs.
// It returns the seats, the players who did not fit, and the balance cost before and after.
export function allocate(
  event: Calendar,
  entries: Entry[],
  prior: ReadonlySet<string>,
  ratings: ReadonlyMap<string, number>,
  history: History,
) {
  // Keep track of the entry ids and player names we have already seen.
  const seen = new Set<string>(),
    players = new Set<string>();

  // Check every entry. Refuse duplicates and preferences the player did not offer.
  // Then sort: priority players first, then earlier sign-ups, then by id.
  const ordered = entries
    .map((raw) => {
      const e = registration.parse(raw);
      if (seen.has(e.id) || players.has(e.player))
        throw Error("Duplicate entrant");
      if (e.preferred !== undefined && !e.available.includes(e.preferred))
        throw Error("Unavailable preference");
      seen.add(e.id);
      players.add(e.player);
      const priority =
        eligibility(event, e.receivedAt, prior.has(e.player)) === "priority";
      return { e, priority };
    })
    .sort(
      (a, b) =>
        Number(b.priority) - Number(a.priority) ||
        a.e.receivedAt - b.e.receivedAt ||
        a.e.id.localeCompare(b.e.id, "en"),
    );

  // Sixteen seats: two per first-round slot.
  const seats: Seat[] = Array(16).fill(null);

  // Try to seat one player. If the seat is taken, try to move that player along.
  // The visited set stops the search from going round in circles.
  function place(e: Entry, visited: Set<number>): boolean {
    // Try the preferred slot first, then the lowest slot numbers.
    const options = e.available
      .slice()
      .sort(
        (a, b) =>
          Number(b === e.preferred) - Number(a === e.preferred) || a - b,
      );
    for (const i of options)
      for (const s of [i * 2, i * 2 + 1]) {
        if (visited.has(s)) continue;
        visited.add(s);
        const other = seats[s];
        if (!other || place(other, visited)) {
          seats[s] = e;
          return true;
        }
      }
    return false;
  }

  // Place each player in turn. Anyone who does not fit goes on the waiting list.
  const waiting: Entry[] = [];
  for (const { e } of ordered) if (!place(e, new Set())) waiting.push(e);

  // Only past matches that were played, and that came before this event, count.
  const played = history.filter((h) => h.played && h.eventStart < event.start);
  // The time of the most recent past event.
  const recent = played.reduce((v, h) => Math.max(v, h.eventStart), -Infinity);

  // Penalties for pairs who met before. A past match costs 250.
  const penalties = new Map<string, number>();
  for (const h of played) {
    const k = pair(h.a, h.b);
    penalties.set(k, (penalties.get(k) ?? 0) + 250);
  }

  // A match at the most recent event costs an extra 150 on top.
  for (const k of new Set(
    played.filter((h) => h.eventStart === recent).map((h) => pair(h.a, h.b)),
  )) {
    penalties.set(k, penalties.get(k)! + 150);
  }

  // Works out how unfair the current draw is. Lower is better.
  // It adds the rating gap and repeat penalties for each pair, plus 75 per missed preference.
  function cost() {
    let total = 0;
    for (let i = 0; i < 16; i += 2) {
      const a = seats[i],
        b = seats[i + 1];
      // Skip pairs that are not full yet.
      if (!a || !b) continue;
      // A player with no rating counts as 1500.
      total +=
        Math.abs(
          (ratings.get(a.player) ?? 1500) - (ratings.get(b.player) ?? 1500),
        ) + (penalties.get(pair(a.player, b.player)) ?? 0);
      for (const e of [a, b])
        if (e.preferred !== undefined && e.preferred !== i / 2) total += 75;
    }
    // Refuse a result that is not a real number. That means the inputs are bad.
    if (!Number.isFinite(total)) throw Error("Invalid balance inputs");
    return total;
  }

  // Swap the players in two seats.
  const swap = (a: number, b: number) => {
    [seats[a], seats[b]] = [seats[b], seats[a]];
  };

  // Remember the starting cost, so we can report how much balancing helped.
  const originalCost = cost();
  let currentCost = originalCost;

  // Only balance when every pair is either full or empty. Otherwise the swaps would be unsafe.
  if (!seats.some((s, i) => !!s !== !!seats[i ^ 1]))
    // Make up to 100 passes. Each pass takes the single best swap that lowers the cost.
    for (let pass = 0; pass < 100; pass++) {
      // The best swap found so far in this pass.
      let best: [number, number] | undefined;
      let bestCost = currentCost;
      // Try every pair of seats in two different slots.
      for (let i = 0; i < 16; i += 2)
        for (let j = i + 2; j < 16; j += 2) {
          for (const a of [i, i + 1])
            for (const b of [j, j + 1]) {
              // Only swap when both players are happy to move to the other slot.
              if (
                !seats[a]?.available.includes(j / 2) ||
                !seats[b]?.available.includes(i / 2)
              )
                continue;

              // Try the swap, measure it, then undo it.
              swap(a, b);
              const candidate = cost();
              swap(a, b);
              if (candidate < bestCost - 0.000001) {
                best = [a, b];
                bestCost = candidate;
              }
            }
        }
      // Stop when no swap helps. Otherwise keep the best one.
      if (!best) break;
      swap(...best);
      currentCost = bestCost;
    }

  // Return the finished draw. It is complete only when all sixteen seats are filled.
  return {
    seats,
    waiting,
    originalCost,
    currentCost,
    complete: seats.every(Boolean),
  };
}

// Finds the first waiting player who can take a given slot.
// It is used when a seat opens up late and a reserve should fill it.
export function nextReserve(waiting: Entry[], slotNumber: number) {
  return waiting.find((e) => e.available.includes(slot.parse(slotNumber)));
}
