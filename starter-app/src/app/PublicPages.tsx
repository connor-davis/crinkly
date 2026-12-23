import { ClubEmpty, EightBall } from "../components/ClubEmpty";
// The public pages: bracket, schedule, rules, match details, the TV view, and the not-found page.
import { lazy, useContext, useState, useEffect } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Maximize,
  ArrowLeftRight,
  CalendarDays,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { ScrollArea } from "../components/ui/scroll-area";
import { Banner, useSelectedEvent } from "../features/tournament/Banner";
import { TournamentDetails } from "../features/tournament/TournamentDetails";
import { ContactOrganiser } from "../features/tournament/Community";
import { Bracket, liveLabel } from "../features/bracket/Bracket";
import {
  EventSelection,
  TournamentPicker,
} from "../features/tournament/TournamentPicker";
import { PublicView } from "../domain/week";
import { Week } from "../domain/week";
import { knockoutCheckIns } from "../domain/week";
import { dayName, knockoutTimes, slots } from "../domain/format";
import { session, publicBoard } from "./sessionContext";
import { Live, WithMatches } from "./MatchWidgets";

// These pages load on demand, so the first load stays small.
const Schedule = lazy(() =>
  import("../features/matches/MatchPages").then((m) => ({
    default: m.Schedule,
  })),
);
const MatchDetail = lazy(() =>
  import("../features/matches/MatchPages").then((m) => ({
    default: m.MatchDetail,
  })),
);
const PlayingRules = lazy(() =>
  import("../features/matches/MatchPages").then((m) => ({
    default: m.PlayingRules,
  })),
);

// The full bracket page, with a ticker of the latest scores above it.
export function BoardPage() {
  return (
    <EventSelection to="/bracket">
      <SelectedBracket />
    </EventSelection>
  );
}
function EventHeader({ to }: { to: "/bracket" | "/schedule" }) {
  const event = useSelectedEvent();
  const { range, scheduled } = useContext(Week);
  const { format, pot, series, phase, tournaments, name, singleBoard } =
    useContext(publicBoard);
  return (
    <div className="publicEvent">
      <Banner event={event} />
      <div className="publicEventInfo">
        <strong>{name || "Crinkly Waterfall"}</strong>
        <div className="pageOverline">
          <CalendarDays size={15} />
          {scheduled ? range : "Awaiting draw"}
          {phase && <span>{phase}</span>}
        </div>
      </div>
      <div className="publicEventActions">
        {(singleBoard || (tournaments?.length ?? 0) > 1) && (
          <Button asChild variant="outline">
            <Link to={to} search={{ t: undefined }}>
              <ArrowLeftRight />
              Switch tournament
            </Link>
          </Button>
        )}
        <TournamentDetails format={format} pot={pot} series={series} />
      </div>
    </div>
  );
}
function SelectedBracket() {
  const { scheduled } = useContext(Week);
  const guest = useContext(PublicView);
  const { phase, format } = useContext(publicBoard);
  if (phase === "Cancelled") return <CancelledTournament />;
  return (
    <WithMatches>
      {(matches) =>
        !scheduled && !matches.length ? (
          <ClubEmpty />
        ) : (
          <>
            <EventHeader to="/bracket" />
            <Bracket full matches={matches} />
            {matches.some((m) => m.status !== "Scheduled") && (
              <ScrollArea
                orientation="horizontal"
                className="tickerRail"
                viewportProps={{ tabIndex: 0, "aria-label": "Latest scores" }}
              >
                <div className="ticker">
                  {matches
                    .filter((m) => m.status !== "Scheduled")
                    .reverse()
                    .map((m) => (
                      <Link
                        disabled={guest}
                        to="/matches/$matchId"
                        key={m.id}
                        params={{ matchId: m.id }}
                      >
                        <small>
                          {m.status === "Approved"
                            ? m.id + " · FT"
                            : m.id +
                              " · " +
                              (m.hold ?? m.outcome ?? liveLabel(m, format))}
                        </small>
                        <div>
                          {m.a}
                          <b key={"a" + m.x}>
                            {m.outcome === "Vacancy" || m.outcome === "Bye"
                              ? "–"
                              : m.x}
                          </b>
                        </div>
                        <div>
                          {m.b}
                          <b key={"b" + m.y}>
                            {m.outcome === "Vacancy" || m.outcome === "Bye"
                              ? "–"
                              : m.y}
                          </b>
                        </div>
                      </Link>
                    ))}
                </div>
              </ScrollArea>
            )}
          </>
        )
      }
    </WithMatches>
  );
}

