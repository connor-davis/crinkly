// The Alerts page and the bell: a member's inbox, and the button that turns on push on this device.
import { useContext, useEffect, useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { z } from "zod";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Disclosure } from "../../components/Disclosure";
import { db } from "../../app/firebase";
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from "../../app/data";
import { inboxPath, subscriptionPath } from "../../app/paths";
import { session } from "../../app/sessionContext";
import { keyBytes, mergeDevices } from "../../domain/push";

// The public push key, set when the app is built. Without it the button explains that alerts are not ready.
const publicKey = import.meta.env.VITE_PUSH_PUBLIC_KEY as string | undefined;

// One saved message.
const message = z.object({
  title: z.string(),
  body: z.string(),
  link: z.string(),
  read: z.boolean(),
});
type Message = z.infer<typeof message> & { id: string };

// The member's newest messages, live. Undefined until the first answer.
function useInbox(uid: string | undefined) {
  const [list, setList] = useState<Message[]>();
  useEffect(() => {
    setList(undefined);
    if (!uid) return;
    return onSnapshot(
      query(collection(db, inboxPath(uid)), orderBy("at", "desc"), limit(100)),
      (snap) =>
        setList(
          snap.docs.flatMap((d) => {
            const row = message.safeParse(d.data());
            return row.success ? [{ id: d.id, ...row.data }] : [];
          }),
        ),
      () => setList([]),
    );
  }, [uid]);
  return list;
}

// The bell in the header, with the number of unread messages.
export function AlertsBell({ uid }: { uid: string }) {
  const unread = useInbox(uid)?.filter((m) => !m.read).length ?? 0;
  return (
    <Link
      to="/alerts"
      className="alertBell"
      aria-label={unread ? "Alerts, " + unread + " unread" : "Alerts"}
    >
      <Bell size={20} />
      {unread > 0 && (
        <span className="alertCount">{unread > 99 ? "99+" : unread}</span>
      )}
    </Link>
  );
}

// Asks the browser for permission, subscribes this device and saves it. Returns what to tell the person.
async function allow(uid: string) {
  if (!publicKey) return "Notifications are not set up yet.";
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  )
    return "This browser cannot show notifications. On iPhone, add the app to your Home Screen first (iOS 16.4 or later), then open it from there.";
  if ((await Notification.requestPermission()) !== "granted")
    return "Notifications are blocked. Turn them on for this site in your browser or phone settings, then try again.";
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration)
    return "The app is still starting. Reload the page and try again.";
  const sub =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const { endpoint, keys } = sub.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth)
    return "This device did not give a usable address. Try again.";
  const ref = doc(db, subscriptionPath(uid));
  const saved = (await getDoc(ref)).get("endpoints") ?? [];
  await setDoc(ref, {
    endpoints: mergeDevices(saved, {
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      createdAt: Timestamp.now(),
    }),
  });
  return "Notifications are on for this device.";
}

// The inbox list and the button that turns on notifications.
export function AlertsPage() {
  const { uid } = useContext(session);
  const list = useInbox(uid);
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  // Marks a message read, then opens its link inside the app.
  const open = (m: Message) => {
    if (!m.read)
      void updateDoc(doc(db, inboxPath(uid!) + "/" + m.id), {
        read: true,
      }).catch(() => {});
    router.history.push(m.link);
  };
  return (
    <div className="settings workspace">
      <h1>Alerts</h1>
      <p>Messages about your matches and your entry.</p>
      <Card className="settingPanel settingsSection">
        <h2>Notifications</h2>
        <p>
          Alerts always appear here. Allow notifications to also get them on
          this device when the app is closed.
        </p>
        <div className="grid gap-3 px-5 pb-5">
          <Button
            className="min-h-12 w-full"
            disabled={busy || !uid}
            onClick={async () => {
              setBusy(true);
              try {
                setNote(await allow(uid!));
              } catch {
                setNote("Could not turn on notifications. Try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            Allow notifications
          </Button>
          {note && <p role="status">{note}</p>}
          <Disclosure title="Not working?">
            <p>
              On iPhone or iPad, first add Crinkly to your Home Screen (Share,
              then Add to Home Screen) and open it from there. This needs iOS
              16.4 or later.
            </p>
            <p>
              If you blocked notifications, turn them back on in your browser's
              site settings. On iPhone: Settings, Notifications, Crinkly.
            </p>
          </Disclosure>
        </div>
      </Card>
      <Card className="settingPanel settingsSection">
        <h2>Messages</h2>
        {!list ? (
          <p role="status">Loading…</p>
        ) : !list.length ? (
          <p>No messages yet.</p>
        ) : (
          list.map((m) => (
            <button
              type="button"
              className="settingRow w-full text-left"
              data-unread={m.read ? undefined : "true"}
              key={m.id}
              onClick={() => open(m)}
            >
              <span>
                {m.title}
                <small>{m.body}</small>
              </span>
            </button>
          ))
        )}
      </Card>
    </div>
  );
}
