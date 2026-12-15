// Staff attendance page: check-in sheet for qualifier and quarter-final fixtures with deadline rules.
import { useState } from "react";
import { Clock3 } from "lucide-react";
import type { Match } from "../../app/model";
import { Facts, MatchTool, Note, OptionField, Panel } from "./WorkspaceParts";
import { arrival, isQualifier } from "./workspaceHelpers";

// The three check-in choices for each player. An empty value means staff have not decided yet.
const checkInOptions = [
  { value: "", label: "Awaiting check-in" },
  { value: "present", label: "Present by deadline" },
  { value: "absent", label: "Absent at deadline" },
];

// One check-in card for a match. The outcome text updates as staff pick each player's status.
function AttendanceSheet({ match }: { match: Match }) {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");

  const outcome =
    !left || !right
      ? "Check-in incomplete"
      : left === right
        ? left === "present"
          ? "Both players present"
          : "Vacant slot · organiser review"
        : (left === "present" ? match.a : match.b) + " advances 0–0";

  return (
    <>
      <Facts
        items={[
          ["Check-in by", arrival(match)],
          ["Grace period", match.day === "Friday" ? "None" : "30 minutes"],
        ]}
      />
      <div className="ws-pair">
        <OptionField
          label={match.a}
          value={left}
          onChange={setLeft}
          options={checkInOptions}
        />
        <OptionField
          label={match.b}
          value={right}
          onChange={setRight}
          options={checkInOptions}
        />
      </div>
      <div className="ws-result" role="status">
        <strong>{outcome}</strong>
        <p>Local preview based on the arrival statuses above.</p>
      </div>
    </>
  );
}

// The check-in page. Staff use the cards to record who turned up by the deadline.
export function Attendance({ matches }: { matches: Match[] }) {
  return (
    <div className="ws-split">
      <MatchTool
        title="Check-in sheet"
        matches={matches.filter(
          (match) => isQualifier(match) || /^QF[1-4]$/.test(match.id),
        )}
      >
        {(match) => <AttendanceSheet match={match} />}
      </MatchTool>
      <Panel title="At the deadline">
        <Facts
          items={[
            ["One player present", "Present player advances 0–0"],
            ["Both absent", "Keep the slot vacant for organiser review"],
            ["Friday replacements", "None"],
          ]}
        />
        <Note icon={Clock3}>
          Check in all eight Friday players by 17:00. Use the quarter-final
          fixtures to find their scheduled pairings.
        </Note>
      </Panel>
    </div>
  );
}
