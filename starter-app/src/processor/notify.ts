// Delivers the private messages that are due: the inbox first, then web push.
// A failure here is logged and skipped. It never stops the worker or a tournament operation.
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from "../app/data";
import { inboxPath, memberPath, subscriptionPath } from "../app/paths";
import type { State } from "../domain/competition";
import { playDates } from "../domain/dayCheck";
import type { Series } from "../domain/series";
import {
  checkTimes,
  notices,
  seriesNotices,
  type Notice,
} from "../domain/notices";
import { finishedPhases } from "../domain/tournaments";
import { digest } from "./requests";

// One saved device, as the browser gave it.
export type Device = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

// Sends one push message to one device. It throws an error with a `statusCode` when the push service refuses.
export type Push = {
  send: (device: Device, payload: string, expiresAt?: number) => Promise<void>;
};

// How many messages one inbox keeps. The rules also stop a list from asking for more.
export const inboxSize = 100;

// A message is saved once under an id made from what it is, to whom, and for which day.
export const messageId = (
  n: Pick<Notice, "purpose" | "tournament" | "uid" | "date">,
) => digest(JSON.stringify([n.purpose, n.tournament, n.uid, n.date]));

// True when the push service says the device is gone for good (404 or 410).
export const gone = (error: unknown) =>
  [404, 410].includes(
    (error as { statusCode?: number } | null)?.statusCode ?? 0,
  );

// Deletes everything but the newest messages in one inbox.
export async function trim(db: Firestore, uid: string, keep = inboxSize) {
  const newest = await getDocsFromServer(
    query(
      collection(db, inboxPath(uid)),
      orderBy("at", "desc"),
      limit(keep + 100),
    ),
  );
  const old = newest.docs.slice(keep);
  if (!old.length) return 0;
  const batch = writeBatch(db);
  for (const d of old) batch.delete(d.ref);
  await batch.commit();
  return old.length;
}

// How long one phone may take, and how often a failed push is tried again.
const pushTimeout = 15_000;
const retryEvery = 60_000;
const retryLimit = 5;

// A push that failed to be sent, kept in memory to try again while it is still useful.
export type Later = {
  uid: string;
  payload: string;
  expiresAt: number;
  endpoints: string[];
  tries: number;
};

// A refusal that will not change. Anything else (no reply, 429, 5xx, a timeout) is passing.
const lasting = (error: unknown) => {
  const status = (error as { statusCode?: number } | null)?.statusCode ?? 0;
  return gone(error) || (status >= 400 && status < 500 && status !== 429);
};

// Sends one message to the saved devices of the member, and forgets the devices that are gone.
// Phones are tried side by side, and each is given a limited time. Returns the devices to try again.
export async function pushTo(
  db: Firestore,
  push: Push,
  uid: string,
  payload: string,
  expiresAt?: number,
  only?: string[],
) {
  const ref = doc(db, subscriptionPath(uid));
  const saved = (await getDocFromServer(ref)).get("endpoints") as
    Device[] | undefined;
  const dead: string[] = [];
  const again: string[] = [];
  await Promise.all(
    (saved ?? [])
      .filter((d) => !only || only.includes(d.endpoint))
      .map(async (device) => {
        try {
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            push.send(device, payload, expiresAt),
            new Promise<never>((_, no) => {
              timer = setTimeout(() => no(Error("timeout")), pushTimeout);
            }),
          ]).finally(() => clearTimeout(timer));
        } catch (error) {
          if (gone(error)) dead.push(device.endpoint);
          else {
            if (!lasting(error)) again.push(device.endpoint);
            console.error(
              "Push not sent, status",
              (error as { statusCode?: number } | null)?.statusCode ?? "none",
            );
          }
        }
      }),
  );
  if (dead.length) {
    // Read again so a phone saved during the send is not lost.
    const now = (await getDocFromServer(ref)).get("endpoints") as
      Device[] | undefined;
    const left = (now ?? []).filter((d) => !dead.includes(d.endpoint));
    if (left.length) await updateDoc(ref, { endpoints: left });
    else await deleteDoc(ref);
  }
  return again;
}

// Saves one message in the inbox. A message already saved is never saved again.
// Returns the push to send, once every inbox row of this run has been saved.
async function deliverOne(
  db: Firestore,
  push: Push | undefined,
  n: Notice,
  sent: Set<string>,
) {
  const id = await messageId(n);
  const key = n.uid + "/" + id;
  if (sent.has(key)) return;
  const member = await getDocFromServer(doc(db, memberPath(n.uid)));
  if (member.get("erasing") || member.get("erased")) {
    sent.add(key);
    return;
  }
  const ref = doc(db, inboxPath(n.uid) + "/" + id);
  if ((await getDocFromServer(ref)).exists()) {
    sent.add(key);
    return;
  }
  await setDoc(ref, {
    title: n.title,
    body: n.body,
    link: n.link,
    at: serverTimestamp(),
    read: false,
  });
  sent.add(key);
  await trim(db, n.uid).catch(() => console.error("Inbox trim failed"));
  if (push)
    return {
      uid: n.uid,
      payload: JSON.stringify({ title: n.title, body: n.body, link: n.link }),
      expiresAt: n.expiresAt ?? Date.now() + 86_400_000,
    };
}

