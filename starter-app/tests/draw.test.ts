import { describe, it, expect } from 'vitest'
import {
  calendar,
  eligibility,
  confirmationDeadline,
} from '../src/domain/calendar'
import { allocate, nextReserve } from '../src/domain/draw'
const c = calendar('2027-02-08')
const all = [0, 1, 2, 3, 4, 5, 6, 7]
const entries = Array.from({ length: 20 }, (_, i) => ({
  player: 'p' + i,
  id: 's' + i,
  available: all,
  friday: true as const,
  receivedAt: c.publicOpen + i,
}))
const draw = (e = entries) => allocate(c, e, new Set(), new Map(), [])
describe('calendar', () => {
  it('uses Johannesburg local time and enforces windows', () => {
    expect(c.close).toBe(Date.parse('2027-02-04T18:00Z'))
    expect(
      c.friday.map((ms) => new Date(ms).toISOString().slice(11, 16)),
    ).toEqual(['15:30', '16:10', '16:50', '17:30', '18:10', '18:55', '19:40'])
    expect(() => calendar('2027-02-09')).toThrow()
    expect(eligibility(c, c.priorityClose, true)).toBe('priority')
    expect(eligibility(c, c.publicOpen, true)).toBe('public')
    expect(() => eligibility(c, c.priorityClose + 1, true)).toThrow()
    expect(() => eligibility(c, c.priorityOpen, false)).toThrow()
    expect(() => eligibility(c, c.close + 1, false)).toThrow()
    expect(confirmationDeadline(c, c.release)).toBe(c.release + 86400000)
    expect(confirmationDeadline(c, c.swapDeadline - 1)).toBe(c.swapDeadline)
  })
})
describe('draw', () => {
  it('orders new claims, respects hard availability and replays deterministically', () => {
    const input = entries.map((e, i) => ({
      ...e,
      available: i >= 17 ? [0] : all,
      receivedAt: i >= 17 ? c.priorityOpen + 20 - i : e.receivedAt,
    }))
    const prior = new Set(['p17', 'p18', 'p19'])
    const run = () => allocate(c, input, prior, new Map(), [])
    const result = run()
    expect(result.complete).toBe(true)
    expect(
      result.seats
        .slice(0, 2)
        .map((e) => e!.player)
        .sort(),
    ).toEqual(['p18', 'p19'])
    expect(result.waiting[0].player).toBe('p17')
    expect(nextReserve(result.waiting, 1)?.player).toBe('p14')
    input.reverse()
    expect(run()).toEqual(result)
  })
  it('rejects duplicates and returns incomplete previews safely', () => {
    expect(() => draw([entries[0], entries[0]])).toThrow()
    for (const count of [0, 1, 8, 15, 16, 20]) {
      const result = draw(entries.slice(0, count))
      expect(result.complete).toBe(count >= 16)
      expect(result.waiting).toHaveLength(Math.max(0, count - 16))
      expect(
        new Set(result.seats.filter(Boolean).map((e) => e!.player)).size,
      ).toBe(Math.min(16, count))
    }
  })
  it('decreases pairing cost without losing an entrant', () => {
    const result = allocate(
      c,
      entries,
      new Set(),
      new Map(entries.map((e, i) => [e.player, 1300 + (i % 2) * 400])),
      [],
    )
    expect(result.currentCost).toBeLessThan(result.originalCost)
    expect(result.waiting.map((e) => e.player)).toEqual([
      'p16',
      'p17',
      'p18',
      'p19',
    ])
  })
})
