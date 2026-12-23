// The tournament bracket: match boxes, player marks, the round tabs and the prize chart.
import type { Tournament } from "../../app/tournaments";
import { defaultFormat, race, type Format } from "../../domain/format";
import { PrizeTable } from "../tournament/Sponsors";
import { prizePool } from "../../domain/sponsors";
import { eventPrizes } from "../../domain/desk";
import {
  byesFor,
  dayName,
  fieldSize,
  stages,
  ids as fixtureIds,
} from "../../domain/format";
import { Button } from "../../components/ui/button";
import { PublicView } from "../../domain/week";
import { useState, useRef, useContext } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Medal,
  Trophy,
} from "lucide-react";
import type { Match } from "../../app/model";
import { publicBoard } from "../../app/sessionContext";
import "./bracket.css";
import { ScrollArea } from "../../components/ui/scroll-area";

// Colours for the player marks. A name always gets the same colour, based on its letters.
const colours = [
  "#eac150",
  "#66a4e7",
  "#e16857",
  "#bb91ef",
  "#ee9950",
  "#63c9a9",
  "#e781ac",
  "#c4c7ce",
];

// A round player mark with the first letter of the name.
// Slots that are not yet known (winner of a match, open place) show as dashed circles.
export function Mark({ name }: { name: string }) {
  const pending =
    name.endsWith(" winner") || name === "Open place" || name === "Vacant";
  const color =
    colours[Array.from(name).reduce((n, s) => n + s.charCodeAt(0), 0) % 8];
  return (
    <svg className="playerMark" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r="10"
        fill={pending ? "none" : color}
        stroke={pending ? "#828384" : color}
        strokeDasharray={pending ? "3 3" : undefined}
      />
      {!pending && (
        <>
          <path
            d="M3.3 8.4h17.4M3.3 15.6h17.4"
            stroke="#151515"
            strokeWidth="1.4"
          />
          <circle cx="12" cy="12" r="5.4" fill="#171719" />
          <text
            x="12"
            y="15"
            fill="white"
            fontSize="8.7"
            fontWeight="800"
            textAnchor="middle"
          >
            {name[0]}
          </text>
        </>
      )}
    </svg>
  );
}

// A match with its last frame played waits for approval. It is no longer live.
export const liveLabel = (m: Match, format: Format) =>
  Math.max(m.x, m.y) >= race(format, m.id) ? "Awaiting approval" : "Live";

// One match box. It links to the match page and shows the score or the status.
// Public viewers see the box but cannot follow the link.
export function Bout({ m }: { m: Match }) {
  const { format } = useContext(publicBoard);
  return (
    <Link
      disabled={useContext(PublicView)}
      className={"bout " + m.status}
      to="/matches/$matchId"
      params={{ matchId: m.id }}
      title={m.day + " · " + m.status}
    >
      <div className="boutHead">
        <span>
          {m.id} <i>/</i> {m.day.slice(0, 3)} {m.time}
        </span>
        {m.hold ? (
          <b>{m.hold}</b>
        ) : m.status === "Provisional" ? (
          <b>{m.outcome ?? liveLabel(m, format)}</b>
        ) : m.status === "Approved" ? (
          <span>{m.outcome ?? (m.advance ? "Walkover" : "FT")}</span>
        ) : null}
      </div>
      {[m.a, m.b].map((name, i) => {
        const won =
          m.status === "Approved" &&
          m.outcome !== "Vacancy" &&
          (m.advance
            ? m.advance === (i ? "b" : "a")
            : i
              ? m.y > m.x
              : m.x > m.y);
        return (
          <div key={i + name} className={"side" + (won ? " won" : "")}>
            <Mark name={name} />
            <strong>{name}</strong>
            <b key={m.x + "-" + m.y}>
              {m.status === "Scheduled" ||
              m.outcome === "Vacancy" ||
              m.outcome === "Bye"
                ? "–"
                : i
                  ? m.y
                  : m.x}
            </b>
          </div>
        );
      })}
    </Link>
  );
}

