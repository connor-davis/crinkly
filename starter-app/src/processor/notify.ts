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
import { answerWindow, playDates } from "../domain/dayCheck";
import type { Series } from "../domain/series";
import { notices, seriesNotices, type Notice } from "../domain/notices";
import { finishedPhases } from "../domain/tournaments";
import { digest } from "./requests";

// One saved device, as the browser gave it.
export type Device = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

// Sends one push message to one device. It throws an error with a `statusCode` when the push service refuses.
export type Push = { send: (device: Device, payload: string) => Promise<void> };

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

// Sends one message to every saved device of the member, and forgets the devices that are gone.
export async function pushTo(
  db: Firestore,
  push: Push,
  uid: string,
  payload: string,
) {
  const ref = doc(db, subscriptionPath(uid));
  const saved = (await getDocFromServer(ref)).get("endpoints") as
    Device[] | undefined;
  const dead: string[] = [];
  for (const device of saved ?? []) {
    try {
      await push.send(device, payload);
    } catch (error) {
      if (gone(error)) dead.push(device.endpoint);
      else
        console.error(
          "Push not sent, status",
          (error as { statusCode?: number } | null)?.statusCode ?? "none",
        );
    }
  }
  if (!dead.length) return;
  const left = (saved ?? []).filter((d) => !dead.includes(d.endpoint));
  if (left.length) await updateDoc(ref, { endpoints: left });
  else await deleteDoc(ref);
}

// Saves one message in the inbox and then pushes it. A message already saved is never sent again.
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
    await pushTo(
      db,
      push,
      n.uid,
      JSON.stringify({ title: n.title, body: n.body, link: n.link }),
    ).catch(() => console.error("Push failed"));
}

// Delivers every message that is due for these tournaments. `sent` remembers what this run already did.
export async function deliverDue(
  db: Firestore,
  push: Push | undefined,
  states: State[],
  now: number,
  sent = new Set<string>(),
) {
  for (const state of states)
    for (const n of notices(state, now)) {
      // Practice players have no account to tell.
      if (/^sample-\d+$/.test(n.uid)) continue;
      try {
        await deliverOne(db, push, n, sent);
      } catch {
        console.error(
          "Message not saved. It is tried again at the next change.",
        );
      }
    }
}

// The next moment a message can become due: noon the day before, or just after the answer deadline.
export function nextNotice(states: State[], now: number) {
  return states
    .flatMap((s) =>
      playDates(s).flatMap((date) => {
        const { open, deadline } = answerWindow(s, date);
        return [open, deadline + 1];
      }),
    )
    .filter((at) => at > now)
    .sort((a, b) => a - b)[0];
}

// Watches the tournaments that have not finished and delivers what is due on every change and at the
// next due time. The snapshot only wakes it. No timer rereads a tournament.
export function watchNotices(db: Firestore, push?: Push) {
  let events: State[] = [];
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const sent = new Set<string>();

  // Runs are queued, so two never overlap.
  let running: Promise<unknown> = Promise.resolve();
  const run = () => {
    running = running
      .then(() => deliverDue(db, push, events, Date.now(), sent))
      .catch(() => console.error("Messages not delivered"));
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
  const stopSeries = onSnapshot(
    query(collection(db, "series"), where("phase", "==", "Settled")),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      const due = snap.docs.flatMap((d) => seriesNotices(d.data() as Series));
      running = running.then(async () => {
        for (const n of due) {
          if (/^sample-\d+$/.test(n.uid)) continue;
          await deliverOne(db, push, n, sent).catch(() =>
            console.error("Series message not saved"),
          );
        }
      });
    },
    () => console.error("Series messages stopped listening"),
  );
  return () => {
    stopSeries();
    stopped = true;
    clearTimeout(timer);
    stop();
  };
}
