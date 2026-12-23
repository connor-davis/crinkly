// What an organiser can put right when a night goes wrong: move matches to a new time, or take back the last result.
import type { State } from "./competition";
import { calendar, times } from "./calendar";
import { clockOf, dateOf, dayName, nextOf, race, roundSize } from "./format";
import { answerWindow, coming, fixtureDate } from "./dayCheck";
import { closeAbandonmentSettlement, returnForfeits } from "./operations";
import { requireState } from "./validation";

const minute = 60000,
  hour = 3600000,
  day = 86400000;

// How long the desk has to enter the right frames after a played result is taken back.
export const reopenWindow = 10 * minute;

// The hold a match needs while one or both of its places are empty.
function emptyHold(m: State["fixtures"][number]) {
  if (!m.empty?.length) delete m.hold;
  else
    m.hold =
      m.empty.length === 1 && m.id !== "Final"
        ? "Bye review"
        : "Decision required";
}

// Works out the new start of every match that moves: the rest of the day, or everything still to play.
// A clash is the first match that stays, but would begin before the moved ones are over.
// A late match is the first one that would run past midnight.
export function newTimes(
  s: Pick<State, "monday" | "format" | "fixtures" | "current">,
  startsAt: number,
  all: boolean,
) {
  const c = calendar(s.monday, s.format);
  const date = fixtureDate(s, s.current);
  const by = startsAt - times(c, s.current, s.fixtures[s.current]).kickoff;
  const left = s.fixtures.flatMap((m, i) => {
    if (i < s.current || m.status === "Approved") return [];
    const t = times(c, i, m);
    const was = fixtureDate(s, i)!;
    return [{ i, was, stays: !all && was !== date, ...t }];
  });
  const moved = left
    .filter((m) => !m.stays)
    .map(({ i, was, kickoff, end }) => ({
      i,
      was,
      start: kickoff + by,
      end: end + by,
    }));
  const over = Math.max(...moved.map((m) => m.end));
  const clash = left.find((m) => m.stays && m.kickoff < over);
  const late = moved.find((m) => dateOf(m.end - 1) !== dateOf(m.start));
  return {
    moved,
    clash: clash && s.fixtures[clash.i].id,
    late: late && s.fixtures[late.i].id,
  };
}

// Moves the current match to a new start. Matches that move with it keep the same gaps between them.
// A match that was cut short keeps its frames, and gets a fresh clock at the next break.
export function retime(s: State, startsAt: number, all: boolean, at?: number) {
  const m = s.fixtures[s.current];
  requireState(
    ["Confirmation", "Playing"].includes(s.phase) &&
      m &&
      m.status !== "Approved",
    "There is no match to move.",
  );
  requireState(
    Math.max(m.x, m.y) < race(s.format, m.id) &&
      (!m.advance || m.outcome === "Walkover") &&
      m.hold !== "Lag in progress" &&
      m.hold !== "Suspended",
    "Finish the decision on this match first.",
  );
  requireState(
    startsAt % minute === 0 &&
      (at === undefined ||
        (startsAt > at - 5 * minute && startsAt < at + 60 * day)),
    "Choose a start from now up to sixty days ahead.",
  );
  requireState(
    s.phase === "Playing" || startsAt > calendar(s.monday, s.format).lock,
    "Choose a start after the draw locks.",
  );

  const { moved, clash, late } = newTimes(s, startsAt, all);
  requireState(
    !clash,
    "This would run into " +
      clash +
      ". Choose an earlier time, or move every match still to play.",
  );

  requireState(
    !late,
    late + " would run past midnight. Choose an earlier time or another day.",
  );

  // A match with frames goes on where it stopped. One without starts over, with new check-ins.
  const begun = m.x + m.y > 0;
  for (const { i, was, start } of moved) {
    const f = s.fixtures[i];
    const date = dateOf(start);
    f.startsAt = start;
    f.moves = (f.moves ?? 0) + 1;
    f.day = dayName(date);
    f.time = clockOf(start);
    if (s.cutoffs) s.cutoffs = s.cutoffs.filter((id) => id !== f.id);

    // Arrivals on another day are recorded again. On the same day only an absence is wiped.
    if (i === s.current && begun) continue;
    for (const name of [f.a, f.b])
      if (date !== was || (i === s.current && s.attendance[name] === false))
        delete s.attendance[name];
  }

  carryAnswers(s, moved, at);

  // The current match starts over: no clock, and no walkover from a time that no longer counts.
  delete s.clock;
  if (m.outcome === "Walkover") {
    delete m.outcome;
    delete m.advance;
  }
  if (!begun) m.status = "Scheduled";
  emptyHold(m);
}

