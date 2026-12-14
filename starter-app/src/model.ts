import { z } from 'zod'
export const match = z
  .object({
    id: z.string(),
    day: z.string(),
    time: z.string(),
    a: z.string(),
    b: z.string(),
    x: z.number(),
    y: z.number(),
    status: z.enum(['Approved', 'Scheduled', 'Provisional']),
    advance: z.enum(['a', 'b']).optional(),
  })
  .strict()
export const board = z
  .object({
    published: z.literal(true),
    matches: z.array(match),
    monday: z.iso.date().optional(),
    phase: z.string().optional(),
  })
  .strict()
export type Match = z.infer<typeof match>
export const stages = [
  { name: 'Qualifiers', ids: ['Q1', 'Q4', 'Q5', 'Q8', 'Q3', 'Q2', 'Q7', 'Q6'] },
  { name: 'Quarter-finals', ids: ['QF1', 'QF2', 'QF3', 'QF4'] },
  { name: 'Semi-finals', ids: ['SF1', 'SF2'] },
  { name: 'Final', ids: ['Final'] },
]
export const areas = {
  player: [
    ['/player', 'Overview'],
    ['/player/entry', 'Tournament'],
    ['/player/register', 'Registration'],
    ['/player/fixtures', 'My fixtures'],
    ['/player/swaps', 'Swaps'],
  ],
  staff: [
    ['/staff', 'Overview'],
    ['/staff/table', 'Match desk'],
    ['/staff/attendance', 'Attendance'],
    ['/staff/scoring', 'Scoring'],
    ['/staff/incidents', 'Incidents'],
  ],
  organiser: [
    ['/organiser', 'Overview'],
    ['/organiser/tournament', 'Tournament'],
    ['/organiser/users', 'Users'],
    ['/organiser/draw', 'Draw'],
    ['/organiser/payments', 'Payments'],
    ['/organiser/review', 'Review'],
    ['/organiser/ratings', 'Ratings'],
    ['/organiser/audit', 'Audit'],
  ],
} as const
