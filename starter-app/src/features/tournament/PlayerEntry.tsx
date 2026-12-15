// Player entry form and personal entry status (confirm, decline, withdraw).
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Checkbox } from "../../components/ui/checkbox";
import { Choice } from "../../components/Choice";
import { timed } from "../../app/firebase";
import { playerName, type Desk } from "../../domain/desk";
import { calendar } from "../../domain/calendar";
import { weekDates } from "../../domain/week";
import {
  addDays,
  dayName,
  minutesOf,
  moment,
  timeOf,
} from "../../domain/format";
import { formatOf } from "../operations/OpsShared";
import { deadline } from "../matches/matchTime";
import { useEventTime } from "./tournamentTime";
import type { Send } from "./tournamentShared";

// Entry screen for one player. Shows their current place, or the sign-up form if they have none.
export function Entry({
  d,
  offline,
  send,
  profileName,
  abandoned,
}: {
  d: Desk;
  send: Send;
  offline: boolean;
  profileName?: string;
  abandoned: boolean;
}) {
  const [name, setName] = useState(profileName ?? ""),
    [slots, setSlots] = useState<number[]>([]),
    [friday, setFriday] = useState(false),
    [preferred, prefer] = useState(""),
    [release, ask] = useState(false),
    [cant, askCant] = useState(false);

  // Current time, and the deadlines that decide which buttons show.
  const now = useEventTime(d);
  const format = formatOf(d);
  const fee = "R" + format.fee;
  const dates = d.monday ? calendar(d.monday, format) : undefined;
  const expired = timed && !d.accepted && !!d.confirmBy && now > d.confirmBy;
  const closed = timed && !!dates && now >= dates.swapDeadline;

  // A player with an upcoming first-round match and no attendance can still say they cannot come.
  // The answer is due on the day before the match.
  const mine = d.fixtures.find((m) => m.id === d.seat);
  const cantMakeIt =
    !!mine &&
    mine.slot !== undefined &&
    !!dates &&
    ["Confirmation", "Playing"].includes(d.phase) &&
    mine.status === "Scheduled" &&
    d.attendance[d.entry ?? ""] === undefined &&
    (!timed ||
      now < moment(addDays(dates.slots[mine.slot].date, -1), format.answerBy));

  // Stop early if the tournament is cancelled or has ended for this player.
  if (d.phase === "Cancelled")
    return (
      <p>
        This tournament was cancelled. Contact the organiser about any entry
        fee.
      </p>
    );
  if (abandoned || d.phase === "Abandoned" || d.mySettlement)
    return <p>The competition ended without a title or prizes.</p>;

  // The player already has a place. Show its status and the actions that apply to it.
  if (d.entry)
    return (
      <>
        <h2>{d.entry}</h2>
        <p>
          {expired
            ? "Offer expired · " + d.seat
            : d.seat
              ? "Your qualifier · " + d.seat
              : d.phase === "Registration" || d.phase === "Draw review"
                ? "Entry received. Waiting for the approved draw."
                : d.declined
                  ? "You left the draw. You have no active place."
                  : d.expired
                    ? "Your offer is no longer active."
                    : d.reservePosition
                      ? "Reserve list · No. " + d.reservePosition
                      : "Reserve list"}
        </p>
        {d.seat && !expired && (
          <Link
            to="/matches/$matchId"
            params={{ matchId: d.seat }}
            className="textLink"
          >
            View qualifier <ChevronRight size={16} />
          </Link>
        )}
        {d.reservePosition && (
          <p>
            Offers follow the reserve order and your availability. Check here
            for a new offer before Sunday 18:00.
          </p>
        )}
        {expired && (
          <p role="status">
            The confirmation deadline has passed. Contact the organiser before
            travelling.
          </p>
        )}
        {d.confirmBy && !d.accepted && !expired && (
          <p>
            {timed ? "Confirm by" : "Scheduled deadline"}{" "}
            {deadline(d.confirmBy)} SAST
          </p>
        )}
        {d.accepted ? (
          <>
            <strong>Seat confirmed</strong>
            <p>
              {d.myPaid
                ? "Entry fee received"
                : d.myCredit
                  ? "Your " + fee + " credit will apply at qualifier check-in"
                  : fee + " cash due before check-in"}
            </p>
            <Link className="textLink" to="/player/fixtures">
              My fixtures <ChevronRight size={16} />
            </Link>
            <Link className="textLink" to="/player/receipts">
              Receipts and winnings <ChevronRight size={16} />
            </Link>
            <Link className="textLink" to="/player/swaps">
              Exchange qualifier times <ChevronRight size={16} />
            </Link>
            {d.phase === "Confirmation" &&
              !closed &&
              (!release ? (
                <Button variant="ghost" onClick={() => ask(true)}>
                  Withdraw from the draw
                </Button>
              ) : (
                <>
                  <p>
                    Your place will be offered to a compatible reserve. The
                    organiser handles any cash return.
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => send({ kind: "withdraw" })}
                  >
                    Release my place
                  </Button>
                  <Button variant="ghost" onClick={() => ask(false)}>
                    Keep my place
                  </Button>
                </>
              ))}
          </>
        ) : (
          (d.seat || d.reservePosition) &&
          d.phase === "Confirmation" &&
          !expired && (
            <>
              {d.seat && !release && (
                <Button onClick={() => send({ kind: "confirm" })}>
                  Confirm my place
                </Button>
              )}
              {!closed &&
                (!release ? (
                  <Button variant="ghost" onClick={() => ask(true)}>
                    {d.seat ? "Decline offer" : "Leave reserve list"}
                  </Button>
                ) : (
                  <>
                    <p>
                      {d.seat
                        ? "Your place will go to the next compatible reserve. You cannot undo this decision."
                        : "Leaving removes you from this queue and its priority for the next competition."}
                    </p>
                    <Button
                      variant="outline"
                      onClick={() =>
                        send({ kind: "decline", qualifier: d.seat || null })
                      }
                    >
                      {d.seat ? "Confirm decline" : "Confirm removal"}
                    </Button>
                    <Button variant="ghost" onClick={() => ask(false)}>
                      Go back
                    </Button>
                  </>
                ))}
            </>
          )
        )}
        {cantMakeIt && !offline && (
          <>
            {!cant ? (
              <Button variant="ghost" onClick={() => askCant(true)}>
                I can’t make it
              </Button>
            ) : (
              <>
                <p>
                  Your place will go to a reserve. You cannot undo this
                  decision.
                </p>
                <Button
                  variant="outline"
                  onClick={() => send({ kind: "cantMakeIt" })}
                >
                  Confirm I can’t make it
                </Button>
                <Button variant="ghost" onClick={() => askCant(false)}>
                  Go back
                </Button>
              </>
            )}
          </>
        )}
      </>
    );

  // The sign-up form only opens during the registration phase.
  if (d.phase !== "Registration" || !dates)
    return <p>Registration is closed.</p>;

  // Returning reserves get an earlier window than the public.
  const priority = d.priority && (!timed || now <= dates.priorityClose);
  const opens = priority ? dates.priorityOpen : dates.publicOpen;

  // Time gates: registration has not opened yet, or it has already closed.
  if (timed && now > dates.close)
    return (
      <p>
        Registration closed on {deadline(dates.close)} SAST. Check the schedule
        for the approved draw.
      </p>
    );
  if (timed && now < opens)
    return (
      <p>
        {priority ? "Returning reserve priority" : "Public registration"} opens
        on {deadline(opens)} SAST.
      </p>
    );

  // Live check of the typed public name, so a bad name is flagged before submit.
  const validName = playerName.safeParse(name).success;

  // The label of each qualifier slot, such as "Mon 17:00".
  const slotName = (i: number) => {
    const slot = dates.slots[i];
    return dayName(slot.date).slice(0, 3) + " " + slot.time;
  };

  // The sign-up form for a player with no place yet.
  return (
    <>
      <h2>Enter the tournament</h2>
      {offline && (
        <p role="status">
          Unsaved draft on this screen. Reconnect and submit to enter. Leaving
          discards the draft.
        </p>
      )}
      <p>
        {priority
          ? "Returning reserve priority · " + weekDates(d.monday).restWeek[0][0]
          : "Public entries · " + weekDates(d.monday).restWeek[1][0]}{" "}
        SAST
      </p>
      <Label>
        Public player name
        <Input
          aria-describedby="public-player-hint"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={28}
        />
      </Label>
      {!!name && !validName && (
        <p role="alert">
          Choose a name of 2–28 characters using letters, spaces, apostrophes,
          full stops or hyphens. Avoid reserved names such as Open place.
        </p>
      )}
      <p id="public-player-hint">
        You can use a nickname. Anyone can see this name, your match times and
        scores on the bracket and schedule.
      </p>
      <p>Choose every slot you can attend.</p>
      <div className="slotGrid">
        {dates.slots.map((_, i) => (
          <Label key={i} className="choice">
            <Checkbox
              checked={slots.includes(i)}
              onCheckedChange={(v) =>
                setSlots(v ? [...slots, i] : slots.filter((x) => x !== i))
              }
            />
            {slotName(i)}
          </Label>
        ))}
      </div>
      {!!slots.length && (
        <Label>
          Preferred qualifier
          <Choice
            label="Preferred qualifier"
            value={slots.includes(Number(preferred)) ? preferred : ""}
            onChange={prefer}
            options={[
              { value: "", label: "No preference" },
              ...slots.map((i) => ({
                value: String(i),
                label: slotName(i),
              })),
            ]}
          />
        </Label>
      )}
      <Label className="choice">
        <Checkbox
          checked={friday}
          onCheckedChange={(v) => setFriday(v === true)}
        />
        I can check in on {dayName(format.rounds[1].date)} by{" "}
        {timeOf(minutesOf(format.rounds[1].start) - 30)}
      </Label>
      <Button
        disabled={offline || !friday || !slots.length || !validName}
        onClick={() =>
          send({
            kind: "join",
            slots,
            name,
            knockouts: true,
            ...(preferred && slots.includes(Number(preferred))
              ? { preferred: Number(preferred) }
              : {}),
          })
        }
      >
        Submit entry
      </Button>
    </>
  );
}
