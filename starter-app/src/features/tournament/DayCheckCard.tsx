// The player's day-before check, shared by the overview and entry page.
import { useContext, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { snapshot, type Desk } from "../../domain/desk";
import { dayName } from "../../domain/format";
import { publicBoard, session } from "../../app/sessionContext";
import { useRecord } from "../../app/firebase";
import { eventPath } from "../../app/paths";
import { call } from "../../app/api";
import { useEventTime } from "./tournamentTime";
import type { Send } from "./tournamentShared";

// Two large answers stay editable until the server deadline.
export function DayCheckCard({
  d,
  send,
  disabled = false,
}: {
  d: Desk;
  send: Send;
  disabled?: boolean;
}) {
  const now = useEventTime(d);
  const checks = (d.dayChecks ?? []).filter(
    (c) => now >= c.open && now <= c.deadline,
  );
  if (!checks.length) return null;
  return (
    <>
      {checks.map((c) => (
        <Card className="settingPanel" data-tour="day-before" key={c.date}>
          <h2>{c.reserve ? "Can you stand by?" : "Will you be there?"}</h2>
          <p>
            {dayName(c.date)} · {c.date}
          </p>
          <p>Answer by {d.format?.answerBy ?? "20:00"} tonight.</p>
          {c.answer && (
            <p role="status">
              {
                {
                  yes: "You said you'll be there.",
                  no: "You said you can't make it.",
                  standby: "You can stand by.",
                  skip: "Not this time.",
                }[c.answer]
              }{" "}
              You can change your answer until the deadline.
            </p>
          )}
          <div className="grid gap-3">
            <Button
              className="min-h-12 w-full"
              disabled={
                disabled || c.answer === (c.reserve ? "standby" : "yes")
              }
              onClick={() =>
                send({ kind: c.reserve ? "standby" : "attend", date: c.date })
              }
            >
              {c.reserve ? "I can stand by" : "I'll be there"}
            </Button>
            <Button
              className="min-h-12 w-full"
              variant="outline"
              disabled={disabled || c.answer === (c.reserve ? "skip" : "no")}
              onClick={() =>
                send({
                  kind: c.reserve ? "skipStandby" : "cantMakeIt",
                  date: c.date,
                })
              }
            >
              {c.reserve ? "Not this time" : "I can't make it"}
            </Button>
          </div>
        </Card>
      ))}
    </>
  );
}

// The overview subscribes to the player's own projection, never to the private tournament.
export function OverviewDayCheck() {
  const { uid, role } = useContext(session);
  const { tournament, cached } = useContext(publicBoard);
  const record = useRecord(
    role === "player" && uid && tournament
      ? eventPath(tournament) + "/entries/" + uid
      : undefined,
    snapshot,
    { allowMissing: true },
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const d = record?.value?.desk;
  if (!d || !tournament || role !== "player") return null;
  return (
    <>
      <DayCheckCard
        d={d}
        disabled={busy || cached || record?.cached}
        send={(action) => {
          setBusy(true);
          setStatus("");
          void call("act", {
            id: crypto.randomUUID(),
            revision: d.revision,
            week: d.monday,
            tournament,
            action,
          })
            .then((result) =>
              setStatus(
                result.pending
                  ? "Answer submitted. Waiting for verification."
                  : "Answer saved.",
              ),
            )
            .catch((e: Error) => setStatus(e.message))
            .finally(() => setBusy(false));
        }}
      />
      {status && <p role="status">{status}</p>}
    </>
  );
}
