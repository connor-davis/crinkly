// Keep drafts separate from the validated format until every round is scheduled.
import {
  MatchPlanner,
  asRounds,
  fromPlan,
  PrizePlaces,
  type Allocation,
} from "./MatchPlanner";
import { useBannerEditor } from "./Banner";
import { useContext, useState } from "react";
import { publicBoard } from "../../app/sessionContext";
import { nextAvailableStart } from "../../app/tournaments";
import { z } from "zod";
import { useRecord } from "../../app/firebase";
import { PrizeTable, SponsorsEditor } from "./Sponsors";
import { useOpenSeries } from "./Series";
import { newSeries as newSeriesSchema } from "../../domain/series";
import {
  prizePool,
  sponsors as sponsorList,
  type Sponsor,
} from "../../domain/sponsors";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Choice } from "../../components/Choice";
import { Disclosure } from "../../components/Disclosure";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Num } from "./RoundPlan";
import { PlayCalendar } from "./PlayCalendar";
import { tournamentName, type Desk } from "../../domain/desk";
import {
  addDays,
  bracketFor,
  defaultFormat,
  defaultRegistration,
  registrationIssue,
  moment,
  type RegistrationDates,
  fits,
  format as formatSchema,
  layout,
  roundSize,
  realMatches,
  byesFor,
  feedersOf,
  ids,
  slots,
  type Format,
} from "../../domain/format";
import { ReviewHolds } from "./ReviewHolds";
import { type Send, openIncidents, pendingRefunds } from "./tournamentShared";
import { DatePicker, WeekPlan } from "./WeekPicker";

const fundSchema = z.object({
  balance: z.int().nonnegative(),
  sequence: z.int().positive(),
});

// Keep the usual dates when possible. A short lead time can use two single-day windows.
function suggestedDates(start: string, earliest: string): RegistrationDates {
  const d = defaultRegistration(start);
  if (d.priorityOpen >= earliest) return d;
  const close = addDays(start, -2);
  const priorityClose =
    addDays(earliest, 1) < close ? addDays(earliest, 1) : earliest;
  return {
    priorityOpen: earliest,
    priorityClose,
    publicOpen: addDays(priorityClose, 1),
    close,
  };
}

// A short day label for a date, such as "Mon 8".
const dayLabel = (date: string) =>
  new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

// Moves every date of a format when the first day changes.
function shift(f: Format, from: string, to: string): Format {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  if (!days) return f;
  return {
    ...f,
    rounds: f.rounds.map((r) => ({
      ...r,
      date: addDays(r.date, days),
      ...(r.settings && {
        settings: r.settings.map((d) => ({
          ...d,
          date: addDays(d.date, days),
        })),
      }),
      ...(r.days && { days: r.days.map((d) => addDays(d, days)) }),
    })),
  };
}

