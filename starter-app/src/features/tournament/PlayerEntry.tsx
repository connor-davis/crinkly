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
import { EntryTerms } from "./EntryTerms";
import {
  canAsk,
  installedApp,
  onApple,
  recentlyDismissed,
} from "../alerts/subscribe";
import { termsVersion } from "../../domain/terms";
import { playerName, type Desk } from "../../domain/desk";
import { calendar } from "../../domain/calendar";
import { weekDates } from "../../domain/week";
import { dayName } from "../../domain/format";
import { knockoutAgreement } from "../../domain/week";
import { formatOf } from "../operations/OpsShared";
import { deadline } from "../matches/matchTime";
import { useEventTime } from "./tournamentTime";
import type { Send } from "./tournamentShared";
import { ContactOrganiser } from "./Community";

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
    [agreed, agree] = useState(false);

  // Current time, and the deadlines that decide which buttons show.
  const now = useEventTime(d);
  const format = formatOf(d);
  const fee = "R" + format.fee;
  const dates = d.monday ? calendar(d.monday, format) : undefined;
  const expired = timed && !d.accepted && !!d.confirmBy && now > d.confirmBy;
  const closed = timed && !!dates && now >= dates.swapDeadline;
  const over = ["Reconciliation", "Complete"].includes(d.phase);

  // Stop early if the tournament is cancelled or has ended for this player.
  if (d.phase === "Cancelled")
    return (
      <>
        <p>
          This tournament was cancelled. If you paid, your receipt shows if your
          fee is coming back. The organiser pays refunds by hand.
        </p>
        <Link to="/player/receipts" className="textLink">
          See your receipts
        </Link>
        <ContactOrganiser />
      </>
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
              ? (format.balanced && format.bracket === 8
                  ? "Your quarter-final · "
                  : "Your qualifier · ") + d.seat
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
            {format.balanced && format.bracket === 8
              ? "View quarter-final"
              : "View qualifier"}{" "}
            <ChevronRight size={16} />
          </Link>
        )}
        {d.reservePosition && !over && (
          <p>
            Offers follow the reserve order and your availability. Check here
            for a new offer before 18:00 the day before play.
          </p>
        )}
        {!d.seat && over && (
          <p>
            Play has started and no place came up for you. Reserves still on the
            list get priority entry to the next tournament.
          </p>
        )}
        {expired && (
          <>
            <p role="status">
              Your offer ran out at {deadline(d.confirmBy!)} SAST, so your place
              may have gone to a reserve. Contact the organiser before you
              travel.
            </p>
            <ContactOrganiser />
          </>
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
                  ? "Your R" +
                    (d.myCreditAmount ?? format.fee) +
                    " credit will apply at qualifier check-in"
                  : format.fee
                    ? fee + " cash due before check-in"
                    : "Free entry. Just check in."}
            </p>
            <Link className="textLink" to="/player/fixtures">
              My fixtures <ChevronRight size={16} />
            </Link>
            <Link className="textLink" to="/player/receipts">
              Receipts and winnings <ChevronRight size={16} />
            </Link>
            {!!dates?.slots.length && (
              <Link className="textLink" to="/player/swaps">
                Exchange qualifier times <ChevronRight size={16} />
              </Link>
            )}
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
      </>
    );

  // The sign-up form only opens during the registration phase.
  if (d.phase !== "Registration" || !dates)
    return d.phase === "Setup" ? (
      <>
        <p>
          Registration has not opened yet. Dates will appear on the Schedule
          page.
        </p>
        <Link to="/schedule" className="textLink">
          Schedule <ChevronRight size={16} />
        </Link>
      </>
    ) : (
      <>
        <p>
          Entries for this tournament are closed. Follow the matches on the
          Bracket page.
        </p>
        <Link to="/bracket" className="textLink">
          Bracket <ChevronRight size={16} />
        </Link>
      </>
    );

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
    if (
      dates.slots.some(
        (other) =>
          other.date !== slot.date &&
          dayName(other.date) === dayName(slot.date),
      )
    )
      return (
        new Date(slot.at).toLocaleDateString("en-GB", {
          timeZone: "Africa/Johannesburg",
          weekday: "short",
          day: "numeric",
          month: "short",
        }) +
        " " +
        slot.time
      );
    return dayName(slot.date).slice(0, 3) + " " + slot.time;
  };

  // The first thing still missing, shown under the button so it is clear why it is off.
  const missing = offline
    ? "You're offline. Reconnect to submit."
    : !validName
      ? "Enter a valid public name."
      : dates.slots.length && !slots.length
        ? "Pick at least one qualifier."
        : !friday
          ? "Tick the knockout check-in box."
          : !agreed
            ? "Tick the terms box."
            : "";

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
          ? "Returning reserve priority · " +
            weekDates(d.monday, format).restWeek[0][0]
          : "Public entries · " +
            weekDates(d.monday, format).restWeek[1][0]}{" "}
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
      <p>
        {dates.slots.length
          ? "Choose every slot you can attend."
          : "All four players go straight to the semi-finals."}
      </p>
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
        {knockoutAgreement(format)}
      </Label>
      <EntryTerms format={format} checked={agreed} onChange={agree} />
      {onApple() && !installedApp() ? (
        <p>
          For reminders, add Crinkly to your Home Screen and open Alerts from
          the installed app.
        </p>
      ) : canAsk() && !recentlyDismissed() ? (
        <p>When you submit, you can allow match reminders. This is optional.</p>
      ) : null}
      <Button
        disabled={
          offline ||
          !friday ||
          (!!dates.slots.length && !slots.length) ||
          !validName ||
          !agreed
        }
        onClick={() => {
          agree(false);
          send({
            kind: "join",
            slots,
            name,
            knockouts: true,
            terms: termsVersion,
            ...(preferred && slots.includes(Number(preferred))
              ? { preferred: Number(preferred) }
              : {}),
          });
        }}
      >
        Submit entry
      </Button>
      {missing && <p role="status">{missing}</p>}
    </>
  );
}
