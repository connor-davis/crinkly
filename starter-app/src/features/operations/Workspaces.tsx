// Workspace router: picks the screen for each workspace path and renders the shared page frame.
import { Clock3 } from "lucide-react";
import type { ReactNode } from "react";
import type { Match } from "../../app/model";
import { Registration } from "../tournament/Registration";
import { Draft, Facts, Panel } from "./WorkspaceParts";
import { PlayerFixtures } from "./PlayerFixtures";
import { SwapPlanner } from "./SwapPlanner";
import { Attendance } from "./AttendancePage";
import { Scoring } from "./ScoringPage";
import { Incidents } from "./IncidentsPage";
import { Draw } from "./DrawPage";
import { Payments } from "./PaymentsPage";
import { Review } from "./ReviewPage";
import { Ratings } from "./RatingsPage";
import { Audit } from "./AuditPage";
import "./workspaces.css";

// What the workspace router needs: the current path, the signed-in user and the fixtures.
type WorkspaceProps = {
  path: string;
  uid: string;
  matches: Match[];
};

// The frame each workspace screen sits in. It adds the heading, the time zone note and an optional draft notice.
function Page({
  title,
  children,
  draft = false,
}: {
  title?: string;
  children: ReactNode;
  draft?: boolean;
}) {
  return (
    <div className="workspace">
      {title && (
        <div className="ws-heading">
          <h2>{title}</h2>
          <p>
            <Clock3 size={15} aria-hidden="true" /> Johannesburg time
          </p>
        </div>
      )}
      {draft && <Draft />}
      {children}
    </div>
  );
}

// Picks the screen for the current path. Unknown paths show a placeholder settings page.
export function Workspace({ path, uid, matches }: WorkspaceProps) {
  switch (path.replace(/\/$/, "")) {
    case "/player/register":
      return (
        <Page title="Registration">
          <div className="ws-split">
            <section className="ws-panel ws-registration">
              <Registration key={uid} uid={uid} />
            </section>
            <Panel title="Registration schedule">
              <Facts
                items={[
                  ["Returning reserves", "Monday 12:00 to Tuesday 20:00"],
                  ["Public registration", "Wednesday 12:00 to Thursday 20:00"],
                  ["Approved draw release", "Friday 12:00"],
                  ["Ordinary swaps close", "Sunday 18:00"],
                  ["Final lock", "Sunday 20:00"],
                ]}
              />
              <p>
                Choose at least one qualifying slot and confirm you can check in
                on the knockout day.
              </p>
            </Panel>
          </div>
        </Page>
      );
    case "/player/fixtures":
      return (
        <Page title="Fixtures">
          <PlayerFixtures matches={matches} />
        </Page>
      );
    case "/player/swaps":
      return (
        <Page title="Swap planner" draft>
          <SwapPlanner matches={matches} />
        </Page>
      );
    case "/staff/attendance":
      return (
        <Page title="Attendance" draft>
          <Attendance matches={matches} />
        </Page>
      );
    case "/staff/scoring":
      return (
        <Page title="Scoring" draft>
          <Scoring matches={matches} />
        </Page>
      );
    case "/staff/incidents":
      return (
        <Page title="Incidents" draft>
          <Incidents matches={matches} />
        </Page>
      );
    case "/organiser/draw":
      return (
        <Page title="Draw & reserves" draft>
          <Draw />
        </Page>
      );
    case "/organiser/payments":
      return (
        <Page title="Payments" draft>
          <Payments />
        </Page>
      );
    case "/organiser/review":
      return (
        <Page title="Decision review" draft>
          <Review />
        </Page>
      );
    case "/organiser/ratings":
      return (
        <Page title="Rating replay" draft>
          <Ratings />
        </Page>
      );
    case "/organiser/audit":
      return (
        <Page title="Audit checks" draft>
          <Audit />
        </Page>
      );
    default:
      return (
        <Page title="Settings">
          <p>This settings page is unavailable.</p>
        </Page>
      );
  }
}
