import { createContext } from 'react'
import { calendar } from './domain/calendar'
export function weekDates(monday = '2027-02-08') {
  const c = calendar(monday)
  const fmt = (value: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Johannesburg',
      ...options,
    }).format(value)
  const dates = Array.from({ length: 5 }, (_, i) => {
    const t = c.start + 86400000 * i
    return {
      day: fmt(t, { weekday: 'long' }),
      date: fmt(t, { day: '2-digit' }),
      month: fmt(t, { month: 'long' }),
    }
  })
  const range = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Johannesburg',
  }).formatRange(c.start, c.fridayArrival)
  const at = (value: number) =>
    fmt(value, {
      day: 'numeric',
      month: 'short',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
  return {
    dates,
    range,
    restWeek: [
      [
        at(c.priorityOpen) + ' – ' + at(c.priorityClose),
        'Returning reserve priority',
      ],
      [at(c.publicOpen) + ' – ' + at(c.close), 'Public registration'],
      [at(c.release), 'Approved draw release'],
      [
        at(c.swapDeadline),
        'Ordinary swaps and final offer confirmations close',
      ],
      [at(c.lock), 'Final lock'],
    ],
  }
}
export const Week = createContext(weekDates())
