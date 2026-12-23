// The scope is determined before attaching a listener. Filtering results in
// React after delivery would still charge the project for every other score.
import {
  collection,
  documentId,
  limit,
  query,
  where,
  type Firestore,
} from "./data";
import { tournamentIdPattern } from "../domain/tournaments";

export type BoardScope = string | null;
export function boardScope(
  path: string,
  selected: string | undefined,
  enabled: boolean,
): BoardScope {
  if (
    !enabled ||
    [
      "/rules",
      "/privacy",
      "/terms",
      "/alerts",
      "/leaderboard",
      "/account",
      "/setup",
    ].includes(path)
  )
    return null;
  const single =
    ["/", "/bracket", "/schedule", "/tv"].includes(path) ||
    path.startsWith("/matches/");
  return single && selected && tournamentIdPattern.test(selected)
    ? selected
    : "all";
}

export function publicBoardQuery(db: Firestore, scope: string) {
  const source = collection(db, "publicCompetitions");
  const published = where("published", "==", true);
  // Retain the published constraint. Missing and withdrawn events must give
  // an empty result without reading any private document.
  return scope === "all"
    ? query(source, published, limit(50))
    : query(source, published, where(documentId(), "==", scope), limit(1));
}
