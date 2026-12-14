import { expect, it } from 'vitest'
import { apply, blank, project, verify } from '../scripts/competition'
import { type Action } from '../src/desk'
import type { Role } from '../src/demo'
it('runs the entire rehearsal with independent cash, frame and approval checks', () => {
  let s = blank()
  function act(a: Action, role: Role = 'organiser') {
    s = apply(s, role, role, a)
    verify(s)
  }
  expect(() =>
    act({ kind: 'role', target: 'staff', role: 'organiser' }, 'staff'),
  ).toThrow()
  expect(() =>
    act({ kind: 'role', target: 'organiser', role: 'staff' }),
  ).toThrow()
  act({ kind: 'start', monday: '2027-02-08' })
  act(
    { kind: 'join', name: 'Test entrant', slots: [0, 1], friday: true },
    'player',
  )
  act({ kind: 'fill' })
  act({ kind: 'draw' })
  expect(project(s, 'player', 'player').fixtures).toEqual([])
  act({ kind: 'release' })
  act({ kind: 'confirmSamples' })
  expect(() => act({ kind: 'lock' })).toThrow()
  act({ kind: 'confirm' }, 'player')
  act({ kind: 'lock' })
  for (let i = 0; i < 15; i++) {
    const m = s.fixtures[i]
    expect(m.a + m.b).not.toContain('winner')
    for (const side of ['a', 'b'] as const) {
      if (i < 8) {
        act({ kind: 'cash', side }, 'staff')
        expect(() => act({ kind: 'cash', side })).toThrow()
      }
      if (i < 12) act({ kind: 'check', side, present: true }, 'staff')
    }
    const frame = { kind: 'frame', side: 'a', margin: 3, reason: null } as const
    act({ kind: 'frame', side: 'a', margin: null, reason: 'Concession' })
    expect(() => act({ kind: 'approve' })).toThrow()
    for (let n = 1; n < (i === 14 ? 4 : 3); n++) act(frame, 'staff')
    expect(() => act(frame)).toThrow()
    expect(() => act({ kind: 'approve' }, 'staff')).toThrow()
    act({ kind: 'approve' })
  }
  expect(s.pot).toBe(1600)
  expect(s.phase).toBe('Reconciliation')
  act({ kind: 'finish' })
  expect(s.phase).toBe('Complete')
  expect(() => act({ kind: 'start', monday: '2027-02-15' })).toThrow()
})
