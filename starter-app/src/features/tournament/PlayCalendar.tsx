import { useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import { Calendar, CalendarDayButton } from "../../components/ui/calendar";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import {
  addDays,
  minutesOf,
  realMatches,
  settingsFor,
  slots,
  type Format,
  type Round,
} from "../../domain/format";
import { RoundPlan } from "./RoundPlan";
import "./playCalendar.css";

const localDate = (iso: string) => new Date(iso + "T12:00:00");
const isoDate = (d: Date) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");

// Store just this day's hours and capacity. Frame rules belong to the whole round.
function withDay(plan: Format, draft: Round, all: boolean): Format {
  const [first, ...later] = plan.rounds;
  const { date, start, finish, minutes, tables } = draft;
  const days = [...new Set([...first.days!, date])].sort();
  const settings = [
    ...(first.settings ?? []).filter((d) => d.date !== date),
    { date, start, finish, minutes, tables },
  ];
  const last = days.at(-1)!;
  const shift =
    last >= later[0].date && !first.days!.includes(date)
      ? Math.round((Date.parse(last) - Date.parse(later[0].date)) / 86400000) +
        1
      : 0;
  return {
    ...plan,
    rounds: [
      all
        ? { ...first, days, start, finish, minutes, tables, settings: [] }
        : { ...first, days, settings },
      ...later.map((r) => (shift ? { ...r, date: addDays(r.date, shift) } : r)),
    ],
  };
}

export function PlayCalendar({
  plan,
  onChange,
}: {
  plan: Format;
  onChange: (plan: Format) => void;
}) {
  const [first, ...later] = plan.rounds;
  const count = realMatches(plan, plan.places);
  const days = count ? first.days! : [];
  const canAdd = days.length < count;
  const [selected, select] = useState("");
  const month = useRef<HTMLDivElement | null>(null);
  const schedule = slots(plan);
  const title = first.name === "Qualifiers" ? "Qualifier" : "Quarter-final";
  return (
    <div className="playCalendar" ref={month}>
      {count ? (
        <strong>
          {title} days · {days.length} of {count}
        </strong>
      ) : (
        <strong>Four byes · Play starts in the semi-finals</strong>
      )}
      <p>
        {canAdd
          ? "Tap a date to add a day or change its times."
          : "Tap a highlighted day to change its settings."}{" "}
        Use First day to move the whole schedule.
      </p>
      <Calendar
        weekStartsOn={1}
        defaultMonth={localDate(first.date)}
        startMonth={localDate(first.date)}
        showOutsideDays
        disabled={(d) => {
          const date = isoDate(d);
          return (
            date < first.date ||
            (!canAdd &&
              !days.includes(date) &&
              !later.some((r) => r.date === date))
          );
        }}
        onDayClick={(d, modifiers) => {
          if (modifiers.disabled) return;
          select(isoDate(d));
        }}
        components={{
          DayButton: (props) => {
            const date = isoDate(props.day.date);
            const rounds = later.filter((r) => r.date === date);
            const active = days.includes(date);
            const matches = schedule
              .filter((s) => s.date === date)
              .reduce((n, s) => n + s.matches, 0);
            const label = [
              ...(active
                ? [
                    first.name +
                      ", " +
                      matches +
                      (matches === 1 ? " match" : " matches"),
                  ]
                : []),
              ...rounds.map((r) => r.name),
            ].join(", ");
            return (
              <CalendarDayButton
                {...props}
                type="button"
                data-play={
                  rounds.length ? "later" : active ? "first" : undefined
                }
                aria-label={[props["aria-label"], label]
                  .filter(Boolean)
                  .join(", ")}
              >
                {props.children}
                {label && (
                  <small aria-hidden>
                    {rounds.length
                      ? rounds.some((r) => r.name === "Final")
                        ? "Final"
                        : rounds[0].name === "Semi-finals"
                          ? "SF"
                          : rounds[0].name === "Quarter-finals"
                            ? "QF"
                            : rounds[0].name.replace("Last ", "R")
                      : matches + "×"}
                  </small>
                )}
              </CalendarDayButton>
            );
          },
        }}
      />
      <div className="playKey">
        {count > 0 && <span>{first.name} · match count</span>}
        <span>Later rounds</span>
      </div>
      {selected && (
        <DayEditor
          plan={plan}
          date={selected}
          canAdd={canAdd}
          close={() => {
            select("");
            requestAnimationFrame(() =>
              month.current
                ?.querySelector<HTMLButtonElement>(
                  'button[data-day="' + selected + '"]',
                )
                ?.focus({ preventScroll: true }),
            );
          }}
          save={onChange}
        />
      )}
    </div>
  );
}

function DayEditor({
  plan,
  date,
  canAdd,
  close,
  save,
}: {
  plan: Format;
  date: string;
  canAdd: boolean;
  close: () => void;
  save: (plan: Format) => void;
}) {
  const [first, ...later] = plan.rounds;
  const knockout = later.filter((r) => r.date === date);
  const existing =
    realMatches(plan, plan.places) > 0 && first.days!.includes(date);
  const [index, setIndex] = useState(
    existing || !knockout.length ? 0 : plan.rounds.indexOf(knockout[0]),
  );
  const [rounds, setRounds] = useState(() => [
    { ...first, ...settingsFor(first, date), date },
    ...later,
  ]);
  const [all, setAll] = useState(false);
  const draft = rounds[index];
  const add = index === 0 && !existing;
  const edited = { ...plan, rounds: [first, ...rounds.slice(1)] };
  const next =
    index === 0 || existing ? withDay(edited, rounds[0], all) : edited;
  const invalid = rounds.find(
    (r, i) =>
      (i > 0 || index === 0 || existing) &&
      minutesOf(r.finish) - minutesOf(r.start) < r.minutes,
  );
  const matches = slots(next)
    .filter((s) => s.date === date)
    .reduce((sum, s) => sum + s.matches, 0);
  function commit(value: Format) {
    save(value);
    close();
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/70" />
        <Dialog.Content
          className="dayEditor"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <header>
            <Dialog.Title>
              {localDate(date).toLocaleDateString("en-GB", {
                weekday: "short",
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button
                type="button"
                variant="ghost"
                className="w-11 shrink-0 px-0"
                aria-label="Close day settings"
              >
                <X />
              </Button>
            </Dialog.Close>
          </header>
          <Dialog.Description>
            {index
              ? "Choose a round to change its date or playing hours."
              : "Set playing hours and tables. Matches spread automatically."}{" "}
            All times SAST.
          </Dialog.Description>
          {knockout.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {[...(existing || canAdd ? [first] : []), ...knockout].map(
                (r) => {
                  const i = plan.rounds.indexOf(r);
                  return (
                    <Button
                      key={i}
                      type="button"
                      variant={index === i ? "default" : "outline"}
                      aria-pressed={index === i}
                      onClick={() => setIndex(i)}
                    >
                      {!i && !existing
                        ? "Add " + first.name.toLowerCase()
                        : r.name}
                    </Button>
                  );
                },
              )}
            </div>
          )}
          <RoundPlan
            key={index}
            r={draft}
            movable={
              index > 0 && (index !== 1 || realMatches(plan, plan.places) > 0)
            }
            monday={first.date}
            onChange={(patch) =>
              setRounds(
                rounds.map((r, i) => (i === index ? { ...r, ...patch } : r)),
              )
            }
          />
          {index === 0 && (
            <>
              {first.days!.length + Number(add) > 1 && (
                <Label className="flex items-center gap-3 py-2">
                  <Checkbox
                    checked={all}
                    onCheckedChange={(v) => setAll(v === true)}
                  />
                  Use these settings for all{" "}
                  {first.name === "Qualifiers" ? "qualifier" : "quarter-final"}{" "}
                  days
                </Label>
              )}
              <p aria-live="polite">
                {matches} {matches === 1 ? "match" : "matches"} on this day.
                {add &&
                  date >= later[0].date &&
                  " Later rounds will move forward to make room."}
              </p>
              {existing && date !== first.date && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    commit({
                      ...plan,
                      rounds: [
                        {
                          ...first,
                          days: first.days!.filter((d) => d !== date),
                        },
                        ...later,
                      ],
                    })
                  }
                >
                  Remove this day
                </Button>
              )}
            </>
          )}
          {invalid && (
            <p role="alert">
              Allow at least {invalid.minutes} minutes between start and finish
              for {invalid.name.toLowerCase()}.
            </p>
          )}
          <footer>
            <Dialog.Close asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </Dialog.Close>
            <Button
              type="button"
              disabled={!!invalid}
              onClick={() => commit(next)}
            >
              {add ? "Add day" : "Save day"}
            </Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
