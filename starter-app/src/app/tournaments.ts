// Lists the published tournament boards and picks the featured one.
import { useEffect, useMemo, useState } from "react";
import type { z } from "zod";
import { collection, limit, onSnapshot, query, where } from "./data";
import { db } from "./firebase";
import { board } from "./model";
import { finished } from "../domain/tournaments";

// One published tournament board, with its id taken from the document name.
export type Tournament = z.infer<typeof board> & { id: string };

// Picks the tournament to show by default: the earliest one that has not finished.
// When all of them have finished, it is the latest one.
export function pickFeatured(list: Tournament[]) {
  // Oldest first, using the id to settle two tournaments on the same Monday.
  const sorted = [...list]
    .filter((t) => t.monday)
    .sort(
      (a, b) =>
        (a.monday ?? "").localeCompare(b.monday ?? "") ||
        a.id.localeCompare(b.id),
    );
  return (
    sorted.find((t) => !finished(t.phase ?? "")) ?? sorted[sorted.length - 1]
  );
}

// Listens to every published board, up to fifty. Returns nothing until the first answer arrives.
export function useTournaments(enabled: boolean) {
  const [state, setState] = useState<{
    list: Tournament[];
    cached: boolean;
    error: boolean;
  }>();
  useEffect(() => {
    if (!enabled) return;

    // Only strict, published boards count. Other public records, such as the installation, are skipped.
    return onSnapshot(
      query(
        collection(db, "publicCompetitions"),
        where("published", "==", true),
        limit(50),
      ),
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        setState({
          list: snap.docs.flatMap((d) => {
            const parsed = board.safeParse(d.data());
            return parsed.success ? [{ ...parsed.data, id: d.id }] : [];
          }),
          cached: snap.metadata.fromCache,
          error: false,
        });
      },
      () => setState({ list: [], cached: false, error: true }),
    );
  }, [enabled]);

  // Nothing is shown for a signed-out visitor who may not read the boards.
  // The result keeps its identity until the boards change.
  return useMemo(
    () =>
      enabled && state
        ? { ...state, featured: pickFeatured(state.list) }
        : undefined,
    [enabled, state],
  );
}
