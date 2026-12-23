// The private messages due for players; delivery and duplicate suppression belong to the worker.
import type { Series } from "./series";
import type { State } from "./competition";
import {
  answerWindow,
  askedPlayers,
  scheduledQualifiers,
  standbyCandidates,
  fixtureDate,
  playDates,
} from "./dayCheck";
import { dateOf, roundSize } from "./format";

// A match that moves to right now still sends its message, up to ten minutes after the start.
const soon = 10 * 60 * 1000;

export type Notice = {
  uid: string;
  purpose: string;
  tournament: string;
  date: string;
  title: string;
  body: string;
  link: string;
  expiresAt?: number;
};

// Don't schedule a second check if it would overlap the noon invitation.
export function checkTimes(state: Pick<State, "format">, date: string) {
  const { open, deadline } = answerWindow(state, date);
  const reminder = deadline - 2 * 60 * 60 * 1000;
  return { open, deadline, reminder: reminder > open ? reminder : undefined };
}

function currentOffer(state: State, uid: string, now: number) {
  if (state.declines?.includes(uid) || state.lapsed?.includes(uid))
    return false;
  const until = state.deadlines?.[state.seats.indexOf(uid)];
  return (
    state.phase !== "Confirmation" ||
    state.acknowledgements.includes(uid) ||
    until === undefined ||
    now <= until
  );
}

// A purpose, tournament, player and date form a stable delivery key.
export function notices(state: State, now: number): Notice[] {
  const due: Notice[] = [];
  const add = (
    uid: string,
    purpose: string,
    date: string,
    title: string,
    body: string,
    expiresAt?: number,
  ) =>
    due.push({
      uid,
      purpose,
      tournament: state.id,
      date,
      title,
      body,
      link: "/app/player/entry?t=" + state.id,
      expiresAt,
    });
  // A cancelled event tells everyone who entered, once.
  const cancelled = state.phase === "Cancelled";
  if (cancelled)
    for (const uid of new Set(state.entries.map((e) => e.player)))
      add(
        uid,
        "cancelled",
        state.monday,
        "Cancelled",
        `${state.name} on ${state.monday} has been cancelled. Open My entry to check any refund.`,
      );
  if (["Confirmation", "Playing"].includes(state.phase)) {
    for (const date of playDates(state)) {
      const { open, deadline, reminder } = checkTimes(state, date);
      if (now < open) continue;
      if (now <= deadline) {
        // On a late start send just the current message. Expire the earlier push
        // before the follow-up so offline phones don't receive both together.
        const followUp = reminder !== undefined && now >= reminder;
        const expiresAt = followUp ? deadline : (reminder ?? deadline);
        const reply = `Answer by ${state.format.answerBy} SAST tonight in My entry.`;
        const qualifiers = scheduledQualifiers(state, date);
        for (const uid of askedPlayers(state, date)) {
          if (state.answers?.[date]?.[uid] || !currentOffer(state, uid, now))
            continue;
          const seat = state.seats.indexOf(uid);
          const match = qualifiers.find((m) => m.seats.includes(seat));
          const when = match
            ? `You play on ${date} at ${match.time}.`
            : `You may play on ${date}.`;
          add(
            uid,
            followUp ? "checkReminder" : "check",
            date,
            followUp ? "Confirm your place for tomorrow" : "Will you be there?",
            `${state.name} · ${when} ${reply}`,
            expiresAt,
          );
        }
        for (const uid of standbyCandidates(state, qualifiers)) {
          if (state.answers?.[date]?.[uid]) continue;
          add(
            uid,
            followUp ? "standbyReminder" : "standby",
            date,
            followUp ? "Can you stand by tomorrow?" : "Can you stand by?",
            `${state.name} · A place may open on ${date}. ${reply}`,
            expiresAt,
          );
        }
      } else if (
        now < Date.parse(date + "T23:59:59+02:00") &&
        state.fixtures.some(
          (_, i) =>
            i >= roundSize(state.format, 0) && fixtureDate(state, i) === date,
        )
      ) {
        for (const uid of askedPlayers(state, date))
          if (
            currentOffer(state, uid, now) &&
            state.answers?.[date]?.[uid] !== "yes"
          )
            add(
              uid,
              "knockoutReminder",
              date,
              "Your place is still yours",
              "Please arrive in time on " +
                date +
                ". An absence gives your opponent a walkover.",
            );
      }
    }
  }
  // A moved match tells both players its new start. Each new start is its own message.
  if (["Confirmation", "Playing"].includes(state.phase))
    for (const m of state.fixtures)
      if (
        m.startsAt !== undefined &&
        m.status !== "Approved" &&
        now < m.startsAt + soon
      )
        for (const [i, seat] of m.seats.entries())
          if (seat >= 0 && !m.empty?.includes(i ? "b" : "a"))
            add(
              state.seats[seat],
              "moved",
              m.id + " move " + m.moves,
              "Your match has a new time",
              `${state.name} · ${m.id} now starts on ${m.day} ${dateOf(m.startsAt)} at ${m.time}.`,
              m.startsAt + soon,
            );
  for (const call of cancelled ? [] : (state.callups ?? []))
    add(
      call.uid,
      "reserveSeated",
      call.date,
      "You're in",
      "You have a place on " +
        call.date +
        ". Check your fixture and entry fee.",
    );
  for (const freed of cancelled ? [] : (state.freed ?? []))
    add(
      freed.uid,
      "placeFreed",
      freed.date,
      "Your place was freed",
      "Your first-round place on " +
        freed.date +
        " has been released. Open My entry to check your place and contact the organiser if you need help.",
    );
  for (const p of state.payments ?? []) {
    if (p.state === "Refund due" || p.state === "Refunded")
      add(
        p.player,
        "refundApproved",
        state.monday,
        "Refund approved",
        p.state === "Refunded"
          ? "Your entry fee has been returned."
          : "The organiser will return your entry fee by hand.",
      );
    if (
      p.state === "Kept by bar" &&
      Object.values(state.answers ?? {}).some(
        (answers) => answers[p.player] === "no",
      )
    )
      add(
        p.player,
        "refundDeclined",
        state.monday,
        "Refund declined",
        "Your entry fee was kept by the bar. Contact the organiser if you need help.",
      );
  }
  return due;
}

// A settled series tells every placed account once, including an item-only or zero-cash place.
export function seriesNotices(series: Series): Notice[] {
  if (series.phase !== "Settled") return [];
  return (series.settlements ?? []).map((row) => ({
    uid: row.player,
    purpose: "seriesSettled",
    tournament: series.id,
    date: "settled",
    title: "Series settled",
    body:
      series.name +
      ": place " +
      row.place +
      ", R" +
      row.amount +
      ". Collect any prizes from the organiser.",
    link: "/app/series/" + series.id,
  }));
}
