// Day-before answers, reserve places and arrival deadlines, without database access.
import type { State } from "./competition";
import type { Action } from "./desk";
import type { Role } from "../app/demo";
import {
  addDays,
  dateOf,
  moment,
  matchDay,
  feedersOf,
  roundSize,
  slots,
} from "./format";
import { arrivalWindow, autoSettleGrace, calendar } from "./calendar";
import { keepForBar, redeemCredit, requestRefund } from "./operations";
import { requireState } from "./validation";

// All answers are private, and belong to a play date rather than a whole tournament.
export type Answer = "yes" | "no" | "standby" | "skip";
export type DayRecords = {
  answers?: Record<string, Record<string, Answer>>;
  completedChecks?: string[];
  cutoffs?: string[];
  reserveHere?: Record<string, string[]>;
  callups?: {
    uid: string;
    date: string;
    seat: number;
    from: string;
    venue: boolean;
  }[];
  freed?: { uid: string; date: string; seat: number }[];
};

// The date and answer window for one match night, always in South African time.
export const answerWindow = (s: Pick<State, "format">, date: string) => ({
  open: moment(addDays(date, -1), "12:00"),
  deadline: moment(addDays(date, -1), s.format.answerBy),
});
export const playDates = (s: Pick<State, "format" | "fixtures">) =>
  [
    ...new Set([
      ...s.format.rounds.flatMap((r) => r.days ?? [r.date]),
      ...s.fixtures.flatMap((m) =>
        m.startsAt === undefined ? [] : [dateOf(m.startsAt)],
      ),
    ]),
  ].sort();
export const fixtureDate = (
  s: Pick<State, "format" | "fixtures">,
  index: number,
) => {
  const m = s.fixtures[index];
  if (!m) return undefined;
  if (m.startsAt !== undefined) return dateOf(m.startsAt);
  return index < roundSize(s.format, 0)
    ? m.slot === undefined
      ? undefined
      : slots(s.format)[m.slot].date
    : matchDay(s.format, index).date;
};

// Ask seated players with a real qualifier, or players who remain in the knockout bracket.
export function askedPlayers(s: State, date: string) {
  const first = roundSize(s.format, 0);
  const ids = s.fixtures.flatMap((m, i) => {
    if (m.status === "Approved" || fixtureDate(s, i) !== date) return [];
    if (i < first && m.slot === undefined) return [];
    return m.seats.flatMap((seat, j) =>
      seat >= 0 && !m.empty?.includes(j ? "b" : "a") ? [s.seats[seat]] : [],
    );
  });
  // A later fixture can still have unknown entrants. Follow its bracket
  // back to the first round so split dates only reach possible participants.
  {
    const possible = new Set<string>();
    const include = (id: string) => {
      if (possible.has(id)) return;
      possible.add(id);
      for (const feeder of feedersOf(s.format, id)) include(feeder);
    };
    for (let i = first; i < s.fixtures.length; i++) {
      if (fixtureDate(s, i) === date && s.fixtures[i].status !== "Approved")
        include(s.fixtures[i].id);
    }
    const candidates = new Set(
      s.fixtures
        .slice(0, first)
        .flatMap((m) => (possible.has(m.id) ? m.seats : [])),
    );
    for (const [seat, uid] of s.seats.entries()) {
      if (!candidates.has(seat)) continue;
      if (s.freed?.some((f) => f.uid === uid && f.seat === seat)) continue;
      const played = s.fixtures.filter(
        (m) => m.seats.includes(seat) && m.status === "Approved",
      );
      const last = played.at(-1);
      if (
        last &&
        (last.outcome === "Vacancy" ||
          last.seats[
            last.advance === "a" || (!last.advance && last.x > last.y) ? 0 : 1
          ] !== seat)
      )
        continue;
      if (!played.some((m) => m.id === "Final")) ids.push(uid);
    }
  }
  return [...new Set(ids)];
}

// True when a player can play on a date: one of their times is that day, or its match was moved there.
function freeOn(s: State, uid: string, date: string) {
  const schedule = slots(s.format);
  return !!s.entries
    .find((e) => e.player === uid)
    ?.available.some(
      (i) =>
        schedule[i]?.date === date ||
        s.fixtures.some((m, n) => m.slot === i && fixtureDate(s, n) === date),
    );
}

// On site, staff can check in any reserve available that day.
export const askedReserves = (s: State, date: string) =>
  (s.reserves ?? []).filter((uid) => freeOn(s, uid, date));

