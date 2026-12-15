// Incident reporting and the organiser review screen.

import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { Bout } from "../bracket/Bracket";
import { Explanation, Panel, type Props } from "./OpsShared";
import {
  ArrivalCorrection,
  FinalReview,
  VacancyReview,
} from "./OpsCaseReviews";
import { SwapItem, useSwapWindow } from "./OpsSwaps";

// What the incident screen needs to know: whether the device is offline and the last saved incident.
export type ReportState = { offline: boolean; savedIncident?: string };

// Keep private notes in the current screen only. A server-confirmed incident
// remounts this form. An interrupted or rejected submission leaves it intact.
function IncidentDraft({ d, send, offline }: Props & { offline: boolean }) {
  const match = d.phase === "Playing" ? d.fixtures[d.current]?.id : "Event";
  const [draft, setDraft] = useState({ match, text: "" });
  const changed = !!draft.text && draft.match !== match;

  if (!d.monday || ["Complete", "Abandoned"].includes(d.phase) || !match)
    return null;
  return (
    <div className="space-y-3">
      <Label>
        Incident details
        <Textarea
          rows={3}
          maxLength={240}
          value={draft.text}
          aria-describedby="incident-help"
          onChange={(e) =>
            setDraft({
              match: draft.text && e.target.value ? draft.match : match,
              text: e.target.value,
            })
          }
        />
      </Label>
      <p id="incident-help">
        {match === "Event" ? "Event report" : "Reporting " + match} · Include
        only the facts needed for review.
      </p>
      {offline && (
        <p role="status">
          Unsent draft. Leaving this page discards it. Reconnect and submit when
          ready.
        </p>
      )}
      {changed && (
        <div className="space-y-2">
          <p role="alert">
            This draft was for {draft.match}. Check the details before reporting
            it under {match}.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={offline}
            onClick={() => setDraft({ ...draft, match })}
          >
            Use draft for {match}
          </Button>
        </div>
      )}
      <Button
        disabled={offline || changed || draft.text.trim().length < 3}
        onClick={() => send({ kind: "incident", reason: draft.text.trim() })}
      >
        Submit incident
      </Button>
    </div>
  );
}

// The incident screen. Organisers (admins) see decisions and the incident log; others see their own reports.
export function Review({
  d,
  send,
  admin,
  offline,
  savedIncident,
}: Props & ReportState & { admin: boolean }) {
  const timing = useSwapWindow(d);
  const fixture = d.fixtures[d.current];

  return (
    <>
      <Panel title={admin ? "Decisions" : "Report an incident"}>
        {admin ? (
          <fieldset disabled={offline} className="flex min-w-0 flex-col gap-4">
            {d.phase === "Playing" &&
              fixture?.id === "Final" &&
              fixture.status === "Scheduled" &&
              !d.clock && <FinalReview key={fixture.id} d={d} send={send} />}
            {fixture?.id !== "Final" &&
              fixture?.hold &&
              ["Vacant", "Bye review", "Decision required"].includes(
                fixture.hold,
              ) && <VacancyReview key={fixture.id} d={d} send={send} />}
            <ArrivalCorrection
              key={"arrival-" + fixture?.id}
              d={d}
              send={send}
            />
            <p>
              Each approved exchange updates both fixtures and preserves receipt
              ownership.
            </p>
            {!d.swaps?.length && <p>No swap requests.</p>}
            {d.swaps?.map((r) => (
              <SwapItem
                key={r.proposal}
                timing={timing}
                record={r}
                send={send}
                admin
              />
            ))}
            {fixture && d.phase === "Playing" && (
              <>
                <Bout m={fixture} />
                <p>{fixture.hold ?? fixture.status}</p>
                <Link to="/organiser/tournament" className="textLink">
                  Review result <ChevronRight />
                </Link>
              </>
            )}
          </fieldset>
        ) : (
          <p>
            Open incidents hold draw lock and result approval until reviewed.
          </p>
        )}
        <IncidentDraft
          key={savedIncident}
          d={d}
          send={send}
          offline={offline}
        />
      </Panel>
      <Panel title={admin ? "Incident log" : "Your incident reports"}>
        {d.issues?.length ? (
          d.issues.map((i) => (
            <div className="recordLine" key={i.id}>
              <strong>
                {i.match} · #{i.id}
              </strong>
              <p>{i.reason}</p>
              {i.decision ? (
                <small>Reviewed · {i.decision}</small>
              ) : admin ? (
                <fieldset disabled={offline} className="min-w-0">
                  <Explanation
                    label="Resolution"
                    act="Record resolution"
                    submit={(reason) =>
                      send({ kind: "resolve", id: i.id, reason })
                    }
                  />
                </fieldset>
              ) : (
                <small>Pending review</small>
              )}
            </div>
          ))
        ) : (
          <p>No incidents reported.</p>
        )}
      </Panel>
    </>
  );
}
