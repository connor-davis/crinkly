import { useEffect, useState } from "react";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Slider } from "../../components/ui/slider";
import { minutesOf, timeOf, type Round } from "../../domain/format";
import { TimePicker } from "./TimePicker";
import { DatePicker } from "./WeekPicker";

// A whole-number field. It keeps what is typed, and only passes on a value inside the limits.
export function Num({
  label,
  caption,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  caption?: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const n = Number(text);
  const ok = text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max;
  return (
    <div className="flex min-w-0 flex-col justify-end">
      <Label className="grid gap-1">
        {caption ?? label}
        <Input
          aria-label={caption ? label : undefined}
          type="text"
          inputMode="numeric"
          value={text}
          aria-invalid={!ok}
          onBlur={() => {
            if (!ok) setText(String(value));
          }}
          onChange={(e) => {
            setText(e.target.value);
            const next = Number(e.target.value);
            if (
              e.target.value.trim() !== "" &&
              Number.isInteger(next) &&
              next >= min &&
              next <= max
            )
              onChange(next);
          }}
        />
      </Label>
      <Slider
        labels={["Adjust " + label]}
        min={min}
        max={max}
        value={[value]}
        format={(n) =>
          label === "Entry fee in rand"
            ? "R" + n
            : label.includes("%") || label.startsWith("Place ")
              ? n + "%"
              : String(n)
        }
        onValueChange={([next]) => {
          setText(String(next));
          onChange(next);
        }}
      />
    </div>
  );
}

// The plan for one round: its days, start, finish, match length, tables and race.
export function RoundPlan({
  r,
  movable,
  monday,
  onChange,
}: {
  r: Round;
  movable: boolean;
  monday: string;
  onChange: (patch: Partial<Round>) => void;
}) {
  return (
    <fieldset className="grid gap-3 border-t pt-3">
      <legend className="font-semibold">{r.name}</legend>
      {movable && (
        <DatePicker
          label={r.name + " day"}
          value={r.date}
          minimum={monday}
          onChange={(date) => onChange({ date })}
        />
      )}
      <div className="grid grid-cols-2 gap-3">
        <TimePicker
          label={r.name + " start"}
          caption="Start"
          value={r.start}
          onChange={(start) => onChange({ start })}
        />
        <TimePicker
          label={r.name + " finish"}
          caption="Latest finish"
          value={r.finish}
          onChange={(finish) => onChange({ finish })}
        />
        <div className="col-span-2">
          <Slider
            labels={[r.name + " start time", r.name + " finish time"]}
            value={[minutesOf(r.start), minutesOf(r.finish)]}
            min={0}
            max={1439}
            format={timeOf}
            minStepsBetweenThumbs={1}
            onValueChange={([start, finish]) =>
              onChange({ start: timeOf(start), finish: timeOf(finish) })
            }
          />
        </div>
        <Num
          label={r.name + " minutes per match"}
          caption="Minutes per match"
          value={r.minutes}
          min={15}
          max={180}
          onChange={(minutes) => onChange({ minutes })}
        />
        <Num
          label={r.name + " tables"}
          caption="Tables"
          value={r.tables}
          min={1}
          max={8}
          onChange={(tables) => onChange({ tables })}
        />
        {r.days ? null : (
          <Num
            label={r.name + " race to (frames)"}
            caption="Race to (frames)"
            value={r.race}
            min={1}
            max={9}
            onChange={(race) => onChange({ race })}
          />
        )}
      </div>
    </fieldset>
  );
}
