// The organiser's side of the request queue. It runs each request in a transaction, then checks the result.
import {
  collection,
  ownerTrial,
  deleteField,
  doc,
  FieldPath,
  getDocFromServer,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  where,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type Firestore,
} from "../app/data";
import { z } from "zod";
import { roles } from "../app/demo";
import {
  memberPath,
  statementPath,
  ratingsPath,
  topTenPath,
  tournamentPath,
  boardPath,
  eventPath,
  historyPath,
  registrationPath,
  controlPath,
  clubAuditPath,
  erasurePath,
} from "../app/paths";
import { deskView, ratingReport, clubActions } from "../domain/desk";
import { finished, finishedPhases, tournamentId } from "../domain/tournaments";
import { personalRecords, statement } from "../domain/statements";
import { board } from "../app/model";
import { command, digest, savedCommand } from "./requests";
import {
  blank,
  apply,
  project,
  verify,
  DecisionError,
  requireState,
  type State,
} from "../domain/competition";
import { calendar } from "../domain/calendar";
import { erasedFingerprint, erasureBlock } from "../domain/erasure";
import { runErasure } from "./erasure";
import { rateable, rebuild, topTen } from "../domain/standings";
import { firstMatch, operationsView } from "../domain/operations";
import { prepareSeries, verifySeries } from "./series";
import type { Series } from "../domain/series";
import { prepareFund, verifyFund } from "./prizeFund";
import { watchDeadlines } from "./deadlines";
import { watchNotices, type Push } from "./notify";
import { roundSize, slots } from "../domain/format";
import {
  prepareWarnings,
  verifyWarnings,
} from "../features/operations/noShowWarningStore";

// Deep-compares two values, such as saved records and rebuilt data. Key order does not matter.
const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const left = Object.entries(a);
  return (
    left.length === Object.keys(b).length &&
    left.every(
      ([key, value]) =>
        Object.hasOwn(b, key) &&
        equal(value, (b as Record<string, unknown>)[key]),
    )
  );
};

// The message shown when Firestore's usage limit is reached. Work must stop until it resets.
const quotaPause =
  "Firestore reached a usage limit. Pause play and keep the paper record. Check usage before reconnecting. Do not resubmit.";
// True when the error means Firestore's usage limit was hit.
function limited(error: unknown) {
  return (error as { code?: string } | null)?.code === "resource-exhausted";
}

// A processor may verify someone else's request. Only the originating
// member supplies the decision. A queue worker is never a member.
type Processor = string | { worker: string };

// One timestamped request per account. A second organiser can safely observe the same queue.
export function supervise(
  db: Firestore,
  processor: Processor,
  accelerated: boolean,
  onError: (message: string, recheck?: () => Promise<void>) => void,
  onListening?: () => void,
  // The standalone worker also delivers messages. `push` is absent when no push key is set.
  notify?: { push?: Push },
) {
  // Flags that stop the loop. Set when the caller stops it or the queue hits an error.
  let stopped = false;
  let paused = false;

  // A tab may have closed just after the commit, before its independent
  // readback. Check the latest publication before accepting any queued work.
  let chain = verifyOrRecover(db).catch((error) => {
    if (stopped) return;
    paused = true;
    onError(error.message, error.check);
  });

  // Keys of requests being handled right now. This stops the same request running twice.
  const active = new Set<string>();

  // Watch the oldest pending request. Each change starts work on that request.
  const stop = onSnapshot(
    query(collection(db, "requests"), orderBy("pendingAt"), limit(1)),
    { includeMetadataChanges: true },
    (snapshot) => {
      // Ignore local writes and cached data. Only the server's view counts.
      if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache)
        return;

      // Tell the page the queue is live, once the earlier check has passed.
      if (onListening) {
        const notify = onListening;
        onListening = undefined;
        void chain.then(() => {
          if (!stopped && !paused) notify();
        });
      }

      // Take the first pending request. No document means the queue is empty.
      const next = snapshot.docs[0];
      if (!next) return;

      // The key pairs the document with its request id. A repeat with the same key is skipped.
      const key = next.id + "/" + next.get("id");
      if (active.has(key)) return;
      active.add(key);

      // Run requests one after another, never in parallel.
      chain = chain
        .then(async () => {
          if (stopped || paused) return;

          // Process the request. A temporary network error gets one retry. Other errors go up.
          const process = async (retry = true): Promise<void> => {
            if (stopped || paused) return;
            try {
              await processRequest(
                db,
                processor,
                next.id,
                next.get("id"),
                accelerated,
              );
            } catch (e) {
              if (stopped) return;
              const code = (e as { code?: string }).code;
              if (code === "permission-denied") {
                // A second browser can finish a request between our transaction
                // read and commit. Rules correctly deny a second publication.
                // A read-only transaction here could itself fail its final
                // version check when the other organiser settles the slot.
                // Read only to decide whether to verify or retry. The actual
                // decision still rechecks the entire state in one transaction.
                const current = await getDocFromServer(next.ref);
                if (current.metadata.hasPendingWrites) throw e;
                if (
                  current.get("id") === next.get("id") &&
                  current.get("pendingAt")
                ) {
                  if (!retry) throw e;
                  // The newest revision of the tournament (or of the club, for club-wide actions).
                  const tournament = current.get("tournament");
                  const latest = await getDocFromServer(
                    doc(
                      db,
                      tournament ? tournamentPath(tournament) : controlPath,
                    ),
                  );
                  if (
                    latest.metadata.hasPendingWrites ||
                    !(latest.get("revision") > current.get("revision"))
                  )
                    throw e;
                  return process(false);
                }
                if (
                  current.get("id") === next.get("id") &&
                  current.get("error")
                )
                  return;
                await verifySettledRequest(db, next.id, savedCommand(next));
                return;
              }
              // An unexpected fault in one request must not come back first for ever.
              // Reject it only while it is still waiting, so nothing was committed.
              if (
                !code &&
                !(e instanceof PublicationError) &&
                !(e instanceof DecisionError) &&
                (await rejectUnexpected(db, next.ref, next.get("id")))
              )
                return;
              if (
                !retry ||
                !code ||
                !["unavailable", "aborted", "deadline-exceeded"].includes(code)
              )
                throw e;
              return process(false);
            }
          };

          // Serialize only work on this particular request across same-origin tabs.
          if (globalThis.navigator?.locks)
            await navigator.locks.request("crinkly:" + next.get("id"), () =>
              process(),
            );
          else await process();
          if (!stopped && !paused) onError("");
        })
        // Any failure here pauses the queue and shows the user a message.
        .catch((err) => {
          if (stopped) return;
          paused = true;
          if (err instanceof PublicationError) {
            onError(err.message, err.check);
            return;
          }
          if (limited(err)) {
            onError(quotaPause);
            return;
          }
          const denied = err?.code === "permission-denied";
          onError(
            denied
              ? "Firestore did not authorise this request. Check the audit log before reconnecting."
              : "The organiser queue stopped. Reconnect to check the pending request before taking another action.",
          );
        })
        // Always free the slot, so the request can be picked up again later.
        .finally(() => active.delete(key));
    },
    // Called when the listener itself fails, such as a lost connection or a permission problem.
    (error) => {
      if (stopped) return;
      paused = true;
      onError(
        limited(error)
          ? quotaPause
          : "Unable to open the organiser queue. Check your access.",
      );
    },
  );

  // A confirmed removal is a job that runs in batches. This starts it, and resumes it after a restart.
  // It runs between requests, never in parallel with them.
  let wiping = false;
  const watchRemoval = onSnapshot(
    doc(db, erasurePath),
    { includeMetadataChanges: true },
    (snap) => {
      if (
        snap.metadata.hasPendingWrites ||
        snap.metadata.fromCache ||
        !snap.exists() ||
        wiping
      )
        return;
      wiping = true;
      chain = chain
        .then(async () => {
          if (!stopped && !paused) await runErasure(db);
        })
        .catch((err) => {
          if (stopped) return;
          paused = true;
          onError(
            limited(err)
              ? quotaPause
              : "The removal stopped: " +
                  (err instanceof Error ? err.message : "unknown error") +
                  " It resumes when the queue reconnects.",
          );
        })
        .finally(() => {
          wiping = false;
        });
    },
    () => {},
  );

  // Only a standalone processor schedules automatic match-night decisions.
  const stopDeadlines =
    typeof processor !== "string" && !accelerated
      ? watchDeadlines(db, processor.worker, (err) => {
          if (stopped || paused) return;
          paused = true;
          onError(
            "The deadline worker stopped. Check the audit before reconnecting. " +
              (err instanceof Error ? err.message : ""),
          );
        })
      : () => {};

  // Messages are saved and pushed after the work they report. They never pause the queue.
  const stopNotices =
    notify && typeof processor !== "string" && !accelerated
      ? watchNotices(db, notify.push)
      : () => {};

  // Returned to the caller. Calling it stops the queue and the listeners.
  return () => {
    stopped = true;
    stop();
    watchRemoval();
    stopDeadlines();
    stopNotices();
  };
}