function CancelledTournament() {
  return (
    <section className="settings">
      <TournamentPicker />
      <h1>Tournament cancelled</h1>
      <p>
        There are no matches to play. Contact the organiser about any fees you
        paid.
      </p>
      <ContactOrganiser />
    </section>
  );
}

// The playing schedule. Shows the fixtures once they exist, or the planned nights and finals before then.
const matchCount = (n: number) => n + (n === 1 ? " match" : " matches");
export function SchedulePage() {
  return (
    <EventSelection to="/schedule">
      <SelectedSchedule />
    </EventSelection>
  );
}
function SelectedSchedule() {
  const { scheduled, range, dates } = useContext(Week);
  const { format, phase } = useContext(publicBoard);
  if (phase === "Cancelled") return <CancelledTournament />;
  const first = format.rounds[0];
  const nights = first.days ?? [first.date];
  const later = new Set(
    format.rounds.slice(1).flatMap((r) => r.days ?? [r.date]),
  );
  const times = knockoutTimes(format);
  return (
    <>
      {scheduled && <EventHeader to="/schedule" />}
      <WithMatches>
        {(matches) =>
          !scheduled && !matches.length ? (
            <ClubEmpty />
          ) : matches.length ? (
            <Schedule matches={matches} />
          ) : (
            <section className="settings">
              <h1>Playing schedule</h1>
              <p>
                {scheduled ? range : "Dates to be announced"} · SAST · Pairings
                appear after draw approval.
              </p>
              <div className="settingsGrid">
                <section className="settingPanel">
                  <h2>
                    {format.bracket === 8 && format.balanced
                      ? "Quarter-finals"
                      : "Qualifying nights"}
                  </h2>
                  {!slots(format).length && (
                    <p>Four byes. Play starts in the semi-finals.</p>
                  )}
                  {dates
                    .slice(0, slots(format).length ? nights.length : 0)
                    .map(({ day, date, month }, i) => (
                      <div className="timeRow" key={nights[i]}>
                        <div>
                          <strong>
                            {day}
                            {scheduled ? " " + date + " " + month : ""}
                          </strong>
                          <small>
                            {matchCount(
                              slots(format)
                                .filter((s) => s.date === nights[i])
                                .reduce((n, s) => n + s.matches, 0),
                            )}
                          </small>
                        </div>
                        {slots(format)
                          .filter((s) => s.date === nights[i])
                          .map((s) => s.time)
                          .join(" · ")}
                      </div>
                    ))}
                </section>
                <section className="settingPanel">
                  <h2>
                    {later.size === 1
                      ? dayName([...later][0]) + " finals"
                      : "Knockout rounds"}
                  </h2>
                  {[
                    ...knockoutCheckIns(format).map(
                      ({ label, start }, _, checks) => [
                        checks.length === 1
                          ? "Check-in"
                          : label + " · Check-in",
                        start,
                      ],
                    ),
                    ...format.rounds.slice(1).flatMap((r, i) =>
                      (r.days ?? [r.date]).map((date) => [
                        later.size > 1
                          ? r.name +
                            " · " +
                            new Date(date + "T12:00:00").toLocaleDateString(
                              "en-GB",
                              {
                                weekday: "short",
                                day: "numeric",
                                month: "short",
                              },
                            )
                          : r.name,
                        times
                          .filter((t) => t.round === i + 1 && t.date === date)
                          .map((t) => t.time)
                          .join(" · "),
                      ]),
                    ),
                  ].map(([title, time]) => (
                    <div className="timeRow" key={title}>
                      <strong>{title}</strong>
                      {time}
                    </div>
                  ))}
                  <Link to="/bracket" className="textLink">
                    View bracket <ArrowRight size={15} />
                  </Link>
                </section>
              </div>
            </section>
          )
        }
      </WithMatches>
    </>
  );
}