// The create form. The worker checks the dates again, and refuses a clash.
// When the finished tournament is given, open incidents and refunds hold the button back.
export function CreateTournament({
  send,
  d,
  existing,
}: {
  send: Send;
  d?: Desk;
  existing?: Desk;
}) {
  const fund = useRecord(existing ? undefined : "club/prizeFund", fundSchema, {
    allowMissing: true,
  });

  const [claim, setClaim] = useState<number>();
  const available = fund?.value?.balance ?? 0;
  const useFund =
    claim !== undefined && claim === fund?.value?.sequence && available > 0;
  const seriesList = useOpenSeries();
  const [series, setSeries] = useState(existing?.series ?? "");
  const [seriesName, setSeriesName] = useState("");
  const [seriesSplit, setSeriesSplit] = useState([100]);
  const [seriesSponsors, setSeriesSponsors] = useState<Sponsor[]>([]);
  const newSeries = {
    name: seriesName.trim(),
    split: seriesSplit,
    ...(seriesSponsors.length ? { sponsors: seriesSponsors } : {}),
  };
  const parsedSeries = newSeriesSchema.safeParse(newSeries);
  const seriesValid = series !== "new" || parsedSeries.success;
  const seriesPlan =
    series === "new"
      ? parsedSeries.data
      : seriesList.find((s) => s.id === series);

  // What the organiser has typed or picked so far.
  const { tournaments, name: currentName } = useContext(publicBoard);
  const [name, setName] = useState(existing ? (currentName ?? "") : "");
  const artwork = useBannerEditor(!!existing, name);
  const [step, setStep] = useState(0);
  const [quick, setQuick] = useState(false);
  const guided =
    (!existing && !quick) ||
    !!existing?.format?.rounds.some((r) =>
      r.settings?.some((d) => d.matches !== undefined),
    );
  const [plannedSize, setPlannedSize] = useState(existing?.format?.places);
  const [allocation, allocate] = useState<Allocation>(() =>
    existing?.format ? fromPlan(existing.format) : [],
  );
  const [numbers, setNumbers] = useState({
    places:
      existing?.players !== undefined
        ? String(existing.format?.places ?? "")
        : "",
    fee: String(existing?.format?.fee ?? ""),
    venueCut: String(existing?.format?.venueCut ?? ""),
  });
  const [split, setSplit] = useState(existing?.format?.split ?? [100]);
  const [anchor, setStart] = useState(
    () => existing?.monday ?? nextAvailableStart(tournaments ?? []),
  );
  const monday = guided ? (allocation.flat()[0]?.date ?? anchor) : anchor;
  const original =
    existing &&
    (existing.format?.registration ?? defaultRegistration(existing.monday));
  const [chosen, setChosen] = useState<RegistrationDates | undefined>(original);
  const today = new Date(Date.now() + 7200000).toISOString().slice(0, 10);
  const earliest =
    Date.now() <= moment(today, "12:00") ? today : addDays(today, 1);
  const emptyDates = {
    priorityOpen: "",
    priorityClose: "",
    publicOpen: "",
    close: "",
  };
  const registration =
    chosen ?? (guided ? emptyDates : suggestedDates(monday, earliest));
  const datesReady = Object.values(registration).every(Boolean);
  const sameWindow =
    original &&
    (Object.keys(original) as (keyof RegistrationDates)[]).every(
      (k) => registration[k] === original[k],
    );
  const dateIssue = !datesReady
    ? "Choose both registration windows."
    : registration.priorityOpen < earliest &&
        !(sameWindow && Date.now() <= moment(original.close, "20:00"))
      ? "Choose a priority opening date that has not passed."
      : registrationIssue(registration, monday);
  const pickRegistration = (field: keyof RegistrationDates) => (date: string) =>
    setChosen({ ...registration, [field]: date });
  const [allowOverlap, setAllowOverlap] = useState(
    existing ? existing.allowOverlap : false,
  );
  const [custom, setCustom] = useState<
    { plan: Format; base: string } | undefined
  >(
    existing?.format
      ? { plan: existing.format, base: existing.monday }
      : undefined,
  );
  const valid = tournamentName.safeParse(name).success;

  // The format in use, and whether it differs from today's week.
  const base = custom
    ? shift(custom.plan, custom.base, monday)
    : defaultFormat(monday);
  const fixedFee = existing?.series
    ? existing.format?.fee
    : seriesList.find((s) => s.id === series)?.prizeFee;
  const numberOk = (k: keyof typeof numbers, min: number, max: number) =>
    /^\d+$/.test(numbers[k]) &&
    Number(numbers[k]) >= min &&
    Number(numbers[k]) <= max;
  const fieldSize = numberOk("places", 4, 64) ? Number(numbers.places) : 16;
  const selectedRounds = guided ? asRounds(fieldSize, allocation) : undefined;
  const draftRounds =
    selectedRounds ?? layout(monday, fieldSize, undefined, true);
  const plan: Format = {
    ...base,
    registration,
    ...(guided || !existing ? { balanced: true as const } : {}),
    split,
    ...(guided
      ? {
          places: fieldSize,
          bracket: bracketFor(fieldSize, true),
          rounds: draftRounds,
          venueCut: Number(numbers.venueCut),
        }
      : {}),
    fee: fixedFee ?? (guided ? Number(numbers.fee) : base.fee),
  };
  if (useFund) plan.carryIn = available;
  else if (!existing) delete plan.carryIn;
  const count = realMatches(plan, plan.places);
  const picked = plan.rounds[0].days!;
  const schedule = slots(plan);
  const byes = byesFor(plan, plan.places);
  const finalDay = plan.rounds.at(-1)!.date;
  function changeFinal(date: string) {
    edit({
      ...plan,
      rounds: plan.rounds.map((r, i) =>
        i === 0
          ? {
              ...r,
              days: r.days!.filter((day) => day === monday || day < date),
            }
          : !count && i === 1
            ? r
            : {
                ...r,
                date:
                  r.date === finalDay ||
                  r.date > date ||
                  i === plan.rounds.length - 1
                    ? date
                    : r.date,
              },
      ),
    });
  }

  function edit(next: Format) {
    const [first, ...rest] = next.rounds;
    const settings = first.settings?.filter((d) =>
      first.days?.includes(d.date),
    );
    const rounds = settings ? [{ ...first, settings }, ...rest] : next.rounds;
    setCustom({
      plan: {
        ...next,
        rounds,
        fee: fixedFee === undefined ? next.fee : base.fee,
      },
      base: monday,
    });
  }

  // Changing the places lays the rounds out again. When the bracket grows or shrinks a round,
  // only the qualifier plan is kept, because the later rounds are different ones.
  function setPlaces(places: number) {
    const bracket = bracketFor(places, true);
    const rounds = layout(
      monday,
      places,
      bracket === plan.bracket ? plan.rounds : plan.rounds.slice(0, 1),
      true,
    );
    rounds[0].days = picked.slice(
      0,
      Math.max(1, realMatches({ bracket }, places)),
    );
    if (bracket !== plan.bracket || plan.places === 4)
      for (const r of rounds.slice(1)) r.date = finalDay;
    if (places === 4) {
      rounds[1].date = monday;
      setSplit(split.slice(0, 4));
    }
    edit({
      ...plan,
      places,
      bracket,
      rounds,
      split: places < 5 ? plan.split.slice(0, 4) : plan.split,
    });
  }

  const places = plan.places < 5 ? 4 : 5;
  const total = plan.split.reduce((sum, n) => sum + n, 0);

  // What stops the plan from being used: a bad split, a bad shape, or matches that do not fit.
  const parsed = formatSchema.safeParse(plan);
  // A correction to the name or sponsors never reopens an expired window.
  const detailsOnly =
    existing?.format &&
    monday === existing.monday &&
    sameWindow &&
    allowOverlap === existing.allowOverlap &&
    JSON.stringify({
      ...plan,
      sponsors: undefined,
      registration: undefined,
    }) ===
      JSON.stringify({
        ...existing.format,
        sponsors: undefined,
        registration: undefined,
      });
  const problems =
    total !== 100
      ? ["The prize split must add up to 100%."]
      : parsed.success
        ? fits(plan, plan.places)
        : [...new Set(parsed.error.issues.map((i) => i.message))];

  // A sample pot: every place paid, less the bar's cut. It shows what each place would win.
  const pot =
    plan.places * (plan.fee - Math.round((plan.fee * plan.venueCut) / 100));

  const identity = (
    <>
      <Label className="grid gap-1">
        Tournament name
        <Input
          value={name}
          maxLength={40}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
      </Label>
      <small>{name.length} / 40 characters</small>
      {artwork.editor}
    </>
  );
  const registrationFields = (
    <>
      <fieldset className="dateGroup">
        <legend>Priority registration</legend>
        <div className="datePair">
          <DatePicker
            label="Priority opens"
            value={registration.priorityOpen}
            minimum={earliest}
            maximum={addDays(monday, -3)}
            onChange={pickRegistration("priorityOpen")}
          />
          <DatePicker
            label="Priority closes"
            value={registration.priorityClose}
            minimum={earliest}
            maximum={addDays(monday, -3)}
            onChange={pickRegistration("priorityClose")}
          />
        </div>
      </fieldset>
      <fieldset className="dateGroup">
        <legend>Registration</legend>
        <div className="datePair">
          <DatePicker
            label="Registration opens"
            value={registration.publicOpen}
            minimum={addDays(earliest, 1)}
            maximum={addDays(monday, -2)}
            onChange={pickRegistration("publicOpen")}
          />
          <DatePicker
            label="Registration closes"
            value={registration.close}
            minimum={addDays(earliest, 1)}
            maximum={addDays(monday, -2)}
            onChange={pickRegistration("close")}
          />
        </div>
        <p>Both periods open at 12:00 and close at 20:00 SAST.</p>
        {guided && !chosen && (
          <Button
            variant="outline"
            onClick={() => setChosen(suggestedDates(monday, earliest))}
          >
            Suggest registration dates
          </Button>
        )}
        {chosen && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setChosen(undefined)}
          >
            {guided ? "Clear registration dates" : "Reset registration dates"}
          </Button>
        )}
        {datesReady && dateIssue && !detailsOnly && (
          <Alert variant="destructive">
            <AlertDescription>{dateIssue}</AlertDescription>
          </Alert>
        )}
      </fieldset>
      <Label className="choice">
        <Checkbox
          checked={allowOverlap ?? "indeterminate"}
          onCheckedChange={(v) => setAllowOverlap(v === true)}
        />
        Allow other tournaments on these dates
      </Label>
      {allowOverlap === undefined && (
        <p>Leave this unchanged to keep the existing date sharing setting.</p>
      )}
      {allowOverlap && (
        <p>Both tournaments must allow shared dates, including registration.</p>
      )}
    </>
  );
  const carryFields = (
    <>
      {fund?.error ? (
        <p role="alert">
          Prize fund unavailable. No carry-over has been added.
        </p>
      ) : available > 0 ? (
        <div className="grid gap-2">
          <strong>Prize fund · R{available} available</strong>
          <Label className="choice">
            <Checkbox
              checked={useFund}
              disabled={!!fund?.cached}
              onCheckedChange={(v) =>
                setClaim(v === true ? fund?.value?.sequence : undefined)
              }
            />
            Add R{available} to this {series ? "series" : "tournament"} pot
          </Label>
          <small>
            Added after sponsor multipliers. Leave unticked to save it for
            later.
          </small>
        </div>
      ) : null}
      {claim !== undefined && !useFund && (
        <p role="alert">
          The prize fund changed. Review the new balance.{" "}
          <Button
            type="button"
            variant="outline"
            onClick={() => setClaim(undefined)}
          >
            Continue without carry-over
          </Button>
        </p>
      )}
    </>
  );
  const prizeFields = (
    <PrizePlaces value={split} limit={places} onChange={setSplit} />
  );
  const validOffers = sponsorList.safeParse(plan.sponsors ?? []).success;
  const offers = (
    <>
      <SponsorsEditor
        value={plan.sponsors ?? []}
        onChange={(sponsors) => edit({ ...plan, sponsors })}
      />
      {!validOffers && (
        <p role="alert">
          Check the sponsor names and offers. Only one sponsor can multiply the
          pot.
        </p>
      )}
      {!existing && (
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
                ...seriesList.map((s) => ({
                  value: s.id,
                  label: s.name,
                })),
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
              <PrizePlaces
                value={seriesSplit}
                limit={5}
                onChange={setSeriesSplit}
              />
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
      )}
    </>
  );
  const preview = (
    <div className="tournamentPreview">
      <h2>Preview</h2>
      <div className="planList">
        {plan.bracket === 8 && (
          <div>
            <strong>Quarter-finals</strong>
            <span>4 slots</span>
            <small>
              {count} {count === 1 ? "match" : "matches"} · {byes}{" "}
              {byes === 1 ? "bye" : "byes"}
            </small>
          </div>
        )}
        {count > 0 &&
          picked.map((date) => {
            const times = schedule.filter((s) => s.date === date);
            const n = times.reduce((sum, s) => sum + s.matches, 0);
            return (
              <div key={date}>
                <strong>{dayLabel(date)}</strong>
                <span>
                  {n} {n === 1 ? "match" : "matches"}
                </span>
                <small>
                  {times
                    .map(
                      (s) => s.time + (s.matches > 1 ? " × " + s.matches : ""),
                    )
                    .join(" · ") || "No matches fit"}
                </small>
              </div>
            );
          })}
        {plan.rounds.slice(1).flatMap((round, i) =>
          (round.days ?? [round.date]).map((date) => {
            const r = {
              ...round,
              ...round.settings?.find((d) => d.date === date),
            };
            const n = r.matches ?? roundSize(plan, i + 1);
            return (
              <div key={r.name + r.date}>
                <strong>{r.name}</strong>
                <span>
                  {n} {n === 1 ? "match" : "matches"}
                </span>
                <small>
                  {dayLabel(r.date)} · {r.start}–{r.finish}
                </small>
              </div>
            );
          }),
        )}
      </div>
      <Disclosure title="Quarter-final line-up">
        {ids(plan)
          .filter((id) => id.startsWith("QF"))
          .map((id, i) => (
            <p key={id}>
              <strong>{id}</strong> ·{" "}
              {plan.bracket === 8
                ? i < byes
                  ? "Bye into the semi-finals"
                  : "Two entrants"
                : feedersOf(plan, id)
                    .map((source) => {
                      const pos = ids(plan).indexOf(source);
                      return pos < byes
                        ? "Bye " + (pos + 1)
                        : source + " winner";
                    })
                    .join(" vs ")}
            </p>
          ))}
      </Disclosure>
      {!!problems.length && (
        <Alert variant="destructive">
          <AlertDescription>
            <ul>
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <p>Sample prizes with {plan.places} paid entries, after the venue cut.</p>
      {total === 100 && (
        <PrizeTable format={plan} pot={pot} series={series || undefined} />
      )}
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
              carryIn:
                (plan.carryIn ?? 0) +
                (seriesList.find((s) => s.id === series)?.carryIn ?? 0),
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
      {!dateIssue && parsed.success && (
        <WeekPlan monday={monday} format={plan} />
      )}
      {d && <ReviewHolds d={d} includeRefunds />}
      <Button
        disabled={
          (guided && (!selectedRounds || !datesReady)) ||
          split.some((n) => n <= 0) ||
          artwork.busy ||
          !valid ||
          (claim !== undefined && (!useFund || !!fund?.cached)) ||
          !seriesValid ||
          (!!dateIssue && !detailsOnly) ||
          !!problems.length ||
          (!!d && (openIncidents(d) || pendingRefunds(d)))
        }
        onClick={() =>
          detailsOnly
            ? send({
                kind: "edit",
                ...artwork.change,
                name: name.trim(),
                sponsors: plan.sponsors ?? [],
              })
            : existing
              ? send({
                  kind: "edit",
                  ...artwork.change,
                  name: name.trim(),
                  plan: {
                    monday,
                    format: parsed.success ? parsed.data : plan,
                    ...(allowOverlap !== undefined ? { allowOverlap } : {}),
                  },
                })
              : send({
                  kind: "create",
                  ...artwork.change,
                  ...(useFund ? { fundSequence: claim } : {}),
                  name: name.trim(),
                  monday,
                  allowOverlap: !!allowOverlap,
                  format: parsed.success ? parsed.data : plan,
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
        {existing ? "Save changes" : "Create tournament"}
      </Button>
    </div>
  );
  if (!guided)
    return (
      <div className="tournamentBuilder">
        <div className="tournamentFields">
          <h2>Tournament details</h2>
          {quick && (
            <Button
              variant="outline"
              onClick={() => {
                setQuick(false);
                setChosen(undefined);
                setCustom(undefined);
                setSplit([100]);
                setClaim(undefined);
                setAllowOverlap(false);
                setSeries("");
              }}
            >
              Start with a blank plan
            </Button>
          )}
          <p>
            {plan.places} singles players · {count} first-round{" "}
            {count === 1 ? "match" : "matches"}
            {byes ? " · " + byes + (byes === 1 ? " bye" : " byes") : ""} ·{" "}
            {plan.fee ? "R" + plan.fee + " cash entry" : "free entry"}
          </p>
          {identity}
          <fieldset className="dateGroup">
            <legend>Pick dates</legend>
            <div className="datePair">
              <DatePicker
                label="First day"
                value={monday}
                minimum={addDays(earliest, 3)}
                onChange={setStart}
              />
              <DatePicker
                label="Final day"
                value={finalDay}
                minimum={monday}
                onChange={changeFinal}
              />
            </div>
            <PlayCalendar key={monday} plan={plan} onChange={edit} />
          </fieldset>
          {registrationFields}
          {carryFields}
          <Disclosure title="More options">
            <div className="grid gap-3">
              <div className="controlGrid">
                <Num
                  label="Places (4 to 64)"
                  value={plan.places}
                  min={4}
                  max={64}
                  onChange={setPlaces}
                />
                {fixedFee !== undefined ? (
                  <p>
                    Entry fee · R{fixedFee}
                    <br />
                    Set by the first week of this series.
                  </p>
                ) : (
                  <Num
                    label="Entry fee in rand"
                    value={plan.fee}
                    min={0}
                    max={2000}
                    onChange={(fee) => edit({ ...plan, fee })}
                  />
                )}
                <Num
                  label="Venue cut (%)"
                  value={plan.venueCut}
                  min={0}
                  max={50}
                  onChange={(venueCut) => edit({ ...plan, venueCut })}
                />
              </div>
              {prizeFields}
              {offers}
              {count > 0 && (
                <Num
                  label={plan.rounds[0].name + " race to (frames)"}
                  min={1}
                  max={9}
                  value={plan.rounds[0].race}
                  onChange={(race) =>
                    edit({
                      ...plan,
                      rounds: [
                        { ...plan.rounds[0], race },
                        ...plan.rounds.slice(1),
                      ],
                    })
                  }
                />
              )}
            </div>
          </Disclosure>
        </div>
        {preview}
      </div>
    );
  const steps = ["Details", "Prizes", "Match days", "Registration", "Review"];
  const ready = [
    valid &&
      !artwork.busy &&
      numberOk("places", 4, 64) &&
      (fixedFee !== undefined || numberOk("fee", 0, 2000)) &&
      numberOk("venueCut", 0, 50),
    total === 100 &&
      validOffers &&
      split.every((n) => Number.isInteger(n) && n > 0) &&
      seriesValid &&
      (series !== "new" || seriesSplit.every((n) => n > 0)) &&
      (claim === undefined || useFund),
    !!selectedRounds,
    datesReady && (!dateIssue || detailsOnly),
  ];
  const goto = (n: number) => {
    if (n > 0 && step === 0 && plannedSize !== fieldSize) {
      allocate([]);
      setPlannedSize(fieldSize);
      if (fieldSize === 4) setSplit(split.slice(0, 4));
    }
    setStep(n);
    requestAnimationFrame(() => {
      const v = document.getElementById("page-viewport");
      v?.scrollTo(0, 0);
      document
        .querySelector<HTMLElement>(".createSteps [aria-current]")
        ?.focus({ preventScroll: true });
    });
  };
  const field = (
    key: keyof typeof numbers,
    label: string,
    min: number,
    max: number,
  ) => (
    <Label className="grid gap-2">
      {label}
      <Input
        inputMode="numeric"
        value={numbers[key]}
        placeholder={min + "–" + max}
        aria-invalid={!!numbers[key] && !numberOk(key, min, max)}
        onChange={(e) => {
          setNumbers({ ...numbers, [key]: e.target.value });
        }}
      />
      {numbers[key] && !numberOk(key, min, max) && (
        <small>
          Use a whole number from {min} to {max}.
        </small>
      )}
    </Label>
  );
  return (
    <div className="createFlow">
      <nav aria-label="Tournament setup" className="createSteps">
        {steps.map((label, i) => (
          <button
            type="button"
            key={label}
            onClick={() => goto(i)}
            aria-current={step === i ? "step" : undefined}
            disabled={i > step && !ready.slice(0, i).every(Boolean)}
          >
            <span>{i + 1}</span>
            {label}
          </button>
        ))}
      </nav>
      {step === 0 && (
        <div className="setupGrid">
          <div className="flowFields">
            <h2>Tournament details</h2>
            {identity}
          </div>
          <div className="flowFields">
            <h2>Players and entry</h2>
            {field("places", "Places (4 to 64)", 4, 64)}
            {fixedFee !== undefined ? (
              <p>Series entry fee · R{fixedFee}</p>
            ) : (
              field("fee", "Entry fee in rand", 0, 2000)
            )}
            {field("venueCut", "Venue cut (%)", 0, 50)}
            {allocation.length > 0 &&
              Number(numbers.places) !== plannedSize && (
                <p>
                  Changing the number of players clears match dates when you
                  continue.
                </p>
              )}
            {!existing &&
              !numbers.places &&
              !numbers.fee &&
              !numbers.venueCut &&
              !allocation.length && (
                <div className="clubShortcut">
                  <strong>Running a regular club week?</strong>
                  <p>
                    16 players · R100 entry · no venue cut · one winner. Play
                    from {dayLabel(anchor)} to {dayLabel(addDays(anchor, 4))}.
                    Review the schedule before creating.
                  </p>
                  <Button variant="outline" onClick={() => setQuick(true)}>
                    Use club week
                  </Button>
                </div>
              )}
            {d && <ReviewHolds d={d} includeRefunds />}
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="setupGrid">
          <div className="flowFields">
            {prizeFields}
            {carryFields}
            {offers}
          </div>
          <div className="flowFields">
            <h2>At full capacity</h2>
            <p>
              {fieldSize} players · R{plan.fee} each · {plan.venueCut}% venue
              cut
            </p>
            {total === 100 && (
              <PrizeTable
                format={plan}
                pot={pot}
                series={series || undefined}
              />
            )}
          </div>
        </div>
      )}
      {step === 2 && (
        <MatchPlanner
          places={fieldSize}
          minimum={addDays(earliest, 3)}
          allocation={allocation}
          onChange={allocate}
        />
      )}
      {step === 3 && (
        <div className="flowFields">
          <h2>Registration windows</h2>
          <p>
            Play starts {dayLabel(monday)}. Choose the priority window first,
            followed by public entry.
          </p>
          {registrationFields}
        </div>
      )}
      {step === 4 && (
        <div className="setupGrid">
          <div className="flowFields">
            <h2 className="wrap-anywhere">{name}</h2>
            <p>
              {plan.places} players · R{plan.fee} entry · {plan.venueCut}% venue
              cut
            </p>
            <p>
              {split.length} prize {split.length === 1 ? "place" : "places"} ·{" "}
              {split.join("% / ")}%
            </p>
            <p>
              Priority · {dayLabel(registration.priorityOpen)} –{" "}
              {dayLabel(registration.priorityClose)}
            </p>
            <p>
              Public · {dayLabel(registration.publicOpen)} –{" "}
              {dayLabel(registration.close)}
            </p>
            <p>Choose a step above to change any detail.</p>
            {artwork.editor}
          </div>
          {preview}
        </div>
      )}
      <div className="flowActions">
        {step > 0 && (
          <Button variant="outline" onClick={() => goto(step - 1)}>
            Back
          </Button>
        )}
        {step < 4 && (
          <Button disabled={!ready[step]} onClick={() => goto(step + 1)}>
            Continue to {steps[step + 1].toLowerCase()}
          </Button>
        )}
      </div>
    </div>
  );
}