// Marks one request as failed when it is still waiting. A request that was committed is left alone.
// Returns true when the request was rejected.
async function rejectUnexpected(
  db: Firestore,
  ref: ReturnType<typeof doc>,
  id: string,
) {
  try {
    return await runTransaction(db, async (tx) => {
      const current = await tx.get(ref);
      if (current.get("id") !== id || !current.get("pendingAt")) return false;
      tx.update(ref, {
        pendingAt: deleteField(),
        error:
          "This request could not be processed. Check the details and try again.",
        handledAt: serverTimestamp(),
      });
      return true;
    });
  } catch {
    return false;
  }
}

// A normalised payment retry intentionally has no second operation or audit
// entry. Recover against the original receipt even if another organiser won.
async function verifySettledRequest(
  db: Firestore,
  uid: string,
  cmd: z.infer<typeof command>,
  result?: number,
) {
  const action = cmd.action;

  // A fingerprint of this exact request. It must match the saved receipt.
  const expected = await digest(JSON.stringify([uid, cmd]));

  // Most actions can be checked straight from the saved result.
  if (action.kind !== "prepay" && result !== undefined)
    return verifyOrRecover(db, cmd.id, result, expected);

  // This check reads the receipt in one transaction. A prepay finds its original receipt.
  const check = async () => {
    const proof = await runTransaction(db, async (tx) => {
      const own = await tx.get(doc(db, "operations/" + cmd.id));
      if (own.exists())
        return {
          id: cmd.id,
          revision: result ?? own.get("revision"),
          fingerprint: expected,
        };
      requireState(
        action.kind === "prepay",
        "The operation receipt is missing.",
      );

      // A prepay has no receipt of its own. Find the original one by its reference.
      const key = await digest(action.reference);
      const registry = await tx.get(doc(db, "advanceReceipts/" + key));
      const id = z.uuid().parse(registry.get("operation"));
      const original = await tx.get(doc(db, "operations/" + id));
      requireState(
        registry.get("week") === cmd.week &&
          original.get("week") === cmd.week &&
          original.get("action.kind") === "prepay" &&
          original.get("action.reference") === action.reference &&
          original.get("revision") <= cmd.revision,
        "The original payment could not be verified.",
      );
      return {
        id,
        revision: original.get("revision"),
        fingerprint: original.get("fingerprint"),
      };
    });
    await checkPublication(db, proof.id, proof.revision, proof.fingerprint);
  };

  // Run the check with a retry. Failures come back with a clear message.
  return retryVerification(check, "Review the saved request. ");
}

// The archive of finished tournaments. Only the processor writes it, so a worker may
// reuse it between requests. A manual rebuild and the final check always fetch afresh.
const workerHistory = new WeakMap<Firestore, State[]>();

// Loads the finished tournaments from history, leaving out the one being worked on.
// The cache is reused only when the worker allows it.
async function priorEvents(
  db: Firestore,
  tid: string | undefined,
  reuse: boolean,
) {
  const cached = workerHistory.get(db);
  if (reuse && cached) return cached.filter((s) => s.id !== tid);

  // Read the finished tournaments from the server, not from the local cache.
  const events = (await allFinished(db)).filter(rateable);

  // Keep the cache for the next request, or clear it when a fresh read is needed.
  if (reuse) workerHistory.set(db, events);
  else workerHistory.delete(db);
  return events.filter((s) => s.id !== tid);
}

// Every finished tournament. A new one takes its priority places from the latest, and any credit left behind.
async function allFinished(db: Firestore) {
  const snapshots = await getDocsFromServer(collection(db, "history"));
  return snapshots.docs.map((d) => d.data() as State);
}

// The ids of every tournament that has not finished.
async function liveIds(db: Firestore) {
  const snapshots = await getDocsFromServer(
    query(
      collection(db, "tournaments"),
      where("phase", "not-in", finishedPhases),
    ),
  );
  return snapshots.docs.map((d) => d.id);
}

