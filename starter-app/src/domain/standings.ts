// Standings: checks the recorded results, then builds ratings, the top ten and the meetings list.
import { DecisionError } from "./validation";
import { abnormalReasons } from "./desk";
import type { State } from "./competition";
import type { History } from "./draw";
import { calendar } from "./calendar";
import {
  byesFor,
  feedersOf,
  fieldSize,
  ids,
  race,
  roundOf,
  roundSize,
  roundStart,
  smallestField,
} from "./format";

// Stops with a clear message when the saved data does not add up.
// This catches damaged or edited results before anything is shown.
function check(ok: unknown): asserts ok {
  if (!ok)
    throw new DecisionError(
      "The recorded frames and bracket do not agree. Review the match history before continuing.",
    );
}

// Reconstruct player identity from the approved bracket, never from a mutable profile.
// live adds frames already recorded in the match in progress. Draws never use it.
export function results(s: State, live = false) {
  // Play order is chronological, and the stored matches follow it.
  const fixtureOrder = ids(s.format);
  const first = roundSize(s.format, 0);
  // The draw may hold fewer players than planned, but never fewer than the bracket allows.
  const field = fieldSize(s.format, s.fixtures);
  const byes = byesFor(s.format, field);
  check(
    field === s.format.places ||
      (field < s.format.places && field >= smallestField(s.format)),
  );
  const second = roundStart(s.format, 2);
  // Basic facts about the event: is it drawn, closed or being played.
  const drawn = s.fixtures.length > 0;
  const closed = ["Complete", "Abandoned", "Reconciliation"].includes(s.phase);
  // An event stopped halfway keeps its matches just as they were.
  const playing = s.phase === "Playing" || (drawn && s.phase === "Cancelled");

  // The current match position must be a real match in the order.
  check(
    Number.isInteger(s.current) &&
      s.current >= 0 &&
      s.current < fixtureOrder.length,
  );
  // A closed event sits on the last match. A running one is playing, or still at the start.
  check(
    closed
      ? s.current === fixtureOrder.length - 1
      : playing || s.current === (drawn ? byes : 0),
  );

  // A drawn event has all fixtures and a unique seat for every place. An undrawn one has no seats.
  check(
    drawn
      ? !["Setup", "Registration"].includes(s.phase) &&
          s.fixtures.length === fixtureOrder.length &&
          s.seats.length === field &&
          new Set(s.seats).size === field
      : ["Setup", "Registration", "Cancelled"].includes(s.phase) &&
          !s.seats.length,
  );

  // Matches that became vacant, and the winner of each match so far.
  const vacancies = new Set<string>();
  const winners = new Map<string, string>();

  // Absences confirmed by an organiser ruling. Each one must match a real match.
  const confirmedAbsences = s.rulingAbsences ?? [];
  check(
    new Set(confirmedAbsences.map(({ match, side }) => match + ":" + side))
      .size === confirmedAbsences.length,
  );
  for (const absence of confirmedAbsences) {
    const match = s.fixtures.find((fixture) => fixture.id === absence.match);
    check(
      (absence.side === "a" || absence.side === "b") &&
        match?.status === "Approved" &&
        !match.empty?.includes(absence.side) &&
        (match.id === "Final"
          ? (match.outcome === "Vacancy" || match.outcome === "Walkover") &&
            match.advance !== absence.side
          : roundOf(s.format, s.fixtures.indexOf(match)) > 0 &&
            match.outcome === "Vacancy" &&
            match.empty?.length === 1),
    );
  }

  // Each player must appear once, with a unique name, and every seat must belong to an entrant.
  const participants = new Map(s.entries.map((e) => [e.player, e.name]));
  check(
    participants.size === s.entries.length &&
      new Set(s.entries.map((e) => e.name.toLowerCase())).size ===
        s.entries.length &&
      s.seats.every((id) => id && participants.has(id)),
  );

  // Every frame found in a match will be counted here, and each one is checked.
  const records = [];
  let count = 0;

  // Walk through the matches in play order, checking each one.
  for (const [index, m] of s.fixtures.entries()) {
    // The match must be the expected one for its position, with a valid status.
    check(m.id === fixtureOrder[index]);
    const approved = m.status === "Approved";
    check(approved === (closed || index < s.current));
    check(
      approved ||
        m.status === "Scheduled" ||
        (playing && m.status === "Provisional"),
    );
    check(!approved || !m.hold);
    if (!playing && !closed)
      check(
        !m.hold ||
          (s.phase === "Confirmation" && index < first && !!s.freed?.length),
      );
    if (m.advance !== undefined) check(m.advance === "a" || m.advance === "b");

    // Work out who should be playing: the seeded players, or the winners of the earlier matches.
    const stage = roundOf(s.format, index);
    const feeders = feedersOf(s.format, m.id);
    const [a, b] = stage
      ? feeders.map((id) => winners.get(id))
      : m.seats.map((seat) => (seat < 0 ? undefined : s.seats[seat]));

    // Empty seats are byes or vacancies. They must match the feeder matches.
    const empty = m.empty ?? [];

    // A confirmed final absence must match who was actually let through.
    if (
      m.id === "Final" &&
      approved &&
      (m.outcome === "Vacancy" || m.outcome === "Walkover")
    )
      check(
        (["a", "b"] as const).every(
          (side) =>
            confirmedAbsences.some(
              (absence) => absence.match === m.id && absence.side === side,
            ) === (!empty.includes(side) && m.advance !== side),
        ),
      );
    // A bye is an empty side in the first round. Later empty sides come from vacant earlier matches.
    check(
      empty.length ===
        (stage
          ? feeders.filter((id) => vacancies.has(id)).length
          : Number(index < byes) +
            (s.freed ?? []).filter(
              (f) => m.seats.includes(f.seat) && s.seats[f.seat] === f.uid,
            ).length),
    );
    // A first-round match carries its slot, unless it is a bye. Its seats are in draw order.
    if (!stage)
      check(
        index < byes
          ? m.slot === undefined && m.seats[0] === index && m.seats[1] === -1
          : m.slot !== undefined &&
              m.seats[0] === byes + 2 * (index - byes) &&
              m.seats[1] === m.seats[0] + 1,
      );

    // Check each side: the player in it, and whether the seat is empty.
    for (const [j, side] of (["a", "b"] as const).entries()) {
      const id = j === 0 ? a : b;
      const vacant = stage
        ? vacancies.has(feeders[j])
        : (index < byes && side === "b") ||
          (s.freed ?? []).some(
            (f) => f.seat === m.seats[j] && s.seats[f.seat] === f.uid,
          );
      check(empty.includes(side) === vacant);
      check(
        m[side] ===
          (vacant
            ? stage || index >= byes
              ? "Vacant"
              : "Bye"
            : id
              ? participants.get(id)
              : feeders[j] + " winner"),
      );
    }
    // The frames recorded for this match.
    const frames = s.frames.filter((f) => f.match === m.id);

    // A match with an empty seat is a bye or a vacancy. It has no frames, so it is handled on its own.
    if (empty.length) {
      check(m.x === 0 && m.y === 0 && !frames.length && !m.legacyBestOf);
      if (approved) {
        if (m.outcome === "Vacancy") {
          check(!m.advance);
          vacancies.add(m.id);
          continue;
        }
        check(
          m.outcome ===
            (m.id === "Final" || (!stage && index >= byes)
              ? "Walkover"
              : "Bye") &&
            empty.length === 1 &&
            m.advance &&
            !empty.includes(m.advance),
        );
        const id = m.advance === "a" ? a : b;
        check(id);
        winners.set(m.id, id);
      } else {
        check(m.status === "Scheduled" && !m.advance && !m.outcome);
        const unresolved = feeders.some(
          (id) => !winners.has(id) && !vacancies.has(id),
        );
        if (unresolved) check(!m.hold);
        else
          check(
            m.hold === "Decision required" ||
              (empty.length === 1 &&
                m.id !== "Final" &&
                m.hold === "Bye review"),
          );
      }
      continue;
    }

    // Two different players must be in the match, unless it is still waiting for them.
    if (m.status !== "Scheduled" || m.hold) check(a && b && a !== b);

    // Matches after the current one must not have any frames yet.
    if (index > s.current)
      check(
        !frames.length &&
          (m.status === "Scheduled" ||
            (index < second && m.outcome === "Walkover")),
      );
    // Pre-change approvals must retain their original race length during replay.
    const historical =
      !s.formatVersion &&
      index < first &&
      m.status === "Approved" &&
      Math.max(m.x, m.y) === 3;
    if (m.legacyBestOf !== undefined)
      check(
        m.legacyBestOf === 5 &&
          index < first &&
          m.status === "Approved" &&
          Math.max(m.x, m.y) === 3,
      );

    // How many frames a side needs to win this match.
    const limit = m.legacyBestOf || historical ? 3 : race(s.format, m.id);

    // Count the frames won by each side, and check each frame as we go.
    let x = 0,
      y = 0;
    for (const f of frames) {
      check(
        f === s.frames[count++] &&
          Math.max(x, y) < limit &&
          ["a", "b"].includes(f.winner),
      );
      check(
        f.margin === null
          ? abnormalReasons.some((reason) => reason === f.reason)
          : f.reason === null &&
              Number.isInteger(f.margin) &&
              f.margin >= 0 &&
              f.margin <= 7,
      );
      if (f.winner === "a") x++;
      else y++;
    }

    // The stored score must match the frames we just counted.
    check(m.x === x && m.y === y);
    const score = Math.max(x, y);

    // A match that is not started yet has no frames and no result.
    if (m.status === "Scheduled")
      check(!frames.length && !m.advance && !m.outcome);

    // A held match has no result yet. Each kind of hold has its own rule.
    if (m.hold) {
      check(!m.advance && !m.outcome);
      if (m.hold === "Vacant")
        check(m.status === "Scheduled" && index < second);
      else
        check(
          ["Lag in progress", "Suspended"].includes(m.hold) &&
            m.status === "Provisional" &&
            x === y &&
            score < limit,
        );
    }

    // Each way a match can end has its own rule for the score and the advancing side.
    switch (m.outcome) {
      case "Vacancy":
        check(approved && !m.advance && !frames.length);
        vacancies.add(m.id);
        continue;
      case "Walkover":
        check(m.advance && !frames.length);
        break;
      case "Lag":
        check(m.advance && x === y && score < limit);
        break;
      case "Time":
        check(x !== y && score < limit && m.advance === (x > y ? "a" : "b"));
        break;
      case undefined:
        check(m.advance === undefined && (!approved || score === limit));
        break;
      default:
        check(false);
    }

    // A match not yet approved only counts in live mode, and only if it has frames.
    if (!approved) {
      if (live && m.status === "Provisional" && frames.length && a && b)
        records.push({ a, b, frames, match: m.id });
      continue;
    }

    // An approved match needs two players. The winner moves on to the next round.
    check(a && b);
    const winner = m.advance ?? (x > y ? "a" : "b");
    winners.set(m.id, winner === "a" ? a : b);
    if (frames.length) records.push({ a, b, frames, match: m.id });
  }

  // Every recorded frame must have been used by exactly one match.
  check(count === s.frames.length);

  // A closed event must have every match approved, and a final result.
  if (closed)
    check(
      s.fixtures.length === fixtureOrder.length &&
        s.fixtures.every((m) => m.status === "Approved") &&
        (s.phase === "Complete"
          ? winners.has("Final")
          : s.phase === "Abandoned"
            ? vacancies.has("Final")
            : winners.has("Final") || vacancies.has("Final")),
    );
  return records;
}

