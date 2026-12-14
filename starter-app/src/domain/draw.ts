import { z } from 'zod'
import { eligibility, type Calendar } from './calendar'

const slot = z.int().min(0).max(7)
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
})
export type Entry = z.infer<typeof registration>
export type History = {
  a: string
  b: string
  eventStart: number
  played: boolean
}[]
type Seat = Entry | null
const pair = (a: string, b: string) => JSON.stringify([a, b].sort())

export function allocate(
  event: Calendar,
  entries: Entry[],
  prior: ReadonlySet<string>,
  ratings: ReadonlyMap<string, number>,
  history: History,
) {
  const seen = new Set<string>(),
    players = new Set<string>()
  const ordered = entries
    .map((raw) => {
      const e = registration.parse(raw)
      if (seen.has(e.id) || players.has(e.player))
        throw Error('Duplicate entrant')
      if (e.preferred !== undefined && !e.available.includes(e.preferred))
        throw Error('Unavailable preference')
      seen.add(e.id)
      players.add(e.player)
      const priority =
        eligibility(event, e.receivedAt, prior.has(e.player)) === 'priority'
      return { e, priority }
    })
    .sort(
      (a, b) =>
        Number(b.priority) - Number(a.priority) ||
        a.e.receivedAt - b.e.receivedAt ||
        a.e.id.localeCompare(b.e.id, 'en'),
    )
  const seats: Seat[] = Array(16).fill(null)
  function place(e: Entry, visited: Set<number>): boolean {
    const options = e.available
      .slice()
      .sort(
        (a, b) =>
          Number(b === e.preferred) - Number(a === e.preferred) || a - b,
      )
    for (const i of options)
      for (const s of [i * 2, i * 2 + 1]) {
        if (visited.has(s)) continue
        visited.add(s)
        const other = seats[s]
        if (!other || place(other, visited)) {
          seats[s] = e
          return true
        }
      }
    return false
  }
  const waiting: Entry[] = []
  for (const { e } of ordered) if (!place(e, new Set())) waiting.push(e)

  const played = history.filter((h) => h.played && h.eventStart < event.start)
  const recent = played.reduce((v, h) => Math.max(v, h.eventStart), -Infinity)
  const penalties = new Map<string, number>()
  for (const h of played) {
    const k = pair(h.a, h.b)
    penalties.set(k, (penalties.get(k) ?? 0) + 250)
  }
  for (const k of new Set(
    played.filter((h) => h.eventStart === recent).map((h) => pair(h.a, h.b)),
  )) {
    penalties.set(k, penalties.get(k)! + 150)
  }
  function cost() {
    let total = 0
    for (let i = 0; i < 16; i += 2) {
      const a = seats[i],
        b = seats[i + 1]
      if (!a || !b) continue
      total +=
        Math.abs(
          (ratings.get(a.player) ?? 1500) - (ratings.get(b.player) ?? 1500),
        ) + (penalties.get(pair(a.player, b.player)) ?? 0)
      for (const e of [a, b])
        if (e.preferred !== undefined && e.preferred !== i / 2) total += 75
    }
    if (!Number.isFinite(total)) throw Error('Invalid balance inputs')
    return total
  }
  const swap = (a: number, b: number) => {
    ;[seats[a], seats[b]] = [seats[b], seats[a]]
  }
  const originalCost = cost()
  let currentCost = originalCost
  if (!seats.some((s, i) => !!s !== !!seats[i ^ 1]))
    for (let pass = 0; pass < 100; pass++) {
      let best: [number, number] | undefined
      let bestCost = currentCost
      for (let i = 0; i < 16; i += 2)
        for (let j = i + 2; j < 16; j += 2) {
          for (const a of [i, i + 1])
            for (const b of [j, j + 1]) {
              if (
                !seats[a]?.available.includes(j / 2) ||
                !seats[b]?.available.includes(i / 2)
              )
                continue
              swap(a, b)
              const candidate = cost()
              swap(a, b)
              if (candidate < bestCost - 0.000001) {
                best = [a, b]
                bestCost = candidate
              }
            }
        }
      if (!best) break
      swap(...best)
      currentCost = bestCost
    }
  return {
    seats,
    waiting,
    originalCost,
    currentCost,
    complete: seats.every(Boolean),
  }
}
export function nextReserve(waiting: Entry[], slotNumber: number) {
  return waiting.find((e) => e.available.includes(slot.parse(slotNumber)))
}
