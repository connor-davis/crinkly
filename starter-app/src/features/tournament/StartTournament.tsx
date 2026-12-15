// Button that starts the next tournament, gated on the review holds and a valid Monday.
import { Button } from "../../components/ui/button";
import type { Desk } from "../../domain/desk";
import { type Send, openIncidents, pendingRefunds } from "./tournamentShared";
import { ReviewHolds } from "./ReviewHolds";
import { validMonday } from "./WeekPicker";

// Every staff member and organiser can run any night, so starting needs no rota.
// Button to start the tournament. It stays off until the week is valid and no holds remain.
export function StartTournament({
  d,
  monday,
  send,
  children,
}: {
  d: Desk;
  monday: string;
  send: Send;
  children?: string;
}) {
  return (
    <>
      <ReviewHolds d={d} includeRefunds />
      <Button
        disabled={!validMonday(monday) || openIncidents(d) || pendingRefunds(d)}
        onClick={() => send({ kind: "start", monday })}
      >
        {children}
      </Button>
    </>
  );
}
