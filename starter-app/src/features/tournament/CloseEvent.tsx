// Reconciliation step that verifies ratings and closes the event.
import { useState } from "react";
import { Disclosure } from "../../components/Disclosure";
import { Label } from "../../components/ui/label";
import { Checkbox } from "../../components/ui/checkbox";
import { Button } from "../../components/ui/button";
import { RatingTable } from "../bracket/RatingTable";
import { RatingGuide } from "../rules/RatingGuide";
import { eventId } from "../../app/demo";
import { ratingReport, type Desk } from "../../domain/desk";
import { useRecord } from "../../app/firebase";
import {
  type Send,
  openIncidents,
  pendingRefunds,
  pendingChoices,
} from "./tournamentShared";
import { ReviewHolds } from "./ReviewHolds";

// Last step of a tournament night: checks ratings and asks the organiser to confirm before finishing.
export function CloseEvent({ d, send }: { d: Desk; send: Send }) {
  // Load the private rating report for this event.
  const report = useRecord(
    "events/" + eventId + "/views/ratings",
    ratingReport,
    { allowMissing: true },
  );

  // Tick box state for the sign-off checkbox.
  const [approved, approve] = useState(false);
  const data = report?.value;

  // Stop here while any incident, refund or credit choice is still open.
  if (openIncidents(d) || pendingRefunds(d) || pendingChoices(d))
    return <ReviewHolds d={d} includeRefunds />;

  // Show a clear message if the rating history cannot be loaded.
  if (report?.error)
    return (
      <p role="alert">
        Rating history unavailable. Reconnect before finishing.
      </p>
    );
  // The ratings must match this week and revision, otherwise rebuild them first.
  if (!data || data.week !== d.monday || data.revision !== d.revision)
    return (
      <Button onClick={() => send({ kind: "rebuild" })}>
        Verify ratings before finishing
      </Button>
    );

  // Everything is verified, so show the sign-off screen.
  return (
    <>
      <h3>Private rating check</h3>
      <p>
        Ratings were checked automatically. Review the balances and counted cash
        before signing off.
      </p>
      <RatingGuide />
      <p>
        {data.played} played matches · {data.rated} rated frames across all
        competitions
      </p>
      <Disclosure title="Review verified balances" className="ratingReview">
        <RatingTable players={data.players} />
      </Disclosure>
      <Label className="choice">
        <Checkbox
          checked={approved}
          onCheckedChange={(v) => approve(v === true)}
        />
        {d.fixtures.at(-1)?.outcome === "Vacancy"
          ? "I verified ratings, returned all due refunds and set aside outstanding R100 credits"
          : "I approve the ratings and confirm R" + d.pot + " in retained fees"}
      </Label>
      <Button
        disabled={!approved || report?.cached}
        onClick={() => send({ kind: "finish" })}
      >
        Confirm reconciliation and finish
      </Button>
    </>
  );
}
