// The tournament format: how many places, what it costs, the day plan and the prize split.
// Every size, id, race length and kickoff in the app comes from here.
import { z } from "zod";
import { sponsors } from "./sponsors";

// One day, one minute, and South Africa's offset from UTC, in milliseconds.
const day = 86400000,
  minute = 60000;

// A time of day such as "17:30".
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// Minutes since midnight for an "HH:MM" time.
export const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

// "HH:MM" for a number of minutes since midnight.
export const timeOf = (m: number) =>
  String(Math.floor(m / 60)).padStart(2, "0") +
  ":" +
  String(m % 60).padStart(2, "0");

// The moment a date and an "HH:MM" time fall on, in South African time (UTC+2).
export const moment = (date: string, time: string) =>
  Date.parse(date + "T" + time + ":00+02:00");

// The South African date and "HH:MM" time of a moment.
export const dateOf = (at: number) =>
  new Date(at + 120 * minute).toISOString().slice(0, 10);
export const clockOf = (at: number) =>
  new Date(at + 120 * minute).toISOString().slice(11, 16);

// A date a number of days after another one, as "YYYY-MM-DD".
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date + "T00:00:00Z") + days * day)
    .toISOString()
    .slice(0, 10);

// One round of play: its race, its day or days, its start and finish, and how many tables it uses.
const dayPlan = z.strictObject({
  date: z.iso.date(),
  start: hhmm,
  finish: hhmm,
  minutes: z.int().min(15).max(180),
  tables: z.int().min(1).max(8),
});
export const round = dayPlan.extend({
  name: z.string().min(2).max(30),
  race: z.int().min(1).max(9),
  days: z.array(z.iso.date()).min(1).max(32).optional(),
  settings: z
    .array(dayPlan.extend({ matches: z.int().min(1).max(32).optional() }))
    .max(32)
    .optional(),
});

export function settingsFor(round: Round, date: string) {
  return round.settings?.find((day) => day.date === date) ?? round;
}

// The smallest power of two that holds this many places, never below four.
export function bracketFor(places: number, balanced = false) {
  let size = balanced ? 8 : 4;
  while (size < places) size *= 2;
  return size;
}

// The prize split must be whole percents that add up to a hundred.
export const prizeSplit = z
  .array(z.int().min(0).max(100))
  .min(1)
  .max(5)
  .refine((parts) => parts.reduce((sum, n) => sum + n, 0) === 100);

// Registration days are civil dates in Johannesburg. Old tournaments use the original offsets.
const registration = z.strictObject({
  priorityOpen: z.iso.date(),
  priorityClose: z.iso.date(),
  publicOpen: z.iso.date(),
  close: z.iso.date(),
});
export type RegistrationDates = z.infer<typeof registration>;
export function defaultRegistration(start: string): RegistrationDates {
  return {
    priorityOpen: addDays(start, -7),
    priorityClose: addDays(start, -6),
    publicOpen: addDays(start, -5),
    close: addDays(start, -4),
  };
}

export function registrationIssue(d: RegistrationDates, start: string) {
  if (d.priorityOpen > d.priorityClose)
    return "Priority registration must end on or after its opening day.";
  if (d.publicOpen > d.close)
    return "Registration must end on or after its opening day.";
  if (d.priorityClose >= d.publicOpen)
    return "Public registration must start after priority registration ends.";
  if (d.close > addDays(start, -2))
    return "Close registration at least two days before play to allow time for the draw and confirmations.";
}

