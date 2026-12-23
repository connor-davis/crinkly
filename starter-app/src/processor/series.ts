// Prepares series publications inside the tournament transaction, then checks them after commit.
import { doc, FieldPath, type Firestore, type Transaction } from "../app/data";
import { memberPath, statementPath, tournamentPath } from "../app/paths";
import type { Action } from "../domain/desk";
import type { State } from "../domain/competition";
import {
  refreshSeries,
  seriesBoard,
  settleSeries,
  type Series,
} from "../domain/series";
import { requireState } from "../domain/validation";
import { digest } from "./requests";

export async function prepareSeries(
  tx: Transaction,
  db: Firestore,
  before: State,
  after: State,
  action: Action,
  operation: string,
  revision: number,
) {
  const sid = action.kind === "settleSeries" ? action.series : after.series;
  if (
    !sid ||
    (action.kind !== "settleSeries" &&
      action.kind !== "create" &&
      JSON.stringify([
        before.monday,
        before.fixtures,
        before.phase,
        before.pot,
        before.format.sponsors,
      ]) ===
        JSON.stringify([
          after.monday,
          after.fixtures,
          after.phase,
          after.pot,
          after.format.sponsors,
        ]))
  )
    return undefined;
  const ref = doc(db, "series/" + sid);
  const old = await tx.get(ref);
  let series: Series;
  if (action.kind === "create" && action.newSeries) {
    requireState(!old.exists(), "That series already exists.");
    series = {
      ...action.newSeries,
      id: sid,
      tournaments: [after.id],
      pot: 0,
      standings: [],
      players: [],
      phase: "Open",
    };
  } else {
    requireState(old.exists(), "That series no longer exists.");
    series = old.data() as Series;
    requireState(series.phase === "Open", "This series is already settled.");
    if (action.kind === "create")
      series = { ...series, tournaments: [...series.tournaments, after.id] };
  }
  // Every member is read in the transaction, so a concurrent finish invalidates and retries it.
  const events: State[] = [];
  for (const tid of series.tournaments) {
    if (tid === after.id) events.push(after);
    else {
      const event = await tx.get(doc(db, tournamentPath(tid)));
      requireState(event.exists(), "A series tournament is missing.");
      events.push(event.data() as State);
    }
  }
  const next =
    action.kind === "settleSeries"
      ? settleSeries(series, events)
      : refreshSeries(series, events);
  const publicData = seriesBoard(next);
  const hash = await digest(JSON.stringify(publicData));
  const statements =
    action.kind === "settleSeries"
      ? (next.settlements ?? []).filter((p) => !/^sample-\d+$/.test(p.player))
      : [];
  return {
    sid,
    hash,
    carry: next.carry ?? 0,
    write() {
      tx.set(ref, { ...next, lastOperation: operation });
      tx.set(doc(db, "publicSeries/" + sid), publicData);
      for (const row of statements)
        tx.set(
          doc(db, statementPath(row.player)),
          {
            ["series-" + sid]: {
              revision,
              award: {
                place: "Series place " + row.place,
                amount: row.amount,
                ...(row.items?.length ? { items: row.items } : {}),
              },
            },
          },
          { mergeFields: [new FieldPath("series-" + sid)] },
        );
    },
  };
}

// The mirror, ledger and linked tournament pools are read independently after the atomic save.
export async function verifySeries(
  tx: Transaction,
  db: Firestore,
  sid: string,
  operation: string,
  hash: string,
) {
  const stored = await tx.get(doc(db, "series/" + sid));
  const series = stored.data() as Series;
  requireState(!!series, "The series record is missing.");
  const board = await tx.get(doc(db, "publicSeries/" + sid));
  requireState(
    JSON.stringify(seriesBoard(board.data() as Series)) ===
      JSON.stringify(seriesBoard(series)),
    "The series mirror does not match.",
  );
  if (stored.get("lastOperation") !== operation) return;
  requireState(
    (await digest(JSON.stringify(seriesBoard(series)))) === hash,
    "The series receipt does not match.",
  );
  const events: State[] = [];
  for (const tid of series.tournaments) {
    const event = await tx.get(doc(db, tournamentPath(tid)));
    requireState(event.exists(), "A series tournament is missing.");
    events.push(event.data() as State);
  }
  const rebuilt =
    series.phase === "Settled"
      ? settleSeries({ ...series, phase: "Open" }, events)
      : refreshSeries(series, events);
  requireState(
    JSON.stringify(seriesBoard(rebuilt)) ===
      JSON.stringify(seriesBoard(series)),
    "The series totals do not match its tournaments.",
  );
  const ledger = (s: Series) =>
    JSON.stringify(
      (s.settlements ?? []).map((row) => [
        row.player,
        row.name,
        row.place,
        row.amount,
        row.state,
        row.items ?? [],
      ]),
    );
  requireState(
    JSON.stringify(series.players) === JSON.stringify(rebuilt.players) &&
      ledger(series) === ledger(rebuilt),
    "The series manual settlement records do not match.",
  );
  if (series.phase === "Settled")
    for (const row of rebuilt.settlements ?? []) {
      if (/^sample-\d+$/.test(row.player)) continue;
      const member = await tx.get(doc(db, memberPath(row.player)));
      if (member.get("erased") || member.get("erasing")) continue;
      const statement = await tx.get(doc(db, statementPath(row.player)));
      requireState(
        statement.get("series-" + sid + ".award.amount") === row.amount &&
          statement.get("series-" + sid + ".award.place") ===
            "Series place " + row.place &&
          JSON.stringify(
            statement.get("series-" + sid + ".award.items") ?? [],
          ) === JSON.stringify(row.items ?? []),
        "The series winnings do not match.",
      );
    }
}
