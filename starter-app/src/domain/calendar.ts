// The timing rules for one tournament: the registration windows, and every kickoff from its format.
import { z } from "zod";
import {
  defaultFormat,
  defaultRegistration,
  addDays,
  dateOf,
  knockoutTimes,
  matchDay,
  minutesOf,
  moment,
  roundOf,
  roundSize,
  slots as formatSlots,
  type Format,
} from "./format";

// Lengths of one day, one hour and one minute, in milliseconds.
const day = 86400000,
  hour = 3600000,
  minute = 60000;

// Staff get ten minutes to record arrivals before the processor settles a no-show.
export const autoSettleGrace = 10 * minute;

// 'monday' is the existing storage key for the first day, now any weekday.
export function calendar(monday: string, format?: Format) {
  z.iso.date().parse(monday);

  // Midnight on the first day, in South African time (UTC+2).
  const start = Date.parse(monday + "T00:00:00+02:00");

  // Helper: a time that is `offset` days after the start, at hour `h`.
  const at = (offset: number, h: number) => start + offset * day + h * hour;
  const plan = format ?? defaultFormat(monday);
  const dates = plan.registration ?? defaultRegistration(monday);
  const knockouts = knockoutTimes(plan);
  const last = plan.rounds.at(-1)!;
  return {
    monday,
    start,
    format: plan,

    // Registration windows. Returning players go first, then the public.
    priorityOpen: moment(dates.priorityOpen, "12:00"),
    priorityClose: moment(dates.priorityClose, "20:00"),
    publicOpen: moment(dates.publicOpen, "12:00"),
    close: moment(dates.close, "20:00"),
    release: moment(addDays(dates.close, 1), "12:00"),
    swapDeadline: at(-1, 18),
    lock: at(-1, 20),
    nextEarliest: at(14, 0),

    // Every qualifier kickoff. A slot holds as many matches as there are tables.
    // The first match of a day's group starts the group, and a player may arrive up to half an hour late.
    slots: formatSlots(plan).map((slot, i, all) => ({
      ...slot,
      arrival: slot.at + minute * 30,
      groupStart: all.find((other) => other.date === slot.date)!.at,
      open: moment(slot.date, "00:00"),
    })),

    // Every match after the qualifiers: its kickoff, its end and the roll call before the first of the round.
    knockouts: knockouts.map((k) => ({
      ...k,
      arrival: moment(k.date, matchDay(plan, k.index).start),
      open: moment(k.date, "00:00"),
    })),

    // The daily stop, and the last moment of the last play day.
    stop: minutesOf(last.finish),
    playEnd: moment(last.date, last.finish),
    venueClose: moment(last.date, "23:00"),
  };
}

// The shape of the object that calendar() returns.
export type Calendar = ReturnType<typeof calendar>;

// Where a first-round match plays. A match that has been drawn carries its slot. Before a draw,
// match n plays in slot n.
// A match an organiser moved carries its own kickoff.
export type Placed = { slot?: number; startsAt?: number };

// When a match starts, ends and when its players must arrive by.
export function times(c: Calendar, index: number, m?: Placed) {
  const plan = planned(c, index, m);
  if (m?.startsAt === undefined) return plan;

  // A moved match keeps its length. Players may arrive until its new start, or later if the plan allowed it.
  const by = m.startsAt - plan.kickoff;
  const arrival = Math.max(plan.arrival + by, m.startsAt);
  return {
    open: moment(dateOf(arrival), "00:00"),
    arrival,
    kickoff: m.startsAt,
    end: plan.end + by,
  };
}

// The times the format gives a match, before any move.
function planned(c: Calendar, index: number, m?: Placed) {
  const first = roundSize(c.format, 0);
  if (index < first) {
    const slot = c.slots[m?.slot ?? index];
    return {
      open: slot.open,
      arrival: slot.arrival,
      kickoff: slot.at,
      end: slot.at + slot.minutes * minute,
    };
  }
  const k = c.knockouts[index - first];
  return { open: k.open, arrival: k.arrival, kickoff: k.at, end: k.end };
}

// When a player can check in for a match, and the last time they can arrive.
export function arrivalWindow(c: Calendar, index: number, m?: Placed) {
  const t = times(c, index, m);
  return { open: t.open, cutoff: t.arrival };
}

// How long a lag (a short pause in play) lasts: five minutes.
export const lagDuration = 5 * 60000;

// The daily stop is the finish of the last round. A match an organiser moved may go on until midnight.
export const dailyStop = (c: Calendar, m?: Placed) =>
  m?.startsAt === undefined ? c.stop * minute : day;

// A lag can only start if all five minutes fit before the daily stop.
export function canResumeLag(c: Calendar, at: number, m?: Placed) {
  return (at + 2 * hour) % day <= dailyStop(c, m) - lagDuration;
}

// The time rules for one match: when it starts, how long its clock runs and its last break time.
// The clock runs for the match slot less a ten minute margin, and never more than 30 minutes in the qualifiers.
export function regulation(
  c: Calendar,
  index: number,
  firstBreak: number,
  m?: Placed,
) {
  const r = roundOf(c.format, index);
  const { kickoff, end } = times(c, index, m);
  const slot = (end - kickoff) / minute;
  const minutes = r ? slot - 10 : Math.min(30, slot - 10);
  return {
    kickoff,
    minutes,
    // Keep 10 minutes free before the end of the match.
    slotLimit: end - 10 * 60000,
    deadline: Math.min(firstBreak + minutes * 60000, end - 10 * 60000),
  };
}

// The last moment a player can confirm an offer. It is one day after the offer,
// but never later than the swap deadline.
export function confirmationDeadline(event: Calendar, offeredAt: number) {
  // Refuse offers made outside the allowed window.
  if (
    !Number.isSafeInteger(offeredAt) ||
    offeredAt < event.release ||
    offeredAt >= event.swapDeadline
  )
    throw Error("Offer requires review");
  return Math.min(offeredAt + day, event.swapDeadline);
}

// Decides which registration window a sign-up falls in.
// Returning players in the priority window are 'priority'. Others in the public window are 'public'.
export function eligibility(
  event: Calendar,
  receivedAt: number,
  priorOverflow: boolean,
) {
  // Refuse times that are not valid whole numbers.
  if (!Number.isSafeInteger(receivedAt)) throw Error("Invalid receipt time");

  // Priority is only for players who overflowed last time and sign up in the priority window.
  if (
    priorOverflow &&
    receivedAt >= event.priorityOpen &&
    receivedAt <= event.priorityClose
  )
    return "priority";
  if (receivedAt >= event.publicOpen && receivedAt <= event.close)
    return "public";
  throw Error("Outside registration window");
}
