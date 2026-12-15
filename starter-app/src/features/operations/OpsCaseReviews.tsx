// Organiser forms for correcting absences, confirming vacancies and byes, and approving the final.

import { useState } from "react";
import { Choice } from "../../components/Choice";
import { Disclosure } from "../../components/Disclosure";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { timed } from "../../app/firebase";
import { calendar, regulation } from "../../domain/calendar";
import { canCorrectArrival } from "../../domain/desk";
import { dayName, roundStart } from "../../domain/format";
import { arrivalStatus, useMatchTime } from "../matches/matchTime";
import { formatOf, Rows, type Props } from "./OpsShared";

// Lets an organiser fix a recording error in an absence. Late arrivals are not reinstated here.
export function ArrivalCorrection({ d, send }: Props) {
  const m = d.fixtures[d.current];
  const [reason, setReason] = useState("");
  const [checked, confirm] = useState(false);
  const sides = (["a", "b"] as const).filter((side) =>
    canCorrectArrival(d, side),
  );

  if (!sides.length) return null;
  return (
    <Disclosure title="Correct an absence">
      <p>Only correct a recording error. Late arrivals cannot be reinstated.</p>
      <Label>
        Arrival evidence
        <Input
          value={reason}
          maxLength={240}
          onChange={(e) => setReason(e.target.value)}
          placeholder="How did you verify the arrival time?"
        />
      </Label>
      <Label className="choice">
        <Checkbox
          checked={checked}
          onCheckedChange={(v) => confirm(v === true)}
        />
        I verified arrival by the check-in deadline
      </Label>
      {sides.map((side) => (
        <Button
          variant="outline"
          key={side}
          disabled={!checked || reason.trim().length < 3}
          onClick={() => {
            send({ kind: "recheck", side, reason });
            setReason("");
            confirm(false);
          }}
        >
          Correct arrival for {m[side]}
        </Button>
      ))}
    </Disclosure>
  );
}

// Lets an organiser check in the remaining player, or confirm a vacancy or bye when a match has an empty place.
export function VacancyReview({ d, send }: Props) {
  const m = d.fixtures[d.current];
  const [reason, set] = useState("");
  const [checked, confirm] = useState(false);

  const format = formatOf(d);
  const now = useMatchTime(d.monday, false, format);
  const arrival = arrivalStatus(d.monday, d.current, now, format, m);
  const matchStarted =
    !timed ||
    now >= regulation(calendar(d.monday, format), d.current, now, m).kickoff;
  const remaining = m.empty?.[0] === "a" ? "b" : "a";
  const single = m.empty?.length === 1;
  const eligible =
    single &&
    d.attendance[m[remaining]] === true &&
    d.paid.includes(m[remaining]);
  const awaitingArrival =
    single &&
    d.current < roundStart(format, 2) &&
    d.attendance[m[remaining]] === undefined;
  const recordedAbsence = single && d.attendance[m[remaining]] === false;
  const needsAbsenceReview = single && !recordedAbsence;
  const bye = m.hold === "Bye review" && eligible;
  const blocked = !!d.issues?.some((i) => !i.decision);

  return (
    <section className="caseReview">
      <h2>
        {m.id} · {m.hold === "Bye review" ? "Review bye" : "Review vacancy"}
      </h2>
      <Rows
        items={(["a", "b"] as const).map((side) => [
          m[side],
          m.empty?.includes(side)
            ? "Empty place"
            : d.attendance[m[side]] === false
              ? "Absent"
              : d.attendance[m[side]]
                ? "Present"
                : "Awaiting check-in",
        ])}
      />
      {blocked ? (
        <p role="alert">Resolve pending incidents before continuing.</p>
      ) : awaitingArrival ? (
        <>
          <p>
            Verify the remaining player’s {dayName(format.rounds[1].date)}{" "}
            arrival.
          </p>
          {timed && <small>{arrival.label}</small>}
          <Button
            disabled={!arrival.canArrive}
            onClick={() =>
              send({
                kind: "attendance",
                fixture: d.current,
                side: remaining,
                present: true,
              })
            }
          >
            Check in {m[remaining]}
          </Button>
          <Button
            variant="outline"
            disabled={!arrival.canMarkAbsent}
            onClick={() =>
              send({
                kind: "attendance",
                fixture: d.current,
                side: remaining,
                present: false,
              })
            }
          >
            Mark {m[remaining]} absent
          </Button>
        </>
      ) : (
        <>
          <p>
            The confirmed result advances a present player by bye or passes an
            empty place to the next round. The next fixture requires its own
            review. No frames or rating changes are recorded.
          </p>
          <Label>
            Review reason
            <Input
              value={reason}
              maxLength={240}
              onChange={(e) => set(e.target.value)}
              placeholder="Record what you verified"
            />
          </Label>
          <Label className="choice">
            <Checkbox
              checked={checked}
              onCheckedChange={(v) => confirm(v === true)}
            />
            I verified who is present for this match
          </Label>
          {bye && (
            <Button
              disabled={!checked || reason.trim().length < 3}
              onClick={() => send({ kind: "bye", reason })}
            >
              Approve bye
            </Button>
          )}
          <Button
            variant={bye ? "outline" : "default"}
            disabled={
              !checked ||
              reason.trim().length < 3 ||
              (needsAbsenceReview && !matchStarted)
            }
            onClick={() =>
              send({
                kind: "vacancy",
                reason,
                ...(needsAbsenceReview ? { absent: true } : {}),
              })
            }
          >
            {needsAbsenceReview
              ? "Confirm vacancy · " + m[remaining] + " absent"
              : "Confirm vacancy"}
          </Button>
          {needsAbsenceReview && !matchStarted && (
            <small>Review a new absence at the scheduled match start.</small>
          )}
        </>
      )}
    </section>
  );
}