// Handles one request from start to finish. It runs in a transaction, then checks the saved records.
export async function processRequest(
  db: Firestore,
  processor: Processor,
  uid: string,
  id: string,
  accelerated: boolean,
) {
  // Work out who is acting. A worker is a background process, not a member.
  const worker = typeof processor !== "string";
  const operator = worker ? processor.worker : processor;

  // A worker may act only when it is allowed, and never on its own request.
  requireState(!worker || !accelerated || ownerTrial);
  const system = worker && uid === operator;

  // The documents this function reads and writes. The record of the last operation is shared by the club.
  const ref = doc(db, "requests/" + uid);
  const control = doc(db, controlPath);
  const member = (id: string) => doc(db, memberPath(id));
  const receipt = doc(db, "operations/" + id);

  // Read the request first. Stop if it is no longer the one we were asked to handle.
  const snap = await runTransaction(db, (tx) => tx.get(ref));
  if (snap.get("id") !== id) return;
  if (!snap.get("pendingAt")) {
    // A lost transaction acknowledgement may arrive after the request has settled.
    if (snap.get("result"))
      await verifySettledRequest(
        db,
        uid,
        savedCommand(snap),
        snap.get("result"),
      );
    return;
  }

  // The tournament this request is for. Club-wide requests have none.
  const tid: string | undefined = snap.get("tournament") ?? undefined;
  // The main step. Everything in this transaction succeeds or fails together.
  const result = await runTransaction(db, async (tx) => {
    // Read every document we need first, before any write.
    const request = await tx.get(ref);
    const club = await tx.get(control);
    const grant = await tx.get(member(uid));
    const saved = await tx.get(receipt);

    // Stop if the request changed while we were reading. Another run may have handled it.
    if (
      !request.get("pendingAt") ||
      request.get("id") !== id ||
      (request.get("tournament") ?? undefined) !== tid
    )
      return;

    // A worker must be the assigned processor, and the processor must be enabled for this event.
    if (worker) {
      const assignment = await tx.get(doc(db, "internal/processor"));
      requireState(
        assignment.get("enabled") === true &&
          assignment.get("uid") === operator,
      );
    } else {
      // A person is checked as an organiser. Their own grant is used when they are the operator.
      const approver =
        uid === operator ? grant : await tx.get(member(operator));
      requireState(approver.get("role") === "organiser");
    }

    // Mark the request as failed and keep the reason. Nothing else is written.
    const reject = (error: string) => {
      tx.update(ref, {
        pendingAt: deleteField(),
        error,
        handledAt: serverTimestamp(),
      });
    };
    try {
      // Rebuild the command from the saved request, then check it against the rules.
      const cmd = savedCommand(request);
      // Rules compare the saved action with the submitted map exactly.
      // Reject non-canonical input here so a bad request cannot pause the queue.
      requireState(
        equal(cmd.action, request.get("action")),
        "Check the submitted details and try again.",
      );

      // Check the role and the request owner again. Access may have changed since submission.
      const role = system
        ? "organiser"
        : z.enum(roles).parse(grant.get("role"));
      requireState(
        !system ||
          ["dayCheck", "autoSettle", "autoLock"].includes(cmd.action.kind),
        "Only deadline jobs may act as the processor.",
      );
      requireState(
        request.get("uid") === uid && request.get("role") === role,
        "Access changed. Review the latest tournament.",
      );

      // The action and a fingerprint of the exact command. A retry must match this fingerprint.
      const a = cmd.action;
      const fingerprint = await digest(JSON.stringify([uid, cmd]));

      // This request number was already saved. Accept it only for the same command.
      if (saved.exists()) {
        requireState(
          saved.get("fingerprint") === fingerprint,
          "Request number already used.",
        );
        tx.update(ref, {
          pendingAt: deleteField(),
          result: saved.get("revision"),
          handledAt: serverTimestamp(),
        });
        return {
          id,
          revision: saved.get("revision") as number,
          fingerprint,
          archived: false,
        };
      }

      // Club-wide actions belong to no tournament. The others name one.
      const clubWide = (clubActions as readonly string[]).includes(a.kind);

      // A new tournament gets its id from its Monday and this request, so a retry makes the same one.
      const created =
        a.kind === "create" ? tournamentId(a.monday, cmd.id) : undefined;
      const target = tid ?? created;

      // The tournament state before this command. A new tournament starts from a blank state.
      const found = target
        ? await tx.get(doc(db, tournamentPath(target)))
        : undefined;
      requireState(
        a.kind === "create" ? !found?.exists() : clubWide || found?.exists(),
        a.kind === "create"
          ? "That tournament already exists."
          : "That tournament no longer exists.",
      );
      const before =
        found?.exists() && a.kind !== "create"
          ? (found.data() as State)
          : blank();

      // The command must be for the current week and the revision the player saw.
      // Club-wide actions are not tied to one tournament revision.
      const sameWeek = clubWide || cmd.week === before.monday;
      if (a.kind === "join" && before.planRevision)
        requireState(
          cmd.revision >= before.planRevision,
          "Tournament details changed. Review the new dates, fee and terms before entering.",
        );
      requireState(
        sameWeek &&
          (clubWide ||
            before.revision === cmd.revision ||
            system ||
            (role === "player" &&
              ((
                [
                  "join",
                  "confirm",
                  "respond",
                  "settlementChoice",
                  "cantMakeIt",
                  "attend",
                  "standby",
                  "skipStandby",
                ] as string[]
              ).includes(a.kind) ||
                (a.kind === "swap" &&
                  before.phase === "Playing" &&
                  before.playerRevisions?.[uid] === cmd.revision)))),
        "The event changed. Check the latest information and try again.",
      );

      // The request time from the server clock, in whole milliseconds.
      const at = Math.floor(request.get("at").toMillis());

      // Test-only actions are blocked outside the accelerated test run.
      if (!accelerated)
        requireState(!["fill", "confirmSamples"].includes(a.kind));

      // A prepay receipt is saved under a hash of its reference, so a reuse is caught.
      const registry =
        a.kind === "prepay"
          ? doc(db, "advanceReceipts/" + (await digest(a.reference)))
          : undefined;

      // Only organisers and staff take advance payments. The reference must be a unique receipt.
      if (a.kind === "prepay" && registry) {
        requireState(
          ["organiser", "staff"].includes(role) &&
            !a.reference.startsWith("CASH-") &&
            !a.reference.startsWith("CREDIT-"),
          "Use a unique advance receipt number.",
        );
        // A used receipt must belong to the same player and week, and must already be on the ledger.
        const prior = await tx.get(registry);
        if (prior.exists()) {
          requireState(
            prior.get("week") === before.monday &&
              prior.get("player") === before.seats[a.seat] &&
              before.payments?.some(
                (p) =>
                  p.reference === a.reference &&
                  p.seat === a.seat &&
                  p.state === "Received",
              ),
            "Receipt already allocated. Check the ledger.",
          );
          const originalId = z.uuid().parse(prior.get("operation"));
          const original = await tx.get(doc(db, "operations/" + originalId));
          requireState(
            original.get("action.kind") === "prepay" &&
              original.get("action.reference") === a.reference &&
              original.get("week") === before.monday &&
              prior.get("amount") === before.format.fee,
            "The original payment could not be verified. Check the ledger.",
          );
          tx.update(ref, {
            pendingAt: deleteField(),
            result: before.revision,
            handledAt: serverTimestamp(),
          });
          return {
            id: originalId,
            revision: original.get("revision") as number,
            fingerprint: original.get("fingerprint") as string,
            archived: false,
          };
        }
      }

      // A swap needs both players' consent. Check both signed requests and their payments.
      if (a.kind === "reviewSwap" && a.approve) {
        const r = before.proposals?.find((v) => v.proposal === a.proposal);
        requireState(
          role === "organiser" && r?.request && r.consent,
          "Both authenticated consents are required.",
        );
        // Load both original requests and both players. The proof below needs all of them.
        const [first, second, from, to] = await Promise.all([
          tx.get(doc(db, "operations/" + r.request)),
          tx.get(doc(db, "operations/" + r.consent)),
          tx.get(member(r.first)),
          tx.get(member(r.second)),
        ]);
        // Reconstruct both submitted commands, including the revision each
        // player saw. A different command must never count as consent.
        const proof = (
          uid: string,
          id: string,
          revision: number,
          action: z.infer<typeof command>["action"],
        ) =>
          digest(
            JSON.stringify([
              uid,
              command.parse({
                id,
                revision,
                week: before.monday,
                tournament: target,
                action,
              }),
            ]),
          );
        const [offer, consent] = await Promise.all([
          proof(r.first, r.request, r.requestRevision ?? r.proposal - 1, {
            kind: "swap",
            seat: r.right,
            ...(r.reason ? { reason: r.reason } : {}),
          }),
          proof(
            r.second,
            r.consent,
            r.consentRevision ?? (second.get("revision") ?? 1) - 1,
            { kind: "respond", proposal: r.proposal, accept: true },
          ),
        ]);
        requireState(
          from.get("role") === "player" &&
            to.get("role") === "player" &&
            first.get("fingerprint") === offer &&
            second.get("fingerprint") === consent &&
            second.get("ownSeat") === r.right &&
            second.get("revision") > r.proposal &&
            second.get("revision") <= before.revision &&
            first.get("uid") === r.first &&
            second.get("uid") === r.second &&
            [first, second].every(
              (doc) =>
                doc.get("week") === before.monday &&
                doc.get("role") === "player",
            ) &&
            first.get("revision") === r.proposal &&
            first.get("action.kind") === "swap" &&
            first.get("action.seat") === r.right &&
            first.get("ownSeat") === r.left &&
            (first.get("action.reason") ?? "") === r.reason &&
            second.get("action.kind") === "respond" &&
            second.get("action.accept") === true &&
            second.get("action.proposal") === r.proposal,
          "The original swap or its consent could not be verified.",
        );
        // Each advance receipt for these two players must be valid. Cash payments are skipped.
        for (const p of before.payments ?? []) {
          if (
            ![r.first, r.second].includes(p.player) ||
            p.reference.startsWith("CASH-")
          )
            continue;
          const advance = await tx.get(
            doc(db, "advanceReceipts/" + (await digest(p.reference))),
          );
          requireState(
            advance.get("player") === p.player &&
              advance.get("week") === before.monday &&
              advance.get("amount") === before.format.fee &&
              p.state === "Received",
            "Verify both advance receipts before approving this exchange.",
          );
        }
      }

      // Finishing needs a rating review that matches the current revision.
      const reviewed =
        a.kind === "finish" ? await tx.get(doc(db, ratingsPath)) : undefined;
      if (a.kind === "finish")
        requireState(
          role === "organiser" &&
            reviewed?.get("revision") === before.revision &&
            reviewed.get("week") === before.monday,
          "Verify the current rating history before finishing.",
        );

      // Ratings follow every recorded frame. Replaying from the full state means a
      // corrected or removed frame is undone on the next publication.
      const autoRate =
        ["approve", "vacancy", "bye", "finalReview"].includes(a.kind) ||
        ["Playing", "Reconciliation"].includes(before.phase);

      // Finished tournaments are needed when ratings are rebuilt. A new tournament
      // takes its priority places and credits from the latest finished one.
      const ratings =
        autoRate || ["release", "draw", "rebuild", "finish"].includes(a.kind);
      const archives =
        a.kind === "create"
          ? await allFinished(db)
          : ratings
            ? await priorEvents(
                db,
                target,
                worker && !["rebuild", "finish"].includes(a.kind),
              )
            : [];

      // The other tournaments that have not finished. A new tournament must not clash with them,
      // a role change must not touch their players, and ratings follow their live frames.
      const others =
        a.kind === "create" ||
        (a.kind === "edit" && a.plan) ||
        a.kind === "retime" ||
        a.kind === "role" ||
        a.kind === "forget" ||
        ratings
          ? (
              await Promise.all(
                (await liveIds(db))
                  .filter((other) => other !== target)
                  .map((other) => tx.get(doc(db, tournamentPath(other)))),
              )
            ).flatMap((other) =>
              other.exists() ? [other.data() as State] : [],
            )
          : [];

      // The registration window of a running tournament, read now so it can be closed when registration ends.
      const window =
        a.kind !== "create" && !clubWide && before.phase === "Registration"
          ? await tx.get(doc(db, registrationPath(target!)))
          : undefined;

      // Apply the command to the current state. The result is the new tournament state.
      const after = apply(
        before,
        uid,
        role,
        a,
        accelerated ? undefined : at,
        cmd.id,
        archives,
        at,
        others,
        system,
      );

      // Refuse a format that would change during parsing before the rules compare it with the submitted action.
      if (
        (a.kind === "create" && a.format !== undefined) ||
        (a.kind === "edit" && a.plan)
      )
        requireState(
          equal(after.format, a.kind === "edit" ? a.plan!.format : a.format),
          "Check sponsor names and items for spaces at either end.",
        );
      const series = await prepareSeries(
        tx,
        db,
        before,
        after,
        a,
        id,
        clubWide && a.kind !== "create"
          ? (club.get("revision") ?? 0) + 1
          : before.revision + 1,
      );

      const fund = await prepareFund(
        tx,
        db,
        before,
        after,
        a,
        id,
        series?.carry,
      );
      // Club-wide actions that change no tournament, such as a role change or a warning correction.
      if (clubWide && a.kind !== "create") {
        // Each one moves the club revision forward by one.
        const revision = (club.get("revision") ?? 0) + 1;

        // A role change or a removal needs the target member to exist.
        const person =
          a.kind === "role" || a.kind === "forget"
            ? await tx.get(member(a.target))
            : undefined;
        if (a.kind === "role")
          requireState(person?.exists() && person.get("role") !== a.role);

        // A player's own removal request changes only their own profile.
        if (a.kind === "forgetRequest")
          requireState(
            !grant.get("erasureRequested") && !grant.get("erasing"),
            "Your removal request is already waiting for an organiser.",
          );
        if (a.kind === "forgetCancel")
          requireState(
            grant.get("erasureRequested") === true && !grant.get("erasing"),
            grant.get("erasing")
              ? "The removal has started and can no longer be cancelled."
              : "There is no removal request to cancel.",
          );

        // An organiser may confirm a removal only when it is safe, and only one runs at a time.
        if (a.kind === "forget") {
          requireState(
            person?.exists() && person.get("role") === "player",
            "Only a player's details can be removed. Change an organiser or staff member to a player first.",
          );
          requireState(
            person.get("erasureRequested") === true &&
              !person.get("erasing") &&
              !person.get("erased"),
            "This player has not asked to be removed, or the removal has already started.",
          );
          const theirs = await tx.get(doc(db, "requests/" + a.target));
          requireState(
            !theirs.get("pendingAt"),
            "This player has a request still waiting. Try again once it is handled.",
          );
          const running = await tx.get(doc(db, erasurePath));
          requireState(
            !running.exists(),
            "Another removal is still running. Wait for it to finish.",
          );
          const history = (await getDocsFromServer(collection(db, "history")))
            .docs;
          const open = await getDocsFromServer(
            query(collection(db, "series"), where("phase", "==", "Open")),
          );
          const reason = erasureBlock(
            a.target,
            others,
            history.map((d) => d.data() as State),
            open.docs.map((d) => d.data() as Series),
          );
          requireState(!reason, reason);
        }

        // Warnings are prepared now and written in this same transaction.
        const warnings = await prepareWarnings(
          tx,
          db,
          before,
          after,
          a,
          role,
          id,
        );
        const line =
          (a.kind === "role"
            ? "Role changed · " + a.role + " · " + person?.get("email")
            : a.kind === "forgetRequest"
              ? "Removal requested"
              : a.kind === "forgetCancel"
                ? "Removal request cancelled"
                : a.kind === "forget"
                  ? "Removal confirmed"
                  : "No-show warning corrected") +
          " · #" +
          revision;

        // No domain decisions beyond this point. The entire publication is atomic.
        warnings.write();
        series?.write();
        fund?.write();
        if (a.kind === "role") tx.update(member(a.target), { role: a.role });
        if (a.kind === "forgetRequest")
          tx.update(member(uid), { erasureRequested: true });
        if (a.kind === "forgetCancel")
          tx.update(member(uid), { erasureRequested: deleteField() });
        if (a.kind === "forget") {
          // The member is marked first. The worker then wipes in batches and finishes the job.
          tx.update(member(a.target), { erasing: true });
          tx.set(doc(db, erasurePath), {
            target: a.target,
            operation: id,
            operator,
            at: serverTimestamp(),
            stage: 1,
            counts: {},
          });
        }
        tx.set(control, { lastOperation: id, revision });
        tx.set(doc(db, clubAuditPath(id)), {
          description: line,
          reason: "reason" in a ? (a.reason ?? "") : "",
          role,
          actor: system ? operator : grant.get("email"),
          revision,
          at: serverTimestamp(),
        });
        tx.set(receipt, {
          ...(fund ? { fund: fund.receipt } : {}),
          ...(series ? { series: series.sid, seriesHash: series.hash } : {}),
          uid,
          role,
          week: "",
          ownSeat: -1,
          fingerprint,
          revision,
          action: a,
          operator,
          at: serverTimestamp(),
          submitted: request.get("at"),
          ...(warnings.keys.length ? { warnings: warnings.keys } : {}),
        });
        tx.update(ref, {
          pendingAt: deleteField(),
          result: revision,
          handledAt: serverTimestamp(),
        });
        return { id, revision, fingerprint, archived: false };
      }

      // Every other action belongs to a tournament, which now has an id.
      requireState(target, "That tournament no longer exists.");
      const records = {
        state: doc(db, tournamentPath(target)),
        history: doc(db, historyPath(target)),
        board: doc(db, boardPath(target)),
        entry: (player: string) =>
          doc(db, eventPath(target) + "/entries/" + player),
        view: (name: string) => doc(db, eventPath(target) + "/views/" + name),
      };

      // Record the revision each side saw on the swap proposal.
      if (a.kind === "swap" || (a.kind === "respond" && a.accept)) {
        const proposal = after.proposals?.find(
          (r) => r.request === cmd.id || r.consent === cmd.id,
        );
        requireState(!!proposal);
        if (a.kind === "swap") proposal.requestRevision = cmd.revision;
        else proposal.consentRevision = cmd.revision;
      }

      // The top-ten list is rebuilt only for actions that change the standings.
      const leaders = ["release", "rebuild", "finish"].includes(a.kind)
        ? topTen([...archives, after])
        : undefined;

      // The rating report is rebuilt only when ratings can change. Otherwise it stays null.
      const report =
        autoRate || a.kind === "rebuild" || a.kind === "finish"
          ? rebuild(
              [
                ...archives.filter(rateable),
                ...others.filter((t) =>
                  ["Playing", "Reconciliation"].includes(t.phase),
                ),
                after,
              ],
              true,
            ).report
          : null;

      // The review must still match the rebuilt report. If not, the organiser must review again.
      if (reviewed) {
        const { operation: _operation, ...shown } = reviewed.data() ?? {};
        requireState(
          equal(shown, {
            ...report,
            week: before.monday,
            revision: before.revision,
          }),
          "Rating history changed. Review the balances again.",
        );
      }

      // Every saved change moves the revision forward by one.
      after.revision = before.revision + 1;
      const artwork =
        a.kind === "create" || a.kind === "edit" ? a.banner : undefined;
      if (artwork === null) delete after.bannerVersion;
      else if (artwork) after.bannerVersion = after.revision;

      // Warning documents have their own private listeners and survive rollover.
      // Turn the report into the stored rating view, and fingerprint it for later checks.
      const ratingData =
        report &&
        ratingReport.parse({
          ...report,
          week: after.monday,
          revision: after.revision,
          operation: cmd.id,
        });
      const ratingHash =
        ratingData && (await digest(JSON.stringify(ratingData)));
      for (const payment of after.payments ?? []) {
        if (!before.payments?.some((p) => p.player === payment.player))
          payment.receivedAt = at;
      }

      // Personal statements are written only for players whose record changed.
      const priorRecords = personalRecords(before);
      const statements = Array.from(personalRecords(after))
        .filter(
          ([player, row]) =>
            !equal(priorRecords.get(player), row) ||
            a.kind === "finish" ||
            a.kind === "rebuild",
        )
        .map(([player, row]) => ({
          player,
          value: statement.parse({ ...row, revision: after.revision }),
        }));

      // Warnings are prepared now and written later, in this same transaction.
      const warnings = await prepareWarnings(
        tx,
        db,
        before,
        after,
        a,
        role,
        id,
      );
      const fixture = before.fixtures[before.current];

      // The short activity line for each action. Every action kind needs an entry here.
      const description: Record<typeof a.kind, string> = {
        vacancy: "Vacancy confirmed",
        bye: "Bye approved",
        finalReview:
          a.kind === "finalReview" && a.winner
            ? "Final walkover approved"
            : "Tournament abandoned",
        settlementChoice:
          a.kind === "settlementChoice"
            ? "Player chose " + a.choice.toLowerCase()
            : "",
        recordSettlement:
          a.kind === "recordSettlement"
            ? "Organiser recorded " + a.choice.toLowerCase() + " choice"
            : "",
        recheck: "Arrival corrected",
        correctWarning: "No-show warning corrected",
        forgetRequest: "Removal requested",
        forgetCancel: "Removal request cancelled",
        forget: "Removal confirmed",
        attendance:
          a.kind === "attendance" && a.cashReceived
            ? "R" + before.format.fee + " received and arrival recorded"
            : "Arrival recorded",
        swap: "Swap requested",
        respond: "Swap response",
        reviewSwap:
          a.kind === "reviewSwap" && a.approve
            ? "Swap approved"
            : "Swap rejected",
        prepay: "Advance cash received",
        withdraw: "Place released to reserve",
        decline:
          a.kind === "decline" && a.qualifier
            ? "Offer declined · " + a.qualifier
            : "Left reserve list",
        cancel: "Tournament cancelled",
        refund: "Cash returned",
        approveRefund: "Refund approved",
        declineRefund: "Refund declined, fee kept by the bar",
        cantMakeIt: "Player cannot make it",
        attend: "Player will be there",
        standby: "Reserve can stand by",
        skipStandby: "Reserve cannot stand by",
        reserveHere: "Reserve checked in",
        dayCheck: "Day-before places checked",
        autoSettle: (() => {
          const m =
            a.kind === "autoSettle"
              ? after.fixtures.find((f) => f.id === a.fixture)
              : undefined;
          const name = m?.advance ? m[m.advance] : "";
          return (
            "Settled automatically · " +
            (m?.outcome === "Vacancy"
              ? "nobody arrived, the place is carried on"
              : m?.outcome === "Bye"
                ? name + " goes through on a bye"
                : m?.outcome === "Walkover"
                  ? name + " advances, opponent did not arrive"
                  : "both players were here")
          );
        })(),
        incident: "Incident reported",
        resolve: "Incident reviewed",
        rebuild: "Ratings verified",
        break: "First break",
        timeout: "Match clock expired",
        lag: "Lag decision",
        resume: "Play resumed",
        correction: "Last frame removed",
        create: "Tournament created",
        edit: "Tournament updated",
        sponsors: "Sponsors updated",
        settleSeries: "Series settled",
        role: "Role changed",
        join: "Entry received",
        fill: "Test field filled",
        draw: "Draw prepared",
        release: "Draw published",
        confirm: "Place confirmed",
        confirmSamples: "Sample places confirmed",
        reoffer: "Expired places reoffered",
        lock: "Draw locked",
        autoLock: "Draw locked automatically",
        retime:
          "Moved to " +
          (after.fixtures[after.current]?.day ?? "") +
          " " +
          (after.fixtures[after.current]?.time ?? ""),
        reopen:
          "Result taken back · " + (after.fixtures[after.current]?.id ?? ""),
        approve: "Result approved",
        finish: "Cash reconciled",
        check: "Attendance recorded",
        cash: "R" + before.format.fee + " received",
        frame: "Frame recorded",
      };

      // Extra detail for the activity line, such as the fixture or the player.
      const context =
        a.kind === "create" || a.kind === "edit"
          ? a.name
          : a.kind === "attendance"
            ? before.fixtures[a.fixture].id +
              " · " +
              before.fixtures[a.fixture][a.side]
            : a.kind === "prepay"
              ? before.fixtures[firstMatch(before, a.seat)].id +
                " · " +
                before.entries.find((e) => e.player === before.seats[a.seat])
                  ?.name
              : fixture &&
                  before.phase === "Playing" &&
                  ![
                    "swap",
                    "respond",
                    "reviewSwap",
                    "rebuild",
                    "reopen",
                  ].includes(a.kind)
                ? fixture.id + ("side" in a ? " · " + fixture[a.side] : "")
                : "";

      // Put the new line at the top of the activity list. Keep only the latest 15.
      after.activity = [
        description[a.kind] +
          (context ? " · " + context : "") +
          " · #" +
          after.revision,
        ...(after.activity ?? []),
      ].slice(0, 15);

      // Check that the new state is valid before anything is written.
      verify(after);

      // Short labels for the views. The staff view is hidden after the event ends.
      const summary = after.monday
        ? after.monday + " · " + after.phase
        : "Ready for tournament setup";

      // All staff share one desk. The staff projection does not depend on the account.
      const staffDesk = [
        "Setup",
        "Complete",
        "Abandoned",
        "Cancelled",
      ].includes(after.phase)
        ? undefined
        : deskView.parse(project(after, "staff", uid));
      const admin = deskView.parse(project(after, "organiser", uid));

      // The public bracket is published only when it changed, or when the phase changed.
      const publicData = publicBoard(after);
      const publish =
        before.phase !== after.phase || !equal(publicBoard(before), publicData);

      // Players who need a new desk. Sample players are left out.
      const players = new Set(
        [...before.entries, ...after.entries]
          .filter((e) => !e.sample)
          .map((e) => e.player),
      );

      // Credit holders who were real players also need a desk update.
      for (const credit of [
        ...(before.credits ?? []),
        ...(after.credits ?? []),
      ])
        if (
          ![...before.entries, ...after.entries].some(
            (e) => e.player === credit.player && e.sample,
          )
        )
          players.add(credit.player);

      // Build each player's new desk. Skip players whose view did not change.
      const updates = Array.from(players)
        .filter(
          (player) =>
            before.phase !== after.phase ||
            after.phase !== "Playing" ||
            !equal(
              operationsView(before, "player", player),
              operationsView(after, "player", player),
            ),
        )
        .map((player) => ({
          player,
          desk: deskView.parse(project(after, "player", player)),
        }));

      // During play an unrelated frame does not rewrite every player's desk.
      // Accept an exchange only against the latest revision sent to that player.
      if (after.phase === "Playing") {
        after.playerRevisions = {
          ...after.playerRevisions,
          ...Object.fromEntries(
            updates.map(({ player }) => [player, after.revision]),
          ),
        };
      } else delete after.playerRevisions;

      // No domain decisions or parsing beyond this point. The entire publication is atomic.
      warnings.write();
      series?.write();
      fund?.write();

      // Save the prepay receipt, so the same reference cannot be used again.
      if (registry && a.kind === "prepay")
        tx.set(registry, {
          week: after.monday,
          player: after.seats[a.seat],
          amount: after.format.fee,
          operation: id,
          at: serverTimestamp(),
        });

      // The prize pot view is written when the week or the pot changes.
      if (
        after.monday &&
        (after.monday !== before.monday ||
          before.pot !== after.pot ||
          !found?.get("potPublished"))
      )
        tx.set(records.view("prizes"), {
          monday: after.monday,
          pot: after.pot,
        });
      if (leaders)
        tx.set(doc(db, topTenPath), {
          players: leaders,
          revision: after.revision,
        });
      if (ratingData) tx.set(doc(db, ratingsPath), ratingData);

      // Each changed personal statement is merged into that player's own record.
      for (const { player, value } of statements)
        tx.set(
          doc(db, statementPath(player)),
          { [after.id]: value },
          { mergeFields: [new FieldPath(after.id)] },
        );

      // Save the tournament state. A finished tournament is also kept in history, and
      // that copy follows the state if a later action settles something.
      const stored = {
        ...after,
        lastOperation: id,
        potPublished: !!after.monday,
      };
      tx.set(records.state, stored);
      const archived = finished(after.phase);
      if (archived) tx.set(records.history, stored);

      // Remember which operation was saved last, so the rules and the final check can find it.
      tx.set(control, {
        lastOperation: id,
        revision: club.get("revision") ?? 0,
      });

      // Save the audit entry under this week.
      const week = after.monday;
      tx.set(doc(db, eventPath(target) + "/weeks/" + week + "/audit/" + id), {
        description: after.activity![0],
        reason: "reason" in a ? (a.reason ?? "") : "",
        role,
        actor: system ? operator : grant.get("email"),
        revision: after.revision,
        at: serverTimestamp(),
      });

      // The receipt lets a later check confirm that this exact command was saved.
      tx.set(receipt, {
        ...(fund ? { fund: fund.receipt } : {}),
        ...(series ? { series: series.sid, seriesHash: series.hash } : {}),
        uid,
        role,
        week,
        tournament: target,
        ownSeat: before.seats.indexOf(uid),
        fingerprint,
        revision: after.revision,
        action: a,
        operator,
        at: serverTimestamp(),
        submitted: request.get("at"),
        ...(after.callups &&
        after.callups.length > (before.callups?.length ?? 0)
          ? { callups: after.callups.slice(before.callups?.length ?? 0) }
          : {}),
        ...(after.freed && after.freed.length > (before.freed?.length ?? 0)
          ? { freed: after.freed.slice(before.freed?.length ?? 0) }
          : {}),
        ...(warnings.keys.length ? { warnings: warnings.keys } : {}),
        ...(ratingHash ? { ratingHash } : {}),
        ...(statements.length
          ? { statements: statements.map((row) => row.player) }
          : {}),
      });

      // Update the staff view, or remove it once the event is over.
      if (staffDesk)
        tx.set(records.view("staff"), { summary, desk: staffDesk });
      else tx.delete(records.view("staff"));
      tx.set(records.view("organiser"), { summary, desk: admin });
      for (const { player, desk } of updates)
        tx.set(records.entry(player), { summary, desk });
      if (publish) tx.set(records.board, publicData);
      if (artwork !== undefined)
        tx.set(records.view("banner"), {
          image: artwork,
          version: after.revision,
        });

      // A new tournament opens its registration window from the calendar for its Monday.
      // The window closes once the tournament leaves registration.
      if (a.kind === "create" || (a.kind === "edit" && a.plan)) {
        const c = calendar(after.monday, after.format);
        tx.set(doc(db, registrationPath(target!)), {
          monday: after.monday,
          ...(after.planRevision ? { planRevision: after.planRevision } : {}),
          open: true,
          priorityOpen: Timestamp.fromMillis(c.priorityOpen),
          priorityClose: Timestamp.fromMillis(c.priorityClose),
          publicOpen: Timestamp.fromMillis(c.publicOpen),
          close: Timestamp.fromMillis(c.close),
          // The qualifier slot ids a player may tick, one per kickoff.
          slots: slots(after.format).map((_, i) => "Q" + (i + 1)),
        });
      } else if (window?.get("open") === true && after.phase !== "Registration")
        tx.update(doc(db, registrationPath(target!)), { open: false });

      // Clear the pending flag. The request now carries its final result.
      tx.update(ref, {
        pendingAt: deleteField(),
        result: after.revision,
        handledAt: serverTimestamp(),
      });

      // Hand the saved result to the check that runs after the commit.
      return {
        id,
        revision: after.revision,
        fingerprint,
        archived,
      };
    } catch (e) {
      // Known business errors reject the request. Anything else is thrown again for the retry logic.
      if (e instanceof DecisionError) return reject(e.message);
      if (e instanceof z.ZodError)
        return reject("Check the submitted details and try again.");
      throw e;
    }
  });
  if (!result) return;

  // The history changed, so the worker must read it again next time.
  if (result.archived) workerHistory.delete(db);

  // The write has already committed. Recovery here must only read, even
  // when the request slot has since been reused for a different command.
  await verifyOrRecover(db, result.id, result.revision, result.fingerprint);
}

