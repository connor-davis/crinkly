// The POPIA wipe. After an organiser confirms a removal, this job replaces the player's name and email
// in every record, deletes their own records, rebuilds the ratings and finishes by leaving a bare member profile.
// It works in small batches, so a club with many records fits Firestore's limits. Every step is safe to repeat,
// so a restart resumes where it stopped and the finished job leaves exactly one audit record.
import { seriesBoard, type Series } from "../domain/series";
import {
  collection,
  doc,
  documentId,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type QueryDocumentSnapshot,
} from "../app/data";
import {
  erasureAuditPath,
  erasurePath,
  memberPath,
  ratingsPath,
  statementPath,
  topTenPath,
} from "../app/paths";
import type { State } from "../domain/competition";
import { ratingReport } from "../domain/desk";
import {
  erasedFields,
  alertRecords,
  erasedFingerprint,
  erasurePlan,
  forget,
  formerPlayer,
  leaks,
  scrubbed,
  seriesScopes,
  type Identity,
} from "../domain/erasure";
import { rateable, rebuild, topTen } from "../domain/standings";
import { digest } from "./requests";

// How many documents one page of a scan reads. Rules allow at most this many.
const pageSize = 100;

// How many writes one batch holds, including the progress update. Firestore allows 500.
const batchSize = 400;

// One change to make. An update changes named fields only. A set replaces the whole document.
type Write =
  | {
      kind: "set";
      ref: DocumentReference;
      data: DocumentData;
      tally: string;
      also?: string;
    }
  | {
      kind: "update";
      ref: DocumentReference;
      data: DocumentData;
      tally: string;
    }
  | { kind: "delete"; ref: DocumentReference; tally: string };

// The names a person used, per tournament, saved on the job so a restart still knows what to look for.
type Scopes = {
  all: string[];
  byTournament: Record<string, { names: string[]; label: string }>;
};

// Options for tests: a smaller batch, and a hook that can stop the job between batches.
export type ErasureOptions = {
  size?: number;
  afterBatch?: (written: number) => void | Promise<void>;
};

// A series lists its players by account, so only the rows of the removed account are changed.
// Another player with the same display name keeps their own rows.
type Row = { name?: string; player?: string };
function ownRows(data: DocumentData, at: number, target: string) {
  const rows = [
    ...(at >= 0 ? [data.standings?.[at], data.places?.[at]] : []),
    ...((data.settlements ?? []) as Row[]).filter((r) => r.player === target),
  ].filter(Boolean) as Row[];
  return rows;
}
export function scrubSeries(
  data: DocumentData,
  at: number,
  target: string,
  label: string,
) {
  const mine = new Set(ownRows(data, at, target));
  const swap = (rows?: Row[]) =>
    rows?.map((r) => (mine.has(r) ? { ...r, name: label } : r));
  const value = {
    ...data,
    ...(data.standings ? { standings: swap(data.standings) } : {}),
    ...(data.places ? { places: swap(data.places) } : {}),
    ...(data.settlements ? { settlements: swap(data.settlements) } : {}),
  };
  return {
    value,
    changed: [...mine].some((r) => r.name !== label),
  };
}

// Reads every document in a collection, one page at a time, from the server.
async function list(db: Firestore, path: string) {
  const found: QueryDocumentSnapshot[] = [];
  for (;;) {
    const page = await getDocsFromServer(
      query(
        collection(db, path),
        orderBy(documentId()),
        ...(found.length ? [startAfter(found[found.length - 1])] : []),
        limit(pageSize),
      ),
    );
    found.push(...page.docs);
    if (page.size < pageSize) return found;
  }
}