// The whole format of one tournament.
export const format = z
  .strictObject({
    game: z.literal("pool"),
    places: z.int().min(4).max(64),
    bracket: z.int().min(4).max(64),
    rounds: z.array(round).min(2).max(6),
    fee: z.int().min(0).max(2000),
    carryIn: z.int().positive().optional(),
    venueCut: z.int().min(0).max(50),
    split: prizeSplit,
    sponsors: sponsors.optional(),
    answerBy: hhmm,
    registration: registration.optional(),
    // Preserve the original slot indices and bracket paths on existing events.
    balanced: z.literal(true).optional(),
  })
  .superRefine((f, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: "custom", message });

    // The bracket is the smallest power of two that holds every place, and there is one round per halving.
    if (f.bracket !== bracketFor(f.places, f.balanced))
      bad("The bracket does not match the number of places.");
    if (f.rounds.length !== Math.log2(f.bracket))
      bad("There must be one round for each halving of the bracket.");

    // Explicit allocations can span several days in any round. Legacy rounds keep their capacity-based layout.
    f.rounds.forEach((r, i) => {
      const assigned = r.settings?.some((d) => d.matches !== undefined);
      if (assigned) {
        const blocks = r.settings!;
        const needed = i ? roundSize(f, i) : realMatches(f, f.places);
        if (
          !f.balanced ||
          !r.days ||
          blocks.length !== r.days.length ||
          blocks.some(
            (b, j) =>
              b.date !== r.days?.[j] ||
              b.matches === undefined ||
              Math.ceil((b.matches ?? 0) / b.tables) * b.minutes >
                minutesOf(b.finish) - minutesOf(b.start),
          ) ||
          blocks.reduce((n, b) => n + (b.matches ?? 0), 0) !== needed
        )
          bad(
            "Assign each match once and allow time for every table to finish.",
          );
        if (
          blocks[0].start !== r.start ||
          blocks[0].finish !== r.finish ||
          blocks[0].minutes !== r.minutes ||
          blocks[0].tables !== r.tables
        )
          bad("The opening hours must match the first selected date.");
      }
      if (i === 0 || assigned) {
        const days = r.days;
        if (
          !days ||
          days[0] !== r.date ||
          days.some((d, j) => j && d <= days[j - 1])
        )
          bad("Choose dates in order, starting on the first day of the round.");
      } else if (r.days) bad("Only the qualifiers can have several days.");
      if (r.settings) {
        const dates = r.settings.map((d) => d.date);
        if (
          (i && !assigned) ||
          !f.balanced ||
          dates.some((d) => !r.days?.includes(d)) ||
          new Set(dates).size !== dates.length
        )
          bad("Choose a single plan for each selected date in the round.");
        if (
          r.settings.some(
            (d) => minutesOf(d.finish) - minutesOf(d.start) < d.minutes,
          )
        )
          bad("Allow enough time for at least one match on each day.");
      }
      if (minutesOf(r.finish) <= minutesOf(r.start))
        bad("A round must finish after it starts.");
      if (i && r.date < f.rounds[i - 1].date)
        bad("Rounds must not go back in time.");
    });

    // A prize place that no one can reach is refused.
    if (f.split.length > 4 && f.places < 5)
      bad("A bracket this small has no fifth place.");
  });

// The shape of a format, as a TypeScript type.
export type Format = z.infer<typeof format>;
export type Round = z.infer<typeof round>;

// The name of a later round by how many matches it holds.
const roundName = (matches: number) =>
  ({ 1: "Final", 2: "Semi-finals", 4: "Quarter-finals" })[matches] ??
  "Last " + matches * 2;

// Today's week: sixteen places, R100, qualifiers Monday to Thursday and everything else on Friday.
export function defaultFormat(monday: string): Format {
  const friday = addDays(monday, 4);
  return {
    game: "pool",
    places: 16,
    bracket: 16,
    rounds: [
      {
        name: "Qualifiers",
        race: 2,
        date: monday,
        days: [0, 1, 2, 3].map((n) => addDays(monday, n)),
        start: "17:00",
        finish: "20:00",
        minutes: 90,
        tables: 1,
      },
      {
        name: "Quarter-finals",
        race: 3,
        date: friday,
        start: "17:30",
        finish: "20:10",
        minutes: 40,
        tables: 1,
      },
      {
        name: "Semi-finals",
        race: 3,
        date: friday,
        start: "20:10",
        finish: "21:40",
        minutes: 45,
        tables: 1,
      },
      {
        name: "Final",
        race: 4,
        date: friday,
        start: "21:40",
        finish: "22:40",
        minutes: 60,
        tables: 1,
      },
    ],
    fee: 100,
    venueCut: 0,
    split: [70, 30],
    answerBy: "20:00",
  };
}

