// The private messages due for players; delivery and duplicate suppression belong to the worker.
import type { Series } from "./series";
import type { State } from "./competition";
import {
  answerWindow,
  askedPlayers,
  askedReserves,
  playDates,
} from "./dayCheck";

export type Notice = {
  uid: string;
  purpose: string;
  tournament: string;
  date: string;
  title: string;
  body: string;
  link: string;
};

// A purpose, tournament, player and date form a stable delivery key.
export function notices(state: State, now: number): Notice[] {
  const due: Notice[] = [];
  const add = (
    uid: string,
    purpose: string,
    date: string,
    title: string,
    body: string,
  ) =>
    due.push({
      uid,
      purpose,
      tournament: state.id,
      date,
      title,
      body,
      link: "/app/player/entry?t=" + state.id,
    });
  if (["Confirmation", "Playing"].includes(state.phase)) {
    for (const date of playDates(state)) {
      const { open, deadline } = answerWindow(state, date);
      if (now < open) continue;
      if (now <= deadline) {
        for (const uid of askedPlayers(state, date))
          if (!state.answers?.[date]?.[uid])
            add(
              uid,
              "check",
              date,
              "Will you be there?",
              "Playing on " +
                date +
                ". Answer by " +
                state.format.answerBy +
                " tonight.",
            );
        for (const uid of askedReserves(state, date))
          if (!state.answers?.[date]?.[uid])
            add(
              uid,
              "standby",
              date,
              "Can you stand by?",
              "A place may open on " +
                date +
                ". Answer by " +
                state.format.answerBy +
                " tonight.",
            );
      } else if (
        now < Date.parse(date + "T23:59:59+02:00") &&
        state.format.rounds.slice(1).some((r) => r.date === date)
      ) {
        for (const uid of askedPlayers(state, date))
          if (state.answers?.[date]?.[uid] !== "yes")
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
  for (const call of state.callups ?? [])
    add(
      call.uid,
      "reserveSeated",
      call.date,
      "You're in",
      "You have a place on " +
        call.date +
        ". Check your fixture and entry fee.",
    );
  for (const freed of state.freed ?? [])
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
