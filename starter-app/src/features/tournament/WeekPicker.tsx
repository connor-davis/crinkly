// Competition week plan and Monday date picker, with the Monday validation rule.
import { useState } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Calendar } from "../../components/ui/calendar";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "../../components/ui/popover";
import { calendar } from "../../domain/calendar";
import type { Format } from "../../domain/format";
import { upcomingMonday, weekDates } from "../../domain/week";

// Lists the key dates for the chosen competition week.
export function WeekPlan({
  monday,
  format,
}: {
  monday: string;
  format?: Format;
}) {
  // Work out all the dates for this week first.
  const week = weekDates(monday, format);

  return (
    <>
      <h2>Key dates</h2>
      <p>{week.range} · SAST</p>
      <ol className="milestones">
        {week.restWeek.map(([time, label]) => (
          <li key={label}>
            <strong>{label}</strong>
            <small>{time}</small>
          </li>
        ))}
      </ol>
    </>
  );
}

// Finds the earliest Monday a new week can start on, after the previous week's rest.
export function firstMonday(previous: string) {
  const earliest = upcomingMonday();
  if (!previous) return earliest;

  // Add 2 hours to the earliest date so timezone rounding cannot push it back a day.
  const next = new Date(calendar(previous).nextEarliest + 7200000)
    .toISOString()
    .slice(0, 10);
  return next > earliest ? next : earliest;
}

// Date box with a calendar popup that only allows valid competition Mondays.
export function MondayPicker({
  value,
  previous,
  label,
  onChange,
}: {
  value: string;
  previous: string;
  label: string;
  onChange: (s: string) => void;
}) {
  // Whether the calendar popup is open.
  const [open, setOpen] = useState(false);

  // Calendar cells represent civil dates. Keep local date parts intact in every browser zone.
  const selected = new Date(value + "T12:00:00");
  const min = new Date(firstMonday(previous) + "T00:00:00");

  // Turns a date into a readable English string, such as 5 January 2027.
  const format = (date: Date) =>
    date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  return (
    <div className="weekPicker">
      <span>{label}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            type="button"
            aria-label={label + ", " + format(selected)}
          >
            <CalendarDays aria-hidden />
            {format(selected)}
            <ChevronDown aria-hidden className="ml-auto" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label="Choose a competition Monday"
          collisionPadding={10}
          className="calendarPanel"
        >
          <Calendar
            mode="single"
            defaultMonth={selected}
            startMonth={min}
            selected={selected}
            required
            weekStartsOn={1}
            autoFocus
            disabled={[{ before: min }, { dayOfWeek: [0, 2, 3, 4, 5, 6] }]}
            onSelect={(date) => {
              onChange(
                [
                  date.getFullYear(),
                  String(date.getMonth() + 1).padStart(2, "0"),
                  String(date.getDate()).padStart(2, "0"),
                ].join("-"),
              );
              setOpen(false);
            }}
          />
          <p>
            Choose a Monday from {format(min)} to allow a full{" "}
            {previous ? "rest and registration" : "registration"} week.
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}

// Checks the text is a real YYYY-MM-DD date that falls on a Monday.
export function validMonday(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    new Date(value + "T00:00:00Z").getUTCDay() === 1
  );
}