// A time of day for a generated round. A plan that runs past midnight stops at 23:59, and the fit warnings show it.
const late = (m: number) => timeOf(Math.min(m, 23 * 60 + 59));

// The rounds for a new tournament: names and race lengths follow the bracket, and any round the organiser did
// not set is copied from today's week. A later round starts when the one before it ends, and finishes
// once all its matches have had their turn on the tables.
export function layout(
  monday: string,
  places: number,
  rounds?: Partial<Round>[],
  balanced = false,
) {
  const bracket = bracketFor(places, balanced);
  const base = defaultFormat(monday).rounds;
  const count = Math.log2(bracket);
  const out: Round[] = [];
  for (let r = 0; r < count; r++) {
    const matches = bracket / 2 ** (r + 1);
    const copy =
      r === 0 ? base[0] : base[Math.max(1, base.length - (count - r))];
    const own = rounds?.[r] ?? {};
    const prior = out[r - 1];
    const date = own.date ?? copy.date;
    const tables = own.tables ?? copy.tables;
    const minutes = own.minutes ?? copy.minutes;
    const chained =
      r > 1 && prior.date === date && own.start === undefined
        ? prior.start
        : undefined;
    // Where this round starts, if it follows the round before.
    const start =
      own.start ??
      (chained
        ? late(
            minutesOf(prior.start) +
              Math.ceil(roundSize({ bracket }, r - 1) / prior.tables) *
                prior.minutes,
          )
        : copy.start);
    out.push({
      ...copy,
      ...own,
      date,
      tables,
      minutes,
      start,
      finish:
        own.finish ??
        (r
          ? late(minutesOf(start) + Math.ceil(matches / tables) * minutes)
          : copy.finish),
      name:
        r || (balanced && bracket === 8) ? roundName(matches) : "Qualifiers",
    });
  }
  return out;
}

// The number of matches in a bracket, and in one round of it.
export const fixtureCount = (f: Pick<Format, "bracket">) => f.bracket - 1;
export const roundSize = (f: Pick<Format, "bracket">, r: number) =>
  f.bracket / 2 ** (r + 1);

// The index of the first match in round r. The first round starts at 0.
export const roundStart = (f: Pick<Format, "bracket">, r: number) =>
  f.bracket - f.bracket / 2 ** r;

// The round a match index belongs to.
export function roundOf(f: Pick<Format, "bracket">, index: number) {
  let r = 0;
  while (roundStart(f, r + 1) <= index) r++;
  return r;
}

// The ids of every match, in the order they are stored and played.
export function ids(f: Pick<Format, "bracket" | "balanced">) {
  const out: string[] = [];
  for (let r = 0; r < Math.log2(f.bracket); r++) {
    const n = roundSize(f, r);
    for (let i = 1; i <= n; i++)
      out.push(
        r === 0 && !(f.balanced && n === 4)
          ? "Q" + i
          : n === 1
            ? "Final"
            : prefix(n) + i,
      );
  }
  return out;
}

// The id prefix of a later round by how many matches it holds.
const prefix = (n: number) => ({ 4: "QF", 2: "SF" })[n] ?? "L" + n * 2 + "-";

// The qualifiers' order in the bracket. Today's sixteen-place week pairs them as below, so two matches played
// on the same night end up in opposite halves. Other sizes use the usual seeded order.
const classic = [1, 4, 5, 8, 3, 2, 7, 6];
function seeded(n: number): number[] {
  return n === 1 ? [1] : seeded(n / 2).flatMap((x) => [x, n + 1 - x]);
}