// The rules page. Shows the signed-in role's rules view unless the scores are cached.
export function RulesPage() {
  const { uid, role } = useContext(session);
  const { cached } = useContext(publicBoard);
  return <PlayingRules key={uid} role={cached ? undefined : role} />;
}

// A single match page. Waits for the scores, then shows that match.
export function FixturePage() {
  const { matchId } = useParams({ strict: false });
  return (
    <WithMatches>
      {(matches) => <MatchDetail matches={matches} matchId={matchId ?? ""} />}
    </WithMatches>
  );
}

// The TV view: the live match and the full bracket on a big screen.
function Countdown({ children }: { children: React.ReactNode }) {
  const { format, name, phase } = useContext(publicBoard);
  const start = slots(format)[0]?.at ?? knockoutTimes(format)[0]?.at;
  const [now, setNow] = useState(Date.now);
  const left = Math.max(0, Math.ceil((start - now) / 1000));
  const ticking = left > 0;
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  if (!left && phase === "Playing") return children;
  return (
    <section className="clubCountdown">
      <EightBall state="dates" />
      <h1>{name}</h1>
      <p>{left ? "First match starts in" : "Waiting for play to start"}</p>
      {left > 0 && (
        <div role="timer" className="tvTimer">
          {[
            Math.floor(left / 86400),
            Math.floor(left / 3600) % 24,
            Math.floor(left / 60) % 60,
            left % 60,
          ].map((value, i) => (
            <div key={i}>
              <strong>{String(value).padStart(2, "0")}</strong>
              {["Days", "Hours", "Minutes", "Seconds"][i]}
            </div>
          ))}
        </div>
      )}
      <p>
        {new Intl.DateTimeFormat("en-GB", {
          timeZone: "Africa/Johannesburg",
          dateStyle: "full",
          timeStyle: "short",
        }).format(start)}{" "}
        SAST
      </p>
    </section>
  );
}
export function Cinema() {
  const { name, phase, tournament, loaded, tournaments } =
    useContext(publicBoard);
  const selected = useSearch({ strict: false, select: (s) => s.t });
  const viewing = selected === tournament && !!tournament;
  return (
    <>
      <div className="tvHead">
        <Link to="/" className="textLink">
          <ArrowLeft size={18} /> Overview
        </Link>
        <strong className="wrap-anywhere">
          Crinkly Waterfall · {viewing ? name : "TV view"}
        </strong>
        {selected && (
          <Link to="/tv" className="textLink" search={{ t: undefined }}>
            Switch tournament
          </Link>
        )}
        {document.fullscreenEnabled && (
          <Button
            variant="ghost"
            onClick={() =>
              document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen()
            }
          >
            <Maximize />
            Fullscreen
          </Button>
        )}
      </div>
      {!loaded ? (
        <p role="status">Loading tournaments…</p>
      ) : !selected && !tournaments?.length ? (
        <ClubEmpty />
      ) : (
        <EventSelection to="/tv">
          <WithMatches>
            {(matches) => {
              const current = matches.find((m) => m.status === "Provisional");
              if (phase === "Cancelled") return <h1>Tournament cancelled</h1>;
              const tree = (
                <>
                  {current && <Live m={current} />}
                  <Bracket matches={matches} full tv />
                </>
              );
              const started = matches.some(
                (m) =>
                  m.status !== "Scheduled" &&
                  m.outcome !== "Bye" &&
                  m.outcome !== "Vacancy",
              );
              return ["Registration", "Draw review", "Confirmation"].includes(
                phase ?? "",
              ) ||
                (phase === "Playing" && !started) ? (
                <Countdown key={tournament}>{tree}</Countdown>
              ) : (
                tree
              );
            }}
          </WithMatches>
        </EventSelection>
      )}
    </>
  );
}

// Shown for addresses that do not match any page.
export function Missing() {
  return (
    <div className="notice">
      <h1>Page unavailable</h1>
      <Link className="textLink" to="/">
        Return to the championship
      </Link>
    </div>
  );
}
