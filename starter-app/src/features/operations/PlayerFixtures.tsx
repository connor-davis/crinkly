// Player fixtures page: day picker, expandable fixture list and arrival rules.
import { useContext, useState } from "react";
import type { Match } from "../../app/model";
import { publicBoard } from "../../app/sessionContext";
import { Week, knockoutCheckIns } from "../../domain/week";
import { dayName, roundSize, scheduledDate } from "../../domain/format";
import { Button } from "../../components/ui/button";
import {
  Accordion,
  AccordionTrigger,
  AccordionItem,
  AccordionContent,
} from "../../components/ui/accordion";
import { Facts, Panel } from "./WorkspaceParts";
import { arrival, raceTo } from "./workspaceHelpers";

// The player's fixtures screen. Pick a day to see its matches and how arrival works.
export function PlayerFixtures({ matches }: { matches: Match[] }) {
  // The play days shown as buttons. The last day is the default day.
  const days = useContext(Week).dates;
  const { format } = useContext(publicBoard);
  const [selected, setDay] = useState("");
  const day = days.find((d) => d.iso === selected)?.iso ?? days.at(-1)!.iso;
  const [expanded, setExpanded] = useState("");

  const visible = matches.filter(
    (match) => scheduledDate(format, match) === day,
  );

  return (
    <div className="ws-split">
      <Panel title="Match schedule">
        <div className="ws-days" role="group" aria-label="Fixture day">
          {days.map((item) => (
            <Button
              variant="plain"
              key={item.iso}
              type="button"
              aria-label={item.day + " " + item.date + " " + item.month}
              aria-pressed={item.iso === day}
              onClick={() => {
                setDay(item.iso);
                setExpanded("");
              }}
            >
              {item.day.slice(0, 3)} {item.date}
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
                    {match.outcome === "Bye" ? (
                      <p>Bye · no check-in needed.</p>
                    ) : (
                      <p>
                        Best of {raceTo(match, format) * 2 - 1} · Check in by{" "}
                        {arrival(match, format)}
                      </p>
                    )}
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
              dayName(format.rounds[0].date) +
                " to " +
                dayName(format.rounds[0].days!.at(-1)!),
              "30 minutes of grace from the scheduled start",
            ],
            ...knockoutCheckIns(format).map(
              ({ label, start }, _, checks): [string, string] => [
                label,
                (checks.length === 1
                  ? "All " + roundSize(format, 1) * 2 + " winners"
                  : "Players assigned to this day") +
                  " check in at " +
                  start +
                  ". No grace period.",
              ],
            ),
            ["Single absence", "The present opponent advances 0–0."],
            ["Double absence", "The slot stays vacant for organiser review."],
          ]}
        />
      </Panel>
    </div>
  );
}