// Before play, a reserve can be called only for a scheduled qualifier they selected.
export function scheduledQualifiers(s: State, date: string) {
  return s.fixtures.filter(
    (m, i) =>
      m.status === "Scheduled" &&
      m.slot !== undefined &&
      fixtureDate(s, i) === date,
  );
}

export function standbyCandidates(s: State, qualifiers: State["fixtures"]) {
  const times = new Set(qualifiers.map((m) => m.slot));
  return (s.reserves ?? []).filter((uid) =>
    s.entries
      .find((e) => e.player === uid)
      ?.available.some((i) => times.has(i)),
  );
}

// Apply the player's own answer. A change back to yes cancels an undecided refund request.
export function answerDay(
  s: State,
  uid: string,
  role: Role,
  a: Action,
  at?: number,
) {
  if (!["attend", "cantMakeIt", "standby", "skipStandby"].includes(a.kind))
    return false;
  const reserve = a.kind === "standby" || a.kind === "skipStandby";
  const date =
    "date" in a && a.date
      ? a.date
      : fixtureDate(
          s,
          s.fixtures.findIndex(
            (m) =>
              m.slot !== undefined && m.seats.includes(s.seats.indexOf(uid)),
          ),
        );
  requireState(
    date && role === "player" && ["Confirmation", "Playing"].includes(s.phase),
    "There is no day-before check for this account.",
  );
  const window = answerWindow(s, date);
  requireState(
    at === undefined || (at >= window.open && at <= window.deadline),
    "Answer from noon until " + s.format.answerBy + " the day before play.",
  );
  requireState(
    (reserve ? askedReserves(s, date) : askedPlayers(s, date)).includes(uid),
    "This check belongs to players on that date.",
  );
  const answer: Answer =
    a.kind === "attend"
      ? "yes"
      : a.kind === "cantMakeIt"
        ? "no"
        : reserve && a.kind === "standby"
          ? "standby"
          : "skip";
  const first = s.fixtures.findIndex(
    (m) =>
      m.slot !== undefined &&
      m.seats.includes(s.seats.indexOf(uid)) &&
      m.status !== "Approved",
  );
  requireState(
    answer !== "no" ||
      first < 0 ||
      !(s.fixtures[first].x + s.fixtures[first].y),
    "Your match has already started. Ask the organiser what to do.",
  );
  if (!reserve && first >= 0 && fixtureDate(s, first) === date) {
    if (answer === "yes") {
      const payment = s.payments?.find((p) => p.player === uid);
      requireState(
        !payment || ["Received", "Refund requested"].includes(payment.state),
        "The organiser has already decided the refund. Contact them before changing your answer.",
      );
      s.cantMakeIt = (s.cantMakeIt ?? []).filter((id) => id !== uid);
      if (payment?.state === "Refund requested") {
        payment.state = "Received";
        s.paid.push(s.entries.find((e) => e.player === uid)!.name);
      }
    } else {
      s.cantMakeIt = [...new Set([...(s.cantMakeIt ?? []), uid])];
      requestRefund(s, uid);
      for (const swap of s.proposals ?? [])
        if (
          [swap.first, swap.second].includes(uid) &&
          ["Offered", "For approval"].includes(swap.state)
        )
          swap.state = "Expired";
    }
  }
  ((s.answers ??= {})[date] ??= {})[uid] = answer;
  return true;
}

// True when a seated player said they would come. A reserve who was called up said so by standing by.
export const coming = (s: State, date: string, uid: string) =>
  ["yes", "standby"].includes(s.answers?.[date]?.[uid] ?? "");

// Release one first-round place, retaining its identity for money and audit checks.
function release(
  s: State,
  index: number,
  side: "a" | "b",
  date: string,
  venue: boolean,
) {
  const m = s.fixtures[index];
  const seat = m.seats[side === "a" ? 0 : 1];
  const from = s.seats[seat];
  if (!m.empty?.includes(side)) {
    const payment = s.payments?.find(
      (p) => p.player === from && p.state === "Received",
    );
    if (payment) keepForBar(s, payment);
    (s.freed ??= []).push({ uid: from, date, seat });
    for (const swap of s.proposals ?? [])
      if (
        [swap.first, swap.second].includes(from) &&
        ["Offered", "For approval"].includes(swap.state)
      )
        swap.state = "Expired";
    s.acknowledgements = s.acknowledgements.filter((id) => id !== from);
    (m.empty ??= []).push(side);
    m[side] = "Vacant";
  }
  const uid = s.reserves?.find((uid) => {
    const e = s.entries.find((e) => e.player === uid)!;
    return venue
      ? s.reserveHere?.[date]?.includes(uid) && freeOn(s, uid, date)
      : s.answers?.[date]?.[uid] === "standby" && e.available.includes(m.slot!);
  });
  if (uid) {
    s.seats[seat] = uid;
    m[side] = s.entries.find((e) => e.player === uid)!.name;
    m.empty = m.empty!.filter((empty) => empty !== side);
    if (!m.empty.length) delete m.empty;
    s.reserves = s.reserves!.filter((id) => id !== uid);
    s.acknowledgements.push(uid);
    (s.callups ??= []).push({ uid, from, seat, date, venue });
    if (venue) {
      redeemCredit(s, seat);
      s.attendance[m[side]] = true;
    }
  }
  s.confirmed = s.acknowledgements.length;
  s.waiting = s.reserves?.length ?? 0;
  if (m.empty?.length)
    m.hold = m.empty.length === 1 ? "Bye review" : "Decision required";
  else delete m.hold;
}

