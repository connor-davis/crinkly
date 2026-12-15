// Banner listing open incidents, refunds and credit choices that block the next step.
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { Desk } from "../../domain/desk";
import {
  openIncidents,
  pendingRefunds,
  pendingChoices,
} from "./tournamentShared";

// Shows a link for each open item that blocks the next step. Refunds and choices only show when includeRefunds is set.
export function ReviewHolds({
  d,
  includeRefunds = false,
}: {
  d: Desk;
  includeRefunds?: boolean;
}) {
  // Check each kind of hold once.
  const incidents = openIncidents(d);
  const refunds = includeRefunds && pendingRefunds(d);
  const choices = includeRefunds && pendingChoices(d);

  // Nothing is blocking, so show nothing.
  if (!incidents && !refunds && !choices) return null;
  return (
    <div role="status">
      {incidents && (
        <p>
          <Link to="/organiser/review" className="textLink">
            Resolve open incidents <ChevronRight size={16} />
          </Link>{" "}
          before continuing.
        </p>
      )}
      {refunds && (
        <p>
          <Link to="/organiser/payments" className="textLink">
            Record outstanding refunds <ChevronRight size={16} />
          </Link>{" "}
          after returning cash.
        </p>
      )}
      {choices && (
        <p>
          <Link to="/organiser/payments" className="textLink">
            Review outstanding refund or credit choices{" "}
            <ChevronRight size={16} />
          </Link>{" "}
          before finishing.
        </p>
      )}
    </div>
  );
}
