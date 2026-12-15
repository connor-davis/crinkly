// Match desk table: arrivals, timers, frame scoring and time or lag decisions.
import { useState, useLayoutEffect } from "react";
import { Link } from "@tanstack/react-router";
import { Check, ChevronRight } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Checkbox } from "../../components/ui/checkbox";
import { Choice } from "../../components/Choice";
import { Bout } from "../bracket/Bracket";
import {
  FinalReview,
  VacancyReview,
  ArrivalCorrection,
} from "../operations/Operations";
import { abnormalReasons, type Desk } from "../../domain/desk";
import {
  race,
  roundOf,
  roundSize,
  minutesOf,
  timeOf,
} from "../../domain/format";
import { formatOf } from "../operations/OpsShared";
import {
  calendar,
  regulation,
  canResumeLag,
  lagDuration,
} from "../../domain/calendar";
import { arrivalStatus, deadline, useMatchTime } from "../matches/matchTime";
import { timed } from "../../app/firebase";
import { ReviewHolds } from "./ReviewHolds";
import { openIncidents, type Send } from "./tournamentShared";

// Turns milliseconds left into a mm:ss countdown, never going below zero.
function remaining(until: number, now: number) {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

// The live match table: shows the current frame, timers and the buttons staff or organisers need next.
export function Table({
  d,
  send,
  admin,
}: {
  d: Desk;
  send: Send;
  admin: boolean;
}) {
  // The fixture being played now, and the scoring form inputs for it.
  const m = d.fixtures[d.current];
  const [margin, setMargin] = useState(""),
    [reason, setReason] = useState(""),
    [note, explain] = useState("");
  const reasons = abnormalReasons;

  // Current time and the deadlines that decide what the staff can do.
  const format = formatOf(d);
  const fee = "R" + format.fee;
  const schedule = calendar(d.monday, format);
  const now = useMatchTime(
    d.monday,
    !!d.clock || d.lagStarted !== undefined,
    format,
  );
  const arrival = arrivalStatus(d.monday, d.current, now, format, m);
  const timing = regulation(schedule, d.current, now, m);
  const early = timed && now < timing.kickoff;
  const tooLate = timed && now >= timing.slotLimit;
  const lagExpired =
    timed && d.lagStarted !== undefined && now > d.lagStarted + lagDuration;
  const missedLag =
    timed && !!d.clock && m.x === m.y && now > d.clock.end + lagDuration;

  // Shot timer state. It runs on this device only.
  const [shot, setShot] = useState<number>();
  const [lastShot, setLastShot] = useState(false);

  // Clear stale scoring input before the next frame is visible. A delayed
  // reset could erase a correction entered as soon as the score updates.
  useLayoutEffect(() => {
    setMargin("");
    setReason("");
    setLastShot(false);
    explain("");
  }, [m.x, m.y, m.hold, d.clock?.start]);

  // Whether regulation time has run out, and when the shot timer ends.
  const expired = !!d.clock && now > d.clock.end;
  const shotEnd = shot ?? (d.clock?.start ?? 0) + 30000;
  const confirmShot =
    timed &&
    expired &&
    !d.clock?.lastShot &&
    now <= (d.clock?.end ?? 0) + 300000;

  // Whether the match is decided, and whether both players have checked in.
  const finished = m.advance || Math.max(m.x, m.y) === race(format, m.id);
  const active = d.attendance[m.a] && d.attendance[m.b];

  // Only one branch below is shown at a time, based on the match state.
  return (
    <>
      <h2>
        {m.id} · {m.day} {m.time}
      </h2>
      <small>First to {race(format, m.id)} frames</small>
      <Bout m={m} />
      {admin && m.id === "Final" && m.status === "Scheduled" && !d.clock && (
        <FinalReview key={m.id} d={d} send={send} />
      )}
      {m.hold &&
      ["Vacant", "Bye review", "Decision required"].includes(m.hold) ? (
        admin && m.id !== "Final" ? (
          <VacancyReview key={m.id} d={d} send={send} />
        ) : !admin ? (
          <p role="alert">Play paused · Waiting for organiser review.</p>
        ) : null
      ) : m.hold === "Lag in progress" ? (
        <>
          <h2>Five-minute lag</h2>
          {d.lagStarted !== undefined && (
            <strong className="clockDigits" role="timer" aria-label="Lag">
              {remaining(d.lagStarted + lagDuration, now)}
            </strong>
          )}
          <p>
            {lagExpired
              ? "The lag window has ended. Suspend play for organiser review."
              : "The frame score stays unchanged. Record the match winner or suspend play."}
          </p>
          {(["a", "b"] as const).map((side) => (
            <Button
              key={side}
              disabled={lagExpired}
              onClick={() => send({ kind: "lag", winner: side })}
            >
              {m[side]} wins the lag
            </Button>
          ))}
          <Button
            variant="outline"
            onClick={() => send({ kind: "lag", winner: "unresolved" })}
          >
            Unresolved · suspend play
          </Button>
        </>
      ) : m.hold === "Suspended" ? (
        <>
          <p>Play suspended. Awaiting organiser review.</p>
          {admin && (
            <>
              <Label>
                Reason to resume
                <Input value={note} onChange={(e) => explain(e.target.value)} />
              </Label>
              <Button
                disabled={
                  note.trim().length < 3 ||
                  (timed && !canResumeLag(schedule, now))
                }
                onClick={() => send({ kind: "resume", reason: note })}
              >
                Resume lag
              </Button>
              {timed && !canResumeLag(schedule, now) && (
                <p role="status">
                  A full five minutes must fit before {timeOf(schedule.stop)}{" "}
                  SAST. Resume on an approved date.
                </p>
              )}
            </>
          )}
        </>
      ) : finished ? (
        <>
          <p>
            {m[m.advance ?? (m.x > m.y ? "a" : "b")]}{" "}
            {m.outcome === "Walkover"
              ? "advances by walkover · 0–0"
              : m.outcome === "Lag"
                ? "wins on the lag"
                : m.outcome === "Time"
                  ? "leads at time"
                  : "wins the match"}
          </p>
          {admin || (m.outcome !== "Walkover" && !m.empty?.length) ? (
            <>
              {admin ? (
                <ReviewHolds d={d} />
              ) : d.approvalBlocked ? (
                <p role="status">
                  An organiser must resolve the open incident first.
                </p>
              ) : (
                <p>
                  Read the score back to both players. Approve only if they
                  agree.
                </p>
              )}
              <Button
                disabled={openIncidents(d) || d.approvalBlocked}
                onClick={() => send({ kind: "approve" })}
              >
                Approve result
              </Button>
            </>
          ) : (
            <p>An organiser must approve this walkover.</p>
          )}
        </>
      ) : !active ? (
        <>
          <p>
            {d.current < roundSize(format, 0)
              ? "Collect " +
                fee +
                " once per entrant. Check in by 30 minutes after the scheduled start."
              : m.day +
                " check-in by " +
                timeOf(
                  minutesOf(format.rounds[roundOf(format, d.current)].start) -
                    30,
                ) +
                ". No grace period or replacements."}
          </p>
          {timed && <p role="status">{arrival.label}</p>}
          {(["a", "b"] as const).map((side) => (
            <div className="checkLine" key={side}>
              <strong>{m[side]}</strong>
              {d.paid.includes(m[side]) ? (
                <span>{fee} paid</span>
              ) : d.attendance[m[side]] === false ? (
                <span>Unpaid</span>
              ) : d.creditArrivals?.includes(m[side]) ? (
                <span>{fee} entry credit</span>
              ) : (
                <Button
                  disabled={!arrival.canArrive}
                  onClick={() => send({ kind: "cash", side })}
                >
                  Record {fee} cash
                </Button>
              )}
              {d.attendance[m[side]] ? (
                <span>
                  <Check size={16} /> Present
                </span>
              ) : d.attendance[m[side]] === false ? (
                <span>Absent</span>
              ) : (
                <>
                  <Button
                    disabled={
                      !arrival.canArrive ||
                      (!d.paid.includes(m[side]) &&
                        !d.creditArrivals?.includes(m[side]))
                    }
                    onClick={() => send({ kind: "check", side, present: true })}
                  >
                    {d.creditArrivals?.includes(m[side])
                      ? "Apply credit and check in"
                      : "Check in"}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!arrival.canMarkAbsent}
                    onClick={() =>
                      send({ kind: "check", side, present: false })
                    }
                  >
                    Absent
                  </Button>
                </>
              )}
            </div>
          ))}
          {d.attendance[m.a] === false && d.attendance[m.b] === false && (
            <p role="alert">Vacant slot. Suspend play for organiser review.</p>
          )}
        </>
      ) : !d.clock ? (
        <>
          <h2>
            {early
              ? "Waiting for the start"
              : tooLate
                ? "Slot closed"
                : "Ready to play"}
          </h2>
          <p role="status">
            {early
              ? "Start from " + deadline(timing.kickoff) + " SAST."
              : tooLate
                ? "There is no time left for regulation. Report the interruption for review."
                : "Start the clock at the first break. Allow up to " +
                  timing.minutes +
                  " minutes" +
                  (timed
                    ? ", ending by " + deadline(timing.slotLimit) + " SAST."
                    : ".")}
          </p>
          <Button
            disabled={early || tooLate}
            onClick={() => send({ kind: "break" })}
          >
            Start first break
          </Button>
        </>
      ) : (
        <>
          <div className="matchTimer">
            <div>
              <small>Regulation</small>
              <strong
                role="timer"
                className="clockDigits"
                aria-label="Regulation"
              >
                {remaining(d.clock.end, now)}
              </strong>
            </div>
            {!expired && (
              <>
                <div>
                  <small>Shot</small>
                  <strong
                    role="timer"
                    aria-label="Shot"
                    className={
                      "clockDigits " + (shotEnd - now <= 5000 ? "gold" : "")
                    }
                  >
                    {remaining(shotEnd, now)}
                  </strong>
                </div>
                <Button
                  variant="outline"
                  onClick={() => setShot(Date.now() + 30000)}
                >
                  Next shot
                </Button>
              </>
            )}
          </div>
          {!expired && (
            <small role="status">
              {shotEnd <= now
                ? "Shot time reached. Check the ruling before the next shot."
                : shotEnd - now <= 5000
                  ? "Five seconds left. Warn the player."
                  : "The shot timer runs on this device. Tap Next shot at each change."}
            </small>
          )}
          {expired && (
            <p role="status">
              {missedLag
                ? "The five-minute lag window has passed. Call time to suspend play."
                : confirmShot
                  ? "Time reached. Finish only the shot in progress, then call time."
                  : "Time reached. Call time using the completed frames."}
            </p>
          )}
          {confirmShot && (
            <Label>
              <Checkbox
                checked={lastShot}
                onCheckedChange={(v) => setLastShot(v === true)}
              />
              The shot in progress at time completed this frame
            </Label>
          )}
          {(!expired || !timed || (confirmShot && lastShot)) && (
            <>
              <h2>Frame {m.x + m.y + 1}</h2>
              <Label>
                Balls remaining
                <Choice
                  label="Balls remaining"
                  value={margin}
                  onChange={setMargin}
                  options={[
                    { value: "", label: "Choose margin" },
                    ...Array.from({ length: 8 }, (_, i) => ({
                      value: String(i),
                      label: String(i),
                    })),
                    { value: "abnormal", label: "Abnormal finish" },
                  ]}
                />
              </Label>
              {margin === "abnormal" && (
                <Choice
                  label="Reason"
                  value={reason}
                  onChange={setReason}
                  options={[
                    { value: "", label: "Select reason" },
                    ...reasons.map((value) => ({ value, label: value })),
                  ]}
                />
              )}
              <div className="slotGrid">
                {(["a", "b"] as const).map((side) => (
                  <Button
                    key={side}
                    disabled={!margin || (margin === "abnormal" && !reason)}
                    onClick={() => {
                      send({
                        kind: "frame",
                        ...(confirmShot && lastShot
                          ? { lastShot: true as const }
                          : {}),
                        side,
                        margin: margin === "abnormal" ? null : Number(margin),
                        reason:
                          margin === "abnormal"
                            ? (reasons.find((r) => r === reason) ?? null)
                            : null,
                      });
                      setMargin("");
                      setReason("");
                    }}
                  >
                    {m[side]} wins
                  </Button>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {admin && <ArrivalCorrection key={"arrival-" + m.id} d={d} send={send} />}
      {active && d.clock && !finished && !m.hold && (
        <Button
          disabled={timed && now < d.clock.end}
          variant="outline"
          onClick={() => send({ kind: "timeout" })}
        >
          Time called ·{" "}
          {missedLag
            ? "suspend play"
            : m.x === m.y
              ? "start lag"
              : "record leader"}
        </Button>
      )}
      {!!d.scoreSheet?.length && (
        <>
          <h2>Frame record</h2>
          {d.scoreSheet.map((f, i) => (
            <div key={i} className="timeRow">
              <strong>
                {i + 1} · {f.winner}
              </strong>
              <span>{f.detail}</span>
            </div>
          ))}
          {admin && !m.advance && !m.hold && (
            <>
              <Label>
                Correction reason
                <Input
                  maxLength={240}
                  value={note}
                  onChange={(e) => explain(e.target.value)}
                />
              </Label>
              <Button
                variant="outline"
                disabled={note.trim().length < 3}
                onClick={() => {
                  send({ kind: "correction", reason: note });
                  explain("");
                }}
              >
                Remove last frame
              </Button>
            </>
          )}
        </>
      )}
      <Link
        className="textLink"
        to={admin ? "/organiser/review" : "/staff/incidents"}
      >
        Incident review <ChevronRight size={16} />
      </Link>
    </>
  );
}
