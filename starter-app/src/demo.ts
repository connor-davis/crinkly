export const eventId = 'winter-cup'
export const people = [
  'Thabo M.',
  'Alex W.',
  'Lerato N.',
  'Ethan K.',
  'Priya S.',
  'Sipho J.',
  'Mia D.',
  'Kyle B.',
  'Jamie L.',
  'Aisha P.',
  'Neo T.',
  'Sam R.',
  'Nandi Z.',
  'Chris V.',
  'Luke F.',
  'Zoe C.',
]
export const qualifiers = Array.from({ length: 8 }, (_, i) => ({
  id: 'Q' + (i + 1),
  day: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'][Math.floor(i / 2)],
  time: i % 2 ? '18:30' : '17:00',
  a: people[2 * i],
  b: people[2 * i + 1],
  x: i % 2 ? 1 : 3,
  y: i % 2 ? 3 : 2,
  status: 'Approved',
}))
export const friday = [
  ['Q1', 'Q4'],
  ['Q5', 'Q8'],
  ['Q3', 'Q2'],
  ['Q7', 'Q6'],
  ['QF1', 'QF2'],
  ['QF3', 'QF4'],
  ['SF1', 'SF2'],
].map(([left, right], i) => {
  const entrant = (ref: string) => {
    const q = qualifiers.find((f) => f.id === ref)
    return q ? (q.x > q.y ? q.a : q.b) : ref + ' winner'
  }
  return {
    id: ['QF1', 'QF2', 'QF3', 'QF4', 'SF1', 'SF2', 'Final'][i],
    day: 'Friday',
    time: ['17:30', '18:10', '18:50', '19:30', '20:10', '20:55', '21:40'][i],
    a: entrant(left),
    b: entrant(right),
    x: i === 0 ? 2 : 0,
    y: i === 0 ? 1 : 0,
    status: i === 0 ? 'Provisional' : 'Scheduled',
  }
})
export const demoBoard = {
  published: true,
  matches: [...qualifiers, ...friday],
}
export const roles = ['player', 'staff', 'organiser'] as const
export type Role = (typeof roles)[number]