// Puts tournaments in date order. Two tournaments on the same Monday are ordered by id.
const byDate = (a: State, b: State) =>
  a.monday.localeCompare(b.monday) || (a.id ?? "").localeCompare(b.id ?? "");

// Replay completed brackets by account. Only approved tournament names and
// title counts belong in the members' projection.
export function topTen(events: State[]) {
  const champions = new Map<string, { name: string; titles: number }>();
  const seen = new Set<string>();
  for (const s of [...events].sort(byDate)) {
    // Only completed events count. Each tournament can only appear once.
    if (s.phase !== "Complete") continue;
    check(!seen.has(s.id || s.monday));
    seen.add(s.id || s.monday);

    // Check the event's results again before trusting its champion.
    results(s);
    const final = s.fixtures.find((m) => m.id === "Final");
    check(final?.status === "Approved");

    // The champion is the side that advanced, or the side with the higher score.
    const name = final[final.advance ?? (final.x > final.y ? "a" : "b")];
    const entrants = s.entries.filter(
      (e) => s.seats.includes(e.player) && e.name === name,
    );

    // The champion's name must match exactly one real entrant.
    check(entrants.length === 1);
    const id = entrants[0].player;
    champions.set(id, { name, titles: (champions.get(id)?.titles ?? 0) + 1 });
  }

  // Rank by titles. Players with the same number of titles share a rank.
  let rank = 0;
  return [...champions.values()]
    .sort(
      (a, b) => b.titles - a.titles || a.name.localeCompare(b.name, "en-ZA"),
    )
    .slice(0, 10)
    .map(({ name, titles }, i, all) => {
      if (!i || titles !== all[i - 1].titles) rank = i + 1;
      return { rank, name, titles };
    });
}

