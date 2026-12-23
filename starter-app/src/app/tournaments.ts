// Lists the published tournament boards and picks the featured one.
import { useMemo } from "react";
import { useLiveQuery } from "@tanstack/react-db";
import { createBoardCollection } from "./boardCollection";
import type { z } from "zod";
import { type BoardScope } from "./boardSource";
import { db } from "./firebase";
import { board } from "./model";
import {
  finished,
  tournamentIdPattern,
  window as tournamentWindow,
} from "../domain/tournaments";
import { upcomingMonday, weekDates } from "../domain/week";

// One published tournament board, with its id taken from the document name.
export type Tournament = z.infer<typeof board> & { id: string };

// Suggest the first free standard week, including the registration period.
// The organiser can still pick other dates, including agreed overlaps.
export function nextAvailableStart(list: Tournament[], now = Date.now()) {
  let start = upcomingMonday(now);
  const occupied = list
    .flatMap((t) =>
      t.monday && !finished(t.phase ?? "")
        ? [tournamentWindow(t.monday, t.format)]
        : [],
    )
    .sort((a, b) => a.from - b.from);
  for (const other of occupied) {
    const proposed = tournamentWindow(start);
    if (proposed.to <= other.from) break;
    if (proposed.from < other.to) start = upcomingMonday(other.to);
  }
  return start;
}

// Picks the tournament to show by default: the earliest one that has not finished.
// When all of them have finished, it is the latest one.
export function pickFeatured(list: Tournament[]) {
  const sorted = sortTournaments(list);
  return (
    sorted.find((t) => !finished(t.phase ?? "")) ?? sorted[sorted.length - 1]
  );
}

// Sorts tournaments oldest first, using the id to settle two on the same Monday.
export function sortTournaments(list: Tournament[]) {
  return [...list]
    .filter((t) => t.monday)
    .sort(
      (a, b) => a.monday!.localeCompare(b.monday!) || a.id.localeCompare(b.id),
    );
}

// Checks the "t" search value: a tournament id, or nothing. Anything else is dropped.
export function tournamentSearch(value: unknown) {
  return typeof value === "string" && tournamentIdPattern.test(value)
    ? value
    : undefined;
}

// The tournament the "t" search value names. An absent or unknown id gives the featured one.
export function pickSelected(
  list: Tournament[],
  featured: Tournament | undefined,
  id: string | undefined,
) {
  return list.find((t) => t.id === id) ?? featured;
}

// One line that names a tournament: its name, its dates and its phase.
export const tournamentLabel = (t: Tournament) =>
  (t.name ?? "Tournament") +
  " · " +
  weekDates(t.monday, t.format).range +
  " · " +
  (t.phase ?? "");

// A scope change must never briefly display another tournament’s matches.
export function useTournaments(scope: BoardScope) {
  const collection = useMemo(() => createBoardCollection(db, scope), [scope]);
  const { data } = useLiveQuery(collection);
  return useMemo(() => {
    if (!scope || !data) return;
    const status = data.find((r) => "cached" in r);
    if (!status || !("cached" in status)) return;
    const list = data.flatMap((row) => ("event" in row ? [row.event] : []));
    return {
      list,
      cached: status.cached,
      error: status.error,
      featured: pickFeatured(list),
    };
  }, [data, scope]);
}
