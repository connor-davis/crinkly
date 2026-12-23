// Match time helpers: check-in windows, deadline text and a clock that updates at each deadline.
import { useEffect, useState } from "react";
import {
  arrivalWindow,
  autoSettleGrace,
  calendar,
  times,
  type Placed,
} from "../../domain/calendar";
import type { Format } from "../../domain/format";
import { timed } from "../../app/firebase";

// Date and time format for match deadlines, in South African time.
const format = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Johannesburg",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

// Turns a timestamp into a short South African date and time for the screen.
export const deadline = (time: number) => format.format(time);

// Works out whether a player can check in now, or can be marked absent, for one match.
// A first-round match plays in the slot it was drawn into.
export function arrivalStatus(
  monday: string,
  index: number,
  now: number,
  format?: Format,
  match?: Placed,
) {
  // The check-in window for this match, and whether we are before or after it.
  const { open, cutoff } = arrivalWindow(
    calendar(monday, format),
    index,
    match,
  );
  const early = timed && now < open;
  const late = timed && now > cutoff;
  const closed = timed && now > cutoff + autoSettleGrace;

  // The buttons and the label text that depend on those checks.
  return {
    canArrive: !early && !closed,
    canMarkAbsent: !timed || late,
    label: early
      ? "Check-in opens " + deadline(open) + " SAST."
      : late && !closed
        ? "Arrival cutoff was " +
          deadline(cutoff) +
          ". Staff can record arrivals until " +
          deadline(cutoff + autoSettleGrace) +
          " SAST."
        : (closed ? "Check-in closed " : "Check in by ") +
          deadline(cutoff) +
          " SAST.",
  };
}

// Schedule the next local UI change only. Firestore submission times decide
// each action, including after a phone has slept through a deadline.
// Returns the current time, updated at each match deadline (or every 250 ms when ticking).
// A match that was moved (startsAt) adds its own moments.
export function useMatchTime(
  monday: string,
  ticking = false,
  format?: Format,
  index = 0,
  match?: Placed,
) {
  const startsAt = match?.startsAt;

  // The current time, kept fresh for the screen.
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    // No timer is needed when there is no week or the screen does not need live time.
    if (!monday || (!timed && !ticking)) return;

    // Every moment in the match day that changes what the screen should show.
    // Each qualifier slot and each knockout match has a check-in window, a kickoff and a clock limit.
    const c = calendar(monday, format);
    const moved =
      startsAt === undefined
        ? undefined
        : times(c, index, { slot: match?.slot, startsAt });
    const boundaries = [
      ...(moved
        ? [
            [
              moved.open,
              moved.arrival + 1,
              moved.arrival + autoSettleGrace + 1,
              moved.kickoff,
              moved.end - 600000,
            ],
          ]
        : []),
      ...c.slots.map((s) => [
        s.open,
        s.arrival + 1,
        s.arrival + autoSettleGrace + 1,
        s.at,
        s.at + s.minutes * 60000 - 600000,
      ]),
      ...c.knockouts.map((k) => [
        k.open,
        k.arrival + 1,
        k.arrival + autoSettleGrace + 1,
        k.at,
        k.end - 600000,
      ]),
    ].flat();

    // Timer id, so the next refresh can cancel the one before it.
    let timer: ReturnType<typeof setTimeout>;

    // Update the time now, then schedule the next update.
    function refresh() {
      clearTimeout(timer);
      const at = Date.now();
      setNow(at);

      // A hidden tab does not need to tick. The visibility listener wakes it later.
      if (document.hidden) return;
      const next = ticking
        ? at + 250
        : Math.min(...boundaries.filter((t) => t > at));

      // Browsers cap timer delays, so the delay is clamped to a safe maximum.
      if (Number.isFinite(next))
        timer = setTimeout(refresh, Math.min(next - at, 2000000000));
    }

    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);

    // Clean up the timer and listeners when the screen goes away.
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [monday, ticking, format, index, match?.slot, startsAt]);

  return now;
}