// What a check needs: nothing (check the latest), or the id, revision and fingerprint of one save.
type Publication = [] | [id: string, revision: number, fingerprint: string];

// Checks the saved publication. If it fails, the error explains what to do next.
export async function verifyOrRecover(db: Firestore, ...expected: Publication) {
  return retryVerification(
    () =>
      expected.length
        ? checkPublication(db, ...expected)
        : checkEveryLatest(db),
    expected.length ? "Saved #" + expected[1] + ". " : "Queue paused. ",
  );
}

// At startup, checks the club's last change and the last change of every running tournament.
// Checking only the club's would skip tournament records whenever a role change came last.
async function checkEveryLatest(db: Firestore) {
  await checkPublication(db);
  for (const tid of await liveIds(db)) {
    const event = await getDocFromServer(doc(db, tournamentPath(tid)));
    const id = event.get("lastOperation");
    if (typeof id !== "string") continue;
    const saved = await getDocFromServer(doc(db, "operations/" + id));
    await checkPublication(
      db,
      id,
      saved.get("revision"),
      saved.get("fingerprint"),
    );
  }
}

// Runs a check. A quota error stops at once. Other errors get one more try before failing.
async function retryVerification(check: () => Promise<void>, prefix: string) {
  try {
    await check();
  } catch (first) {
    try {
      // A quota refusal needs an explicit recovery check after service resumes.
      if (limited(first)) throw first;
      await check();
    } catch (err) {
      if (limited(err)) throw new PublicationError(prefix + quotaPause, check);
      const reason =
        err instanceof DecisionError
          ? err.message
          : "The saved records could not be read back.";
      throw new PublicationError(
        prefix + reason + " Do not repeat the action.",
        check,
      );
    }
  }
}