// The bracket tree. It shows the knockout day only or all rounds, and scrolls sideways between rounds.
// The tv flag gives a bigger title and hides the view buttons for the screen.
export function Bracket({
  matches,
  full = false,
  tv = false,
}: {
  matches: Match[];
  full?: boolean;
  tv?: boolean;
}) {
  const RoundTitle = full || tv ? "h2" : "h3";
  const { format } = useContext(publicBoard);
  const [all, setAll] = useState(full);
  const [round, setRound] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const every = stages(format);
  const directQuarters = format.balanced && format.bracket === 8;
  const rounds = every.slice(all || directQuarters ? 0 : 1);
  const byes = new Set(
    fixtureIds(format).slice(0, byesFor(format, fieldSize(format, matches))),
  );
  // The knockout view is named after its day, or "Knockouts" when they run over several days.
  const days = new Set(
    format.rounds.slice(1).flatMap((r) => r.days ?? [r.date]),
  );
  const knockouts = days.size === 1 ? dayName([...days][0]) : "Knockouts";

  // Scrolls the tree to round i and marks that round as the current one.
  function move(i: number) {
    const el = scroll.current;
    if (el) {
      const target = el.querySelectorAll<HTMLElement>(".round")[i];
      el.scrollTo({ left: target.offsetLeft, behavior: "instant" });
    }
    setRound(i);
  }

  return (
    <section
      className={
        "bracket " + (all ? "all" : "friday") + (tv ? " screenTree" : "")
      }
      data-round={round}
    >
      <div className="treeTitle">
        {full || tv ? (
          <h1>{tv ? "Championship bracket" : "Tournament bracket"}</h1>
        ) : (
          <h2>Championship bracket</h2>
        )}
        {!tv && !directQuarters && (
          <div className="mode" aria-label="Bracket view">
            {[knockouts, "All rounds"].map((label, i) => (
              <Button
                variant="plain"
                type="button"
                key={label}
                aria-pressed={i === Number(all)}
                onClick={() => {
                  setAll(!!i);
                  move(0);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="roundNav" aria-label="Round navigation">
        <Button
          variant="plain"
          aria-label="Previous round"
          disabled={round === 0}
          onClick={() => move(round - 1)}
        >
          <ChevronLeft />
        </Button>
        {rounds.map(({ name }, i) => (
          <Button
            variant="plain"
            key={name}
            aria-pressed={round === i}
            onClick={() => move(i)}
          >
            {name}
          </Button>
        ))}
        <Button
          variant="plain"
          aria-label="Next round"
          disabled={round === rounds.length - 1}
          onClick={() => move(round + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <ScrollArea
        orientation="horizontal"
        className="treeScroll"
        viewportProps={{
          ref: scroll,
          tabIndex: 0,
          "aria-label": "Tournament bracket, scroll to explore rounds",
          onScroll: (e) => {
            const width =
              e.currentTarget.querySelector<HTMLElement>(".round")?.offsetWidth;
            if (width)
              setRound(
                Math.min(
                  rounds.length - 1,
                  Math.round(e.currentTarget.scrollLeft / width),
                ),
              );
          },
        }}
      >
        <div
          className="tree"
          style={{ "--rounds": rounds.length } as React.CSSProperties}
        >
          {rounds.map(({ name, ids }, r) => (
            <div className="round" data-current={r === round} key={name}>
              <RoundTitle>
                {r === rounds.length - 1 && <Trophy size={17} />}
                {name}
              </RoundTitle>
              {ids.map((id, i) => {
                const m = matches.find((m) => m.id === id);
                return (
                  <div
                    className="node"
                    style={{ "--stage": r, "--row": i } as React.CSSProperties}
                    key={id}
                  >
                    {m ? (
                      <Bout m={m} />
                    ) : (
                      <div className="bout pendingBout">
                        <div className="boutHead">
                          <span>{id}</span>
                        </div>
                        {[0, 1].map((n) => {
                          const prev =
                            every[every.findIndex((s) => s.name === name) - 1];
                          const label = prev
                            ? prev.ids[i * 2 + n] + " winner"
                            : n === 1 && byes.has(id)
                              ? "Bye"
                              : "Open place";
                          return (
                            <div key={n} className="side">
                              <Mark name={label} />
                              <strong>{label}</strong>
                              <b>–</b>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {ids.length > 1 && i % 2 === 0 && (
                      <svg
                        className="branch"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M0 0 H50 V100 H0 M50 50 H100"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          vectorEffect="non-scaling-stroke"
                        />
                        {[
                          m,
                          matches.find((other) => other.id === ids[i + 1]),
                        ].map(
                          (source, index) =>
                            source &&
                            source.status !== "Scheduled" && (
                              <path
                                key={source.id + source.status}
                                className={
                                  source.status === "Approved"
                                    ? "drawPath"
                                    : "livePath"
                                }
                                d={
                                  index
                                    ? "M0 100 H50 V50 H100"
                                    : "M0 0 H50 V50 H100"
                                }
                                fill="none"
                                stroke="#c7a24e"
                                strokeWidth="1.8"
                                vectorEffect="non-scaling-stroke"
                                pathLength="1"
                              />
                            ),
                        )}
                      </svg>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </ScrollArea>
      {!full && !tv && (
        <Link className="textLink" to="/bracket">
          Open full bracket <ArrowRight size={15} />
        </Link>
      )}
    </section>
  );
}

// Formats a number as a rand amount, for example R1,200.
const rand = (n: number) => "R" + n.toLocaleString("en-US");

// The prize chart. It shows the pot split between the champion and the runner-up.
// With no pot given it shows an example with a full field.
export function PrizeChart({
  currentPot,
  final,
  event,
}: {
  event?: Tournament;
  currentPot?: number;
  final?: Match;
}) {
  const example = currentPot === undefined;
  const selected = useContext(publicBoard);
  const format = event
    ? (event.format ?? defaultFormat(event.monday!))
    : selected.format;
  const series = event ? event.series : selected.series;
  const retained =
    currentPot ??
    format.places *
      (format.fee - Math.round((format.fee * format.venueCut) / 100));
  const pot = prizePool(retained, format.sponsors, format.carryIn);
  const { champion, runnerUp, semi, quarter, carry } = eventPrizes(
    retained,
    format.split,
    final,
    format.sponsors,
    format.fee,
    format.carryIn,
  );
  const walkover = final?.outcome === "Walkover";
  const showRunnerUp = !walkover && format.split.length > 1;
  if (series && !event)
    return (
      <PrizeTable
        format={format}
        pot={retained}
        series={series}
        final={final}
      />
    );

  // An abandoned final means no prizes, so show a short message instead of the chart.
  if (final?.outcome === "Vacancy")
    return (
      <section className="prize">
        <h2>No prizes awarded</h2>
        <p>The final was abandoned.</p>
      </section>
    );

  return (
    <section className="prize">
      <h2>
        {series
          ? "Series contribution"
          : event?.phase === "Complete"
            ? "Final prizes"
            : walkover
              ? "Final walkover prize"
              : example
                ? "Potential prizes"
                : "Projected prizes"}
      </h2>
      <div className="prizeData">
        <figure>
          <svg
            viewBox="0 0 120 120"
            role="img"
            aria-label={
              series
                ? "Series contribution " + rand(pot)
                : `${example ? "Full field example" : "Current pot"} ${rand(pot)}. Champion ${rand(champion)}.` +
                  (showRunnerUp ? ` Runner-up share ${rand(runnerUp)}.` : "")
            }
          >
            <circle
              cx="60"
              cy="60"
              r="52"
              stroke="#484b50"
              strokeWidth="8"
              fill="none"
            />
            <circle
              className="arc"
              cx="60"
              cy="60"
              r="52"
              key={pot}
              pathLength={1}
              transform="rotate(-90 60 60)"
              stroke="#e5bc51"
              strokeWidth="8"
              fill="none"
              opacity={pot ? 1 : 0}
              strokeDasharray={
                series && pot
                  ? "1 0"
                  : pot
                    ? `${champion / pot} ${1 - champion / pot}`
                    : "0 1"
              }
            />
          </svg>
          <figcaption>
            {rand(pot)}
            <small>{example ? "Full field" : "Current pot"}</small>
          </figcaption>
        </figure>
        {series ? (
          <p>The whole pot goes into the series.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <div>
              <span>
                <Trophy size={14} /> Champion
              </span>
              <b>{rand(champion)}</b>
            </div>
            {showRunnerUp && (
              <div>
                <span>
                  <Medal size={14} /> Runner-up
                </span>
                <b>{rand(runnerUp)}</b>
              </div>
            )}
            {/* Third and fourth share their prize, as do the quarter-final losers. */}
            {format.split.length > 2 && (
              <div>
                <span>
                  <Medal size={14} /> 3rd and 4th, each
                </span>
                <b>{rand(semi)}</b>
              </div>
            )}
            {format.split.length > 4 && (
              <div>
                <span>
                  <Medal size={14} /> 5th, each
                </span>
                <b>{rand(quarter)}</b>
              </div>
            )}
          </div>
        )}
      </div>
      {!series && carry > 0 && <p>Prize fund carry-over · {rand(carry)}</p>}
      <p>
        {event && !walkover
          ? null
          : walkover
            ? "A final walkover keeps the published prize split. Check confirmed awards with the organiser."
            : example
              ? "Example with " +
                format.places +
                " players paying R" +
                format.fee +
                " each" +
                (format.venueCut
                  ? ", less the venue's " + format.venueCut + "%."
                  : ".")
              : "Based on entry fees received, less refunds."}
      </p>
    </section>
  );
}