// Runs the removal job that the last confirmed removal began. Does nothing when no job is waiting.
// Throws, loudly, when a check fails. The job stays in place so it can be run again.
export async function runErasure(db: Firestore, options: ErasureOptions = {}) {
  const jobRef = doc(db, erasurePath);
  const job = await getDocFromServer(jobRef);
  if (!job.exists()) return false;
  const target = job.get("target") as string;
  const operation = job.get("operation") as string;
  const operator = job.get("operator") as string;
  const memberRef = doc(db, memberPath(target));
  const member = await getDocFromServer(memberRef);
  if (!member.exists() || member.get("erasing") !== true)
    throw Error("The member is not marked for removal.");
  const email = member.get("email") as string | undefined;
  const counts: Record<string, number> = { ...job.get("counts") };
  let stage = (job.get("stage") as number | undefined) ?? 1;
  let written = 0;

  // Applies groups of writes in batches. A group is never split, and the progress counts go in the same batch.
  async function apply(groups: Write[][]) {
    const size = options.size ?? batchSize;
    let batch = writeBatch(db);
    let used = 0;
    let tally: Record<string, number> = {};
    const flush = async () => {
      if (!used) return;
      for (const [key, n] of Object.entries(tally))
        counts[key] = (counts[key] ?? 0) + n;
      batch.update(jobRef, { counts });
      await batch.commit();
      batch = writeBatch(db);
      used = 0;
      tally = {};
      await options.afterBatch?.(++written);
    };
    for (const group of groups) {
      if (used && used + group.length + 1 > size) await flush();
      for (const w of group) {
        if (w.kind === "set") batch.set(w.ref, w.data);
        else if (w.kind === "update") batch.update(w.ref, w.data);
        else batch.delete(w.ref);
        tally[w.tally] = (tally[w.tally] ?? 0) + 1;
        if (w.kind === "set" && w.also)
          tally[w.also] = (tally[w.also] ?? 0) + 1;
        used++;
      }
    }
    await flush();
  }

  // Moves the job on to the next stage. Each stage can be run again safely until then.
  const advance = async (next: number) => {
    await updateDoc(jobRef, { stage: next });
    stage = next;
  };

  // Every tournament that exists, private and archived.
  const ids = async () => {
    const tournaments = await list(db, "tournaments");
    const history = await list(db, "history");
    return { tournaments, history };
  };

  // Work out, once, which names this person used in each tournament. Saved before anything is changed.
  let scopes = job.get("scopes") as Scopes | undefined;
  if (!scopes) {
    const { tournaments, history } = await ids();
    scopes = { all: [], byTournament: {} };
    const all = new Set<string>();
    const name = member.get("name") as string | undefined;
    if (name) all.add(name);
    for (const d of [...tournaments, ...history]) {
      const plan = erasurePlan(d.data() as State, target);
      if (!plan || scopes.byTournament[d.id]) continue;
      scopes.byTournament[d.id] = plan;
      plan.names.forEach((n) => all.add(n));
    }
    scopes.all = [...all];
    await updateDoc(jobRef, { scopes });
  }

  // Who to look for in records that belong to one tournament, or to the whole club.
  const known = scopes;
  const who = (tid?: string): Identity => ({
    names: tid ? (known.byTournament[tid]?.names ?? []) : known.all,
    email,
  });
  const label = (tid?: string) =>
    (tid && known.byTournament[tid]?.label) || formerPlayer;

  // Stage 1: the player's own records go, and their name leaves every other record that held it.
  if (stage <= 1) {
    const { tournaments, history } = await ids();
    const groups: Write[][] = [];
    const changed = (
      d: QueryDocumentSnapshot,
      tid: string | undefined,
      tally: string,
    ) => {
      const r = scrubbed(d.data(), who(tid), label(tid));
      if (r.changed)
        groups.push([
          { kind: "set", ref: d.ref, data: r.value as DocumentData, tally },
        ]);
    };
    const monday = new Map(
      [...history, ...tournaments].map((d) => [
        d.id,
        (d.data() as State).auditWeeks ?? [(d.data() as State).monday],
      ]),
    );

    for (const tid of monday.keys()) {
      // Their entry and application in this tournament are deleted. Other desks only have the name replaced.
      for (const d of await list(db, "events/" + tid + "/entries"))
        if (d.id === target)
          groups.push([{ kind: "delete", ref: d.ref, tally: "entries" }]);
        else changed(d, tid, "entries");
      for (const d of await list(db, "events/" + tid + "/applications"))
        if (d.id === target)
          groups.push([{ kind: "delete", ref: d.ref, tally: "applications" }]);

      // The staff and organiser views, the audit trail and the public board.
      for (const d of await list(db, "events/" + tid + "/views"))
        changed(d, tid, "views");
      for (const week of monday.get(tid) ?? [])
        if (week)
          for (const d of await list(
            db,
            "events/" + tid + "/weeks/" + week + "/audit",
          ))
            changed(d, tid, "audits");
      const board = await getDocFromServer(
        doc(db, "publicCompetitions/" + tid),
      );
      if (board.exists()) changed(board, tid, "boards");
    }

    // Their money statement and their settled request are deleted.
    const statement = doc(db, statementPath(target));
    if ((await getDocFromServer(statement)).exists())
      groups.push([{ kind: "delete", ref: statement, tally: "statements" }]);
    const request = doc(db, "requests/" + target);
    const asked = await getDocFromServer(request);
    if (asked.get("pendingAt"))
      throw Error("The player has a request that is still waiting.");
    if (asked.exists())
      groups.push([{ kind: "delete", ref: request, tally: "requests" }]);

    // Their saved devices and alerts are deleted.
    const alerts = alertRecords(target);
    for (const path of alerts.documents) {
      const device = doc(db, path);
      if ((await getDocFromServer(device)).exists())
        groups.push([{ kind: "delete", ref: device, tally: "devices" }]);
    }
    for (const folder of alerts.folders)
      for (const d of await list(db, folder))
        groups.push([{ kind: "delete", ref: d.ref, tally: "alerts" }]);

    // Use the name from the last approved appearance, matching the standings rebuild even after earlier erasures.
    const states = new Map(
      [...history, ...tournaments].map((d) => [d.id, d.data() as State]),
    );
    const seriesLabels = new Map<string, string>();
    const seriesAt = new Map<string, number>();
    for (const d of await list(db, "series")) {
      seriesAt.set(
        d.id,
        ((d.get("players") ?? []) as string[]).indexOf(target),
      );
      let replacement = formerPlayer;
      for (const tid of d.get("tournaments") ?? []) {
        const event = states.get(tid);
        if (
          event?.fixtures.some(
            (m) =>
              m.status === "Approved" &&
              m.outcome !== "Vacancy" &&
              (["a", "b"] as const).some(
                (side, i) =>
                  !m.empty?.includes(side) &&
                  m.seats?.[i] >= 0 &&
                  event.seats[m.seats[i]] === target,
              ),
          )
        )
          replacement = label(tid);
      }
      seriesLabels.set(d.id, replacement);
    }
    for (const folder of seriesScopes)
      for (const d of await list(db, folder)) {
        const r = scrubSeries(
          d.data(),
          seriesAt.get(d.id) ?? -1,
          target,
          seriesLabels.get(d.id) ?? formerPlayer,
        );
        if (r.changed)
          groups.push([
            {
              kind: "set",
              ref: d.ref,
              data: r.value as DocumentData,
              tally: "series",
            },
          ]);
      }

    // Records that name people but belong to no one tournament, or to many.
    for (const d of await list(db, "clubAudit"))
      changed(d, undefined, "audits");
    for (const d of await list(db, "operations")) {
      const tid = d.get("tournament");
      const r = scrubbed(d.data(), who(tid), label(tid));

      const sid = d.get("series");
      let seriesHash: string | undefined;
      if (sid) {
        const mirror = await getDocFromServer(doc(db, "publicSeries/" + sid));
        const cleaned = scrubbed(mirror.data(), who(), seriesLabels.get(sid));
        const nextHash = await digest(
          JSON.stringify(seriesBoard(cleaned.value as Series)),
        );
        if (nextHash !== d.get("seriesHash")) seriesHash = nextHash;
      }

      // The player's own receipts also lose their fingerprint, which is a guessable hash of their request.
      const mine =
        d.get("uid") === target && d.get("fingerprint") !== erasedFingerprint;
      if (r.changed || mine || seriesHash)
        groups.push([
          {
            kind: "set",
            ref: d.ref,
            data: {
              ...(r.value as DocumentData),
              ...(mine ? { fingerprint: erasedFingerprint } : {}),
              ...(seriesHash ? { seriesHash } : {}),
            },
            tally: "receipts",
            also: mine ? "fingerprints" : undefined,
          },
        ]);
    }
    for (const d of await list(db, "noShowWarnings"))
      changed(d, d.get("tournament"), "warnings");

    await apply(groups);
    await advance(2);
  }

  // Stage 2: the tournament states. The archive copy is written in the same batch, so the two always agree.
  if (stage <= 2) {
    const { tournaments, history } = await ids();
    const archived = new Map(history.map((d) => [d.id, d]));
    const groups: Write[][] = [];
    for (const d of tournaments) {
      const state = d.data() as State;
      const next = forget(state, target);
      const group: Write[] = [];
      if (next !== state)
        group.push({
          kind: "set",
          ref: d.ref,
          data: next as DocumentData,
          tally: "states",
        });
      const copy = archived.get(d.id);
      if (copy) {
        archived.delete(d.id);
        const old = copy.data() as State;
        const fresh = forget(old, target);
        if (fresh !== old)
          group.push({
            kind: "set",
            ref: copy.ref,
            data: fresh as DocumentData,
            tally: "states",
          });
      }
      if (group.length) groups.push(group);
    }
    for (const copy of archived.values()) {
      const old = copy.data() as State;
      const fresh = forget(old, target);
      if (fresh !== old)
        groups.push([
          {
            kind: "set",
            ref: copy.ref,
            data: fresh as DocumentData,
            tally: "states",
          },
        ]);
    }
    await apply(groups);
    await advance(3);
  }

  // Stage 3: the ratings and the top ten are rebuilt from the scrubbed states.
  if (stage <= 3) {
    const { tournaments, history } = await ids();
    const settled = history.map((d) => d.data() as State).filter(rateable);
    const running = tournaments
      .map((d) => d.data() as State)
      .filter((s) => ["Playing", "Reconciliation"].includes(s.phase));
    const groups: Write[][] = [];

    // The rating table keeps its week and revision. Only the names change, and the receipt hash follows.
    const ratings = await getDocFromServer(doc(db, ratingsPath));
    if (ratings.exists()) {
      const old = ratingReport.parse(ratings.data());
      const rebuilt = ratingReport.parse({
        ...rebuild([...settled, ...running], true).report,
        week: old.week,
        revision: old.revision,
        ...(old.operation ? { operation: old.operation } : {}),
      });
      const values = (r: typeof old) =>
        JSON.stringify(r.players.map((p) => [p.value, p.frames]).sort()) +
        r.rated +
        r.played;
      const next =
        values(rebuilt) === values(old)
          ? rebuilt
          : ratingReport.parse(scrubbed(old, { names: known.all }).value);
      if (JSON.stringify(next) !== JSON.stringify(old)) {
        const oldHash = await digest(JSON.stringify(old));
        const newHash = await digest(JSON.stringify(next));
        const receipts = await getDocsFromServer(
          query(
            collection(db, "operations"),
            where("ratingHash", "==", oldHash),
            limit(pageSize),
          ),
        );
        groups.push([
          {
            kind: "set",
            ref: ratings.ref,
            data: next as DocumentData,
            tally: "ratings",
          },
          ...receipts.docs.map((d): Write => ({
            kind: "update",
            ref: d.ref,
            data: { ratingHash: newHash },
            tally: "ratings",
          })),
        ]);
      }
    }

    // The top ten lists champions by name.
    const board = await getDocFromServer(doc(db, topTenPath));
    if (board.exists()) {
      const old = board.data() as {
        players: { name: string; titles: number }[];
      };
      const leaders = topTen(settled);
      const shape = (rows: { rank?: number; titles: number }[]) =>
        JSON.stringify(rows.map((r) => [r.rank, r.titles]));
      const players =
        shape(leaders) === shape(old.players as never)
          ? leaders
          : scrubbed(old.players, { names: known.all }).value;
      if (JSON.stringify(players) !== JSON.stringify(old.players))
        groups.push([
          {
            kind: "update",
            ref: board.ref,
            data: { players },
            tally: "ratings",
          },
        ]);
    }
    await apply(groups);
    await advance(4);
  }

  // Stage 4: an independent search of every record, then the member profile is cut down and the audit written.
  const before = await findTraces(db, known, target, email, false);
  if (before.length)
    throw Error("Removal check failed. Still found: " + before.join(", "));
  const final = writeBatch(db);
  final.set(memberRef, {
    role: "player",
    erased: true,
    erasedAt: serverTimestamp(),
  });
  final.set(doc(db, erasureAuditPath(operation)), {
    uid: target,
    operator,
    operation,
    at: serverTimestamp(),
    counts,
  });
  final.delete(jobRef);
  await final.commit();

  // After the commit, read everything back: the bare profile, one audit record, no job and no trace anywhere.
  const after = await getDocFromServer(memberRef);
  const keys = Object.keys(after.data() ?? {}).sort();
  if (
    JSON.stringify(keys) !== JSON.stringify([...erasedFields].sort()) ||
    after.get("role") !== "player" ||
    after.get("erased") !== true
  )
    throw Error("Removal check failed. The member profile is not bare.");
  if (!(await getDocFromServer(doc(db, erasureAuditPath(operation)))).exists())
    throw Error("Removal check failed. The audit record is missing.");
  if ((await getDocFromServer(jobRef)).exists())
    throw Error("Removal check failed. The job was not closed.");
  const left = await findTraces(db, known, target, email, true);
  if (left.length)
    throw Error("Removal check failed. Still found: " + left.join(", "));
  return true;
}

