// Shared demo calendar, Johannesburg date formatting and fixture helpers for the operations workspaces.
import type { Match } from "../../app/model";
import { calendar } from "../../domain/calendar";
import {
  ids,
  minutesOf,
  race,
  roundOf,
  timeOf,
  type Format,
} from "../../domain/format";

// A fixed demo date, so the sample screens show the same schedule every time.
export const demoCalendar = calendar("2027-02-08");

// Formats dates in South African time, which is the time zone the event runs on.
const formatter = new Intl.DateTimeFormat("en-ZA", {
  timeZone: "Africa/Johannesburg",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// Turns a timestamp into a short local date and time for display.
export const localDate = (value: number) => formatter.format(value);

// True for the first-round qualifier fixtures.
export const isQualifier = (match: Match, format: Format) =>
  roundOf(format, ids(format).indexOf(match.id)) === 0;

// How many frames a player must win to take the match. The fixture id sets this.
export const raceTo = (match: Match, format: Format) => race(format, match.id);

// The check-in time for a match. A qualifier gets 30 minutes of grace. Later rounds
// check in half an hour before the round starts, with no grace period.
export const arrival = (match: Match, format: Format) =>
  isQualifier(match, format)
    ? timeOf(minutesOf(match.time) + 30)
    : timeOf(
        minutesOf(
          format.rounds[roundOf(format, ids(format).indexOf(match.id))].start,
        ) - 30,
      );

// The reasons an abnormal frame can be ruled. The first entry is a blank prompt.
export const abnormalReasons = [
  { value: "", label: "Choose a reason" },
  { value: "time", label: "Time limit decision" },
  { value: "concession", label: "Concession" },
  { value: "official", label: "Other official ruling" },
];

// The balls-remaining choices for a normal frame, from 0 to 7.
export const margins = Array.from({ length: 8 }, (_, value) => ({
  value: String(value),
  label: String(value),
}));
