// The draw engine. It gives byes to the first players, places the rest into the qualifier slots and balances the pairs.
import { z } from "zod";
import { eligibility, type Calendar } from "./calendar";
import { byesFor, realMatches } from "./format";

// One qualifier slot, numbered from 0. A bracket has at most sixty-four of them.
const slot = z.int().min(0).max(63);

// One player's sign-up for the draw. The schema refuses extra or repeated fields.
export const registration = z.strictObject({
  id: z.string().min(1),
  player: z.string().min(1),
  receivedAt: z.int(),
  knockouts: z.literal(true),
  available: z
    .array(slot)
    .max(64)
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

// Builds the draw. The first players by priority and sign-up get the byes, and never by rating.
// The rest are placed in the slots they ticked, two to a match, and then balanced.
// It returns the matches, the byes, the players who did not fit, and the balance cost before and after.
export function allocate(
  event: Calendar,
  entries: Entry[],
  prior: ReadonlySet<string>,
  ratings: ReadonlyMap<string, number>,
  history: History,
  places = event.format.places,
) {
  // Keep track of the entry ids and player names we have already seen.
  const seen = new Set<string>(),
    players = new Set<string>();

  // Check every entry. Refuse duplicates and preferences the player did not offer.
  // Then sort: priority players first, then earlier sign-ups, then by id.
  const ordered = entries
    .map((raw) => {
      const e = registration.parse(raw);
      if (!e.available.length && realMatches(event.format, places) > 0)
        throw Error("Choose every time you can play.");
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
    )
    .map(({ e }) => e);

  // The byes go to the first players in draw order. The rest need a seat in a real match.
  const { format } = event;
  const byes = ordered.slice(0, byesFor(format, places));
  const rest = ordered.slice(byes.length);
  const needed = realMatches(format, places) * 2;

  // Each kickoff has a planned match count, including partially used tables.
  const slotBySeat: number[] = [];
  const seatsBySlot = event.slots.map(({ matches }, slot) =>
    Array.from({ length: matches * 2 }, () => slotBySeat.push(slot) - 1),
  );
  const seats: Seat[] = Array(slotBySeat.length).fill(null);
  const at = (seat: number) => slotBySeat[seat];

  // Try to seat one player. If the seat is taken, try to move that player along.
  // The visited set stops the search from going round in circles.
  function place(e: Entry, visited: Set<number>): boolean {
    // Try the preferred slot first, then the lowest slot numbers.
    const options = e.available
      .filter((i) => i < event.slots.length)
      .sort(
        (a, b) =>
          Number(b === e.preferred) - Number(a === e.preferred) || a - b,
      );
    for (const i of options)
      for (const s of seatsBySlot[i]) {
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

  // Place each player in turn until every real seat is taken.
  let placed = 0;
  for (const e of rest) {
    if (placed >= needed) break;
    if (place(e, new Set())) placed++;
  }

  // A match with only one player cannot be played. Move one single into the other's match
  // when that player ticked the slot. Whoever is still alone goes back to the waiting list.
  const single = (m: number) => !seats[m * 2] !== !seats[m * 2 + 1];
  const matchCount = seats.length / 2;
  for (;;) {
    const lone = Array.from({ length: matchCount }, (_, m) => m).filter(single);
    let moved = false;
    for (const i of lone)
      for (const j of lone) {
        if (i === j || moved) continue;
        const from = seats[i * 2] ?? seats[i * 2 + 1]!;
        const target = seats[j * 2] ? j * 2 + 1 : j * 2;
        if (!from.available.includes(at(target))) continue;
        seats[seats[i * 2] ? i * 2 : i * 2 + 1] = null;
        seats[target] = from;
        moved = true;
      }
    if (!moved) break;
  }
  for (let m = 0; m < matchCount; m++)
    if (single(m)) {
      seats[m * 2] = seats[m * 2 + 1] = null;
      placed--;
    }

  // Complete only when every bye and every real match has its players.
  const complete = byes.length === byesFor(format, places) && placed === needed;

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

  // The seats that are taken. Balancing only swaps these, so they never change.
  const taken = seats.flatMap((e, i) => (e ? [i] : []));
  const fullMatches = taken.filter((i) => i % 2 === 0);

  // Works out how unfair the current draw is. Lower is better.
  // It adds the rating gap and repeat penalties for each pair, plus 75 per missed preference.
  function cost() {
    let total = 0;
    for (const i of fullMatches) {
      const a = seats[i]!,
        b = seats[i + 1]!;
      // A player with no rating counts as 1500.
      total +=
        Math.abs(
          (ratings.get(a.player) ?? 1500) - (ratings.get(b.player) ?? 1500),
        ) + (penalties.get(pair(a.player, b.player)) ?? 0);
      for (const e of [a, b])
        if (e.preferred !== undefined && e.preferred !== at(i)) total += 75;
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

  // Make up to 100 passes. Each pass takes the single best swap that lowers the cost.
  // A draw that is not complete is never used, so it is not balanced.
  for (let pass = 0; complete && pass < 100; pass++) {
    // The best swap found so far in this pass.
    let best: [number, number] | undefined;
    let bestCost = currentCost;
    // Try every pair of taken seats in two different slots.
    for (const [n, a] of taken.entries())
      for (const b of taken.slice(n + 1)) {
        if (at(a) === at(b)) continue;
        // Only swap when both players are happy to move to the other slot.
        if (
          !seats[a]!.available.includes(at(b)) ||
          !seats[b]!.available.includes(at(a))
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
    // Stop when no swap helps. Otherwise keep the best one.
    if (!best) break;
    swap(...best);
    currentCost = bestCost;
  }

  // The real matches in the order they will be played, and the players who did not get a place.
  const matches = fullMatches.map((i) => ({
    slot: at(i),
    a: seats[i]!,
    b: seats[i + 1]!,
  }));
  const seated = new Set([
    ...byes.map((e) => e.id),
    ...matches.flatMap((m) => [m.a.id, m.b.id]),
  ]);
  return {
    seats,
    matches,
    byes,
    waiting: ordered.filter((e) => !seated.has(e.id)),
    originalCost,
    currentCost,
    complete,
  };
}

// Finds the first waiting player who can take a given slot.
// It is used when a seat opens up late and a reserve should fill it.
export function nextReserve(waiting: Entry[], slotNumber: number) {
  return waiting.find((e) => e.available.includes(slot.parse(slotNumber)));
}
