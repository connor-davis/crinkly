// Organiser tools for a night that goes wrong: move the match to a new time, or take back the last result.
import { useState } from "react";
import { Disclosure } from "../../components/Disclosure";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { newTimes } from "../../domain/changes";
import type { Desk } from "../../domain/desk";
import { clockOf, dateOf, moment, roundSize } from "../../domain/format";
import { deadline } from "../matches/matchTime";
import { Explanation, formatOf } from "../operations/OpsShared";
import { TimePicker } from "./TimePicker";
import type { Send } from "./tournamentShared";
import { DatePicker } from "./WeekPicker";

// The next five-minute mark, which is the usual new start after a delay.
const soon = () => Math.ceil((Date.now() + 60000) / 300000) * 300000;

// Moves the current match, with the rest of its day or with every match still to play.
export function MoveMatch({
  d,
  send,
  open = false,
}: {
  d: Desk;
  send: Send;
  open?: boolean;
}) {
  const m = d.fixtures[d.current];
  if (
    !m ||
    m.status === "Approved" ||
    m.hold === "Lag in progress" ||
    m.hold === "Suspended"
  )
    return null;
  return open ? (
    <section className="caseReview">
      <h2>Move {m.id} to a new time</h2>
      <MoveForm d={d} send={send} />
    </section>
  ) : (
    <Disclosure title="Move this match">
      <MoveForm d={d} send={send} />
    </Disclosure>
  );
}

// The form itself. It loads when the box is opened, so the suggested time is never an old one.
function MoveForm({ d, send }: { d: Desk; send: Send }) {
  const m = d.fixtures[d.current];
  const [date, setDate] = useState(() => dateOf(soon()));
  const [time, setTime] = useState(() => clockOf(soon()));
  const [all, setAll] = useState(false);
  const [reason, setReason] = useState("");

  // Show every new start before anything is sent. The worker works them out again with the same rules.
  const startsAt = time ? moment(date, time) : undefined;
  const plan =
    startsAt === undefined
      ? undefined
      : newTimes({ ...d, format: formatOf(d) }, startsAt, all);
  const clash = plan?.clash;
  const late = plan?.late;

  return (
    <div className="space-y-3">
      <p>
        For a late start, a power cut or a closed venue. Frames already played
        and fees already paid are kept, and the players are told the new time.
      </p>
      <DatePicker
        label="New date"
        value={date}
        minimum={dateOf(Date.now())}
        onChange={setDate}
      />
      <TimePicker label="New start time" value={time} onChange={setTime} />
      <Label className="choice">
        <Checkbox
          checked={all}
          onCheckedChange={(value) => setAll(value === true)}
        />
        Move every match still to play by the same amount
      </Label>
      {clash ? (
        <p role="alert">
          This runs into {clash}. Choose an earlier time, or move every match
          still to play.
        </p>
      ) : late ? (
        <p role="alert">
          {late} would run past midnight. Choose an earlier time or another day.
        </p>
      ) : (
        !!plan && (
          <ul aria-label="New match times">
            {plan.moved.map(({ i, start }) => (
              <li key={i}>
                {d.fixtures[i].id} · {deadline(start)}
              </li>
            ))}
          </ul>
        )
      )}
      <Label>
        Reason for the new time
        <Input
          maxLength={240}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Label>
      <Button
        disabled={
          startsAt === undefined ||
          !!clash ||
          !!late ||
          reason.trim().length < 3
        }
        onClick={() =>
          send({
            kind: "retime",
            startsAt: startsAt!,
            ...(all ? { all: true as const } : {}),
            reason: reason.trim(),
          })
        }
      >
        Move {m.id}
      </Button>
    </div>
  );
}

// Takes back the last approved result, until the next match starts or the event is closed.
export function TakeBack({ d, send }: { d: Desk; send: Send }) {
  const closing = d.phase === "Reconciliation";
  const pos = closing ? d.fixtures.length - 1 : d.current - 1;
  const m = d.fixtures[pos];
  const next = closing ? undefined : d.fixtures[d.current];
  if (
    !m ||
    (m.outcome === "Bye" && pos < roundSize(formatOf(d), 0)) ||
    (next && (!!d.clock || !!next.x || !!next.y || next.status !== "Scheduled"))
  )
    return null;
  const played = !!(m.x || m.y);
  return (
    <Disclosure title={"Take back the result of " + m.id}>
      <p>
        {played
          ? "Use this when the wrong result was approved. The frames stay, so you can remove the wrong ones, record the right ones and approve again within ten minutes."
          : "Use this when the match was settled by mistake. Kept fees go back to the pot. Then move the match to a new start time. Any no-show warning it gave is withdrawn."}
      </p>
      <Explanation
        label="What went wrong?"
        act={"Take back " + m.id}
        submit={(reason) => send({ kind: "reopen", reason })}
      />
    </Disclosure>
  );
}
