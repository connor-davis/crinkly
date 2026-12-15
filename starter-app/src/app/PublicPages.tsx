// The public pages: bracket, schedule, rules, match details, the TV view, and the not-found page.
import { lazy, useContext } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Maximize, Trophy } from "lucide-react";
import { Button } from "../components/ui/button";
import { ScrollArea } from "../components/ui/scroll-area";
import { TournamentDetails } from "../features/tournament/TournamentDetails";
import { Bracket } from "../features/bracket/Bracket";
import { TournamentPicker } from "../features/tournament/TournamentPicker";
import { PublicView } from "../domain/week";
import { Week } from "../domain/week";
import { dayName, knockoutTimes, slots } from "../domain/format";
import { live } from "./firebase";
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
  const { range, scheduled } = useContext(Week);
  const guest = useContext(PublicView);
  const { format, pot, series } = useContext(publicBoard);
  return (
    <WithMatches>
      {(matches) => (
        <>
          <TournamentPicker />
          <div className="pageOverline">
            <Trophy size={15} /> Crinkly Waterfall ·{" "}
            {scheduled ? range : "Awaiting draw"}
          </div>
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
                          : m.id + " · " + (m.hold ?? m.outcome ?? "Live")}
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
          <Bracket full matches={matches} />
          <TournamentDetails format={format} pot={pot} series={series} />
        </>
      )}
    </WithMatches>
  );
}

// The playing schedule. Shows the fixtures once they exist, or the planned nights and finals before then.
export function SchedulePage() {
  const { scheduled, range, dates } = useContext(Week);
  const { format } = useContext(publicBoard);
  const first = format.rounds[0];
  const nights = first.days ?? [first.date];
  const later = new Set(format.rounds.slice(1).map((r) => r.date));
  const times = knockoutTimes(format);
  return (
    <>
      <TournamentPicker />
      <WithMatches>
        {(matches) =>
          matches.length ? (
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
                  <h2>Qualifying nights</h2>
                  {dates
                    .slice(0, nights.length)
                    .map(({ day, date, month }, i) => (
                      <div className="timeRow" key={day}>
                        <div>
                          <strong>
                            {day}
                            {scheduled ? " " + date + " " + month : ""}
                          </strong>
                          <small>
                            {slots(format).filter((s) => s.date === nights[i])
                              .length * first.tables}{" "}
                            matches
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
                    ["Check-in", format.rounds[1].start],
                    ...format.rounds.slice(1).map((r, i) => [
                      r.name,
                      times
                        .filter((t) => t.round === i + 1)
                        .map((t) => t.time)
                        .join(" · "),
                    ]),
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
      {scheduled && (
        <section className="settingPanel mt-5">
          <h2>On duty</h2>
          <div className="timeRow">
            <strong>Every night</strong>
            Crinkly staff
          </div>
        </section>
      )}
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
export function Cinema() {
  return (
    <WithMatches>
      {(matches) => {
        const current = matches.find((m) => m.status === "Provisional");
        return (
          <>
            <div className="tvHead">
              <Link to="/" className="textLink">
                <ArrowLeft size={18} />
                Overview
              </Link>
              <strong>
                Crinkly Waterfall · {live ? "Pool Championship" : "Test event"}
              </strong>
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
            {current && <Live m={current} />}
            <Bracket matches={matches} full tv />
          </>
        );
      }}
    </WithMatches>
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
