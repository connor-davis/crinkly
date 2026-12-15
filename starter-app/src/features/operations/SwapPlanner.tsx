// Player swap planner page: qualifier slot comparison, swap window and per-player availability checks.
import { useContext, useState } from "react";
import type { Match } from "../../app/model";
import { publicBoard } from "../../app/sessionContext";
import { Choice } from "../../components/Choice";
import { Label } from "../../components/ui/label";
import { Check, Facts, FixtureField, Note, Panel } from "./WorkspaceParts";
import { demoCalendar, isQualifier, localDate } from "./workspaceHelpers";

// The swap planner. Players compare two qualifier slots and check both players can make the new times.
export function SwapPlanner({ matches }: { matches: Match[] }) {
  const { format } = useContext(publicBoard);
  const qualifiers = matches.filter((match) => isQualifier(match, format));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const first = qualifiers.find((match) => match.id === from);
  const second = qualifiers.find((match) => match.id === to);

  return (
    <div className="ws-split">
      <Panel title="Compare qualifying slots">
        <FixtureField
          matches={qualifiers}
          value={from}
          onChange={(id) => {
            setFrom(id);
            if (id === to) setTo("");
          }}
          label="Current fixture"
        />
        <FixtureField
          matches={qualifiers.filter((match) => match.id !== from)}
          value={to}
          onChange={setTo}
          label="Proposed fixture"
        />
        {first && second && (
          <SwapDetails
            key={first.id + "/" + second.id}
            first={first}
            second={second}
          />
        )}
      </Panel>
      <Panel title="Swap window">
        <Facts
          items={[
            ["Demo swap deadline", localDate(demoCalendar.swapDeadline)],
            ["Demo final lock", localDate(demoCalendar.lock)],
            [
              "Group start",
              format.rounds[0].start +
                " for the qualifier slots on the same day",
            ],
          ]}
        />
        <p>
          Each player consents to the exact proposal. The organiser checks both
          groups are still open and that neither fixture has a result.
        </p>
        <Note>
          Emergency changes need a reason and organiser review before either
          group starts.
        </Note>
      </Panel>
    </div>
  );
}

// The detail part of the swap planner. Each player's seat and availability are checked here.
function SwapDetails({ first, second }: { first: Match; second: Match }) {
  const [firstSeat, setFirstSeat] = useState("a");
  const [secondSeat, setSecondSeat] = useState("a");
  const [canMove, setCanMove] = useState([false, false]);

  const firstPlayer = firstSeat === "a" ? first.a : first.b;
  const secondPlayer = secondSeat === "a" ? second.a : second.b;
  const blocked = first.status !== "Scheduled" || second.status !== "Scheduled";

  return (
    <>
      <div className="ws-pair">
        <Label className="ws-field">
          <span>Player in {first.id}</span>
          <Choice
            label={"Player in " + first.id}
            value={firstSeat}
            onChange={(v) => {
              setFirstSeat(v);
              setCanMove([false, canMove[1]]);
            }}
            options={[
              { value: "a", label: first.a },
              { value: "b", label: first.b },
            ]}
          />
        </Label>
        <Label className="ws-field">
          <span>Player in {second.id}</span>
          <Choice
            label={"Player in " + second.id}
            value={secondSeat}
            onChange={(v) => {
              setSecondSeat(v);
              setCanMove([canMove[0], false]);
            }}
            options={[
              { value: "a", label: second.a },
              { value: "b", label: second.b },
            ]}
          />
        </Label>
      </div>
      <Check
        checked={canMove[0]}
        onChange={(checked) => setCanMove([checked, canMove[1]])}
      >
        {firstPlayer} can play {second.day} at {second.time}
      </Check>
      <Check
        checked={canMove[1]}
        onChange={(checked) => setCanMove([canMove[0], checked])}
      >
        {secondPlayer} can play {first.day} at {first.time}
      </Check>
      <div className="ws-result" role="status">
        <strong>
          {blocked
            ? "Swap blocked by match status"
            : canMove.every(Boolean)
              ? "Available for both proposed slots"
              : "Availability check pending"}
        </strong>
        <p>
          {blocked
            ? "Both fixtures must be scheduled and have no recorded result."
            : "Verified consent and organiser approval are required before any fixture changes."}
        </p>
      </div>
    </>
  );
}
