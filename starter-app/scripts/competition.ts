import { type Action, type Desk, prizes } from '../src/desk'
import { demoBoard, people, type Role } from '../src/demo'
import { stages, type Match } from '../src/model'
import { calendar } from '../src/domain/calendar'
import { allocate, type Entry } from '../src/domain/draw'

export function requireState(
  ok: unknown,
  msg = 'This action is unavailable at this stage.',
): asserts ok {
  if (!ok) throw new Error(msg)
}
type Side = 'a' | 'b'
export type State = Desk & {
  entries: (Entry & { name: string; sample: boolean })[]
  seats: string[]
  acknowledgements: string[]
  frames: {
    match: string
    winner: Side
    margin: number | null
    reason: string | null
  }[]
}
export function blank(): State {
  return {
    revision: 0,
    monday: '',
    phase: 'Setup',
    players: 0,
    waiting: 0,
    confirmed: 0,
    pot: 0,
    fixtures: [],
    current: 0,
    paid: [],
    attendance: {},
    activity: [],
    entries: [],
    seats: [],
    acknowledgements: [],
    frames: [],
  }
}
export const winner = (m: Match) => m.advance ?? (m.x > m.y ? 'a' : 'b')
export function ready(m: Match) {
  return Boolean(m.advance) || Math.max(m.x, m.y) === (m.id === 'Final' ? 4 : 3)
}
function advance(s: State, m: Match) {
  const stage = stages.findIndex((r) => r.ids.includes(m.id))
  const position = stages[stage].ids.indexOf(m.id)
  m.status = 'Approved'
  if (stage === 3) {
    s.phase = 'Reconciliation'
    return
  }
  const target = s.fixtures.find(
    (x) => x.id === stages[stage + 1].ids[Math.floor(position / 2)],
  )!
  target[position % 2 ? 'b' : 'a'] = m[winner(m)]
  s.current++
  if (s.current === 8) s.attendance = {}
}
export function apply(state: State, uid: string, role: Role, a: Action) {
  let s = structuredClone(state)
  const admin = role === 'organiser'
  if (a.kind === 'role') {
    requireState(
      admin && uid !== a.target,
      'Only another organiser may change a role.',
    )
    requireState(
      !s.entries.some((e) => e.player === a.target) || s.phase === 'Complete',
      'A registered player must finish the tournament first.',
    )
    return s
  }
  if (a.kind === 'start') {
    requireState(admin && ['Setup', 'Complete'].includes(s.phase))
    const c = calendar(a.monday)
    requireState(
      !s.monday || c.start >= calendar(s.monday).nextEarliest,
      'Keep a full rest week.',
    )
    return { ...blank(), monday: a.monday, phase: 'Registration' as const }
  }
  requireState(s.monday)
  const c = calendar(s.monday)
  // Rehearsal stages use fixed calendar milestones. Server timestamps record real action order.
  if (a.kind === 'join' || a.kind === 'fill') {
    requireState(s.phase === 'Registration')
    function add(
      player: string,
      name: string,
      available: number[],
      sample: boolean,
    ) {
      requireState(new Set(available).size === available.length)
      requireState(
        !s.entries.some(
          (e) =>
            e.player === player || e.name.toLowerCase() === name.toLowerCase(),
        ),
        'Duplicate entry or display name.',
      )
      s.entries.push({
        id: player,
        player,
        name,
        available,
        receivedAt: c.publicOpen + s.entries.length,
        friday: true,
        sample,
      })
      s.players++
    }
    if (a.kind === 'join') {
      requireState(role === 'player' && s.players < 64)
      add(uid, a.name, a.slots, false)
    } else {
      requireState(admin && s.players < 20)
      for (const [i, n] of [
        ...people,
        'Rosa B.',
        'Max P.',
        'Finn V.',
        'Tina R.',
        'Jude K.',
      ].entries()) {
        if (s.players >= 20) break
        if (!s.entries.some((e) => e.name.toLowerCase() === n.toLowerCase()))
          add('sample-' + i, n, [0, 1, 2, 3, 4, 5, 6, 7], true)
      }
    }
  } else if (a.kind === 'draw') {
    requireState(admin && s.phase === 'Registration')
    const allocation = allocate(
      c,
      s.entries.map(({ name, sample, ...e }) => e),
      new Set(),
      new Map(),
      [],
    )
    requireState(
      allocation.complete,
      'A complete draw requires 16 compatible entries.',
    )
    s.seats = allocation.seats.map((e) => e!.player)
    s.waiting = allocation.waiting.length
    const label = (i: number) =>
      s.entries.find((e) => e.player === s.seats[i])!.name
    s.fixtures = demoBoard.matches.map(({ id, day, time }, i) => {
      const stage = stages.findIndex((r) => r.ids.includes(id))
      const index = stages[stage].ids.indexOf(id) * 2
      const slot = (k: number) =>
        stage ? stages[stage - 1].ids[index + k] + ' winner' : label(i * 2 + k)
      return {
        id,
        day,
        time,
        a: slot(0),
        b: slot(1),
        x: 0,
        y: 0,
        status: 'Scheduled',
      }
    })
    s.phase = 'Draw review'
  } else if (a.kind === 'release') {
    requireState(admin && s.phase === 'Draw review')
    s.phase = 'Confirmation'
  } else if (a.kind === 'confirm' || a.kind === 'confirmSamples') {
    requireState(s.phase === 'Confirmation')
    if (a.kind === 'confirm') {
      requireState(
        role === 'player' &&
          s.seats.includes(uid) &&
          !s.acknowledgements.includes(uid),
      )
      s.acknowledgements.push(uid)
    } else {
      requireState(admin)
      for (const e of s.entries)
        if (
          e.sample &&
          s.seats.includes(e.player) &&
          !s.acknowledgements.includes(e.player)
        )
          s.acknowledgements.push(e.player)
    }
    s.confirmed = s.acknowledgements.length
  } else if (a.kind === 'lock') {
    requireState(admin && s.phase === 'Confirmation' && s.confirmed === 16)
    s.phase = 'Playing'
  } else if (a.kind === 'finish') {
    requireState(
      admin &&
        s.phase === 'Reconciliation' &&
        s.fixtures.every((m) => m.status === 'Approved'),
    )
    s.phase = 'Complete'
  } else {
    requireState((admin || role === 'staff') && s.phase === 'Playing')
    const m = s.fixtures[s.current]
    const qualifier = s.current < 8
    if (a.kind === 'check' || a.kind === 'cash') {
      const name = m[a.side]
      requireState(m.status === 'Scheduled')
      if (a.kind === 'cash') {
        requireState(
          qualifier && !s.paid.includes(name),
          'This entry is already paid.',
        )
        s.paid.push(name)
        s.pot += 100
      } else {
        requireState(qualifier || s.current < 12)
        requireState(
          !a.present || s.paid.includes(name),
          'Record the R100 cash fee before play.',
        )
        s.attendance[name] = a.present
        const first = s.attendance[m.a],
          second = s.attendance[m.b]
        if (first !== undefined && second !== undefined && first !== second) {
          m.advance = first ? 'a' : 'b'
          m.status = 'Provisional'
        }
      }
    } else if (a.kind === 'frame') {
      requireState(
        !ready(m) &&
          s.attendance[m.a] &&
          s.attendance[m.b] &&
          s.paid.includes(m.a) &&
          s.paid.includes(m.b),
        'Both players must check in and pay.',
      )
      requireState(
        (a.margin === null) === (a.reason !== null),
        'Record either a margin or an abnormal reason.',
      )
      if (a.reason === 'Lag')
        requireState(m.x === m.y && m.x === (m.id === 'Final' ? 3 : 2))
      s.frames.push({
        match: m.id,
        winner: a.side,
        margin: a.margin,
        reason: a.reason,
      })
      m[a.side === 'a' ? 'x' : 'y']++
      m.status = 'Provisional'
    } else if (a.kind === 'approve') {
      requireState(admin && m.status === 'Provisional' && ready(m))
      advance(s, m)
    } else requireState(false)
  }
  return s
}
export function verify(s: State) {
  const { champion, runnerUp } = prizes(s.pot)
  requireState(
    new Set(s.paid).size === s.paid.length &&
      s.paid.length * 100 === s.pot &&
      champion + runnerUp === s.pot,
  )
  requireState(
    s.seats.length === new Set(s.seats).size &&
      s.confirmed === new Set(s.acknowledgements).size,
  )
  for (const m of s.fixtures) {
    const frames = s.frames.filter((f) => f.match === m.id)
    requireState(
      frames.length === m.x + m.y &&
        frames.filter((f) => f.winner === 'a').length === m.x,
    )
    requireState(m.status !== 'Approved' || ready(m))
  }
}
export function project(s: State, role: Role, uid: string): Desk {
  const { entries, seats, acknowledgements, frames, activity, ...d } = s
  if (role === 'organiser') return { ...d, activity }
  if (role === 'staff')
    return {
      ...d,
      fixtures: ['Playing', 'Reconciliation', 'Complete'].includes(s.phase)
        ? d.fixtures
        : [],
    }
  const index = seats.indexOf(uid)
  const seat =
    index >= 0 && !['Registration', 'Draw review'].includes(s.phase)
      ? 'Q' + (1 + Math.floor(index / 2))
      : ''
  return {
    ...d,
    paid: [],
    attendance: {},
    fixtures: [],
    entry: entries.find((e) => e.player === uid)?.name ?? '',
    seat,
    accepted: acknowledgements.includes(uid),
  }
}
