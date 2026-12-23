// Tournament dates and registration windows in Johannesburg time.
import { useState } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Calendar } from "../../components/ui/calendar";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "../../components/ui/popover";

import type { Format } from "../../domain/format";
import { weekDates } from "../../domain/week";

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

// Use civil date parts so a browser in another timezone cannot move a selection.
export function DatePicker({
  label,
  value,
  minimum,
  maximum,
  onChange,
}: {
  label: string;
  value: string;
  minimum: string;
  maximum?: string;
  onChange: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = value ? new Date(value + "T12:00:00") : undefined;
  const min = new Date(minimum + "T00:00:00");
  const max = maximum ? new Date(maximum + "T23:59:59") : undefined;
  const display = selected?.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }) ?? "Select date";
  return (
    <div className="weekPicker">
      <span>{label}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            type="button"
            aria-label={label + ", " + display}
          >
            <CalendarDays aria-hidden />
            {display}
            <ChevronDown aria-hidden className="ml-auto" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={"Choose " + label.toLowerCase()}
          collisionPadding={10}
          className="calendarPanel"
        >
          <Calendar
            mode="single"
            defaultMonth={selected??min}
            startMonth={min}
            endMonth={max}
            selected={selected}
            required
            weekStartsOn={1}
            autoFocus
            disabled={[{ before: min }, ...(max ? [{ after: max }] : [])]}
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
        </PopoverContent>
      </Popover>
    </div>
  );
}
