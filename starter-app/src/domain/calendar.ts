import { z } from 'zod'

const day = 86400000,
  hour = 3600000
export function calendar(monday: string) {
  z.iso.date().parse(monday)
  const start = Date.parse(monday + 'T00:00:00+02:00')
  if (new Date(start + 2 * hour).getUTCDay() !== 1)
    throw Error('Competition must start on Monday')
  const at = (offset: number, h: number) => start + offset * day + h * hour
  return {
    monday,
    start,
    priorityOpen: at(-7, 12),
    priorityClose: at(-6, 20),
    publicOpen: at(-5, 12),
    close: at(-4, 20),
    release: at(-3, 12),
    swapDeadline: at(-1, 18),
    lock: at(-1, 20),
    nextEarliest: at(14, 0),
    qualifiers: Array.from({ length: 8 }, (_, i) => {
      const groupStart = at(Math.floor(i / 2), 17)
      const kickoff = groupStart + (i % 2) * 1.5 * hour
      return {
        id: 'Q' + (i + 1),
        groupStart,
        kickoff,
        arrival: kickoff + hour / 2,
      }
    }),
    fridayArrival: at(4, 17),
    friday: [1050, 1090, 1130, 1170, 1210, 1255, 1300].map(
      (m) => at(4, 0) + m * 60000,
    ),
    playEnd: at(4, 22) + 40 * 60000,
    venueClose: at(4, 23),
  }
}
export type Calendar = ReturnType<typeof calendar>
export function confirmationDeadline(event: Calendar, offeredAt: number) {
  if (
    !Number.isSafeInteger(offeredAt) ||
    offeredAt < event.release ||
    offeredAt >= event.swapDeadline
  )
    throw Error('Offer requires review')
  return Math.min(offeredAt + day, event.swapDeadline)
}
export function eligibility(
  event: Calendar,
  receivedAt: number,
  priorOverflow: boolean,
) {
  if (!Number.isSafeInteger(receivedAt)) throw Error('Invalid receipt time')
  if (
    priorOverflow &&
    receivedAt >= event.priorityOpen &&
    receivedAt <= event.priorityClose
  )
    return 'priority'
  if (receivedAt >= event.publicOpen && receivedAt <= event.close)
    return 'public'
  throw Error('Outside registration window')
}
