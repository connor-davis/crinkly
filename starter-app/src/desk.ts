import { z } from 'zod'
import { roles } from './demo'
import { match } from './model'

export const action = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('role'),
    target: z.string().regex(/^[\w-]{1,128}$/),
    role: z.enum(roles),
  }),
  z.strictObject({ kind: z.literal('start'), monday: z.iso.date() }),
  z.strictObject({
    kind: z.literal('join'),
    name: z
      .string()
      .trim()
      .regex(/^[\p{L} .'-]{2,28}$/u),
    slots: z.array(z.int().min(0).max(7)).min(1).max(8),
    friday: z.literal(true),
  }),
  ...(
    [
      'fill',
      'draw',
      'release',
      'confirm',
      'confirmSamples',
      'lock',
      'approve',
      'finish',
    ] as const
  ).map((kind) => z.strictObject({ kind: z.literal(kind) })),
  z.strictObject({
    kind: z.literal('check'),
    side: z.enum(['a', 'b']),
    present: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('cash'), side: z.enum(['a', 'b']) }),
  z.strictObject({
    kind: z.literal('frame'),
    side: z.enum(['a', 'b']),
    margin: z.int().min(0).max(7).nullable(),
    reason: z
      .enum(['Concession', 'Official ruling', 'Time limit', 'Lag'])
      .nullable(),
  }),
])
export type Action = z.infer<typeof action>
export const deskView = z.object({
  revision: z.int(),
  phase: z.enum([
    'Setup',
    'Registration',
    'Draw review',
    'Confirmation',
    'Playing',
    'Reconciliation',
    'Complete',
  ]),
  monday: z.string(),
  players: z.number(),
  waiting: z.number(),
  confirmed: z.number(),
  pot: z.number(),
  fixtures: z.array(match),
  current: z.number(),
  attendance: z.record(z.string(), z.boolean()),
  paid: z.array(z.string()),
  members: z
    .array(z.object({ id: z.string(), email: z.string(), role: z.enum(roles) }))
    .optional(),
  activity: z.array(z.string()).optional(),
  entry: z.string().optional(),
  accepted: z.boolean().optional(),
  seat: z.string().optional(),
})
export type Desk = z.infer<typeof deskView>
export const snapshot = z.object({
  summary: z.string(),
  desk: deskView.optional(),
})
export const installation = z.object({ ready: z.boolean(), demo: z.boolean() })
export function prizes(pot: number) {
  const champion = Math.min(pot, Math.round((pot * 7) / 1000) * 100)
  return { champion, runnerUp: pot - champion }
}