// Lets an organiser approve the final: a walkover for the verified finalist, or abandonment with no eligible finalist.
export function FinalReview({ d, send }: Props) {
  const m = d.fixtures[d.current];
  const [choice, choose] = useState("");
  const [reason, setReason] = useState("");
  const [checked, confirm] = useState(false);
  const format = formatOf(d);
  const now = useMatchTime(d.monday, false, format);

  const sides = (["a", "b"] as const).filter(
    (side) => !m.empty?.includes(side),
  );
  const eligible = sides.filter(
    (side) => d.attendance[m[side]] === true && d.paid.includes(m[side]),
  );
  const waiting =
    sides.length > 0 &&
    timed &&
    now < regulation(calendar(d.monday, format), d.current, now, m).kickoff;
  const blocked = d.issues?.some((issue) => !issue.decision);

  const form = (
    <>
      {waiting && (
        <p>Review finalist attendance at the scheduled final time.</p>
      )}
      {blocked && (
        <p role="alert">Resolve pending incidents before deciding the final.</p>
      )}
      <fieldset disabled={waiting || blocked} className="grid min-w-0 gap-3">
        <Choice
          label="Eligible finalists present"
          value={choice}
          onChange={(value) => {
            choose(value);
            confirm(false);
          }}
          options={[
            { value: "", label: "Choose the verified outcome" },
            ...eligible.map((side) => ({
              value: side,
              label: "Only " + m[side] + " present",
            })),
            { value: "none", label: "No eligible finalists present" },
          ]}
        />
        {choice && (
          <p>
            {choice === "none"
              ? "Abandon the competition with no title or prizes. Record manual refunds for paid no-shows. Paid attendees choose a manual refund or an R" +
                formatOf(d).fee +
                " entry credit with next-event priority."
              : "Award the title and the full R" +
                d.pot +
                " retained pot by a 0–0 walkover. There is no runner-up."}{" "}
            No final frames or rating changes are recorded.
          </p>
        )}
        <Label>
          Final review reason
          <Input
            value={reason}
            maxLength={240}
            onChange={(e) => setReason(e.target.value)}
          />
        </Label>
        <Label className="choice">
          <Checkbox
            checked={checked}
            onCheckedChange={(value) => confirm(value === true)}
          />
          I verified finalist attendance and confirm this outcome
        </Label>
        <Button
          disabled={!choice || !checked || reason.trim().length < 3}
          onClick={() => {
            const winner = choice === "a" || choice === "b" ? choice : null;
            const absent = sides.filter((side) => side !== winner);
            send({
              kind: "finalReview",
              winner,
              reason,
              ...(absent.length ? { absent } : {}),
            });
          }}
        >
          {choice === "none" ? "Abandon competition" : "Approve final walkover"}
        </Button>
      </fieldset>
    </>
  );

  return m.hold ? (
    <section className="caseReview">
      <h2>Review the final</h2>
      {form}
    </section>
  ) : (
    <Disclosure title="Review a final absence">{form}</Disclosure>
  );
}