// Searches every collection that can hold personal details for the name, the email and the player's own records.
// Returns the paths that still hold something. `withMember` also searches the removed member's own profile.
export async function findTraces(
  db: Firestore,
  scopes: Scopes,
  target: string,
  email: string | undefined,
  withMember: boolean,
) {
  const found: string[] = [];
  const who = (tid?: string): Identity => ({
    names: tid ? (scopes.byTournament[tid]?.names ?? []) : scopes.all,
    email,
  });
  const check = (d: QueryDocumentSnapshot, tid?: string) => {
    if (leaks(d.data(), who(tid))) found.push(d.ref.path);
  };

  // Each tournament: its state, archive, board, and every per-tournament record.
  const tournaments = await list(db, "tournaments");
  const history = await list(db, "history");
  const tids = new Map(
    [...history, ...tournaments].map((d) => [
      d.id,
      (d.data() as State).auditWeeks ?? [(d.data() as State).monday],
    ]),
  );
  for (const d of tournaments) check(d, d.id);
  for (const d of history) check(d, d.id);
  for (const [tid, weeks] of tids) {
    const board = await getDocFromServer(doc(db, "publicCompetitions/" + tid));
    if (board.exists()) check(board, tid);
    for (const sub of ["entries", "views", "applications"])
      for (const d of await list(db, "events/" + tid + "/" + sub)) {
        if (d.id === target) found.push(d.ref.path);
        else check(d, tid);
      }
    for (const week of weeks)
      if (week)
        for (const d of await list(
          db,
          "events/" + tid + "/weeks/" + week + "/audit",
        ))
          check(d, tid);
  }

  const seriesAt = new Map(
    (await list(db, "series")).map((d) => [
      d.id,
      ((d.get("players") ?? []) as string[]).indexOf(target),
    ]),
  );
  for (const folder of seriesScopes)
    for (const d of await list(db, folder))
      if (leaks(ownRows(d.data(), seriesAt.get(d.id) ?? -1, target), who()))
        found.push(d.ref.path);

  // Club-wide records and the player's own records.
  for (const d of await list(db, "clubAudit")) check(d);
  for (const d of await list(db, "operations")) {
    check(d, d.get("tournament"));
    if (d.get("uid") === target && d.get("fingerprint") !== erasedFingerprint)
      found.push(d.ref.path + " (fingerprint)");
  }
  for (const d of await list(db, "noShowWarnings"))
    check(d, d.get("tournament"));
  for (const path of [ratingsPath, topTenPath]) {
    const d = await getDocFromServer(doc(db, path));
    if (d.exists()) check(d);
  }
  const alerts = alertRecords(target);
  for (const path of [
    statementPath(target),
    "requests/" + target,
    ...alerts.documents,
  ])
    if ((await getDocFromServer(doc(db, path))).exists()) found.push(path);
  for (const folder of alerts.folders)
    for (const d of await list(db, folder)) found.push(d.ref.path);

  // Other members must not hold the email either. The removed member's own profile is checked by shape elsewhere.
  for (const d of await list(db, "members"))
    if (
      (withMember || d.id !== target) &&
      leaks(d.data(), { names: [], email })
    )
      found.push(d.ref.path);
  return found;
}
