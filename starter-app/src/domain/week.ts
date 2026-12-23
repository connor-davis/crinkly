// Week helpers: finds the next competition Monday and builds the week's date labels.
import { createContext } from "react";
import { calendar } from "./calendar";
import { dateOf, dayName, settingsFor, type Format } from "./format";

// The first knockout round can run on several nights. Keep the short
// weekday wording for a single night and disambiguate repeat weekdays.
export function knockoutCheckIns(format: Format) {
  const round = format.rounds[1];
  const dates = round.days ?? [round.date];
  return dates.map((date) => ({
    date,
    label:
      dates.length === 1
        ? dayName(date)
        : new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", {
            timeZone: "Africa/Johannesburg",
            weekday: "short",
            day: "numeric",
            month: "short",
          }),
    start: settingsFor(round, date).start,
  }));
}

export function knockoutAgreement(format: Format) {
  const checks = knockoutCheckIns(format);
  if (checks.length > 1)
    return (
      "I can check in for my assigned knockout match (" +
      checks.map((c) => c.label + " by " + c.start).join(" or ") +
      ") and attend the remaining rounds if I advance."
    );
  const later = format.rounds
    .slice(1)
    .some((r) => (r.days ?? [r.date]).some((date) => date !== checks[0].date));
  return (
    "I can check in on " +
    checks[0].label +
    " by " +
    checks[0].start +
    (later ? " and attend the remaining knockout dates if I advance" : "")
  );
}

// Finds the next Monday that a competition can start on, as a YYYY-MM-DD date.
// Before noon on a Monday, the same Monday is still allowed.
// Times are shifted by 2 hours to match South African time.
export function upcomingMonday(now = Date.now()) {
  const local = new Date(now + 7200000);
  const days = (8 - local.getUTCDay()) % 7;
  // Monday can still be used if it is before noon on the same day.
  const canOpenToday =
    days === 0 &&
    now <= Date.parse(local.toISOString().slice(0, 10) + "T12:00:00+02:00");
  local.setUTCDate(local.getUTCDate() + 7 + (canOpenToday ? 0 : days || 7));
  return local.toISOString().slice(0, 10);
}

// Builds the labels shown for a week: the five days, the date range and the timetable.
// With no Monday given, it uses the upcoming one and marks the week as not scheduled.
// Matches that were moved add their new days.
export function weekDates(
  monday?: string,
  format?: Format,
  matches: readonly { startsAt?: number }[] = [],
) {
  // A tournament with a set Monday is scheduled. Otherwise its dates are not announced.
  const scheduled = !!monday;
  monday ??= upcomingMonday();
  const c = calendar(monday, format);

  // Formats a time in South African time, using the given display options.
  const fmt = (value: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Johannesburg",
      ...options,
    }).format(value);

  // One row for each play day: name, day number and month.
  const moved = matches.flatMap((m) => m.startsAt ?? []);
  const playDays = [
    ...new Set([
      ...c.format.rounds.flatMap((r) => r.days ?? [r.date]),
      ...moved.map(dateOf),
    ]),
  ].sort();
  const dates = playDays.map((date) => {
    const t = Date.parse(date + "T00:00:00+02:00");
    return {
      iso: date,
      day: fmt(t, { weekday: "long" }),
      date: fmt(t, { day: "2-digit" }),
      month: fmt(t, { month: "long" }),
    };
  });

  // The text for the whole week, for example "1 to 5 December 2026".
  const range = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  }).formatRange(c.start, Math.max(c.playEnd, ...moved));

  // Short label for one moment, such as "Mon 7 Dec, 12:00".
  const at = (value: number) =>
    fmt(value, {
      day: "numeric",
      month: "short",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  return {
    dates,
    scheduled,
    range,
    // Registration uses the week before the tournament Monday; without dates show its usual windows.
    restWeek: !scheduled
      ? [
          ["Mon 12:00 – Tue 20:00", "Returning reserve priority"],
          ["Wed 12:00 – Thu 20:00", "Public registration"],
          ["Fri 12:00", "Approved draw release"],
          ["Sun 18:00", "Ordinary swaps and final offer confirmations close"],
          ["Sun 20:00", "Final lock"],
        ]
      : [
          [
            at(c.priorityOpen) + " – " + at(c.priorityClose),
            "Returning reserve priority",
          ],
          [at(c.publicOpen) + " – " + at(c.close), "Public registration"],
          [at(c.release), "Approved draw release"],
          [
            at(c.swapDeadline),
            "Ordinary swaps and final offer confirmations close",
          ],
          [at(c.lock), "Final lock"],
        ],
  };
}

// React context: true when the page is the public view. It defaults to false.
export const PublicView = createContext(false);

// React context: the current week's labels. It defaults to the upcoming week.
export const Week = createContext(weekDates());
