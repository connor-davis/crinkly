// Phase-by-phase tournament panel for organisers and staff, from setup to reconciliation.
import { Link } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Disclosure } from "../../components/Disclosure";
import { Bout } from "../bracket/Bracket";
import { calendar } from "../../domain/calendar";
import { eventPrizes, type Desk } from "../../domain/desk";
import { deadline } from "../matches/matchTime";
import { timed } from "../../app/firebase";
import { useEventTime } from "./tournamentTime";
import { Table } from "./MatchTable";
import { CloseEvent } from "./CloseEvent";
import { ReviewHolds } from "./ReviewHolds";
import { StartTournament } from "./StartTournament";
import { MondayPicker, validMonday } from "./WeekPicker";
import { type Send, openIncidents } from "./tournamentShared";

// Shows the right panel for the current tournament phase, for organisers and staff.
export function Stage({
  uid,
  d,
  send,
  admin,
  monday,
  setMonday,
  practice,
}: {
  d: Desk;
  send: Send;
  admin: boolean;
  monday: string;
  uid: string;
  setMonday: (s: string) => void;
  practice: boolean;
}) {
  const now = useEventTime(d);
  const dates = d.monday ? calendar(d.monday) : undefined;
  const missedRelease = timed && !!dates && now >= dates.swapDeadline;
  const entriesOpen = timed && !!dates && now <= dates.close;
  const beforeRelease = timed && !!dates && now < dates.release;
  const beforeLock = timed && !!dates && now < dates.lock;

  // A cancelled event can only be archived, and the next one started, by the organiser.
  if (d.phase === "Cancelled")
    return (
      <>
        <h2>Tournament cancelled</h2>
        {admin && (
          <>
            <Link to="/organiser/payments" className="textLink">
              Review refunds
            </Link>
            <MondayPicker
              previous={d.monday}
              value={monday}
              label="Next competition Monday"
              onChange={setMonday}
            />
            <StartTournament d={d} send={send} monday={monday}>
              Archive and start next tournament
            </StartTournament>
          </>
        )}
      </>
    );

  // While matches are being played, the match table takes over this panel.
  if (d.phase === "Playing")
    return <Table key={d.current} d={d} send={send} admin={admin} />;

  // The event is over: show the champion, the runner-up and the prize split.
  if (["Reconciliation", "Complete", "Abandoned"].includes(d.phase)) {
    // Final match, who won it, and the prize amounts.
    const m = d.fixtures.at(-1)!,
      w = m.advance ?? (m.x > m.y ? "a" : "b"),
      p = eventPrizes(d.pot, m);

    // Ways the event can end early or by walkover.
    const abandoned = m.outcome === "Vacancy";
    const walkover = m.outcome === "Walkover";
    return (
      <>
        {!abandoned && <Trophy className="gold" />}
        <h2>{abandoned ? "Tournament abandoned" : m[w] + " · Champion"}</h2>
        {!abandoned && !walkover && (
          <p>Runner-up · {m[w === "a" ? "b" : "a"]}</p>
        )}
        <Bout m={m} />
        <p>
          {abandoned
            ? "No title or prizes. Reconcile fee returns and entry credits before starting the next tournament."
            : walkover
              ? "Final walkover · 0–0. The champion receives the full R" +
                p.champion +
                " retained pot. Pay out manually after checking cash."
              : "Champion R" +
                p.champion +
                " · Runner-up R" +
                p.runnerUp +
                ". Pay out manually after checking cash."}
        </p>
        {admin && d.phase === "Reconciliation" && (
          <CloseEvent key={d.revision} d={d} send={send} />
        )}
        {admin && d.phase !== "Reconciliation" && (
          <>
            <MondayPicker
              previous={d.monday}
              value={monday}
              label="Next tournament Monday"
              onChange={setMonday}
            />
            {!validMonday(monday) && (
              <p role="alert">Choose a Monday to begin the competition week.</p>
            )}
            <StartTournament d={d} send={send} monday={monday}>
              Archive and start next tournament
            </StartTournament>
          </>
        )}
      </>
    );
  }

  // Staff can see the desk, but only the organiser runs the set-up phases below.
  if (!admin)
    return <p>The match desk opens when the organiser locks the draw.</p>;

  // One panel for each set-up phase, from Setup through to Confirmation.
  switch (d.phase) {
    case "Setup":
      return (
        <>
          <h2>Competition week</h2>
          <div className="accountPhoto" aria-hidden="true" />
          <p>16 singles players · 8 qualifiers · R100 cash entry</p>
          <MondayPicker
            previous={d.monday}
            value={monday}
            label="Competition Monday"
            onChange={setMonday}
          />
          {!validMonday(monday) && (
            <p role="alert">Choose a Monday to begin the competition week.</p>
          )}
          <StartTournament d={d} send={send} monday={monday}>
            {timed ? "Schedule registration" : "Open registration"}
          </StartTournament>
        </>
      );
    case "Registration":
      return (
        <>
          <h2>{d.players} entries</h2>
          {timed && dates && (
            <p role="status">
              {missedRelease
                ? "Publication deadline missed. Keep the draw on hold and review the event."
                : now > dates.close
                  ? "Entries closed. Prepare the draw for review."
                  : "Entries close " + deadline(dates.close) + " SAST."}
            </p>
          )}
          <p>
            Players can sign in and select My entry. You need 16 players with
            compatible availability to prepare the draw.
          </p>
          <Button
            disabled={d.players < 16 || entriesOpen || missedRelease}
            onClick={() => send({ kind: "draw" })}
          >
            Close entries and prepare draw
          </Button>
          {!timed && practice && d.players < 20 && (
            <Disclosure title="Test tools">
              <Button variant="outline" onClick={() => send({ kind: "fill" })}>
                Fill with sample players
              </Button>
            </Disclosure>
          )}
        </>
      );
    case "Draw review":
      return (
        <>
          <h2>Check all eight pairings</h2>
          <p>{d.waiting} reserves · Private until approved</p>
          {timed && dates && (
            <p role="status">
              {missedRelease
                ? "Publication deadline missed. Keep the draw on hold and review the event."
                : now < dates.release
                  ? "Publish from " + deadline(dates.release) + " SAST."
                  : "Publish before " + deadline(dates.swapDeadline) + " SAST."}
            </p>
          )}
          {d.drawChecks && (
            <Disclosure title="Allocation checks">
              <p>
                {d.drawChecks.seats} unique players · Every assigned time
                matches player availability
              </p>
              <p>
                {d.drawChecks.admittedPriority} of {d.drawChecks.priority}{" "}
                priority claims placed · {d.drawChecks.matched} of{" "}
                {d.drawChecks.preferred} stated preferences met
              </p>
              <p>
                Pairing cost · Initial {d.drawChecks.originalCost.toFixed(2)} ·
                Final {d.drawChecks.currentCost.toFixed(2)}
              </p>
              <small>
                Lower is better. This combines rating gaps, previous meetings
                and missed preferences. Approval checks the draw again before
                publication.
              </small>
            </Disclosure>
          )}
          <div className="slotGrid">
            {d.fixtures.slice(0, 8).map((m) => (
              <div className="seat" key={m.id}>
                <small>
                  {m.id} · {m.day} {m.time}
                </small>
                <strong>
                  {m.a} / {m.b}
                </strong>
              </div>
            ))}
          </div>
          <Button
            disabled={beforeRelease || missedRelease}
            onClick={() => send({ kind: "release" })}
          >
            Approve and publish draw
          </Button>
        </>
      );
    case "Confirmation":
      return (
        <>
          <h2>{d.confirmed} of 16 confirmed</h2>
          <p>Each player confirms their own place in My entry.</p>
          {d.offers?.some((o) => o.declined) && (
            <p role="alert">
              An offer was declined and no compatible reserve remains. Keep the
              draw on hold for review.
            </p>
          )}
          {timed && dates && now > dates.swapDeadline && d.confirmed < 16 && (
            <p role="status">
              The offer window has closed. Review the unfilled places before
              proceeding.
            </p>
          )}
          {d.offers && (
            <div className="slotGrid">
              {d.offers.map((o) => (
                <div className="seat" key={o.name}>
                  <strong>
                    {o.qualifier} · {o.name}
                  </strong>
                  <small>
                    {o.declined
                      ? "Declined · On hold"
                      : o.confirmed
                        ? "Confirmed"
                        : timed && now > o.deadline
                          ? "Expired · " + deadline(o.deadline)
                          : "Due " + deadline(o.deadline)}
                  </small>
                </div>
              ))}
            </div>
          )}
          {timed &&
            !missedRelease &&
            d.offers?.some(
              (o) => !o.confirmed && !o.declined && now > o.deadline,
            ) && (
              <Button
                variant="outline"
                onClick={() => send({ kind: "reoffer" })}
              >
                Reoffer expired places
              </Button>
            )}
          <ReviewHolds d={d} />
          {timed && dates && d.confirmed === 16 && !openIncidents(d) && (
            <p role="status">
              {beforeLock
                ? "Final lock opens " + deadline(dates.lock) + " SAST."
                : "All places confirmed. Review the draw before locking it."}
            </p>
          )}
          <Button
            disabled={d.confirmed !== 16 || beforeLock || openIncidents(d)}
            onClick={() => send({ kind: "lock" })}
          >
            Lock draw and begin play
          </Button>
          {!timed && practice && (
            <Disclosure title="Test tools">
              <Button
                variant="outline"
                onClick={() => send({ kind: "confirmSamples" })}
              >
                Confirm sample players
              </Button>
            </Disclosure>
          )}
        </>
      );
  }
}
