// The request queue. The browser writes a request here, and the server worker answers it.
import {
  doc,
  runTransaction,
  serverTimestamp,
  onSnapshot,
  type Firestore,
  type DocumentSnapshot,
} from "../app/data";
import { z } from "zod";
import { action } from "../domain/desk";
import { eventId, roles } from "../app/demo";
import { memberPath } from "../app/paths";

// The path prefix for all tournament records in the database.
export const base = "events/" + eventId;

// The exact shape of one request. Extra fields are refused, so nothing sneaks in.
export const command = z.strictObject({
  id: z.uuid(),
  revision: z.int().nonnegative(),
  week: z.string(),
  action,
});

// Makes a SHA-256 fingerprint (hex text) of some text. Used to match a request to its saved receipt.
export const digest = async (text: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");

// Saves a person as a member. Setup makes the first organiser. Others must confirm they are adults.
export async function enrol(
  db: Firestore,
  uid: string,
  email: string,
  setup: boolean,
  adult = false,
) {
  // Refuse a player who has not confirmed their age.
  if (!setup && !adult)
    throw Error("Players must confirm they are at least 18.");
  const member = doc(db, memberPath(uid));

  // Save the member in one transaction. Setup and normal sign-up follow different rules.
  await runTransaction(db, async (tx) => {
    const installation = doc(db, "publicCompetitions/installation");
    const config = await tx.get(installation);
    const grant = await tx.get(member);
    if (grant.exists() && !setup) return;
    if (setup) {
      if (config.get("ready") !== false || grant.exists())
        throw Error("Setup is already complete.");

      tx.delete(doc(db, "internal/setup"));
      tx.update(installation, { ready: true });
    } else if (!config.get("ready"))
      throw Error("The organiser must complete setup first.");
    tx.set(
      member,
      setup
        ? { email, role: "organiser" }
        : { email, role: "player", adultConfirmed: true },
    );
  }).catch((e) => {
    if (setup && e.code === "permission-denied")
      throw Error("Use the verified account nominated for this installation.");
    throw e;
  });

  // Read the member back from the server to confirm the save worked.
  if (!(await runTransaction(db, (tx) => tx.get(member))).exists())
    throw Error("Check your account and try again.");
}

// The error shown when the worker rejects a request. The message explains why.
export class RejectedRequest extends Error {}

// Puts one request in the queue for the worker. Then it waits for the worker's answer.
export async function submit(db: Firestore, uid: string, payload: unknown) {
  // Check the request shape first. Bad input stops here, before anything is written.
  const cmd = command.parse(payload);
  const ref = doc(db, "requests/" + uid);

  // Write the request in one transaction. The same id with the same content is accepted again.
  await runTransaction(db, async (tx) => {
    const member = await tx.get(doc(db, memberPath(uid)));
    const existing = await tx.get(ref);
    const role = z.enum(roles).parse(member.get("role"));
    if (existing.get("id") === cmd.id) {
      if (
        JSON.stringify(
          command.parse({
            id: existing.get("id"),
            action: existing.get("action"),
            week: existing.get("week"),
            revision: existing.get("revision"),
          }),
        ) !== JSON.stringify(cmd)
      )
        throw Error("This request number is in use.");
      return;
    }
    if (existing.get("pendingAt"))
      throw Error("Your last request is still awaiting verification.");
    tx.set(ref, {
      ...cmd,
      role,
      uid,
      at: serverTimestamp(),
      pendingAt: serverTimestamp(),
    });
  });
  // Wait for the worker to answer. Resolve with the new revision, or reject with the reason.
  return new Promise<{ revision?: number; pending?: true }>(
    (resolve, reject) => {
      let superseded = false;

      // Check one snapshot. Return true when it holds this request's final answer.
      function settle(snap: DocumentSnapshot) {
        superseded = snap.get("id") !== cmd.id;
        if (superseded || snap.get("pendingAt")) return false;
        if (snap.get("error")) reject(new RejectedRequest(snap.get("error")));
        else if (Number.isSafeInteger(snap.get("result")))
          resolve({ revision: snap.get("result") });
        else return false;
        return true;
      }

      // Ends the wait without a final answer. It reports pending, or an error if another request has replaced this one.
      function pending() {
        if (superseded)
          return reject(
            Error(
              "Another request is showing. Check your latest decision before retrying.",
            ),
          );
        resolve({ pending: true });
      }

      // If no answer arrives in six seconds, stop listening and check once.
      const timer = setTimeout(() => {
        stop();
        // A lost listener acknowledgement does not mean a lost decision.
        // Make one independent read. Never resubmit or wait indefinitely.
        const limit = setTimeout(pending, 1500);
        void runTransaction(db, (tx) => tx.get(ref), { maxAttempts: 1 }).then(
          (snap) => {
            clearTimeout(limit);
            if (!settle(snap)) pending();
          },
          () => {
            clearTimeout(limit);
            pending();
          },
        );
      }, 6000);

      // A listener already open on another screen may first deliver the
      // previous request. Only settle on this command's server snapshot.
      const stop = onSnapshot(
        ref,
        { includeMetadataChanges: true },
        (snap) => {
          if (snap.metadata.hasPendingWrites || snap.metadata.fromCache) return;
          if (settle(snap)) {
            clearTimeout(timer);
            stop();
          }
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    },
  );
}
