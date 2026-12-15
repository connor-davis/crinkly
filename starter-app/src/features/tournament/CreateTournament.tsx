// A small form that creates a tournament: a name, a Monday and whether others may share the dates.
// The "More options" panel changes the places, fee, prize split and the day plan.
import { useEffect, useState } from "react";
import { PrizeTable, SponsorsEditor } from "./Sponsors";
import { useOpenSeries } from "./Series";
import { newSeries as newSeriesSchema } from "../../domain/series";
import { prizePool, type Sponsor } from "../../domain/sponsors";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Choice } from "../../components/Choice";
import { Disclosure } from "../../components/Disclosure";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { tournamentName, type Desk } from "../../domain/desk";
import {
  addDays,
  bracketFor,
  dayName,
  defaultFormat,
  fits,
  format as formatSchema,
  layout,
  roundSize,
  slots,
  type Format,
  type Round,
} from "../../domain/format";
import { ReviewHolds } from "./ReviewHolds";
import { type Send, openIncidents, pendingRefunds } from "./tournamentShared";
import { MondayPicker, WeekPlan, firstMonday, validMonday } from "./WeekPicker";

// A short day label for a date, such as "Mon 8".
const dayLabel = (date: string) =>
  dayName(date).slice(0, 3) + " " + Number(date.slice(8));

// Moves every date of a format from one Monday to another, so the plan follows a changed Monday.
function shift(f: Format, from: string, to: string): Format {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  if (!days) return f;
  return {
    ...f,
    rounds: f.rounds.map((r) => ({
      ...r,
      date: addDays(r.date, days),
      ...(r.days && { days: r.days.map((d) => addDays(d, days)) }),
    })),
  };
}

// A whole-number field. It keeps what is typed, and only passes on a value inside the limits.
function Num({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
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
    <Label className="grid gap-1">
      {label}
      <Input
        type="text"
        inputMode="numeric"
        value={text}
        aria-invalid={!ok}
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
  );
}

