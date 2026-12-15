// Staff incidents page: incident worksheet, handling rulings and link to scoring.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import type { Match } from "../../app/model";
import { Button } from "../../components/ui/button";
import { Facts, MatchTool, Note, OptionField, Panel } from "./WorkspaceParts";
import { abnormalReasons } from "./workspaceHelpers";

// The sample incident form. It shows the ruling that applies to the chosen incident type.
function IncidentSheet() {
  const [kind, setKind] = useState("clock");
  const [clock, setClock] = useState("tied");
  const [reason, setReason] = useState("");

  return (
    <>
      <OptionField
        label="Incident type"
        value={kind}
        onChange={setKind}
        options={[
          { value: "clock", label: "Tied clocks" },
          { value: "leader", label: "Clock leader at the time limit" },
          { value: "abnormal", label: "Abnormal frame" },
          { value: "interruption", label: "Unresolved interruption" },
        ]}
      />
      {kind === "clock" && (
        <OptionField
          label="Lag outcome"
          value={clock}
          onChange={setClock}
          options={[
            { value: "tied", label: "Five-minute lag pending" },
            { value: "resolved", label: "Resolved within the lag" },
            { value: "expired", label: "Still unresolved after five minutes" },
          ]}
        />
      )}
      {kind === "abnormal" && (
        <OptionField
          label="Reason for the frame ruling"
          value={reason}
          onChange={setReason}
          options={abnormalReasons}
        />
      )}
      <div className="ws-result" role="status">
        <strong>
          {kind === "interruption" || (kind === "clock" && clock === "expired")
            ? "Suspend for organiser review"
            : kind === "abnormal"
              ? "Abnormal frame ruling"
              : kind === "clock" && clock === "tied"
                ? "Apply the five-minute lag"
                : "Record the official ruling"}
        </strong>
        <p>
          {kind === "abnormal"
            ? "Record the official winner and reason on the match sheet. Skip margin and rating changes."
            : kind === "leader"
              ? "Use the official match clock to identify the winner."
              : kind === "clock"
                ? "Run the lag without adding a frame."
                : "Keep the match suspended until the incident is resolved."}
        </p>
      </div>
    </>
  );
}

// The incidents screen. Staff log what happened, and the page links to scoring for the next step.
export function Incidents({ matches }: { matches: Match[] }) {
  return (
    <div className="ws-split">
      <MatchTool title="Incident worksheet" matches={matches}>
        {() => <IncidentSheet />}
      </MatchTool>
      <Panel title="Handling rulings">
        <Facts
          items={[
            ["Tied clocks", "Allow five minutes of lag"],
            ["Still unresolved", "Suspend the match"],
            ["Abnormal frame", "Winner and reason required"],
          ]}
        />
        <Note>Keep supporting evidence with authorised staff.</Note>
        <Button asChild variant="outline" className="ws-related">
          <Link to="/staff/scoring">
            Open scoring <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </Panel>
    </div>
  );
}
