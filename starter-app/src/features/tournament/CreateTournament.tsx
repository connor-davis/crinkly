// A small form that creates a tournament: a name, a Monday and whether others may share the dates.
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { tournamentName, type Desk } from "../../domain/desk";
import { ReviewHolds } from "./ReviewHolds";
import { type Send, openIncidents, pendingRefunds } from "./tournamentShared";
import { MondayPicker, WeekPlan, firstMonday, validMonday } from "./WeekPicker";

// The create form. The worker checks the dates again, and refuses a clash.
// When the finished tournament is given, open incidents and refunds hold the button back.
export function CreateTournament({ send, d }: { send: Send; d?: Desk }) {
  // What the organiser has typed or picked so far.
  const [name, setName] = useState("");
  const [draft, setMonday] = useState<string>();
  const [allowOverlap, setAllowOverlap] = useState(false);

  // The Monday is the picked one, or the first Monday with a full registration window.
  const earliest = firstMonday("");
  const monday = draft && draft >= earliest ? draft : earliest;
  const valid = tournamentName.safeParse(name).success;

  return (
    <>
      <h2>New tournament</h2>
      <p>16 singles players · 8 qualifiers · R100 cash entry</p>
      <Label className="grid gap-1">
        Tournament name
        <Input
          value={name}
          maxLength={40}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
      </Label>
      <MondayPicker
        previous=""
        value={monday}
        label="Competition Monday"
        onChange={setMonday}
      />
      {!validMonday(monday) && (
        <p role="alert">Choose a Monday to begin the competition week.</p>
      )}
      <Label className="choice">
        <Checkbox
          checked={allowOverlap}
          onCheckedChange={(v) => setAllowOverlap(v === true)}
        />
        Allow other tournaments on these dates
      </Label>
      <WeekPlan monday={validMonday(monday) ? monday : earliest} />
      {d && <ReviewHolds d={d} includeRefunds />}
      <Button
        disabled={
          !valid ||
          !validMonday(monday) ||
          (!!d && (openIncidents(d) || pendingRefunds(d)))
        }
        onClick={() =>
          send({ kind: "create", name: name.trim(), monday, allowOverlap })
        }
      >
        Create tournament
      </Button>
    </>
  );
}