// The plan for one round: its days, start, finish, match length, tables and race.
function RoundPlan({
  r,
  index,
  monday,
  onChange,
}: {
  r: Round;
  index: number;
  monday: string;
  onChange: (patch: Partial<Round>) => void;
}) {
  // Every day in the two weeks from the Monday.
  const days = Array.from({ length: 14 }, (_, i) => addDays(monday, i));
  const picked = r.days ?? [r.date];
  return (
    <fieldset className="grid gap-3 border-t pt-3">
      <legend className="font-semibold">{r.name}</legend>
      {index === 0 ? (
        <div className="grid gap-2">
          <span>Qualifier days</span>
          <div className="grid grid-cols-3 gap-2">
            {days.map((date) => (
              <Label className="choice" key={date}>
                <Checkbox
                  checked={picked.includes(date)}
                  disabled={
                    picked.includes(date)
                      ? picked.length === 1
                      : picked.length >= 7
                  }
                  onCheckedChange={(v) => {
                    const next = (
                      v === true
                        ? [...picked, date]
                        : picked.filter((d) => d !== date)
                    ).sort();
                    onChange({ days: next, date: next[0] });
                  }}
                />
                {dayLabel(date)}
              </Label>
            ))}
          </div>
        </div>
      ) : (
        <Label className="grid gap-1">
          {r.name} day
          <Choice
            label={r.name + " day"}
            value={r.date}
            onChange={(date) => date && onChange({ date })}
            options={days.map((date) => ({
              value: date,
              label: dayName(date) + " " + Number(date.slice(8)),
            }))}
          />
        </Label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Label className="grid gap-1">
          {r.name} start
          <Input
            type="time"
            value={r.start}
            onChange={(e) =>
              e.target.value && onChange({ start: e.target.value })
            }
          />
        </Label>
        <Label className="grid gap-1">
          {r.name} finish
          <Input
            type="time"
            value={r.finish}
            onChange={(e) =>
              e.target.value && onChange({ finish: e.target.value })
            }
          />
        </Label>
        <Num
          label={r.name + " minutes per match"}
          value={r.minutes}
          min={15}
          max={180}
          onChange={(minutes) => onChange({ minutes })}
        />
        <Num
          label={r.name + " tables"}
          value={r.tables}
          min={1}
          max={8}
          onChange={(tables) => onChange({ tables })}
        />
        <Num
          label={r.name + " race to (frames)"}
          value={r.race}
          min={1}
          max={9}
          onChange={(race) => onChange({ race })}
        />
      </div>
    </fieldset>
  );
}

// The create form. The worker checks the dates again, and refuses a clash.
// When the finished tournament is given, open incidents and refunds hold the button back.
export function CreateTournament({ send, d }: { send: Send; d?: Desk }) {
  const seriesList = useOpenSeries();
  const [series, setSeries] = useState("");
  const [seriesName, setSeriesName] = useState("");
  const [seriesSplit, setSeriesSplit] = useState("70,30");
  const [seriesSponsors, setSeriesSponsors] = useState<Sponsor[]>([]);
  const newSeries = {
    name: seriesName.trim(),
    split: seriesSplit.split(",").map(Number),
    ...(seriesSponsors.length ? { sponsors: seriesSponsors } : {}),
  };
  const parsedSeries = newSeriesSchema.safeParse(newSeries);
  const seriesValid = series !== "new" || parsedSeries.success;
  const seriesPlan =
    series === "new"
      ? parsedSeries.data
      : seriesList.find((s) => s.id === series);

  // What the organiser has typed or picked so far.
  const [name, setName] = useState("");
  const [draft, setMonday] = useState<string>();
  const [allowOverlap, setAllowOverlap] = useState(false);
  // A changed format, with the Monday its dates were built for. Nothing here means today's week.
  const [custom, setCustom] = useState<{ plan: Format; base: string }>();

  // The Monday is the picked one, or the first Monday with a full registration window.
  const earliest = firstMonday("");
  const monday = draft && draft >= earliest ? draft : earliest;
  const valid = tournamentName.safeParse(name).success;

  // The format in use, and whether it differs from today's week.
  const plan = custom
    ? shift(custom.plan, custom.base, monday)
    : defaultFormat(monday);
  const changed =
    JSON.stringify(plan) !== JSON.stringify(defaultFormat(monday));
  const edit = (next: Format) => setCustom({ plan: next, base: monday });
  const editRound = (i: number, patch: Partial<Round>) =>
    edit({
      ...plan,
      rounds: plan.rounds.map((r, j) => (i === j ? { ...r, ...patch } : r)),
    });

  // Changing the places lays the rounds out again. When the bracket grows or shrinks a round,
  // only the qualifier plan is kept, because the later rounds are different ones.
  function setPlaces(places: number) {
    const bracket = bracketFor(places);
    const rounds = layout(
      monday,
      places,
      bracket === plan.bracket ? plan.rounds : plan.rounds.slice(0, 1),
    );
    edit({
      ...plan,
      places,
      bracket,
      rounds,
      split: bracket < 8 ? plan.split.slice(0, 4) : plan.split,
    });
  }

  // The prize split for places one to five, as typed. Trailing zeros are dropped.
  const places = plan.bracket < 8 ? 4 : 5;
  const setShare = (i: number, n: number) => {
    const next = Array.from({ length: places }, (_, j) =>
      j === i ? n : (plan.split[j] ?? 0),
    );
    while (next.length > 1 && next.at(-1) === 0) next.pop();
    edit({ ...plan, split: next });
  };
  const total = plan.split.reduce((sum, n) => sum + n, 0);

  // What stops the plan from being used: a bad split, a bad shape, or matches that do not fit.
  const parsed = formatSchema.safeParse(plan);
  const problems =
    total !== 100
      ? ["The prize split must add up to 100%."]
      : parsed.success
        ? fits(plan, plan.places)
        : [...new Set(parsed.error.issues.map((i) => i.message))];

  // A sample pot: every place paid, less the bar's cut. It shows what each place would win.
  const pot =
    plan.places * (plan.fee - Math.round((plan.fee * plan.venueCut) / 100));

  return (
    <>
      <h2>New tournament</h2>
      <p>
        {plan.places} singles players · {roundSize(plan, 0)} qualifiers ·{" "}
        {plan.fee ? "R" + plan.fee + " cash entry" : "free entry"}
      </p>
      <Label className="grid gap-1">
        Tournament name
        <Input
          value={name}
          maxLength={40}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
      </Label>
      <MondayPicker
        previous=""
        value={monday}
        label="Competition Monday"
        onChange={setMonday}
      />
      {!validMonday(monday) && (
        <p role="alert">Choose a Monday to begin the competition week.</p>
      )}
      <Label className="choice">
        <Checkbox
          checked={allowOverlap}
          onCheckedChange={(v) => setAllowOverlap(v === true)}
        />
        Allow other tournaments on these dates
      </Label>
      <Disclosure title="More options">
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Num
              label="Places (4 to 64)"
              value={plan.places}
              min={4}
              max={64}
              onChange={setPlaces}
            />
            <Num
              label="Entry fee in rand"
              value={plan.fee}
              min={0}
              max={2000}
              onChange={(fee) => edit({ ...plan, fee })}
            />
            <Num
              label="Venue cut (%)"
              value={plan.venueCut}
              min={0}
              max={50}
              onChange={(venueCut) => edit({ ...plan, venueCut })}
            />
          </div>
          <fieldset className="grid gap-3 border-t pt-3">
            <legend className="font-semibold">Prize split (%)</legend>
            <div className="grid grid-cols-3 gap-3">
              {Array.from({ length: places }, (_, i) => (
                <Num
                  key={i}
                  label={"Place " + (i + 1)}
                  value={plan.split[i] ?? 0}
                  min={0}
                  max={100}
                  onChange={(n) => setShare(i, n)}
                />
              ))}
            </div>
            <small role="status">Total {total}%</small>
          </fieldset>
          <SponsorsEditor
            value={plan.sponsors ?? []}
            onChange={(sponsors) => edit({ ...plan, sponsors })}
          />
          <Disclosure title="Series">
            <Label>
              Weekly prizes or series
              <Choice
                label="Series"
                value={series}
                onChange={(v) => setSeries(v ?? "")}
                options={[
                  { value: "", label: "Weekly prizes" },
                  { value: "new", label: "New series" },
                  ...seriesList.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
            </Label>
            {series === "new" && (
              <div className="grid gap-3">
                <Label>
                  Series name
                  <Input
                    maxLength={40}
                    value={seriesName}
                    onChange={(e) => setSeriesName(e.target.value)}
                  />
                </Label>
                <Label>
                  Series prize percentages (comma separated)
                  <Input
                    value={seriesSplit}
                    onChange={(e) => setSeriesSplit(e.target.value)}
                  />
                </Label>
                <SponsorsEditor
                  value={seriesSponsors}
                  onChange={setSeriesSponsors}
                />
                {!seriesValid && (
                  <p role="alert">
                    Give the series a name and prize shares adding up to 100%.
                    Check the sponsor offers.
                  </p>
                )}
              </div>
            )}
          </Disclosure>
          {plan.rounds.map((r, i) => (
            <RoundPlan
              key={i}
              r={r}
              index={i}
              monday={monday}
              onChange={(patch) => editRound(i, patch)}
            />
          ))}
        </div>
      </Disclosure>
      <h2>Preview</h2>
      <p>
        Qualifier slots:{" "}
        {slots(plan)
          .map((s) => dayLabel(s.date) + " " + s.time)
          .join(", ")}
      </p>
      {!!problems.length && (
        <Alert variant="destructive">
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      )}
      <p>Sample prizes with {plan.places} paid entries, after the venue cut.</p>
      <PrizeTable format={plan} pot={pot} series={series || undefined} />
      {seriesPlan && (
        <>
          <p>
            Series prize example with this week's paid places added to the pot
            so far.
          </p>
          <PrizeTable
            title="Series prize table"
            individual
            format={{
              ...plan,
              split: seriesPlan.split,
              sponsors: seriesPlan.sponsors,
            }}
            pot={
              ("pot" in seriesPlan ? (seriesPlan.pot as number) : 0) +
              prizePool(pot, plan.sponsors)
            }
          />
        </>
      )}
      <WeekPlan
        monday={validMonday(monday) ? monday : earliest}
        format={plan}
      />
      {d && <ReviewHolds d={d} includeRefunds />}
      <Button
        disabled={
          !valid ||
          !seriesValid ||
          !validMonday(monday) ||
          !!problems.length ||
          (!!d && (openIncidents(d) || pendingRefunds(d)))
        }
        onClick={() =>
          send({
            kind: "create",
            name: name.trim(),
            monday,
            allowOverlap,
            ...(changed && { format: parsed.success ? parsed.data : plan }),
            ...(series === "new"
              ? {
                  newSeries: parsedSeries.success
                    ? parsedSeries.data
                    : newSeries,
                }
              : series
                ? { series }
                : {}),
          })
        }
      >
        Create tournament
      </Button>
    </>
  );
}
