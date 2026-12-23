import { Banner, useSelectedEvent } from "../features/tournament/Banner";
import { ClubEmpty } from "../components/ClubEmpty";
// The championship overview page, with its progress, next fixtures, road, and prize panels.
import { useContext } from "react";
import { Link } from "@tanstack/react-router";
import { z } from "zod";
import {
  ArrowLeftRight,
  ArrowRight,
  CalendarDays,
  ChevronRight,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { OverviewDayCheck } from "../features/tournament/DayCheckCard";
import { Account } from "../features/account/Account";
import { Leaderboard } from "../features/bracket/Leaderboard";
import { Bracket, Mark, PrizeChart } from "../features/bracket/Bracket";
import { snapshot } from "../domain/desk";
import { Week } from "../domain/week";
import {
  bestOf,
  dayName,
  fieldSize,
  roundSize,
  slots,
  stages,
  type Format,
} from "../domain/format";
import { knockoutCheckIns } from "../domain/week";
import { eventPath } from "./paths";
import { useRecord } from "./firebase";
import { areas, type Match } from "./model";
import { session, publicBoard } from "./sessionContext";
import { Live, WithMatches } from "./MatchWidgets";

// Shows how many matches are approved, with one bar per match.
function Progress({ matches }: { matches: Match[] }) {
  const count = matches.filter((m) => m.status === "Approved").length;
  return (
    <section className="progressBlock">
      <div className="progressTop">
        <h2>Event progress</h2>
        <strong>
          {count} / {matches.length}
        </strong>
      </div>
      <svg
        viewBox={`0 0 ${Math.max(1, matches.length) * 20} 16`}
        width="100%"
        role="img"
        aria-label={count + " of " + matches.length + " matches approved"}
      >
        {matches.map((m, i) => (
          <rect
            key={m.id}
            className={m.status === "Approved" ? "progressPiece" : ""}
            style={{ animationDelay: i * 55 + "ms" }}
            x={i * 20}
            width="16"
            height="13"
            rx="1"
            fill={
              m.status === "Approved"
                ? "#dfba58"
                : m.status === "Provisional"
                  ? "#ebede8"
                  : "#393b40"
            }
          />
        ))}
      </svg>
      <div className="progressTop">
        <small>First round</small>
        <small>Final</small>
      </div>
    </section>
  );
}

// The champion's name once the final is approved, otherwise 'Pending'.
function champion(matches: Match[]) {
  const m = matches.find((f) => f.id === "Final" && f.status === "Approved");
  return m ? m[m.advance ?? (m.x > m.y ? "a" : "b")] : "Pending";
}

// The next three scheduled matches, or a note that fixtures appear after the draw is approved.
function NextUp({ matches }: { matches: Match[] }) {
  return (
    <section className="upNext">
      <h2>
        {matches.some((m) => m.status === "Scheduled") ? "Up next" : "Schedule"}
      </h2>
      {!matches.length && <p>Fixtures appear after draw approval.</p>}
      {matches
        .filter((m) => m.status === "Scheduled")
        .slice(0, 3)
        .map((m) => (
          <Link key={m.id} to="/matches/$matchId" params={{ matchId: m.id }}>
            <span>
              {m.time}
              <small>{m.id}</small>
            </span>
            <div>
              {[m.a, m.b].map((p, i) => (
                <div key={i}>
                  <Mark name={p} />
                  {p}
                </div>
              ))}
            </div>
            <ChevronRight size={16} />
          </Link>
        ))}
      <Link to="/schedule" className="textLink">
        Full schedule <ArrowRight size={15} />
      </Link>
    </section>
  );
}

// The rounds from qualifiers to the final, with player counts and match lengths.
function Road({ format }: { format: Format }) {
  const rounds = stages(format);
  return (
    <section className="road">
      <div className="flex items-center justify-between gap-3">
        <h2>Road to the final</h2>
        <Link to="/bracket" className="textLink">
          Bracket <ArrowRight size={15} />
        </Link>
      </div>
      <div className="steps">
        {rounds.map(({ name, ids }, i) => (
          <div key={name}>
            <svg viewBox="0 0 116 54" aria-hidden="true">
              {[0, 1].map((j) => (
                <g key={j}>
                  <circle
                    cx="13"
                    cy={11 + j * 32}
                    r="9"
                    fill={i === rounds.length - 1 ? "#e6bb52" : "#505259"}
                  />
                  <path
                    d={"M23 " + (11 + j * 32) + " H54 V27 H90"}
                    pathLength="1"
                    style={{ animationDelay: i * 0.22 + "s" }}
                  />
                </g>
              ))}
              <circle cx="101" cy="27" r="11" fill="#e6bb52" />
              <circle cx="101" cy="27" r="6" fill="#191919" />
            </svg>
            <strong>{name}</strong>
            <span>
              {ids.length * 2} players · Best of {bestOf(format, ids[0])}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

// Shape of the prize summary record: the pot for the current Monday.
const prizeSummary = z.object({
  monday: z.string(),
  pot: z.number().int().nonnegative().safe(),
});

// The prize panel. Shows the projected pot while the event runs, or the final prize chart.
function CurrentPrizes() {
  const {
    phase,
    monday,
    matches,
    tournament,
    pot: publishedPot,
  } = useContext(publicBoard);
  const { role } = useContext(session);

  const final = matches?.find(
    (m) => m.id === "Final" && m.status === "Approved",
  );
  const abandoned = final?.outcome === "Vacancy";
  const active =
    !abandoned &&
    (final?.outcome === "Walkover" ||
      (phase &&
        !["Complete", "Abandoned", "Cancelled", "Setup"].includes(phase)));

  const summary = useRecord(
    active && role && tournament
      ? eventPath(tournament) + "/views/prizes"
      : undefined,
    prizeSummary,
  );

  // Tournaments created before the member projection get it on the next decision.
  const legacy = useRecord(
    active && role === "organiser" && tournament && summary?.error
      ? eventPath(tournament) + "/views/organiser"
      : undefined,
    snapshot,
  );

  if (abandoned) return <PrizeChart final={final} />;
  if (phase === "Cancelled") return null;
  if (!active)
    return (
      <PrizeChart
        currentPot={phase === "Complete" ? publishedPot : undefined}
        final={final}
      />
    );

  // The pot is the summary value, or a fallback read from the older organiser record.
  const pot =
    summary?.value ?? prizeSummary.safeParse(legacy?.value?.desk).data;
  if (!pot || pot.monday !== monday)
    return (
      <section className="prize">
        <h2>Projected prizes</h2>
        <p role="status">
          {summary?.error
            ? "Current pot unavailable."
            : "Waiting for the current pot…"}
        </p>
      </section>
    );
  return <PrizeChart currentPot={pot.pot} final={final} />;
}

// The championship overview: the cover, the live match, the bracket, and a side rail with progress, fixtures, leaderboard and prizes.
export function Championship() {
  const event = useSelectedEvent();
  const { range, scheduled } = useContext(Week);
  const { phase, format, name, tournaments } = useContext(publicBoard);
  const { role, installed, installError, uid } = useContext(session);

  if (installed === undefined)
    return (
      <p role="status">
        {installError ? "Installation unavailable" : "Connecting…"}
      </p>
    );
  if (!installed) return <Account setup />;

  const destination = role ? areas[role][1][0] : "/account";
  const next =
    role === "organiser"
      ? !phase
        ? "Create tournament"
        : "Run tournament"
      : role === "player"
        ? phase === "Registration"
          ? "Enter tournament"
          : "My entry"
        : role === "staff"
          ? "Match desk"
          : uid
            ? "My account"
            : "Sign in";

  return (
    <WithMatches>
      {(matches) => {
        if (!scheduled && !matches.length && role !== "organiser")
          return (
            <div className="overview">
              <div className="boardMain">
                <ClubEmpty>
                  <Link to="/rules" className="textLink">
                    Playing rules <ArrowRight size={16} />
                  </Link>
                </ClubEmpty>
              </div>
              <aside className="dashboardRail">
                <Leaderboard compact />
              </aside>
            </div>
          );
        const current = matches.find((m) => m.status === "Provisional");
        const abandoned = matches.some(
          (m) => m.id === "Final" && m.outcome === "Vacancy",
        );
        return (
          <div className="overview">
            <div className="boardMain">
              <section className="cover eventCover">
                <Banner event={event} />
                <div className="coverCopy">
                  <span>
                    <CalendarDays size={16} />
                    {scheduled ? range : "Dates to be announced"}
                  </span>
                  <h1 className="wrap-anywhere">
                    {name || (
                      <>
                        Pool
                        <br />
                        Championship
                      </>
                    )}
                  </h1>
                  <p>
                    Crinkly Waterfall <i />{" "}
                    {scheduled && (
                      <>
                        {fieldSize(format, matches)} players <i />
                      </>
                    )}{" "}
                    Singles
                  </p>
                </div>
                {(tournaments?.length ?? 0) > 1 && (
                  <Button asChild variant="outline">
                    <Link to="/bracket" search={{ t: undefined }}>
                      <ArrowLeftRight />
                      Switch tournament
                    </Link>
                  </Button>
                )}
                {current && <Live m={current} />}
                {!current && (
                  <div className="eventCall">
                    <div>
                      <strong>
                        {phase === "Cancelled"
                          ? "Tournament cancelled"
                          : abandoned || phase === "Abandoned"
                            ? "Tournament abandoned · No title or prizes"
                            : phase === "Complete" || phase === "Reconciliation"
                              ? "Champion · " + champion(matches)
                              : phase === "Playing"
                                ? "Tournament in progress"
                                : phase === "Confirmation"
                                  ? "Draw published"
                                  : phase === "Registration"
                                    ? "Registration"
                                    : phase === "Draw review"
                                      ? "Draw under review"
                                      : role === "organiser"
                                        ? "Plan the next championship"
                                        : "Next tournament"}
                      </strong>
                      <p>
                        {!phase
                          ? role === "organiser"
                            ? "Pick dates to set the tournament fixtures."
                            : "Dates will be announced here."
                          : phase === "Registration"
                            ? "Select every qualifier you can attend."
                            : phase === "Confirmation"
                              ? "Check your pairing and confirm your place."
                              : scheduled
                                ? range
                                : "Crinkly Waterfall"}
                      </p>
                    </div>
                    <Button asChild>
                      <Link to={destination}>
                        {next}
                        <ArrowRight size={16} />
                      </Link>
                    </Button>
                  </div>
                )}
              </section>
              {role === "player" && <OverviewDayCheck />}
              {scheduled && phase !== "Cancelled" && !matches.length && (
                <Road format={format} />
              )}
              {matches.length > 0 && (
                <Bracket
                  matches={matches}
                  full={
                    phase === "Playing" &&
                    matches
                      .slice(0, roundSize(format, 0))
                      .some((m) => m.status !== "Approved")
                  }
                />
              )}
            </div>
            <aside className="dashboardRail">
              {matches.length > 0 && <Progress matches={matches} />}
              {matches.length ? (
                <NextUp matches={matches} />
              ) : !scheduled || phase === "Cancelled" ? null : (
                <section className="upNext eventFacts">
                  <h2>Playing schedule</h2>
                  <dl>
                    {Array.from(new Set(slots(format).map((s) => s.date))).map(
                      (date) => (
                        <div key={date}>
                          <dt>
                            {dayName(date).slice(0, 3)} {Number(date.slice(8))}{" "}
                            · {format.rounds[0].name}
                          </dt>
                          <dd>
                            {slots(format)
                              .filter((s) => s.date === date)
                              .map((s) => s.time)
                              .join(" & ")}
                          </dd>
                        </div>
                      ),
                    )}
                    {knockoutCheckIns(format).map(({ date, label, start }) => (
                      <div key={date}>
                        <dt>{label} · Check-in</dt>
                        <dd>{start} sharp</dd>
                      </div>
                    ))}
                    <div>
                      <dt>Entry per player</dt>
                      <dd>
                        {format.fee ? "R" + format.fee + " cash" : "Free"}
                      </dd>
                    </div>
                  </dl>
                  <Link to="/schedule" className="textLink">
                    Full schedule <ArrowRight size={15} />
                  </Link>
                </section>
              )}
              <Leaderboard compact />
              {scheduled && <CurrentPrizes />}
            </aside>
          </div>
        );
      }}
    </WithMatches>
  );
}
