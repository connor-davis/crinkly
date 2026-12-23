// Hook that refreshes the displayed event timetable at local time boundaries.
import { useState, useEffect } from "react";
import { timed } from "../../app/firebase";
import { calendar } from "../../domain/calendar";
import type { Desk } from "../../domain/desk";

// Refresh the displayed timetable only at local boundaries. The organiser
// independently checks the server timestamp of every submitted decision.
export function useEventTime(
  d: Pick<
    Desk,
    "monday" | "format" | "phase" | "offers" | "confirmBy" | "dayChecks"
  >,
) {
  // The current time, updated when the next timetable boundary passes.
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    // Only run the timer in the phases that show a timetable and when a week is set.
    if (
      !timed ||
      !d.monday ||
      !["Registration", "Draw review", "Confirmation", "Playing"].includes(
        d.phase,
      )
    )
      return;

    // Every moment that changes what the screen should show.
    const c = calendar(d.monday, d.format);
    const times = [
      c.priorityOpen,
      c.priorityClose + 1,
      c.publicOpen,
      c.close + 1,
      c.release,
      c.swapDeadline,
      c.swapDeadline + 1,
      c.lock,
      ...(d.offers ?? []).map((o) => o.deadline + 1),
      (d.confirmBy ?? 0) + 1,
      ...(d.dayChecks ?? []).flatMap((c) => [c.open, c.deadline + 1]),
    ];
    // Timer id, so the next refresh can cancel the one before it.
    let next: ReturnType<typeof setTimeout>;

    // Update the time now, then schedule the next update for the next boundary.
    function refresh() {
      clearTimeout(next);
      const at = Date.now();
      setNow(at);
      const boundary = Math.min(...times.filter((t) => t > at));
      if (Number.isFinite(boundary))
        next = setTimeout(refresh, Math.min(2_000_000_000, boundary - at));
    }

    refresh();
    document.addEventListener("visibilitychange", refresh);

    // Clean up the timer and listener when the screen goes away.
    return () => {
      clearTimeout(next);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [d.monday, d.format, d.phase, d.offers, d.confirmBy, d.dayChecks]);

  return now;
}
