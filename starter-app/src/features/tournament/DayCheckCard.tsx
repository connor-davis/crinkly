// The player's day-before check, shared by the overview and entry page.
import { useContext, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { snapshot, type Desk } from "../../domain/desk";
import { dayName } from "../../domain/format";
import { arrivalWindow, calendar } from "../../domain/calendar";
import { deadline } from "../matches/matchTime";
import { formatOf } from "../operations/OpsShared";
import { publicBoard, session } from "../../app/sessionContext";
import { useRecord } from "../../app/firebase";
import { eventPath } from "../../app/paths";
import { call } from "../../app/api";
import { useEventTime } from "./tournamentTime";
import { plainError, type Send } from "./tournamentShared";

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
  const { matches } = useContext(publicBoard);
  const checks = (d.dayChecks ?? []).filter(
    (c) => now >= c.open && now <= c.deadline,
  );
  if (!checks.length) return null;

  // Once frames are recorded the player can no longer pull out here.
  // A player's own record holds no matches, so look on the public board.
  const started = matches?.some(
    (f) =>
      (f.a === d.entry || f.b === d.entry) &&
      f.status !== "Approved" &&
      f.x + f.y > 0,
  );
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
              disabled={
                disabled ||
                (started && !c.reserve) ||
                c.answer === (c.reserve ? "skip" : "no")
              }
              onClick={() =>
                send({
                  kind: c.reserve ? "skipStandby" : "cantMakeIt",
                  date: c.date,
                })
              }
            >
              {c.reserve ? "Not this time" : "I can't make it"}
            </Button>
            {started && !c.reserve && (
              <p>
                Your match has already started. Ask the organiser if you can't
                make it.
              </p>
            )}
          </div>
        </Card>
      ))}
    </>
  );
}

// The player's next match with its check-in time.
function YourMatch({ d }: { d: Desk }) {
  const { matches } = useContext(publicBoard);
  const at = (matches ?? []).findIndex(
    (f) =>
      (f.a === d.entry || f.b === d.entry) &&
      f.status === "Scheduled" &&
      f.outcome !== "Bye",
  );
  if (!d.entry || !matches || at < 0) return null;
  const f = matches[at];
  const cutoff = arrivalWindow(calendar(d.monday, formatOf(d)), at, f).cutoff;
  return (
    <Card className="settingPanel">
      <h2>Your next match</h2>
      <p>
        {f.a} v {f.b}
      </p>
      <p>
        {f.id} · {f.day} {f.time} · Check in by {deadline(cutoff)} SAST
      </p>
      <Link
        className="textLink"
        to="/matches/$matchId"
        params={{ matchId: f.id }}
      >
        Match details
      </Link>
    </Card>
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
            .catch((e) => setStatus(plainError(e)))
            .finally(() => setBusy(false));
        }}
      />
      {status && <p role="status">{status}</p>}
      <YourMatch d={d} />
    </>
  );
}
