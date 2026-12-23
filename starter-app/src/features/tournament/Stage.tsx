// Phase-by-phase tournament panel for organisers and staff, from setup to reconciliation.
import { Link } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Disclosure } from "../../components/Disclosure";
import { Bout } from "../bracket/Bracket";
import { arrivalWindow, calendar } from "../../domain/calendar";
import { fieldSize, roundSize, smallestField } from "../../domain/format";
import { formatOf } from "../operations/OpsShared";
import { eventPrizes, type Desk } from "../../domain/desk";
import { deadline } from "../matches/matchTime";
import { timed } from "../../app/firebase";
import { useEventTime } from "./tournamentTime";
import { Table } from "./MatchTable";
import { CloseEvent } from "./CloseEvent";
import { MoveMatch, TakeBack } from "./NightChanges";
import { ReviewHolds } from "./ReviewHolds";
import { CreateTournament } from "./CreateTournament";
import { type Send, openIncidents } from "./tournamentShared";

// Shows the right panel for the current tournament phase, for organisers and staff.
export function Stage({
  uid,
  d,
  send,
  admin,
  practice,
}: {
  d: Desk;
  send: Send;
  admin: boolean;
  uid: string;
  practice: boolean;
}) {
  const now = useEventTime(d);
  const format = formatOf(d);
  // The draw may hold fewer players than planned, once an organiser chose a smaller field.
  const places = fieldSize(format, d.fixtures);
  const least = smallestField(format);
  const filledPlaces =
    places -
    d.fixtures
      .slice(0, roundSize(format, 0))
      .reduce(
        (n, m) => n + (m.slot === undefined ? 0 : (m.empty?.length ?? 0)),
        0,
      );
  const dates = d.monday ? calendar(d.monday, format) : undefined;
  const missedRelease = timed && !!dates && now >= dates.swapDeadline;
  const entriesOpen = timed && !!dates && now <= dates.close;
  const beforeRelease = timed && !!dates && now < dates.release;
  const beforeLock = timed && !!dates && now < dates.lock;
  // The first match's arrival time passed before the lock, so it needs a new start first.
  const lateLock =
    timed &&
    !!dates &&
    d.phase === "Confirmation" &&
    now > arrivalWindow(dates, d.current, d.fixtures[d.current]).cutoff;

  // A cancelled event can only be reviewed, and the next one created, by the organiser.
  if (d.phase === "Cancelled")
    return (
      <>
        <h2>Tournament cancelled</h2>
        {admin && (
          <>
            <Link to="/organiser/payments" className="textLink">
              Review refunds
            </Link>
            <CreateTournament send={send} d={d} />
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
      p = eventPrizes(
        d.pot,
        format.split,
        m,
        format.sponsors,
        format.fee,
        format.carryIn,
      );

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
          {d.series && !abandoned
            ? "The whole pool rolls into the series. No weekly prizes are paid."
            : abandoned
              ? "No title or prizes. Reconcile fee returns and entry credits before creating the next tournament."
              : walkover
                ? "Final walkover · 0–0. Champion R" +
                  p.champion +
                  ". Check the runner-up award before paying by hand."
                : "Champion R" +
                  p.champion +
                  " · Runner-up R" +
                  p.runnerUp +
                  ". Pay out manually after checking cash."}
        </p>
        {!d.series && !abandoned && p.carry > 0 && (
          <p>Prize fund carry-over · R{p.carry}</p>
        )}
        {admin && d.phase === "Reconciliation" && (
          <>
            <CloseEvent key={d.revision} d={d} send={send} />
            <TakeBack d={d} send={send} />
          </>
        )}
        {admin && d.phase !== "Reconciliation" && (
          <CreateTournament send={send} d={d} />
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
      return <CreateTournament send={send} />;
    case "Registration":
      return (
        <>
          <h2>
            {d.players} {d.players === 1 ? "entry" : "entries"}
          </h2>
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
            Players can sign in and select My entry. You need {places} players
            with compatible availability to prepare the draw.
          </p>
          <Button
            disabled={d.players < places || entriesOpen || missedRelease}
            onClick={() => send({ kind: "draw" })}
          >
            Close entries and prepare draw
          </Button>
          {!entriesOpen && !missedRelease && d.players >= least && (
            <Disclosure title="Not enough players, or times that do not fit?">
              <p>
                Draw the players you have. The app takes as many as fit, down to{" "}
                {least}, and gives the first entries a bye to fill the bracket.
                You check the draw before anyone sees it.
              </p>
              <Button
                variant="outline"
                onClick={() => send({ kind: "draw", smaller: true })}
              >
                Prepare a smaller draw
              </Button>
            </Disclosure>
          )}
          {!entriesOpen && d.players < least && (
            <p role="status">
              This bracket needs at least {least} players. Cancel this
              tournament under Payments, then plan a smaller one.
            </p>
          )}
          {!timed && practice && d.players < places + 4 && (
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
          <h2>Check every pairing and bye</h2>
          <p>{d.waiting} reserves · Private until approved</p>
          {places < format.places && (
            <p role="status">
              A smaller field: {places} players instead of {format.places}.
              Approve it only if you are happy to play with fewer.
            </p>
          )}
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
            {d.fixtures.slice(0, roundSize(format, 0)).map((m) => (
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
          <h2>
            {d.confirmed} of {filledPlaces} confirmed
          </h2>
          <p>Each player confirms their own place in My entry.</p>
          {filledPlaces < places && (
            <p>
              {places - filledPlaces} empty places will be checked for reserves
              at the arrival cutoff.
            </p>
          )}
          {d.offers?.some((o) => o.declined) && (
            <p role="alert">
              An offer was declined and no reserve can take the place. You can
              still lock the draw. The opponent goes through if nobody fills it.
            </p>
          )}
          {timed &&
            dates &&
            now > dates.swapDeadline &&
            d.confirmed < filledPlaces && (
              <p role="status">
                The offer window has closed. At the lock, players who never
                confirmed lose their place. Reserves can still stand in.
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
          {timed &&
            dates &&
            d.confirmed === filledPlaces &&
            !openIncidents(d) && (
              <p role="status">
                {beforeLock
                  ? "All places confirmed. The draw locks by itself at " +
                    deadline(dates.lock) +
                    " SAST."
                  : "All places confirmed. The draw is about to lock."}
              </p>
            )}
          {lateLock ? (
            <MoveMatch key={d.revision} d={d} send={send} open />
          ) : (
            <Button
              disabled={
                (d.confirmed !== filledPlaces && !timed) ||
                beforeLock ||
                openIncidents(d)
              }
              onClick={() => send({ kind: "lock" })}
            >
              {d.confirmed < filledPlaces && timed
                ? "Lock without the " +
                  (filledPlaces - d.confirmed) +
                  " unconfirmed"
                : "Lock draw and begin play"}
            </Button>
          )}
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
