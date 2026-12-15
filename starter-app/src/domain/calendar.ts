// The timing rules for one competition week, from Monday to the Friday finals.
import { z } from "zod";

// Lengths of one day and one hour, in milliseconds.
const day = 86400000,
  hour = 3600000;

// Works out every deadline and match time for the week that starts on `monday`.
// It refuses any date that is not a Monday, because the schedule depends on it.
export function calendar(monday: string) {
  z.iso.date().parse(monday);

  // Midnight on the Monday, in South African time (UTC+2).
  const start = Date.parse(monday + "T00:00:00+02:00");
  // Stop early if the date is not a Monday in South African time.
  if (new Date(start + 2 * hour).getUTCDay() !== 1)
    throw Error("Competition must start on Monday");

  // Helper: a time that is `offset` days after the start, at hour `h`.
  const at = (offset: number, h: number) => start + offset * day + h * hour;
  return {
    monday,
    start,

    // Registration windows. Returning players go first, then the public.
    priorityOpen: at(-7, 12),
    priorityClose: at(-6, 20),
    publicOpen: at(-5, 12),
    close: at(-4, 20),
    release: at(-3, 12),
    swapDeadline: at(-1, 18),
    lock: at(-1, 20),
    nextEarliest: at(14, 0),

    // The eight first-round matches. They play in pairs, two per day.
    qualifiers: Array.from({ length: 8 }, (_, i) => {
      // The first match of each day starts at 17:00.
      const groupStart = at(Math.floor(i / 2), 17);
      // The second match of the day starts 90 minutes later.
      const kickoff = groupStart + (i % 2) * 1.5 * hour;
      return {
        id: "Q" + (i + 1),
        groupStart,
        kickoff,
        arrival: kickoff + hour / 2,
      };
    }),
    // Friday: the finals day, with its own match times.
    fridayArrival: at(4, 17),
    friday: [1050, 1090, 1130, 1170, 1210, 1255, 1300].map(
      (m) => at(4, 0) + m * 60000,
    ),
    playEnd: at(4, 22) + 40 * 60000,
    venueClose: at(4, 23),
  };
}

// The shape of the object that calendar() returns.
export type Calendar = ReturnType<typeof calendar>;

// When a player can check in for a match, and the last time they can arrive.
export function arrivalWindow(c: Calendar, index: number) {
  return {
    open: c.start + Math.min(4, Math.floor(index / 2)) * day,
    cutoff: index < 8 ? c.qualifiers[index].arrival : c.fridayArrival,
  };
}

// How long a lag (a short pause in play) lasts: five minutes.
export const lagDuration = 5 * 60000;

// A lag can only start if all five minutes fit before the daily stop.
// The daily stop is 22:40 in South African time.
export function canResumeLag(at: number) {
  // The full five minutes must fit before the daily 22:40 SAST stop.
  return (at + 2 * hour) % day <= (22 * 60 + 40) * 60000 - lagDuration;
}

// The time rules for one match: when it starts, how long it lasts and its last break time.
export function regulation(c: Calendar, index: number, firstBreak: number) {
  // Match length in minutes. The last matches are longer.
  const minutes = index === 14 ? 50 : index >= 12 ? 35 : 30;
  // Find the kickoff time. The first eight matches are on day one to four.
  const kickoff = index < 8 ? c.qualifiers[index].kickoff : c.friday[index - 8];

  // The match ends 90 minutes after kickoff, or at the Friday end time.
  const end =
    index < 8 ? kickoff + 90 * 60000 : (c.friday[index - 7] ?? c.playEnd);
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
