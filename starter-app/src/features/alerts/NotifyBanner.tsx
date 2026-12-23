// A small banner that offers to turn on match reminders. One tap, and it can be dismissed for a week.
import { useState } from "react";
import { Button } from "../../components/ui/button";
import {
  allow,
  canAsk,
  dismissReminder,
  installedApp,
  onApple,
  recentlyDismissed,
} from "./subscribe";

// The banner for a signed-in person. It hides once permission is granted or blocked.
export function NotifyBanner({ uid }: { uid: string }) {
  const [hidden, setHidden] = useState(recentlyDismissed);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  // An iPhone browser tab cannot ask. It must be added to the Home Screen first.
  const help = onApple() && !installedApp();
  if (hidden) return null;
  if (!help && !canAsk()) return note ? <p role="status">{note}</p> : null;

  return (
    <div className="notice notifyBanner" role="region" aria-label="Reminders">
      <p>Get match reminders on this phone</p>
      <div className="notifyActions">
        {help ? (
          <p>
            Tap Share, then Add to Home Screen. Open Crinkly from there and
            allow notifications in Alerts.
          </p>
        ) : (
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                setNote(await allow(uid));
              } catch {
                setNote("Could not turn on notifications. Try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            Turn on
          </Button>
        )}
        <Button
          variant="ghost"
          aria-label="Dismiss reminders banner"
          onClick={() => {
            dismissReminder();
            setHidden(true);
          }}
        >
          Dismiss
        </Button>
      </div>
      {note && <p role="status">{note}</p>}
    </div>
  );
}