// Once per play date, free unconfirmed qualifiers and seat compatible standby reserves.
export function checkDay(s: State, date: string, at: number) {
  requireState(
    playDates(s).includes(date) && at > answerWindow(s, date).deadline,
    "The answer deadline has not passed.",
  );
  if (s.completedChecks?.includes(date)) return;
  requireState(["Confirmation", "Playing"].includes(s.phase));
  for (const [i, m] of s.fixtures.slice(0, roundSize(s.format, 0)).entries()) {
    if (fixtureDate(s, i) !== date || m.status !== "Scheduled") continue;
    for (const side of ["a", "b"] as const)
      // A place that is already empty gets another chance of a reserve on standby.
      // A player already checked in keeps the place, even after a late check.
      if (
        m.empty?.includes(side) ||
        (!coming(s, date, s.seats[m.seats[side === "a" ? 0 : 1]]) &&
          s.attendance[m[side]] !== true)
      )
        release(s, i, side, date, false);
  }
  (s.completedChecks ??= []).push(date);
}

// At the final lock an unconfirmed place is lost. One silent player must never hold up everyone else.
// A bye has nobody waiting on it, so its silent holder keeps the place. They still have to turn up.
export function settleUnconfirmed(s: State, at: number) {
  for (const [i, m] of s.fixtures.slice(0, roundSize(s.format, 0)).entries())
    for (const side of ["a", "b"] as const) {
      const uid = s.seats[m.seats[side === "a" ? 0 : 1]];
      if (m.empty?.includes(side) || s.acknowledgements.includes(uid)) continue;
      const date = fixtureDate(s, i);
      const declined = s.declines?.includes(uid);
      if (!declined && (!date || s.answers?.[date]?.[uid] === "yes"))
        s.acknowledgements.push(uid);
      else if (date) {
        // The fee is only kept once this player's own answer time is over. Before that the organiser decides.
        const paid = s.payments?.some(
          (p) => p.player === uid && p.state === "Received",
        );
        if (paid && answerWindow(s, date).deadline >= at) requestRefund(s, uid);
        release(s, i, side, date, false);
      }
    }
  s.confirmed = s.acknowledgements.length;
}

// Venue reserves replace no-shows only in the first round, before the result is settled.
export function arrivalReserves(s: State, index: number) {
  if (index >= roundSize(s.format, 0)) return;
  const date = fixtureDate(s, index)!;
  const m = s.fixtures[index];
  for (const side of ["a", "b"] as const)
    if (m.empty?.includes(side) || s.attendance[m[side]] !== true)
      release(s, index, side, date, true);
}

// A reserve's venue check-in records presence only; cash is recorded once they have a place.
export function checkReserve(
  s: State,
  uid: string,
  date: string,
  role: Role,
  at?: number,
) {
  const c = calendar(s.monday, s.format);
  requireState(
    role !== "player" &&
      s.phase === "Playing" &&
      askedReserves(s, date).includes(uid),
    "Only staff can check in a reserve for that day.",
  );
  const matches = s.fixtures.flatMap((m, i) =>
    i < roundSize(s.format, 0) &&
    (m.status === "Scheduled" ||
      (m.status === "Provisional" && m.outcome === "Walkover")) &&
    fixtureDate(s, i) === date
      ? [arrivalWindow(c, i, m)]
      : [],
  );
  requireState(
    matches.some(
      (w) =>
        at === undefined || (at >= w.open && at <= w.cutoff + autoSettleGrace),
    ),
    "Reserve check-in is closed for that day.",
  );
  const list = ((s.reserveHere ??= {})[date] ??= []);
  if (!list.includes(uid)) list.push(uid);
}
