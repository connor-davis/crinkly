import { TimePicker } from "./TimePicker";
import { useState } from "react";
import { Dialog } from "radix-ui";
import { X, Plus, ArrowRight } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Calendar, CalendarDayButton } from "../../components/ui/calendar";
import {
  bracketFor,
  layout,
  roundSize,
  realMatches,
  minutesOf,
  timeOf,
  hhmm,
  type Round,
  type Format,
} from "../../domain/format";
import "./playCalendar.css";

export type Block = {
  date: string;
  matches: number;
  minutes: number;
  tables: number;
  race: number;
  start: string;
  finish: string;
};
export type Allocation = Block[][];
const local = (d: string) => new Date(d + "T12:00:00");
const iso = (date: Date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
const show = (date: string) =>
  local(date).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
const assigned = (rows: Block[]) => rows.reduce((n, b) => n + b.matches, 0);
export function needs(places: number) {
  const f = { bracket: bracketFor(places, true) };
  return Array.from({ length: Math.log2(f.bracket) }, (_, i) =>
    i ? roundSize(f, i) : realMatches(f, places),
  );
}
export function asRounds(
  places: number,
  alloc: Allocation,
): Round[] | undefined {
  const counts = needs(places);
  if (counts.some((n, i) => n !== assigned(alloc[i] ?? []))) return;
  const start = alloc.flat()[0]?.date;
  if (!start) return;
  return layout(start, places, undefined, true).map((r, i) => {
    const blocks = alloc[i] ?? [];
    if (!blocks.length) return { ...r, date: start, days: [start] };
    const { date, start: open, finish, minutes, tables, race } = blocks[0];
    return {
      name: r.name,
      date,
      start: open,
      finish,
      minutes,
      tables,
      race,
      days: blocks.map((b) => b.date),
      settings: blocks.map(
        ({ date, start, finish, minutes, tables, matches }) => ({
          date,
          start,
          finish,
          minutes,
          tables,
          matches,
        }),
      ),
    };
  });
}
export function fromPlan(plan: Format): Allocation {
  return plan.rounds.map((r) =>
    (r.settings ?? []).flatMap((d) =>
      d.matches ? [{ ...d, matches: d.matches, race: r.race }] : [],
    ),
  );
}
export function MatchPlanner({
  places,
  allocation,
  minimum,
  onChange,
}: {
  places: number;
  allocation: Allocation;
  minimum: string;
  onChange: (rows: Allocation) => void;
}) {
  const counts = needs(places);
  const rounds = layout(minimum, places, undefined, true);
  const [editing, setEditing] = useState<number>();
  const [date, choose] = useState("");
  const current = counts.findIndex((n, i) => assigned(allocation[i] ?? []) < n);
  const index = editing ?? (current < 0 ? counts.length - 1 : current);
  const rows = allocation[index] ?? [];
  const left = counts[index] - assigned(rows);
  const previous = allocation.slice(0, index).flat().at(-1);
  const next = allocation.slice(index + 1).flat()[0];
  const active = rows.find((d) => d.date === date);
  const earliest = previous?.date ?? minimum;
  const [month, setMonth] = useState(() =>
    local(allocation.flat()[0]?.date ?? minimum),
  );
  function move(i: number, nextRows = allocation) {
    setEditing(i);
    requestAnimationFrame(() =>
      document
        .querySelector(".planner h2")
        ?.scrollIntoView({ block: "nearest" }),
    );
    setMonth(
      local(
        nextRows[i]?.[0]?.date ??
          nextRows.slice(0, i).flat().at(-1)?.date ??
          minimum,
      ),
    );
  }
  function save(block?: Block) {
    const updated = counts.map((_, i) => allocation[i] ?? []);
    const rest = rows.filter((b) => b.date !== date);
    updated[index] = block
      ? [...rest.map((b) => ({ ...b, race: block.race })), block].sort((a, b) =>
          a.date.localeCompare(b.date),
        )
      : rest;
    onChange(updated);
    choose("");
    const pending = counts.findIndex((n, i) => assigned(updated[i]) < n);
    if (pending >= 0 && assigned(updated[index]) === counts[index])
      move(pending, updated);
    if (pending < 0)
      requestAnimationFrame(() =>
        document
          .querySelector(".flowActions")
          ?.scrollIntoView({ block: "nearest" }),
      );
  }
  return (
    <div className="planner">
      <div>
        <h2 aria-live="polite">
          {left
            ? "Pick dates for " + rounds[index].name.toLowerCase()
            : "Review match dates"}
        </h2>
        <p role="status">
          {left
            ? left +
              " of " +
              counts[index] +
              " " +
              (left === 1 ? "match left" : "matches left") +
              ". Select a date to set the number of matches and times."
            : "All matches in this round have a date. Select a day to make changes."}
        </p>
        <div className="playCalendar">
          <Calendar
            weekStartsOn={1}
            month={month}
            onMonthChange={setMonth}
            startMonth={local(minimum)}
            disabled={(d) => {
              const day = iso(d);
              return (
                day < earliest ||
                !!(next && day > next.date) ||
                (!left && !rows.some((b) => b.date === day))
              );
            }}
            onDayClick={(d, mods) => {
              if (!mods.disabled) choose(iso(d));
            }}
            components={{
              DayButton: (props) => {
                const day = iso(props.day.date);
                const own = rows.find((b) => b.date === day);
                const all = allocation.flat().filter((b) => b.date === day);
                return (
                  <CalendarDayButton
                    {...props}
                    type="button"
                    data-play={own ? "first" : all.length ? "later" : undefined}
                    aria-label={[
                      props["aria-label"],
                      all.length
                        ? all.reduce((sum, b) => sum + b.matches, 0) +
                          " scheduled"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  >
                    {props.children}
                    {all.length > 0 && (
                      <small aria-hidden>
                        {own
                          ? own.matches + "×"
                          : all.reduce((sum, b) => sum + b.matches, 0) + "×"}
                      </small>
                    )}
                  </CalendarDayButton>
                );
              },
            }}
          />
        </div>
      </div>
      <div className="roundSummary">
        <h3>Match plan</h3>
        {counts.map((count, i) => (
          <div key={i}>
            <button
              type="button"
              className="roundSelect"
              disabled={!count || (current >= 0 && i > current)}
              aria-pressed={i === index}
              onClick={() => move(i)}
            >
              <span>{rounds[i].name}</span>
              <strong>
                {count ? assigned(allocation[i] ?? []) + "/" + count : "4 byes"}
              </strong>
            </button>
            {(allocation[i] ?? []).map((row) => (
              <button
                type="button"
                className="daySummary"
                key={row.date}
                onClick={() => {
                  move(i);
                  choose(row.date);
                }}
              >
                {show(row.date)} · {row.start}–{row.finish} · {row.matches}×
              </button>
            ))}
          </div>
        ))}
      </div>
      {date && (
        <EditBlock
          date={date}
          round={rounds[index].name}
          current={active}
          maximum={left + (active?.matches ?? 0)}
          last={rows.at(-1) ?? previous}
          earliest={previous?.date === date ? previous.finish : undefined}
          latest={next?.date === date ? next.start : undefined}
          race={rows[0]?.race}
          save={save}
          close={() => choose("")}
        />
      )}
    </div>
  );
}
function EditBlock({
  date,
  round,
  current,
  maximum,
  last,
  earliest,
  latest,
  race,
  save,
  close,
}: {
  date: string;
  round: string;
  current?: Block;
  maximum: number;
  last?: Block;
  earliest?: string;
  latest?: string;
  race?: number;
  save: (block?: Block) => void;
  close: () => void;
}) {
  const [values, set] = useState(() => ({
    matches: current?.matches.toString() ?? "",
    start: current?.start ?? "",
    finish: current?.finish ?? "",
    minutes: current?.minutes.toString() ?? "",
    tables: current?.tables.toString() ?? "",
    race: (current?.race ?? race)?.toString() ?? "",
  }));
  const { start, finish } = values;
  const [matches, minutes, tables, frames] = [
    values.matches,
    values.minutes,
    values.tables,
    values.race,
  ].map(Number);
  const range = (n: number, min: number, max: number) =>
    Number.isInteger(n) && n >= min && n <= max;
  const valid =
    range(matches, 1, maximum) &&
    range(minutes, 15, 180) &&
    range(tables, 1, 8) &&
    range(frames, 1, 9) &&
    hhmm.safeParse(start).success;
  const end = valid
    ? minutesOf(start) + Math.ceil(matches / tables) * minutes
    : 0;
  const stop = finish || (end > 0 && end < 1440 ? timeOf(end) : "");
  const problem = valid
    ? earliest && start < earliest
      ? "Start at " + earliest + " or later."
      : end >= 1440
        ? "These matches run past midnight."
        : !stop || minutesOf(stop) < end
          ? "Allow until " + timeOf(end) + " for these matches."
          : latest && stop > latest
            ? "Finish by " + latest + " for the next round."
            : ""
    : "";
  const input = (key: keyof typeof values, label: string) => (
    <Label className="grid gap-1">
      {label}
      <Input
        type="text"
        inputMode="numeric"
        value={values[key]}
        onChange={(e) => {
          const value = e.target.value;
          set((previous) => ({ ...previous, [key]: value }));
        }}
      />
    </Label>
  );
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/75" />
        <Dialog.Content className="dayEditor">
          <header>
            <Dialog.Title>{show(date)}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label="Close day settings">
                <X />
              </Button>
            </Dialog.Close>
          </header>
          <Dialog.Description>
            {round} · Up to {maximum} {maximum === 1 ? "match" : "matches"}
          </Dialog.Description>
          <strong>How many matches on this day?</strong>
          <div className="matchChoices dayCounts">
            {Array.from({ length: Math.min(8, maximum) }, (_, i) => (
              <Button
                key={i}
                variant="outline"
                aria-pressed={matches === i + 1}
                onClick={() => set({ ...values, matches: String(i + 1) })}
              >
                {i + 1}
              </Button>
            ))}
            {maximum > 8 && (
              <Button
                variant="outline"
                onClick={() => set({ ...values, matches: String(maximum) })}
              >
                All {maximum}
              </Button>
            )}
          </div>
          {maximum > 8 && input("matches", "Number of matches")}
          {last && !current && (
            <Button
              variant="outline"
              onClick={() =>
                set({
                  ...values,
                  start: earliest ?? last.start,
                  minutes: String(last.minutes),
                  tables: String(last.tables),
                  race: String(race ?? last.race),
                  finish: "",
                })
              }
            >
              Reuse times and tables
            </Button>
          )}
          <div className="dayInputs">
            <TimePicker
              label="Start"
              value={start}
              onChange={(start) => set((previous) => ({ ...previous, start }))}
            />
            {input("minutes", "Minutes (15–180)")}
            {input("tables", "Tables (1–8)")}
            {input("race", "Race to (1–9)")}
          </div>
          {race && <p>The race applies to this whole round.</p>}
          <TimePicker
            optional
            label="Latest finish (optional)"
            value={finish}
            onChange={(finish) => set((previous) => ({ ...previous, finish }))}
          />
          {problem ? (
            <p role="alert">{problem}</p>
          ) : valid ? (
            <p>Scheduled finish · {timeOf(end)} SAST</p>
          ) : (
            <p>
              Choose a match count, start, duration, tables and race. We’ll
              calculate the finish.
            </p>
          )}
          {current && (
            <Button variant="outline" onClick={() => save()}>
              Remove this day
            </Button>
          )}
          <footer>
            <Dialog.Close asChild>
              <Button variant="outline">Cancel</Button>
            </Dialog.Close>
            <Button
              disabled={!valid || !!problem}
              onClick={() =>
                save({
                  date,
                  start,
                  minutes,
                  finish: stop,
                  tables,
                  matches,
                  race: frames,
                })
              }
            >
              Save day <ArrowRight />
            </Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function PrizePlaces({
  value,
  limit,
  onChange,
}: {
  value: number[];
  limit: number;
  onChange: (v: number[]) => void;
}) {
  const total = value.reduce((a, b) => a + b, 0);
  return (
    <fieldset className="prizePlaces">
      <legend>How many places win a prize?</legend>
      <p>
        {value.length === 1
          ? "One winner takes the whole pot."
          : value.length + " prize places · " + total + "% allocated"}
      </p>
      <div className="dayInputs">
        {value.map((v, i) => (
          <Label key={i} className="grid gap-1">
            Place {i + 1} (%)
            <Input
              inputMode="numeric"
              type="number"
              min={0}
              max={100}
              value={v || ""}
              onChange={(e) =>
                onChange(
                  value.map((n, j) => (j === i ? Number(e.target.value) : n)),
                )
              }
            />
          </Label>
        ))}
      </div>
      <div className="matchChoices">
        {value.length < limit && (
          <Button variant="outline" onClick={() => onChange([...value, 0])}>
            <Plus />
            Add place
          </Button>
        )}
        {value.length > 1 && (
          <Button
            variant="outline"
            onClick={() =>
              onChange(value.length === 2 ? [100] : value.slice(0, -1))
            }
          >
            Remove last place
          </Button>
        )}
        {value.length === 2 && (
          <Button variant="outline" onClick={() => onChange([70, 30])}>
            70 / 30
          </Button>
        )}
      </div>
      {(total !== 100 || value.some((v) => v < 1 || !Number.isInteger(v))) && (
        <p role="alert">
          Allocate 100% across the prize places, with at least 1% for each.
        </p>
      )}
    </fieldset>
  );
}