// An error that carries the check, so the user can run it again later without resubmitting.
class PublicationError extends Error {
  constructor(
    message: string,
    readonly check: () => Promise<void>,
  ) {
    super(message);
  }
}

// Reads the saved records back in one transaction. It confirms they match the saved request.
export async function checkPublication(
  db: Firestore,
  ...expected: Publication
) {
  await runTransaction(db, async (tx) => {
    const club = await tx.get(doc(db, controlPath));
    if (!expected.length && !club.exists()) return;
    const id = expected[0] ?? z.uuid().parse(club.get("lastOperation"));

    // The receipt names the tournament it changed. Club-wide actions have none.
    const saved = await tx.get(doc(db, "operations/" + id));
    const tid: string | undefined = saved.get("tournament") ?? undefined;
    const event = tid ? await tx.get(doc(db, tournamentPath(tid))) : undefined;
    const current = event?.exists() ? (event.data() as State) : undefined;
    const revision = expected[1] ?? saved.get("revision");

    // A removed player's receipts carry the marker instead of a fingerprint. Only an erased member may.
    const marked = saved.get("fingerprint") === erasedFingerprint;
    const owner = marked
      ? await tx.get(doc(db, memberPath(saved.get("uid"))))
      : undefined;

    // The receipt must match this revision and fingerprint.
    requireState(
      saved.get("revision") === revision &&
        typeof saved.get("fingerprint") === "string" &&
        (marked
          ? owner?.get("erased") === true
          : !expected.length || saved.get("fingerprint") === expected[2]) &&
        (tid
          ? current?.revision !== revision || event?.get("lastOperation") === id
          : club.get("revision") !== revision ||
            club.get("lastOperation") === id),
      "The operation receipt does not match.",
    );
    requireState(
      tid
        ? current && current.revision >= revision
        : club.get("revision") >= revision,
      "The tournament revision is behind the receipt.",
    );

    // The audit entry must exist for the same week and revision.
    const audit = await tx.get(
      doc(
        db,
        tid
          ? eventPath(tid) + "/weeks/" + saved.get("week") + "/audit/" + id
          : clubAuditPath(id),
      ),
    );
    requireState(
      audit.get("revision") === revision,
      "The audit entry does not match the receipt.",
    );

    // Warnings must still match the receipt, and the current state must pass the rules.
    await verifyWarnings(tx, db, saved);
    if (saved.get("fund")) await verifyFund(tx, db, id, saved.get("fund"));
    if (saved.get("series"))
      await verifySeries(
        tx,
        db,
        saved.get("series"),
        id,
        saved.get("seriesHash"),
      );
    if (!tid || !current) return;
    verify(current);
    // Read back the version accepted for this particular entry. Older receipts
    // predate the terms field, and removed accounts have anonymised records.
    if (
      !marked &&
      saved.get("action.kind") === "join" &&
      saved.get("action.terms")
    ) {
      const entry = current.entries.find((e) => e.id === id);
      requireState(
        entry?.player === saved.get("uid") &&
          entry?.terms === saved.get("action.terms"),
        "The entry agreement does not match the receipt.",
      );
    }
    // A place change in the receipt must still exist in the private tournament history.
    for (const field of ["callups", "freed"] as const) {
      const rows = saved.get(field) ?? [];
      requireState(
        Array.isArray(rows) &&
          rows.every((row: unknown) =>
            current[field]?.some((entry) => equal(entry, row)),
          ),
        "The place changes do not match the operation receipt.",
      );
    }

    // A finished tournament must also be archived, with the same content.
    if (finished(current.phase) && current.revision === revision) {
      const archive = await tx.get(doc(db, historyPath(tid)));
      requireState(
        equal(archive.data(), event?.data()),
        "The archive and tournament records disagree.",
      );
    }

    // Older retries can legitimately refer to a superseded projection.
    if (current.revision === revision) {
      if (saved.get("ratingHash")) {
        const snapshot = await tx.get(doc(db, ratingsPath));
        const data = ratingReport.parse(snapshot.data());

        // Another running tournament may have saved the table since. Then it must match that later receipt.
        const later =
          data.operation && data.operation !== id
            ? await tx.get(doc(db, "operations/" + data.operation))
            : undefined;
        requireState(
          (later
            ? later.get("at") >= saved.get("at")
            : data.revision === revision && data.week === current.monday) &&
            (await digest(JSON.stringify(data))) ===
              (later ?? saved).get("ratingHash"),
          "The saved ratings do not match the replay.",
        );
      }
      const recipients = z
        .array(z.string())
        .parse(saved.get("statements") ?? []);
      if (recipients.length) {
        const expectedRows = personalRecords(current);
        for (const uid of recipients) {
          const record = await tx.get(doc(db, statementPath(uid)));
          requireState(
            expectedRows.has(uid) &&
              equal(record.data()?.[current.id], {
                revision,
                ...expectedRows.get(uid),
              }),
            "The player statement does not match the ledger.",
          );
        }
      }
    }

    // Once a week is set, the prize pot and the public bracket must also match.
    if (current.monday) {
      if (event?.get("potPublished")) {
        const summary = await tx.get(doc(db, eventPath(tid) + "/views/prizes"));
        requireState(
          equal(summary.data(), { monday: current.monday, pot: current.pot }),
          "The prize pot and tournament records disagree.",
        );
      }
      const published = await tx.get(doc(db, boardPath(tid)));
      requireState(
        equal(published.data(), publicBoard(current)),
        "The bracket and tournament records disagree.",
      );

      if (
        saved.get("action.banner") !== undefined &&
        current.revision === revision
      ) {
        const image = await tx.get(doc(db, eventPath(tid) + "/views/banner"));
        requireState(
          image.get("version") === revision &&
            image.get("image") === saved.get("action.banner") &&
            current.bannerVersion ===
              (image.get("image") ? revision : undefined),
          "Tournament artwork failed verification.",
        );
      }
      // Independently check the published timestamps against the committed schedule.
      const window = await tx.get(doc(db, registrationPath(tid)));
      if (
        saved.get("action.kind") === "edit" &&
        current.revision === revision
      ) {
        const plan = saved.get("action.plan");
        requireState(
          current.name === saved.get("action.name") &&
            (!plan ||
              (current.monday === plan.monday &&
                equal(current.format, plan.format) &&
                (plan.allowOverlap === undefined ||
                  current.allowOverlap === plan.allowOverlap) &&
                current.planRevision === revision &&
                window.get("monday") === current.monday &&
                equal(
                  window.get("slots"),
                  slots(current.format).map((_, i) => "Q" + (i + 1)),
                ))),
          "The edited tournament does not match the approved plan.",
        );
      }
      if (window.exists()) {
        const dates = calendar(current.monday, current.format);
        for (const field of [
          "priorityOpen",
          "priorityClose",
          "publicOpen",
          "close",
        ] as const)
          requireState(
            window.get(field)?.toMillis() === dates[field],
            "The registration dates and tournament records disagree.",
          );
      }
      requireState(
        !window.exists() ||
          window.get("open") === (current.phase === "Registration"),
        "The registration window and tournament records disagree.",
      );
    }

    // A cash receipt for an arrival must match the ledger and the arrival record.
    if (
      saved.get("action.kind") === "attendance" &&
      saved.get("action.cashReceived") &&
      current.monday === saved.get("week")
    ) {
      const pos = saved.get("action.fixture");
      const side = saved.get("action.side") as "a" | "b";
      const seat = current.fixtures[pos].seats[side === "b" ? 1 : 0];
      const name = current.fixtures[pos][side];
      requireState(
        current.payments?.some(
          (p) =>
            p.reference ===
              "CASH-" + current.monday + "-" + pos + "-" + side.toUpperCase() &&
            p.seat === seat &&
            p.player === current.seats[seat] &&
            (current.phase === "Cancelled" ||
            current.fixtures.at(-1)?.outcome === "Vacancy"
              ? p.state !== "Received"
              : p.state === "Received"),
        ) &&
          (current.current >= roundSize(current.format, 0) ||
            current.attendance[name] === true),
        "The cash receipt and arrival do not match.",
      );
    }

    // A prepay receipt must match its advance record and this week's payments.
    if (saved.get("action.kind") === "prepay") {
      const key = await digest(saved.get("action.reference"));
      const advance = await tx.get(doc(db, "advanceReceipts/" + key));
      requireState(
        advance.get("operation") === id &&
          advance.get("amount") === current.format.fee &&
          advance.get("week") === saved.get("week") &&
          (current.monday !== saved.get("week") ||
            current.payments?.some(
              (payment) =>
                payment.reference === saved.get("action.reference") &&
                payment.player === advance.get("player"),
            )),
        "The cash receipt does not match.",
      );
    }
  });
}

// Builds the public bracket from the tournament state. Only safe, public fields are kept.
export function publicBoard(event: State) {
  return board.parse({
    published: true,
    ...(event.bannerVersion ? { bannerVersion: event.bannerVersion } : {}),
    ...(event.planRevision ? { planRevision: event.planRevision } : {}),
    id: event.id || undefined,
    name: event.name || undefined,
    monday: event.monday || undefined,
    phase: event.phase,
    format: event.format,
    pot: event.pot,
    ...(event.series ? { series: event.series } : {}),
    // Early phases show no matches. In confirmation, declined seats show as open places.
    matches: ["Registration", "Draw review", "Cancelled"].includes(event.phase)
      ? []
      : event.phase === "Confirmation" && event.declines?.length
        ? event.fixtures.map((m, i) =>
            i >= roundSize(event.format, 0)
              ? m
              : {
                  ...m,
                  a: event.declines!.includes(event.seats[m.seats[0]])
                    ? "Open place"
                    : m.a,
                  b: event.declines!.includes(event.seats[m.seats[1]])
                    ? "Open place"
                    : m.b,
                },
          )
        : event.fixtures,
  });
}