// Finished events whose frames count towards ratings. One cancelled before play has none.
export const rateable = (s: State) =>
  ["Complete", "Abandoned"].includes(s.phase) ||
  (s.phase === "Cancelled" && s.frames.length > 0);

// Works out every player's rating from all past events, taken in date order.
export function rebuild(events: State[], live = false) {
  // Main ratings, the separate check ratings, and the list of past meetings.
  const ratings = new Map<string, number>();
  const independent = new Map<string, number>();
  const meetings: History = [];

  // Names and the number of rated frames for each player, used for the report.
  const names = new Map<string, string>();
  const changes = new Map<string, number>();
  const seen = new Set<string>();
  let rated = 0;

  // Go through each event in date order.
  for (const s of [...events].sort(byDate)) {
    // Each tournament may only appear once.
    check(!seen.has(s.id || s.monday));
    seen.add(s.id || s.monday);
    const eventStart = calendar(s.monday, s.format).start;

    // Seated players start at 1500 if they have no rating yet.
    for (const e of s.entries)
      if (s.seats.includes(e.player)) {
        names.set(e.player, e.name);
        if (!ratings.has(e.player)) ratings.set(e.player, 1500);
      }

    // A result still waiting for approval counts while the event runs, but not once it was stopped.
    const waiting = live && s.phase !== "Cancelled";

    // Update the ratings frame by frame. A frame with no margin does not count.
    for (const { a, b, frames } of results(s, waiting)) {
      meetings.push({ a, b, eventStart, played: true });
      for (const f of frames) {
        if (f.margin === null) continue;
        const [winning, losing] = f.winner === "a" ? [a, b] : [b, a];
        const w = ratings.get(winning)!,
          l = ratings.get(losing)!;

        // Elo-style update: a bigger margin moves ratings more, and an upset moves them further.
        const delta =
          24 * (1 + f.margin / 14) * (1 - 1 / (1 + 10 ** ((l - w) / 400)));
        ratings.set(winning, w + delta);
        ratings.set(losing, l - delta);
        rated++;
        for (const p of [a, b]) changes.set(p, (changes.get(p) ?? 0) + 1);
      }
    }
    // Independently use recorded side A, the signed score residual and chronological frame order.
    const ids = new Map(s.entries.map((e) => [e.name, e.player]));
    for (const f of s.frames) {
      const m = s.fixtures.find((r) => r.id === f.match)!;
      if (
        (m.status !== "Approved" && !(waiting && m.status === "Provisional")) ||
        f.reason !== null
      )
        continue;
      const a = ids.get(m.a)!,
        b = ids.get(m.b)!;
      const left = independent.get(a) ?? 1500,
        right = independent.get(b) ?? 1500;
      const expected = 1 / (1 + Math.pow(10, (right - left) / 400));
      const movement =
        (Number(f.winner === "a") - expected) * (24 + (12 * f.margin!) / 7);
      independent.set(a, left + movement);
      independent.set(b, right - movement);
    }
  }
  // Check that the two rating methods agree for every player.
  // Also check that the total change is zero, because points only move between players.
  let total = 0;
  for (const [id, rating] of ratings) {
    check(Math.abs(rating - (independent.get(id) ?? 1500)) < 1e-7);
    total += rating - 1500;
  }
  check(Math.abs(total) < 1e-6);

  // Return the ratings, the meetings, and a short report for the screen.
  return {
    ratings,
    meetings,
    report: {
      rated,
      played: meetings.length,
      players: [...ratings].map(([id, value]) => ({
        name: names.get(id)!,
        value,
        frames: changes.get(id) ?? 0,
      })),
    },
  };
}
