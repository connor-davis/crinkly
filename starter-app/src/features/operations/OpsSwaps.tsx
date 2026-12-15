// Swap timing, swap request rows and the player's swap screen.

import { useEffect, useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import { Choice } from "../../components/Choice";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { qualifiers } from "../../app/demo";
import { timed } from "../../app/firebase";
import { calendar } from "../../domain/calendar";
import type { Desk } from "../../domain/desk";
import { Panel, type Props, type Send } from "./OpsShared";

// Works out whether swaps are closed or in emergency mode, using the deadlines for this competition.
// Re-checks at each deadline or group start, and when the tab becomes visible again.
export function useSwapWindow(d: Desk) {
  const [now, setNow] = useState(Date.now);
  const dates = d.monday ? calendar(d.monday) : null;

  useEffect(() => {
    if (!timed || !d.monday) return;
    const c = calendar(d.monday);
    const times = [
      c.swapDeadline + 1,
      ...c.qualifiers.map((q) => q.groupStart),
    ];
    let next: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(next);
      const at = Date.now();
      setNow(at);
      const boundary = times.find((t) => t > at);
      if (boundary)
        next = setTimeout(refresh, Math.min(2_000_000_000, boundary - at));
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(next);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [d.monday, timed]);

  return {
    emergency:
      timed && dates ? now > dates.swapDeadline : d.phase === "Playing",
    closed: (seat?: number) =>
      !!(
        timed &&
        dates &&
        seat !== undefined &&
        now >= dates.qualifiers[Math.floor(seat / 2)].groupStart
      ),
  };
}

// Turns a seat number into its qualifier day and time text.
function slotTime(seat: number) {
  const q = qualifiers[Math.floor(seat / 2)];
  return q.day + " " + q.time;
}

// One swap request. Organisers approve or reject pending requests; players agree, decline or withdraw.
export function SwapItem({
  record: r,
  send,
  admin,
  timing,
}: {
  timing: ReturnType<typeof useSwapWindow>;
  record: NonNullable<Desk["swaps"]>[number];
  send: Send;
  admin: boolean;
}) {
  const [reason, set] = useState("");

  const pending = r.state === "Offered" || r.state === "For approval";
  const blocked =
    timing.closed(r.left) || timing.closed(r.right)
      ? "A qualifying group has started. Keep the original places."
      : timing.emergency && !r.reason
        ? "The ordinary deadline has passed. Close this request before submitting an emergency exchange."
        : "";

  return (
    <div className="recordLine">
      <strong>
        {r.from} <ArrowRightLeft size={15} /> {r.to}
      </strong>
      {r.left !== undefined && r.right !== undefined && (
        <p>
          {slotTime(r.left)} ↔ {slotTime(r.right)} · SAST
        </p>
      )}
      {pending && blocked && <p role="status">{blocked}</p>}
      <p>
        {r.state}
        {r.reason ? " · " + r.reason : ""}
      </p>
      {r.decision && <small>{r.decision}</small>}
      {pending &&
        (admin ? (
          <>
            <Label>
              Decision reason
              <Input
                value={reason}
                maxLength={240}
                onChange={(e) => set(e.target.value)}
              />
            </Label>
            <div className="flex flex-wrap gap-2">
              {[true, false].map((approve) => (
                <Button
                  variant={approve ? "default" : "outline"}
                  key={String(approve)}
                  disabled={
                    reason.trim().length < 3 ||
                    (approve && (r.state !== "For approval" || !!blocked))
                  }
                  onClick={() =>
                    send({
                      kind: "reviewSwap",
                      proposal: r.proposal,
                      approve,
                      reason,
                    })
                  }
                >
                  {approve ? "Approve swap" : "Reject swap"}
                </Button>
              ))}
            </div>
          </>
        ) : (
          <>
            {!blocked && r.incoming && r.state === "Offered" && (
              <Button
                onClick={() =>
                  send({ kind: "respond", proposal: r.proposal, accept: true })
                }
              >
                I agree to exchange places
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() =>
                send({ kind: "respond", proposal: r.proposal, accept: false })
              }
            >
              {r.incoming ? "Decline exchange" : "Withdraw request"}
            </Button>
          </>
        ))}
    </div>
  );
}

// The player's swap screen: choose a compatible exchange, give a reason if needed, and see their requests.
export function Swaps({ d, send }: Props) {
  const [seat, set] = useState(""),
    [reason, explain] = useState("");
  const timing = useSwapWindow(d);

  const ownSeat = d.seat ? (Number(d.seat.slice(1)) - 1) * 2 : undefined;
  const choices = (d.choices ?? []).filter(
    (e) => !timing.closed(ownSeat) && !timing.closed(e.seat),
  );
  const pairKey = (e: (typeof choices)[number]) =>
    JSON.stringify([d.monday, d.seat, e.seat, e.label]);
  const available = choices.find((e) => pairKey(e) === seat);

  useEffect(() => {
    if (seat && !available) {
      set("");
      explain("");
    }
  }, [seat, available]);

  const pending = d.swaps?.some(
    (s) => s.state === "Offered" || s.state === "For approval",
  );

  return (
    <>
      <Panel title="Exchange qualifier times">
        <p>
          Both players must agree to the exact exchange. An organiser checks
          availability and approves it. Keep your original time until approval.
        </p>
        {d.seat && ownSeat !== undefined && (
          <strong>
            Current place · {d.seat} · {slotTime(ownSeat)}
          </strong>
        )}
        {pending ? (
          <p>A request is awaiting a decision.</p>
        ) : !choices.length ? (
          <p>
            {d.accepted
              ? "No compatible exchanges are available."
              : "Confirm your qualifier before requesting a swap."}
          </p>
        ) : (
          <>
            <Label>
              Exchange with
              <Choice
                label="Exchange with"
                value={available ? seat : ""}
                onChange={set}
                options={[
                  { value: "", label: "Select a compatible player" },
                  ...choices.map((e) => ({
                    value: pairKey(e),
                    label: e.label,
                  })),
                ]}
              />
            </Label>
            <Label>
              Emergency reason {timing.emergency ? "(required)" : "(optional)"}
              <Input
                value={reason}
                maxLength={240}
                onChange={(e) => explain(e.target.value)}
              />
            </Label>
            <small>
              Required after Sunday 18:00. No swaps after either group starts.
            </small>
            <Button
              disabled={
                !available ||
                ((timing.emergency || !!reason.trim()) &&
                  reason.trim().length < 3)
              }
              onClick={() =>
                available &&
                send({
                  kind: "swap",
                  seat: available.seat,
                  ...(reason.trim() ? { reason } : {}),
                })
              }
            >
              Agree and request swap
            </Button>
          </>
        )}
      </Panel>
      <Panel title="Your requests">
        {d.swaps?.length ? (
          d.swaps.map((r) => (
            <SwapItem
              key={r.proposal}
              timing={timing}
              record={r}
              send={send}
              admin={false}
            />
          ))
        ) : (
          <p>Incoming and outgoing offers appear here.</p>
        )}
      </Panel>
    </>
  );
}