// Sends the saved pushes. A phone that failed for a passing reason is kept to try again.
async function sendAll(
  db: Firestore,
  push: Push | undefined,
  queued: NonNullable<Awaited<ReturnType<typeof deliverOne>>>[],
  later: Later[],
) {
  await Promise.all(
    queued.map((q) =>
      pushTo(db, push!, q.uid, q.payload, q.expiresAt)
        .then((endpoints) => {
          if (endpoints.length) later.push({ ...q, endpoints, tries: 1 });
        })
        .catch(() => console.error("Push failed")),
    ),
  );
}

// Tries the failed pushes again while the message is still useful. Gives up after a few tries.
export async function retryLater(
  db: Firestore,
  push: Push | undefined,
  later: Later[],
  now: number,
) {
  const due = later.splice(0).filter((l) => l.expiresAt > now);
  if (!push) return;
  await Promise.all(
    due.map((l) =>
      pushTo(db, push, l.uid, l.payload, l.expiresAt, l.endpoints)
        .then((endpoints) => {
          if (endpoints.length && l.tries < retryLimit)
            later.push({ ...l, endpoints, tries: l.tries + 1 });
        })
        .catch(() => console.error("Push failed")),
    ),
  );
}

// One damaged tournament must not stop the messages of the others.
const safeNotices = (state: State, now: number) => {
  try {
    return notices(state, now);
  } catch {
    console.error("Messages for one tournament could not be worked out");
    return [];
  }
};

// Delivers every message that is due for these tournaments. `sent` remembers what this run already did.
export async function deliverDue(
  db: Firestore,
  push: Push | undefined,
  states: State[],
  now: number,
  sent = new Set<string>(),
  later: Later[] = [],
) {
  const queued: NonNullable<Awaited<ReturnType<typeof deliverOne>>>[] = [];
  for (const state of states)
    for (const n of safeNotices(state, now)) {
      // Practice players have no account to tell.
      if (/^sample-\d+$/.test(n.uid)) continue;
      try {
        const q = await deliverOne(db, push, n, sent);
        if (q) queued.push(q);
      } catch {
        console.error(
          "Message not saved. It is tried again at the next change.",
        );
      }
    }
  // Every inbox row is saved before the first push, so a slow phone never delays an inbox.
  await sendAll(db, push, queued, later);
}

// Wake for the invitation, optional reminder and deadline even without a new snapshot.
export function nextNotice(states: State[], now: number) {
  return states
    .flatMap((s) =>
      playDates(s).flatMap((date) => {
        const { open, deadline, reminder } = checkTimes(s, date);
        return reminder === undefined
          ? [open, deadline + 1]
          : [open, reminder, deadline + 1];
      }),
    )
    .filter((at) => at > now)
    .sort((a, b) => a - b)[0];
}

// Watches the tournaments that have not finished and delivers what is due on every change and at the
// next due time. The snapshot only wakes it. No timer rereads a tournament.
export function watchNotices(db: Firestore, push?: Push) {
  let events: State[] = [];
  // Events cancelled in the last week, so their players are told and refunds are shown.
  let cancelled: State[] = [];
  let timer: ReturnType<typeof setTimeout>;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const sent = new Set<string>();
  const later: Later[] = [];

  // Runs are queued, so two never overlap.
  let running: Promise<unknown> = Promise.resolve();
  const run = () => {
    running = running
      .then(() =>
        deliverDue(
          db,
          push,
          [...events, ...cancelled],
          Date.now(),
          sent,
          later,
        ),
      )
      .then(arm)
      .catch(() => console.error("Messages not delivered"));
  };
  // Failed pushes are tried again each minute, until each is no longer useful.
  const arm = () => {
    if (stopped || retryTimer || !later.length) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      running = running
        .then(() => retryLater(db, push, later, Date.now()))
        .then(arm)
        .catch(() => console.error("Messages not delivered"));
    }, retryEvery);
  };
  const schedule = () => {
    clearTimeout(timer);
    const at = nextNotice(events, Date.now());
    if (!at || stopped) return;
    timer = setTimeout(
      () => {
        run();
        schedule();
      },
      Math.min(2_000_000_000, at - Date.now()),
    );
  };
  const stop = onSnapshot(
    query(
      collection(db, "tournaments"),
      where("phase", "not-in", finishedPhases),
    ),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      events = snap.docs.map((d) => d.data() as State);
      run();
      schedule();
    },
    () => console.error("Messages stopped listening"),
  );
  // Only an event cancelled in the last week is messaged, so an old one stays quiet after a restart.
  const stopCancelled = onSnapshot(
    query(
      collection(db, "tournaments"),
      where("cancelledAt", ">=", Date.now() - 7 * 86_400_000),
    ),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      cancelled = snap.docs.map((d) => d.data() as State);
      if (cancelled.length) run();
    },
    () => console.error("Cancelled messages stopped listening"),
  );
  const stopSeries = onSnapshot(
    query(collection(db, "series"), where("phase", "==", "Settled")),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      const due = snap.docs.flatMap((d) => seriesNotices(d.data() as Series));
      running = running.then(async () => {
        const queued: NonNullable<Awaited<ReturnType<typeof deliverOne>>>[] =
          [];
        for (const n of due) {
          if (/^sample-\d+$/.test(n.uid)) continue;
          const q = await deliverOne(db, push, n, sent).catch(() =>
            console.error("Series message not saved"),
          );
          if (q) queued.push(q);
        }
        await sendAll(db, push, queued, later);
        arm();
      });
    },
    () => console.error("Series messages stopped listening"),
  );
  return () => {
    stopSeries();
    stopCancelled();
    stopped = true;
    clearTimeout(timer);
    clearTimeout(retryTimer);
    stop();
  };
}
