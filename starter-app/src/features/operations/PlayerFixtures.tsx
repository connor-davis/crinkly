// Player fixtures page: day picker, expandable fixture list and arrival rules.
import { useState } from "react";
import type { Match } from "../../app/model";
import { Button } from "../../components/ui/button";
import {
  Accordion,
  AccordionTrigger,
  AccordionItem,
  AccordionContent,
} from "../../components/ui/accordion";
import { Facts, Panel } from "./WorkspaceParts";
import { arrival, raceTo } from "./workspaceHelpers";

// The days of the week shown as buttons. Friday is the default day.
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

// The player's fixtures screen. Pick a day to see its matches and how arrival works.
export function PlayerFixtures({ matches }: { matches: Match[] }) {
  const [day, setDay] = useState("Friday");
  const [expanded, setExpanded] = useState("");

  const visible = matches.filter((match) => match.day === day);

  return (
    <div className="ws-split">
      <Panel title="Match schedule">
        <div className="ws-days" role="group" aria-label="Fixture day">
          {days.map((item) => (
            <Button
              variant="plain"
              key={item}
              type="button"
              aria-label={item}
              aria-pressed={item === day}
              onClick={() => {
                setDay(item);
                setExpanded("");
              }}
            >
              {item.slice(0, 3)}
            </Button>
          ))}
        </div>
        {visible.length ? (
          <Accordion
            className="ws-fixtures"
            type="single"
            collapsible
            value={expanded}
            onValueChange={setExpanded}
          >
            {visible.map((match) => (
              <AccordionItem key={match.id} value={match.id}>
                <AccordionTrigger className="ws-fixture">
                  <span>
                    <strong>{match.time}</strong>
                    <small>{match.id}</small>
                  </span>
                  <span>
                    <strong>{match.a}</strong>
                    <strong>{match.b}</strong>
                  </span>
                  {match.status !== "Scheduled" && (
                    <span className="ws-fixture-score">
                      <strong>{match.x}</strong>
                      <strong>{match.y}</strong>
                    </span>
                  )}
                  <span
                    className={
                      match.status === "Provisional" ? "ws-provisional" : ""
                    }
                  >
                    {match.status}
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="ws-fixture-detail">
                    <p>
                      Table 1 · Best of {raceTo(match) * 2 - 1} · Check in by{" "}
                      {arrival(match)}
                    </p>
                    {match.status === "Approved" && match.x !== match.y && (
                      <p>{match.x > match.y ? match.a : match.b} advances.</p>
                    )}
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        ) : (
          <p>No fixtures available for {day}.</p>
        )}
      </Panel>
      <Panel title="Arrival rules">
        <Facts
          items={[
            [
              "Monday to Thursday",
              "30 minutes of grace from the scheduled start",
            ],
            ["Friday", "All eight winners check in at 17:00. No grace period."],
            ["Single absence", "The present opponent advances 0–0."],
            ["Double absence", "The slot stays vacant for organiser review."],
          ]}
        />
      </Panel>
    </div>
  );
}
