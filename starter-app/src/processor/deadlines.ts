// Watches live tournaments and schedules processor requests at their next deadline, without polling.
import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Firestore,
} from "../app/data";
import { allConfirmed, type State } from "../domain/competition";
import type { Action } from "../domain/desk";
import { answerWindow, playDates } from "../domain/dayCheck";
import { arrivalWindow, autoSettleGrace, calendar } from "../domain/calendar";

// A stable key does not depend on Firestore's ordering of map fields.
const jobKey = (tid: string, revision: number, action: Action) =>
  JSON.stringify([
    tid,
    revision,
    action.kind,
    "date" in action ? action.date : "fixture" in action ? action.fixture : "",
  ]);

// The local clock only wakes the worker. The request's server timestamp decides every action.
export function deadlineWork(s: State): { at: number; action: Action }[] {
  const work: { at: number; action: Action }[] = [];
  if (!["Confirmation", "Playing"].includes(s.phase)) return work;
  for (const date of playDates(s))
    if (!s.completedChecks?.includes(date))
      work.push({
        at: answerWindow(s, date).deadline + 1,
        action: { kind: "dayCheck", date },
      });
  const m = s.fixtures[s.current];

  // Every place is confirmed, so the draw locks on time even if the organiser forgets.
  if (
    s.phase === "Confirmation" &&
    allConfirmed(s) &&
    !s.incidents?.some((i) => !i.decision)
  )
    work.push({
      at: calendar(s.monday, s.format).lock + 1,
      action: { kind: "autoLock" },
    });
  if (
    s.phase === "Playing" &&
    m &&
    !s.cutoffs?.includes(m.id) &&
    !s.clock &&
    !m.x &&
    !m.y &&
    (!m.hold ||
      ["Vacant", "Bye review", "Decision required"].includes(m.hold)) &&
    !s.incidents?.some((i) => !i.decision)
  )
    if (
      !(["a", "b"] as const).some(
        (side) =>
          !m.empty?.includes(side) &&
          s.attendance[m[side]] === true &&
          s.format.fee > 0 &&
          !s.paid.includes(m[side]),
      )
    )
      work.push({
        at:
          arrivalWindow(calendar(s.monday, s.format), s.current, m).cutoff +
          autoSettleGrace +
          1,
        action: { kind: "autoSettle", fixture: m.id },
      });
  return work.sort((a, b) => a.at - b.at);
}

// Only the assigned processor may create these requests. One queue slot serializes every deadline.
export async function enqueueDeadline(
  db: Firestore,
  uid: string,
  s: State,
  action: Action,
) {
  const ref = doc(db, "requests/" + uid);
  return runTransaction(db, async (tx) => {
    const existing = await tx.get(ref);
    if (existing.get("pendingAt")) return;
    const current = await tx.get(doc(db, "tournaments/" + s.id));
    if (current.get("revision") !== s.revision) return;
    const id = crypto.randomUUID();
    tx.set(ref, {
      uid,
      role: "organiser",
      id,
      tournament: s.id,
      week: s.monday,
      revision: s.revision,
      action,
      at: serverTimestamp(),
      pendingAt: serverTimestamp(),
    });
    return id;
  });
}

// How long to wait after a passing network error, and how many times to try.
const retryDelay = 5_000;
const maxRetries = 10;

// Snapshots reschedule the one next deadline. Timers never reread a tournament on an interval.
export function watchDeadlines(
  db: Firestore,
  uid: string,
  failed: (error: unknown) => void,
) {
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  let events: State[] = [];
  let clockOffset = 0;
  // Each job already tried, with the time it was due.
  const attempted = new Map<string, number>();
  // Short network errors are tried again. The count starts over after any queued job.
  let failures = 0;
  // One deadline write at a time. A second one is refused by the rules, and that would stop the worker.
  let writing = false;
  // Set when something changed during a write, so the next job is worked out again afterwards.
  let missed = false;
  const schedule = () => {
    clearTimeout(timer);
    if (writing) {
      missed = true;
      return;
    }
    const next = events
      .flatMap((s) => {
        // One damaged tournament must not stop the deadlines of the others.
        try {
          return deadlineWork(s).map((job) => ({
            ...job,
            s,
            key: jobKey(s.id, s.revision, job.action),
          }));
        } catch {
          return [];
        }
      })
      .filter((job) => !attempted.has(job.key))
      .sort((a, b) => a.at - b.at)[0];
    if (!next || stopped) return;
    timer = setTimeout(
      () => {
        if (stopped) return;
        writing = true;
        missed = false;
        void enqueueDeadline(db, uid, next.s, next.action)
          .then((id) => {
            writing = false;
            failures = 0;
            if (id) attempted.set(next.key, next.at);
            // The queue snapshot schedules again after this slot has settled.
            if (id || missed) schedule();
          })
          .catch((error) => {
            writing = false;
            // A passing network error waits and tries again. Only a lasting one stops the worker.
            const code = (error as { code?: string } | null)?.code;
            if (
              !["unavailable", "aborted", "deadline-exceeded"].includes(
                code ?? "",
              ) ||
              ++failures > maxRetries
            )
              return failed(error);
            timer = setTimeout(schedule, retryDelay);
          });
      },
      Math.min(2_000_000_000, Math.max(0, next.at - Date.now() - clockOffset)),
    );
  };
  const stop = onSnapshot(
    query(
      collection(db, "tournaments"),
      where("phase", "in", ["Confirmation", "Playing"]),
    ),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      events = snap.docs.map((d) => d.data() as State);
      schedule();
    },
    failed,
  );
  const queue = onSnapshot(
    doc(db, "requests/" + uid),
    { includeMetadataChanges: true },
    (snap) => {
      if (
        !snap.metadata.fromCache &&
        !snap.metadata.hasPendingWrites &&
        !snap.get("pendingAt")
      ) {
        // A fast device clock may wake before the server deadline. Calibrate from
        // the refusal's server time and try once more at the actual boundary.
        // Any other refusal waits for the tournament to change. Trying again at once would never end.
        const asked = snap.get("at");
        if (snap.get("error") && asked?.toMillis) {
          const key = jobKey(
            snap.get("tournament"),
            snap.get("revision"),
            snap.get("action"),
          );
          if (asked.toMillis() < (attempted.get(key) ?? 0)) {
            clockOffset = snap.get("handledAt").toMillis() - Date.now();
            attempted.delete(key);
          }
        }
        schedule();
      }
    },
    failed,
  );
  return () => {
    stopped = true;
    clearTimeout(timer);
    stop();
    queue();
  };
}
