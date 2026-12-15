// Rules about how tournaments share the calendar.
import { calendar } from "./calendar";

// The parts of a tournament the overlap check needs.
export type Slot = {
  // Monday of the playing week, as "YYYY-MM-DD".
  monday: string;
  // True when the organiser lets other tournaments share these dates.
  allowOverlap: boolean;
};

// The time a tournament takes up: from priority registration opening
// until the venue closes on finals night.
export function window(monday: string) {
  const c = calendar(monday);
  return { from: c.priorityOpen, to: c.venueClose };
}

// True when two tournaments take up some of the same time.
export function sharesDates(a: string, b: string) {
  const x = window(a);
  const y = window(b);
  return x.from < y.to && y.from < x.to;
}

// Finds the first tournament that blocks a new one.
// A clash only counts when either tournament keeps its dates to itself.
export function blocker<T extends Slot>(next: Slot, others: T[]) {
  return others.find(
    (other) =>
      sharesDates(next.monday, other.monday) &&
      !(next.allowOverlap && other.allowOverlap),
  );
}