// The rounds with their match ids in bracket order: each pair feeds one match of the next round.
// Deal consecutive qualifier results across halves, then quarters. Leading byes
// follow the same pattern so two bye recipients meet only when unavoidable.
function spread(n: number): number[] {
  if (n === 1) return [1];
  const half = spread(n / 2);
  return [...half.map((i) => i * 2 - 1), ...half.map((i) => i * 2)];
}

export function stages(
  f: Pick<Format, "bracket" | "rounds" | "balanced"> &
    Partial<Pick<Format, "places">>,
) {
  // Preserve the familiar two-per-night pairing for a full, classic four-night draw.
  const standard = f.places === 16 && f.rounds[0].days?.length === 4;
  const all = ids(f);
  return f.rounds.map((r, i) => {
    const own = all.slice(roundStart(f, i), roundStart(f, i + 1));
    return {
      name: r.name,
      ids: i
        ? own
        : (f.balanced && !standard
            ? spread(own.length)
            : own.length === classic.length
              ? classic
              : seeded(own.length)
          ).map((n) => own[n - 1]),
    };
  });
}

// The match a winner moves into: the next round's match, and the side of it.
export function nextOf(f: Pick<Format, "bracket" | "rounds">, id: string) {
  const all = stages(f);
  const r = all.findIndex((stage) => stage.ids.includes(id));
  if (r < 0 || r === all.length - 1) return undefined;
  const position = all[r].ids.indexOf(id);
  return {
    id: all[r + 1].ids[Math.floor(position / 2)],
    side: (position % 2 ? "b" : "a") as "a" | "b",
  };
}

// The two matches that feed a later match, in order.
export function feedersOf(f: Pick<Format, "bracket" | "rounds">, id: string) {
  const all = stages(f);
  const r = all.findIndex((stage) => stage.ids.includes(id));
  const i = all[r].ids.indexOf(id) * 2;
  return r ? all[r - 1].ids.slice(i, i + 2) : [];
}

// How many frames a side must win in a match.
export function race(f: Pick<Format, "bracket" | "rounds">, id: string) {
  const index = ids(f).indexOf(id);
  if (index < 0) throw Error("Unknown match");
  return f.rounds[roundOf(f, index)].race;
}

// What a match id looks like: a qualifier, an early knockout round, a quarter-final, a semi-final or the final.
export const idPattern =
  /^(?:Q\d{1,2}|L(?:16|32)-\d{1,2}|QF[1-4]|SF[12]|Final)$/;

// The best-of length for a match: double the wins needed, minus one.
export const bestOf = (f: Pick<Format, "bracket" | "rounds">, id: string) =>
  race(f, id) * 2 - 1;

// The weekday of a date, such as "Monday".
export const dayName = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(
    Date.parse(date + "T12:00:00Z"),
  );

// One kickoff in the qualifier days.
export type Slot = {
  date: string;
  time: string;
  at: number;
  matches: number;
  minutes: number;
};

// Every qualifier kickoff: for each day, the start time stepped by the match length while the match still ends in time.
export function slots(f: Format): Slot[] {
  const first = f.rounds[0];
  const days = first.days ?? [first.date];
  const count = realMatches(f, f.places);
  const plans = days.map((date) => settingsFor(first, date));
  const capacity = plans.map(
    (p) =>
      Math.max(
        0,
        Math.floor((minutesOf(p.finish) - minutesOf(p.start)) / p.minutes),
      ) * p.tables,
  );
  // Give every day a match before assigning a second. Skip full days on later passes.
  const allocated = first.settings?.some((d) => d.matches !== undefined);
  const quotas = days.map((date, i) =>
    allocated
      ? Math.min(
          capacity[i],
          first.settings?.find((d) => d.date === date)?.matches ?? 0,
        )
      : 0,
  );
  if (f.balanced && !allocated) {
    let left = Math.min(
      count,
      capacity.reduce((a, b) => a + b, 0),
    );
    while (left > 0) {
      for (let i = 0; i < days.length && left; i++) {
        if (quotas[i] >= capacity[i]) continue;
        quotas[i]++;
        left--;
      }
    }
  }
  return days.flatMap((date, i) => {
    // Fill the earliest times first. Only the last wave may need fewer tables.
    let remaining = f.balanced ? quotas[i] : Infinity;
    const { start, finish, tables, minutes } = plans[i];
    const out: Slot[] = [];
    for (
      let t = minutesOf(start);
      remaining > 0 && t + minutes <= minutesOf(finish);
      t += minutes
    ) {
      const matches = Math.min(remaining, tables);
      out.push({
        date,
        time: timeOf(t),
        at: moment(date, timeOf(t)),
        matches,
        minutes,
      });
      remaining -= matches;
    }
    return out;
  });
}

