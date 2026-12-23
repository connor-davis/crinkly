// Chooses which operations screen to show for the current URL path.

import { ChevronRight } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Bout } from "../bracket/Bracket";
import type { Match } from "../../app/model";
import { arrivalWindow, calendar } from "../../domain/calendar";
import { deadline } from "../matches/matchTime";
import { Attendance } from "./OpsAttendance";
import { Audit } from "./OpsAudit";
import { AdvanceCash, Ledger, PlayerSettlement } from "./OpsPayments";
import { Ratings } from "./OpsRatings";
import { Review, type ReportState } from "./OpsIncidents";
import { Swaps } from "./OpsSwaps";
import {
  ArrivalCorrection,
  FinalReview,
  VacancyReview,
} from "./OpsCaseReviews";
import { formatOf, Panel, type Props } from "./OpsShared";

// Re-exported so existing imports from this file keep working.
export {
  ArrivalCorrection,
  Attendance,
  FinalReview,
  PlayerSettlement,
  VacancyReview,
};

// Renders the one operations page that matches the path. Each case is one screen.
export function Operations({
  path,
  matches,
  d,
  send,
  offline,
  savedIncident,
}: Props & ReportState & { path: string; matches: Match[] }) {
  switch (path) {
    case "/organiser/payments":
      return <Ledger d={d} send={send} />;
    case "/player/swaps":
      return <Swaps d={d} send={send} />;
    case "/staff/attendance":
      return (
        <>
          {d.advanceOptions && <AdvanceCash d={d} send={send} />}
          <Attendance key={d.revision + "/" + offline} d={d} send={send} />
        </>
      );
    case "/staff/incidents":
    case "/organiser/review":
      return (
        <Review
          d={d}
          send={send}
          offline={offline}
          savedIncident={savedIncident}
          admin={path === "/organiser/review"}
        />
      );
    case "/organiser/ratings":
      return <Ratings d={d} send={send} />;
    case "/organiser/audit":
      return <Audit d={d} />;
    case "/player/fixtures": {
      const mine = matches.filter((m) => m.a === d.entry || m.b === d.entry);
      const abandoned =
        d.phase === "Abandoned" ||
        matches.some((m) => m.id === "Final" && m.outcome === "Vacancy");

      return (
        <>
          <PlayerSettlement d={d} send={send} />
          <Panel title="Your schedule">
            {mine.length ? (
              mine.map((m) => {
                // The check-in time uses the desk copy, which knows the slot and any new start.
                const at = d.fixtures.findIndex((f) => f.id === m.id);
                return (
                  <div key={m.id}>
                    <Bout m={m} />
                    {m.status === "Scheduled" &&
                      m.outcome !== "Bye" &&
                      at >= 0 && (
                        <p>
                          Check in by{" "}
                          {deadline(
                            arrivalWindow(
                              calendar(d.monday, formatOf(d)),
                              at,
                              d.fixtures[at],
                            ).cutoff,
                          )}{" "}
                          SAST. If you aren't checked in by then, your opponent
                          can advance.
                        </p>
                      )}
                  </div>
                );
              })
            ) : (
              <p>Fixtures appear here once your place is published.</p>
            )}
          </Panel>
          <Panel title="Your place">
            <p>{d.entry ?? "No entry yet"}</p>
            <strong>
              {d.phase === "Cancelled"
                ? "Tournament cancelled"
                : abandoned
                  ? "Tournament abandoned"
                  : d.declined || d.expired
                    ? "No active place"
                    : d.seat ||
                      (d.reservePosition
                        ? "Reserve list · No. " + d.reservePosition
                        : "Awaiting allocation")}
            </strong>
            {d.seat && !abandoned && (
              <p>
                {d.myPaid
                  ? "R" + formatOf(d).fee + " entry fee received"
                  : d.myCredit
                    ? "R" +
                      (d.myCreditAmount ?? formatOf(d).fee) +
                      " entry credit available"
                    : formatOf(d).fee
                      ? "R" + formatOf(d).fee + " cash entry"
                      : "Free entry"}
              </p>
            )}
            <Link to="/player/receipts" className="textLink">
              Receipts and winnings <ChevronRight />
            </Link>
            <Link to="/player/entry" className="textLink">
              My entry <ChevronRight />
            </Link>
          </Panel>
        </>
      );
    }
    default:
      return null;
  }
}
