// The "Remove my details" panel on the account page: what goes, what stays, and the two-step request.
import { useRef, useState } from "react";
import { Card } from "../../components/ui/card";
import { Button } from "../../components/ui/button";
import { call } from "../../app/api";
import { RejectedRequest } from "../../processor/requests";
import type { Profile } from "./Account";

// The panel for a signed-in player. It shows the request, its progress, or the confirm step.
export function RemoveDetails({ profile }: { profile: Profile }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  // The last request id, so pressing a button again after a dropped connection does not send a second request.
  const pending = useRef<{ kind: string; id: string }>(undefined);

  // Sends the request to remove details, or to cancel it, and says what happened.
  async function send(kind: "forgetRequest" | "forgetCancel") {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      if (pending.current?.kind !== kind)
        pending.current = { kind, id: crypto.randomUUID() };
      const result = await call("act", {
        id: pending.current.id,
        revision: 0,
        week: "",
        action: { kind },
      });
      pending.current = undefined;
      setConfirming(false);
      setStatus(
        result.pending
          ? "Sent. This page updates once it has been handled."
          : kind === "forgetRequest"
            ? "Request sent. An organiser will confirm it."
            : "Request cancelled. Your details stay as they are.",
      );
    } catch (e) {
      if (e instanceof RejectedRequest) pending.current = undefined;
      setStatus(
        e instanceof Error ? e.message : "Could not send. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="settingPanel" aria-labelledby="removeDetailsTitle">
      <h2 id="removeDetailsTitle">Remove my details</h2>
      <p>
        <strong>What is removed:</strong> your name, email address, photo and
        phone number.
      </p>
      <p>
        <strong>What stays:</strong> your match results and stats, kept under an
        anonymous ID. Everyone else sees them as “Former player”.
      </p>
      <p>
        An organiser has to confirm it. They can only do that once you are not
        in a running tournament and have no money or entry credit outstanding.
        Once it is done it can’t be undone.
      </p>
      {profile.erasing ? (
        <p role="status">
          Your details are being removed. This can’t be stopped now.
        </p>
      ) : profile.erasureRequested ? (
        <>
          <p role="status">
            Removal requested. Waiting for an organiser to confirm it.
          </p>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => send("forgetCancel")}
          >
            Cancel my request
          </Button>
        </>
      ) : confirming ? (
        <>
          <p role="alert">
            Are you sure? After an organiser confirms, your details are gone for
            good and you will be signed out of this account.
          </p>
          <Button disabled={busy} onClick={() => send("forgetRequest")}>
            Yes, ask to remove my details
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => setConfirming(false)}
          >
            Keep my details
          </Button>
        </>
      ) : (
        <Button variant="outline" onClick={() => setConfirming(true)}>
          Remove my details
        </Button>
      )}
      {status && <p role="status">{status}</p>}
    </Card>
  );
}