// A weekday can occur more than once in a multi-week schedule.
export function scheduledDate(
  f: Format,
  m: { id: string; slot?: number; startsAt?: number },
) {
  if (m.startsAt !== undefined) return dateOf(m.startsAt);
  const index = ids(f).indexOf(m.id);
  if (index < 0) return undefined;
  if (m.slot !== undefined) return slots(f)[m.slot]?.date;
  return matchDay(f, index).date;
}

// How many byes a bracket has for a number of real players.
export const byesFor = (f: Pick<Format, "bracket">, places: number) =>
  f.bracket - places;

// How many players a draw really holds. A smaller field than planned has more byes.
export const fieldSize = (
  f: Pick<Format, "bracket" | "places">,
  fixtures: readonly { outcome?: string }[],
) =>
  fixtures.length
    ? f.bracket -
      fixtures.slice(0, roundSize(f, 0)).filter((m) => m.outcome === "Bye")
        .length
    : f.places;

// The fewest players a planned bracket can be drawn with. Below this the bracket would need a smaller plan.
export const smallestField = (f: Pick<Format, "bracket" | "split">) =>
  Math.max(f.split.length > 4 ? 5 : 4, f.bracket / 2);

// How many qualifier matches are played for real.
export const realMatches = (f: Pick<Format, "bracket">, places: number) =>
  roundSize(f, 0) - byesFor(f, places);

// Resolve a knockout match to its block and local table wave, preserving legacy single-day plans.
export function matchDay(f: Pick<Format, "bracket" | "rounds">, index: number) {
  const r = roundOf(f, index);
  const round = f.rounds[r];
  let offset = index - roundStart(f, r);
  if (r > 0)
    for (const day of round.settings ?? []) {
      if (!day.matches) continue;
      if (offset < day.matches) return { ...day, offset };
      offset -= day.matches;
    }
  return { ...round, offset };
}

// The kickoff and end of every match after the qualifiers. Within a round the matches run in waves
// of one per table from the start time, each as long as the round's match length.
export function knockoutTimes(f: Pick<Format, "bracket" | "rounds">) {
  const all = ids(f);
  return all.flatMap((id, index) => {
    const r = roundOf(f, index);
    if (!r) return [];
    const round = matchDay(f, index);
    const wave = Math.floor(round.offset / round.tables);
    const at = moment(round.date, round.start) + wave * round.minutes * minute;
    const end = at + round.minutes * minute;
    return [
      {
        id,
        index,
        round: r,
        date: round.date,
        time: timeOf(minutesOf(round.start) + wave * round.minutes),
        at,
        end,
        endTime: timeOf(minutesOf(round.start) + (wave + 1) * round.minutes),
        late: end > moment(round.date, round.finish),
      },
    ];
  });
}