// Everyone who said yes, or offered to stand by, does so for the new date too. They can still change it.
// A player whose old check is done, or who has too little time left to answer, keeps the place.
function carryAnswers(
  s: State,
  moved: { i: number; was: string }[],
  at?: number,
) {
  const said = structuredClone(s.answers ?? {});
  const checked = s.completedChecks ?? [];
  const days = moved.flatMap(({ i, was }) => {
    const date = fixtureDate(s, i)!;
    return date === was ? [] : [{ m: s.fixtures[i], was, date }];
  });

  // Old answers go first, so a night that moves back later never finds them.
  for (const { m, was } of days) {
    for (const seat of m.seats) delete s.answers?.[was]?.[s.seats[seat]];
    if (!s.fixtures.some((_, i) => fixtureDate(s, i) === was))
      delete s.answers?.[was];
  }
  for (const { m, was, date } of days) {
    const answers = ((s.answers ??= {})[date] ??= {});
    const kept =
      checked.includes(was) ||
      (at !== undefined && answerWindow(s, date).deadline < at + 2 * hour);
    for (const [j, seat] of m.seats.entries()) {
      const uid = s.seats[seat];
      if (kept && uid && !m.empty?.includes(j ? "b" : "a"))
        if (said[was]?.[uid] !== "no") answers[uid] = "yes";
    }
    for (const [uid, answer] of Object.entries(said[was] ?? {}))
      if (answer === "yes" || answer === "standby") answers[uid] ??= answer;
  }

  // The new date is checked again, for the matches that just joined it.
  if (s.completedChecks)
    s.completedChecks = checked.filter(
      (date) => !days.some((d) => d.date === date),
    );
}

// Gives a place back to a player who said they would come, and was only freed at the arrival cutoff.
// A place freed the day before, already taken by a reserve, or declined by its player stays as it is.
function returnPlaces(s: State, m: State["fixtures"][number]) {
  for (const side of [...(m.empty ?? [])]) {
    const seat = m.seats[side === "a" ? 0 : 1];
    const uid = s.seats[seat];
    const freed = s.freed?.find((f) => f.uid === uid && f.seat === seat);
    if (!freed || s.declines?.includes(uid) || !coming(s, freed.date, uid))
      continue;
    s.freed = s.freed!.filter((f) => f !== freed);
    m.empty = m.empty!.filter((empty) => empty !== side);
    m[side] = s.entries.find((e) => e.player === uid)!.name;
    s.acknowledgements.push(uid);
  }
  if (!m.empty?.length) delete m.empty;
  s.confirmed = s.acknowledgements.length;
}

// Takes back the last approved result. A played match keeps its frames, so the wrong ones can be removed.
// A match settled without play goes back to waiting, and an organiser gives it a new start.
export function reopen(s: State, at = 0) {
  const closing = s.phase === "Reconciliation";
  const pos = closing ? s.fixtures.length - 1 : s.current - 1;
  const m = s.fixtures[pos];
  const first = roundSize(s.format, 0);
  requireState(
    (closing || s.phase === "Playing") &&
      m &&
      (pos >= first || m.slot !== undefined),
    "There is no result to take back.",
  );
  const waiting = closing ? undefined : s.fixtures[s.current];
  requireState(
    !waiting ||
      (!s.clock && !waiting.x && !waiting.y && waiting.status === "Scheduled"),
    "The next match has started. Only the last result can be taken back.",
  );

  // The next round forgets who came through this match.
  const next = nextOf(s.format, m.id);
  if (next) {
    const target = s.fixtures.find((f) => f.id === next.id)!;
    if (target === waiting)
      for (const name of [target.a, target.b]) delete s.attendance[name];
    target[next.side] = m.id + " winner";
    target.seats[next.side === "a" ? 0 : 1] = -1;
    target.empty = target.empty?.filter((side) => side !== next.side);
    if (!target.empty?.length) delete target.empty;
    delete target.hold;
  }

  const played = s.frames.some((f) => f.match === m.id);
  if (m.outcome === "Vacancy" && !next) closeAbandonmentSettlement(s);
  if (pos < first && !played) {
    returnPlaces(s, m);
    returnForfeits(s, m);
  }
  if (s.rulingAbsences)
    s.rulingAbsences = s.rulingAbsences.filter((r) => r.match !== m.id);
  delete m.advance;
  delete m.outcome;
  s.phase = "Playing";
  s.current = pos;
  if (played) {
    m.status = "Provisional";
    s.attendance[m.a] = s.attendance[m.b] = true;
    s.clock = { start: at, end: at + reopenWindow };
    return;
  }
  m.status = "Scheduled";
  for (const [j, side] of (["a", "b"] as const).entries())
    if (m.seats[j] >= 0) delete s.attendance[m[side]];
  emptyHold(m);

  // The old arrival time has passed. Keep the automatic settlement away until there is a new start.
  s.cutoffs = [...new Set([...(s.cutoffs ?? []), m.id])];
}
