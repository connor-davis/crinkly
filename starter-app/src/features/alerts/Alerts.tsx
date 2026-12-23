import { ClubEmpty } from "../../components/ClubEmpty";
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
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from "../../app/data";
import { inboxPath } from "../../app/paths";
import { session } from "../../app/sessionContext";
import { allow } from "./subscribe";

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
      <div className="settingsStack">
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
                If you blocked notifications, turn them back on in your
                browser's site settings. On iPhone: Settings, Notifications,
                Crinkly.
              </p>
            </Disclosure>
          </div>
        </Card>
        <Card className="settingPanel settingsSection">
          <h2>Messages</h2>
          {!list ? (
            <p role="status">Loading…</p>
          ) : !list.length ? (
            <ClubEmpty state="mail" />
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
    </div>
  );
}
