// Rules about how tournaments share the calendar.
import { calendar } from "./calendar";
import type { Format } from "./format";

// The parts of a tournament the overlap check needs.
export type Slot = {
  // Monday of the playing week, as "YYYY-MM-DD".
  monday: string;
  // True when the organiser lets other tournaments share these dates.
  allowOverlap: boolean;
  // The tournament's format, which sets its last play day.
  format?: Format;
};

// The time a tournament takes up: from priority registration opening
// until the venue closes on finals night.
export function window(monday: string, format?: Format) {
  const c = calendar(monday, format);
  return { from: c.priorityOpen, to: c.venueClose };
}

// True when two tournaments take up some of the same time.
export function sharesDates(a: Slot, b: Slot) {
  const x = window(a.monday, a.format);
  const y = window(b.monday, b.format);
  return x.from < y.to && y.from < x.to;
}

// Finds the first tournament that blocks a new one.
// A clash only counts when either tournament keeps its dates to itself.
export function blocker<T extends Slot>(next: Slot, others: T[]) {
  return others.find(
    (other) =>
      sharesDates(next, other) && !(next.allowOverlap && other.allowOverlap),
  );
}

// The phases after which a tournament takes no more part in the calendar.
export const finishedPhases = ["Complete", "Abandoned", "Cancelled"];

// True when a tournament has finished, was abandoned or was cancelled.
export const finished = (phase: string) => finishedPhases.includes(phase);

// Makes a tournament id from its Monday and the request id: "2027-02-08-1a2b3c".
// The same request always gives the same id, so a retried request cannot make a second tournament.
export function tournamentId(monday: string, key: string) {
  const hex = (key.replace(/[^0-9a-f]/g, "") + "000000").slice(0, 6);
  return monday + "-" + hex;
}

// The pattern every tournament id must follow.
export const tournamentIdPattern = /^\d{4}-\d\d-\d\d-[0-9a-f]{6}$/;