// The warnings for a plan: matches that do not fit the days, or rounds that run into each other.
// An empty list means the plan works for this many real players.
export function fits(f: Format, places: number) {
  const warnings: string[] = [];
  const need = realMatches(f, places);
  const schedule = slots(f);
  const room = schedule.reduce((total, s) => total + s.matches, 0);
  if (schedule.length > 64)
    warnings.push(
      "Use at most 64 qualifier start times. Add tables to fit more matches at once.",
    );
  const first = f.rounds[0];
  if (f.balanced && (first.days?.length ?? 1) > Math.max(need, 1))
    warnings.push(`Choose at most ${need} qualifier days for ${need} matches.`);
  const lastDay = first.days?.at(-1) ?? first.date;
  if (
    need &&
    f.balanced &&
    first.days?.some((day) => !schedule.some((s) => s.date === day)) &&
    first.days.length <= need
  )
    warnings.push("Allow time for at least one match on every selected day.");
  const next = f.rounds[1];
  if (!need && next.date !== first.date)
    warnings.push(
      "The semi-finals must start on the first day when every quarter-final is a bye.",
    );
  if (
    need &&
    (next.date < lastDay ||
      (next.date === lastDay &&
        next.start < settingsFor(first, lastDay).finish))
  )
    warnings.push(next.name + " must start after the qualifiers finish.");
  if (places < 4 || places > f.bracket)
    warnings.push("The places do not fit the bracket.");
  if (need > room)
    warnings.push(
      "The qualifiers need " +
        need +
        " matches but the days only have room for " +
        room +
        ".",
    );
  const times = knockoutTimes(f);
  for (const [r, round] of f.rounds.entries()) {
    const own = times.filter((t) => t.round === r);
    const last = own.at(-1);
    if (own.some((t) => t.late))
      warnings.push(
        round.name +
          " would run until " +
          last!.endTime +
          " but must finish by " +
          round.finish +
          ".",
      );
    // A round must not start before the round before it has finished.
    if (r > 1) {
      const before = times.filter((t) => t.round === r - 1);
      if (
        before.length &&
        own.length &&
        Math.max(...before.map((t) => t.end)) > own[0].at
      )
        warnings.push(
          round.name + " starts before " + f.rounds[r - 1].name + " is over.",
        );
    }
  }
  return warnings;
}

// The stored 'monday' field is the schedule anchor for old and new tournaments.
export function checkFormat(raw: unknown, monday: string) {
  const f = format.parse(raw);
  if (f.rounds[0].date < monday)
    throw Error("Play cannot start before the tournament.");
  if (f.registration) {
    const issue = registrationIssue(f.registration, monday);
    if (issue) throw Error(issue);
  }
  const warnings = fits(f, f.places);
  if (warnings.length) throw Error(warnings.join(" "));
  return f;
}

// Apportion whole entry fees by largest remainder. Equal places are indivisible groups.
// Rank breaks equal remainders. Free events split sponsor cash in whole rand.
export function allocatePrizes(
  pool: number,
  fee: number,
  groups: readonly { share: number; people: number }[],
) {
  if (
    !Number.isSafeInteger(pool) ||
    pool < 0 ||
    !Number.isSafeInteger(fee) ||
    fee < 0
  )
    throw Error("Invalid cash total");
  const unit = fee || 1;
  const units = Math.floor(pool / unit);
  const allocations = groups.map(({ share, people }, index) => {
    const denominator = 100 * people;
    const numerator = units * share;
    return {
      index,
      people,
      amount: Math.floor(numerator / denominator) * unit,
      fraction: (numerator % denominator) / denominator,
    };
  });
  let carry =
    pool - allocations.reduce((sum, g) => sum + g.amount * g.people, 0);
  for (const g of [...allocations].sort(
    (a, b) => b.fraction - a.fraction || a.index - b.index,
  )) {
    const cost = g.people * unit;
    if (g.fraction && carry >= cost) {
      g.amount += unit;
      carry -= cost;
    }
  }
  return { amounts: allocations.map((g) => g.amount), carry };
}

export function prizes(pool: number, parts: readonly number[], fee = 100) {
  const {
    amounts: [champion, runnerUp, semi, quarter],
    carry,
  } = allocatePrizes(pool, fee, [
    { share: parts[0] ?? 0, people: 1 },
    { share: parts[1] ?? 0, people: 1 },
    { share: (parts[2] ?? 0) + (parts[3] ?? 0), people: 2 },
    { share: parts[4] ?? 0, people: 4 },
  ]);
  return { champion, runnerUp, semi, quarter, carry };
}
