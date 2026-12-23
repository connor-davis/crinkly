// Staff attendance page: check-in sheet for qualifier and quarter-final fixtures with deadline rules.
import { useState } from "react";
import { useContext } from "react";
import { Clock3 } from "lucide-react";
import type { Match } from "../../app/model";
import { publicBoard } from "../../app/sessionContext";
import { knockoutCheckIns } from "../../domain/week";
import { ids, roundSize, roundStart } from "../../domain/format";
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
  const { format } = useContext(publicBoard);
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
          ["Check-in by", arrival(match, format)],
          ["Grace period", isQualifier(match, format) ? "30 minutes" : "None"],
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
  const { format } = useContext(publicBoard);
  const checks = knockoutCheckIns(format);
  const days = checks.length === 1 ? checks[0].label : "Knockout";
  // The roll call covers the first two rounds, but not the final.
  const roll = ids(format).slice(0, roundStart(format, 2));
  return (
    <div className="ws-split">
      <MatchTool
        title="Check-in sheet"
        matches={matches.filter(
          (match) => match.id !== "Final" && roll.includes(match.id),
        )}
      >
        {(match) => <AttendanceSheet match={match} />}
      </MatchTool>
      <Panel title="At the deadline">
        <Facts
          items={[
            ["One player present", "Present player advances 0–0"],
            ["Both absent", "Keep the slot vacant for organiser review"],
            [days + " replacements", "None"],
          ]}
        />
        <Note icon={Clock3}>
          {checks.length === 1
            ? "Check in all " +
              roundSize(format, 1) * 2 +
              " " +
              days +
              " players by " +
              checks[0].start
            : "Check in each group on its assigned day. " +
              checks.map((c) => c.label + " by " + c.start).join(", ")}
          . Use the {format.rounds[1].name.toLowerCase().replace(/s$/, "")}{" "}
          fixtures to find their scheduled pairings.
        </Note>
      </Panel>
    </div>
  );
}
