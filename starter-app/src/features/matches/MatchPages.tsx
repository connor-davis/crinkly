// Match schedule, match detail and playing rules pages, with their filters and status badges.
import {matchDay} from '../../domain/format';
import {
  bestOf,
  ids,
  roundOf,
  scheduledDate,
  settingsFor,
  type Format,
} from "../../domain/format";
import { publicBoard } from "../../app/sessionContext";
import { Week, PublicView } from "../../domain/week";
import { useContext, useId } from "react";
import { Label } from "../../components/ui/label";
import { Choice } from "../../components/Choice";
import { Badge } from "../../components/ui/badge";
import { useState } from "react";
import { Card } from "../../components/ui/card";
import playerRules from "../rules/rulebook.json";
import { type Role } from "../../app/demo";
import { handbookPath } from "../../app/paths";
import { useRecord, ownerTrial } from "../../app/firebase";
import { handbook } from "../rules/handbook";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  Clock3,
  GitBranch,
  ListFilter,
  Trophy,
  UsersRound,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import type { Match } from "../../app/model";
import "./match-pages.css";

// The round names in order, in the singular. The round filter uses this list.
const roundNames = (format: Format) =>
  format.rounds.map((r) => r.name.replace(/s$/, ""));

// The index of the round a match id belongs to, such as 0 for Q1 or the last for Final.
const roundIndex = (format: Format, id: string) =>
  roundOf(format, ids(format).indexOf(id));

// Turns a match id into text such as "Best of 5".
function formatOf(format: Format, id: string) {
  return "Best of " + bestOf(format, id);
}

// Where a round is played: "Table 1", or the number of tables when there are several.
const tablesOf = (n: number) => (n === 1 ? "Table 1" : n + " tables");

// Small badge that shows a match's status, such as Scheduled or Approved.
function Status({ status }: { status: Match["status"] }) {
  return (
    <Badge variant="outline" className="mp-status" data-status={status}>
      {status}
    </Badge>
  );
}

// One row in the schedule list. Tapping it opens the match page.
function Fixture({ match }: { match: Match }) {
  // A match only shows scores once it has been played and is not a bye or vacancy.
  const scored =
    match.status !== "Scheduled" &&
    match.outcome !== "Vacancy" &&
    match.outcome !== "Bye";
  return (
    <li>
      <Link
        disabled={useContext(PublicView)}
        className="mp-fixture"
        to="/matches/$matchId"
        params={{ matchId: match.id }}
      >
        <span className="mp-fixture-time">
          <span className="mp-start">{match.time}</span>
          <span>{match.id}</span>
        </span>
        <span className="mp-fixture-players">
          <span>
            {match.a}
            {scored && <strong>{match.x}</strong>}
          </span>
          <span>
            {match.b}
            {scored && <strong>{match.y}</strong>}
          </span>
        </span>
        <Status status={match.status} />
        <ChevronRight
          className="mp-fixture-arrow"
          size={17}
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

// Full schedule page: filter by day or round, then list the fixtures for each day.
export function Schedule({ matches }: { matches: Match[] }) {
  // Filter choices. "all" means no filter.
  const [day, setDay] = useState("all");
  const [round, setRound] = useState("all");
  const { dates } = useContext(Week);
  const { format } = useContext(publicBoard);
  const rounds = roundNames(format);

  // Keep only the days and fixtures that match the filters, in time order.
  const groups = dates
    .filter((date) => day === "all" || day === date.iso)
    .map((date) => ({
      ...date,
      fixtures: matches
        .filter(
          (match) =>
            scheduledDate(format, match) === date.iso &&
            (round === "all" || rounds[roundIndex(format, match.id)] === round),
        )
        .sort(
          (a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id),
        ),
    }))
    .filter((date) => date.fixtures.length > 0);

  // True when any filter is on, so the "Clear filters" button can show.
  const isFiltered = day !== "all" || round !== "all";

  // Page layout: heading, filters, then the grouped list or an empty message.
  return (
    <div className="mp-page">
      <div className="mp-heading">
        <div>
          <h1>Match Schedule</h1>
          <p className="mp-subtitle">
            {tablesOf(
              Math.max(
                ...format.rounds.flatMap((r) =>
                  (r.days ?? [r.date]).map((day) => settingsFor(r, day).tables),
                ),
              ),
            )}{" "}
            · Johannesburg time (SAST)
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/bracket">
            <GitBranch aria-hidden="true" /> View bracket
          </Link>
        </Button>
      </div>

      <div className="mp-filters">
        <div
          className="mp-dates"
          role="group"
          aria-label="Filter matches by date"
        >
          <Button
            variant="plain"
            type="button"
            onClick={() => setDay("all")}
            aria-pressed={day === "all"}
          >
            <span>All dates</span>
            <b>
              {Number(dates[0].date)}
              {dates[0].month === dates.at(-1)!.month
                ? ""
                : " " + dates[0].month}
              –{Number(dates.at(-1)!.date)} {dates.at(-1)!.month}
            </b>
          </Button>
          {dates.map((date) => (
            <Button
              variant="plain"
              type="button"
              key={date.iso}
              onClick={() => setDay(date.iso)}
              aria-pressed={day === date.iso}
            >
              <span>{date.day.slice(0, 3)}</span>
              <b>{date.date}</b>
              <span className="sr-only">
                {" "}
                · {date.day} {Number(date.date)} {date.month}
              </span>
            </Button>
          ))}
        </div>
        <Label className="mp-round-filter">
          <ListFilter size={16} aria-hidden="true" />
          <Choice
            label="Filter matches by round"
            value={round}
            onChange={setRound}
            options={[
              { value: "all", label: "All rounds" },
              ...rounds.map((name) => ({ value: name, label: name })),
            ]}
          />
        </Label>
      </div>

      {groups.length > 0 ? (
        <div className="mp-schedule">
          {groups.map(({ day: groupDay, date, month, fixtures, iso }) => (
            <section
              className="mp-day"
              key={iso}
              aria-labelledby={`mp-day-${iso}`}
            >
              <div className="mp-day-heading">
                <h2 id={`mp-day-${iso}`}>
                  {groupDay}{" "}
                  <span>
                    {Number(date)} {month}
                  </span>
                </h2>
                <span>
                  {fixtures.some((m) => roundIndex(format, m.id))
                    ? "Championship rounds"
                    : "Qualifiers"}
                </span>
              </div>
              <ul>
                {fixtures.map((match) => (
                  <Fixture key={match.id} match={match} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <div className="mp-empty">
          <p role="status">
            {matches.length
              ? "No matches for these filters."
              : "No fixtures have been published yet."}
          </p>
          {isFiltered && (
            <Button
              variant="outline"
              onClick={() => {
                setDay("all");
                setRound("all");
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// Returns the check-in deadline: 30 minutes after the start time, as HH:MM.
// Returns undefined when the start time is not a valid HH:MM.
function arrivalDeadline(time: string) {
  if (!/^\d{2}:\d{2}$/.test(time)) return undefined;
  const [hour, minute] = time.split(":").map(Number);
  if (hour > 23 || minute > 59) return undefined;
  const total = hour * 60 + minute + 30;
  return [Math.floor(total / 60) % 24, total % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

// Single match page: scoreboard, status, and the check-in details for one match.
export function MatchDetail({
  matches,
  matchId,
}: {
  matches: Match[];
  matchId: string;
}) {
  const { dates } = useContext(Week);
  const { format } = useContext(publicBoard);
  const match = matches.find((item) => item.id === matchId);

  // Show a clear message instead of a blank page when the match id is unknown.
  if (!match) {
    return (
      <div className="mp-page">
        <Link className="mp-back" to="/schedule">
          <ArrowLeft size={16} aria-hidden="true" /> Match schedule
        </Link>
        <div className="mp-heading">
          <h1>Match unavailable</h1>
        </div>
        <div className="mp-empty">
          <p>This match is missing from the published schedule.</p>
        </div>
      </div>
    );
  }

  // Facts about this match, worked out once before the page is drawn.
  const r = roundIndex(format, match.id);
  const round = roundNames(format)[r];
  const final = match.id === "Final";
  const date = dates.find((date) => date.iso === scheduledDate(format, match));
  const qualifier = r === 0;
  const bye = match.outcome === "Bye";
  // Later rounds check in half an hour before the round starts.
  const arrival = qualifier
    ? arrivalDeadline(match.time)
    : match.startsAt === undefined
      ? matchDay(format, ids(format).indexOf(match.id)).start
      : match.time;
  const scored =
    match.status !== "Scheduled" &&
    match.outcome !== "Vacancy" &&
    match.outcome !== "Bye";

  // The winner is only named once the result is approved.
  const winner =
    match.status === "Approved" && match.advance
      ? match[match.advance]
      : match.status === "Approved" && match.x !== match.y
        ? match.x > match.y
          ? match.a
          : match.b
        : null;

  // Layout: back link, heading, scoreboard, then match information.
  return (
    <div className="mp-page">
      <Link className="mp-back" to="/schedule">
        <ArrowLeft size={16} aria-hidden="true" /> Match schedule
      </Link>
      <div className="mp-heading">
        <div>
          <p className="mp-kicker">
            <Trophy size={16} aria-hidden="true" /> {round}
          </p>
          <h1>{final ? "Championship Final" : `Match ${match.id}`}</h1>
        </div>
        <Button asChild variant="outline">
          <Link to="/bracket">
            <GitBranch aria-hidden="true" /> View bracket
          </Link>
        </Button>
      </div>

      <section className="mp-scoreboard" aria-label="Match scoreboard">
        <div className="mp-score-top">
          <Status status={match.status} />
          <span>
            {match.legacyBestOf
              ? "Best of 5 · previous format"
              : formatOf(format, match.id)}
          </span>
        </div>
        <div className="mp-duel">
          <span className="mp-player">{match.a}</span>
          <div className="mp-tally">
            <span className="sr-only" aria-live="polite">
              {scored ? `Score ${match.x} to ${match.y}` : ""}
            </span>
            <span aria-hidden="true">{scored ? match.x : "–"}</span>
            <span aria-hidden="true" className="mp-tally-divider">
              {scored ? "–" : "VS"}
            </span>
            <span aria-hidden="true">{scored ? match.y : "–"}</span>
          </div>
          <span className="mp-player">{match.b}</span>
        </div>
        <div className="mp-score-bottom" aria-live="polite">
          {match.hold && <span>{match.hold} · Awaiting a decision</span>}
          {match.outcome && <span>{match.outcome}</span>}
          {!match.hold && match.status === "Provisional" && (
            <span>
              <CircleAlert size={16} aria-hidden="true" /> Score awaiting
              approval
            </span>
          )}
          {!match.hold && match.status === "Scheduled" && (
            <span>
              <Clock3 size={16} aria-hidden="true" /> Awaiting play
            </span>
          )}
          {match.status === "Approved" && (
            <span>
              <Trophy size={16} aria-hidden="true" />
              {match.outcome === "Vacancy"
                ? final
                  ? "Competition abandoned · No title or prizes"
                  : "Vacancy confirmed"
                : winner
                  ? `${winner} ${final ? "wins the championship" : "advances"}${final && match.outcome === "Walkover" ? " · No runner-up" : ""}`
                  : "Approved result"}
            </span>
          )}
        </div>
      </section>

      <section className="mp-match-info" aria-labelledby="mp-match-info">
        <h2 id="mp-match-info">Match information</h2>
        <dl>
          <div>
            <CalendarDays size={19} aria-hidden="true" />
            <dt>Date</dt>
            <dd>
              {match.day}
              {date && `, ${Number(date.date)} ${date.month}`}
            </dd>
          </div>
          <div>
            <Clock3 size={19} aria-hidden="true" />
            <dt>Scheduled start</dt>
            <dd>
              {bye
                ? "Bye"
                : match.time +
                  " SAST · " +
                  tablesOf(
                    settingsFor(
                      format.rounds[r],
                      scheduledDate(format, match) ?? format.rounds[r].date,
                    ).tables,
                  )}
            </dd>
          </div>
          <div>
            <UsersRound size={19} aria-hidden="true" />
            <dt>Check-in</dt>
            <dd>
              {bye
                ? "Not needed"
                : arrival
                  ? `By ${arrival} SAST`
                  : "30 minutes after scheduled start"}
              <small>
                {bye
                  ? "A bye goes straight through"
                  : qualifier
                    ? "30-minute arrival grace"
                    : "Winners of the previous round · No grace period"}
              </small>
            </dd>
          </div>
        </dl>
        <Link className="mp-text-link" to="/rules">
          Playing rules <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}

// Builds the contents list for a rulebook: numbered titles, used by the page picker.
const contentsFor = (book: typeof playerRules) =>
  book.map(({ title }, i) => ({
    value: String(i + 1),
    label: String(i + 1).padStart(2, "0") + "   " + title,
  }));

// One page of the rulebook: a progress bar, the lead text, then the rules.
function RulePage({
  index,
  book,
  audience,
}: {
  index: number;
  book: typeof playerRules;
  audience: string;
}) {
  const { title, lead, rows, parts } = book[index];

  // The current chapter also appears in the complete print edition.
  const headingId = useId();
  return (
    <article className="bookPage" aria-labelledby={headingId}>
      <div className="bookMeta">
        {audience} edition{" "}
        <span>
          Page {index + 1} of {book.length}
        </span>
      </div>
      <svg
        aria-hidden="true"
        viewBox={"0 0 " + book.length * 100 + " 4"}
        preserveAspectRatio="none"
      >
        {book.map(({ title }, i) => (
          <rect
            key={title}
            x={i * 100}
            width="96"
            height="4"
            fill={i <= index ? "var(--gold)" : "#414348"}
          />
        ))}
      </svg>
      <h2 id={headingId}>{title}</h2>
      <p className="bookLead">{lead}</p>
      {rows.length > 0 && (
        <dl className="bookRows">
          {rows.map(([label, text]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      )}
      {parts.map(([heading, body]) => (
        <section key={heading}>
          <h3>{heading}</h3>
          <p>{body}</p>
        </section>
      ))}
    </article>
  );
}

// Rules page. Players read the player rulebook. Staff and organisers can switch editions.
export function PlayingRules({ role }: { role?: Role }) {
  // Page and edition come from the web address; the navigate helper changes them.
  const { page: requested, edition: desired } = useSearch({ from: "/rules" });
  const navigate = useNavigate({ from: "/rules" });
  const guest = useContext(PublicView);

  // Only official roles can open the staff or organiser edition.
  const official = role === "staff" || role === "organiser";
  const edition =
    official && (desired === "staff" || role === "organiser")
      ? desired
      : undefined;

  // Load the private handbook only when an official edition is chosen.
  const record = useRecord(
    edition ? handbookPath(edition) : undefined,
    handbook,
  );

  // Label for headings, such as "Organiser handbook".
  const audience =
    edition === "organiser"
      ? "Organiser"
      : edition === "staff"
        ? "Staff"
        : "Player";

  // Use the page list for the chosen edition. Show nothing until it has loaded.
  const rulebook = !edition
    ? playerRules
    : !record?.cached && record?.value?.edition === edition
      ? record.value.pages
      : [];

  // Contents list and the current page. A bad page number falls back to page 1.
  const contents = contentsFor(rulebook);
  const page =
    requested && rulebook[requested - 1] && desired === edition ? requested : 1;

  // Builds the search values for a link to a given page.
  const turn = (page: number) => ({ edition, page });

  // Book layout: heading, contents on the left, page reader on the right, and a print copy.
  return (
    <div className="playerBook">
      <div className="mp-heading">
        <h1>
          {audience} {edition ? "handbook" : "rulebook"}
        </h1>
        {(!ownerTrial || !guest) && (
          <Button asChild variant="outline">
            <Link to="/schedule">
              <CalendarDays />
              Match schedule
            </Link>
          </Button>
        )}
      </div>
      {!edition && (
        <p>
          These are the club defaults. Check More info on your tournament for
          its fee, dates and race lengths.
        </p>
      )}
      <div className="bookLayout">
        <nav aria-label="Rulebook contents">
          {official && (
            <ToggleGroup
              type="single"
              className="bookEditions"
              aria-label="Rulebook edition"
              value={edition ?? "player"}
              onValueChange={(value) => {
                if (value)
                  void navigate({
                    search: {
                      edition:
                        value === "staff" || value === "organiser"
                          ? value
                          : undefined,
                      page: 1,
                    },
                  });
              }}
            >
              <ToggleGroupItem value="player">Player</ToggleGroupItem>
              <ToggleGroupItem value="staff">Staff</ToggleGroupItem>
              {role === "organiser" && (
                <ToggleGroupItem value="organiser">Organiser</ToggleGroupItem>
              )}
            </ToggleGroup>
          )}
          {!!rulebook.length && (
            <>
              <Card className="bookIndex">
                {rulebook.map(({ title }, i) => (
                  <Link
                    key={title}
                    to="/rules"
                    search={turn(i + 1)}
                    activeOptions={{ exact: true }}
                    aria-current={page === i + 1 ? "page" : undefined}
                  >
                    <span>{String(i + 1).padStart(2, "0")}</span>
                    {title}
                  </Link>
                ))}
              </Card>
              <div className="bookChoice">
                <Choice
                  label="Rulebook page"
                  options={contents}
                  value={String(page)}
                  onChange={(value) =>
                    void navigate({ search: turn(Number(value)) })
                  }
                />
              </div>
            </>
          )}
        </nav>
        {!rulebook.length ? (
          <Card className="settingPanel">
            {record?.error ? (
              <p role="alert">
                This handbook is unavailable. Check your access or contact the
                organiser.
              </p>
            ) : (
              <p role="status">Checking handbook access…</p>
            )}
            <Button asChild variant="outline">
              <Link to="/rules" search={{ page: 1 }}>
                Read player rules
              </Link>
            </Button>
          </Card>
        ) : (
          <Card className="bookReader">
            <div aria-live="polite">
              <RulePage
                key={audience + page}
                index={page - 1}
                book={rulebook}
                audience={audience}
              />
            </div>
            <nav className="bookControls" aria-label="Turn pages">
              {page > 1 && (
                <Button asChild variant="outline">
                  <Link to="/rules" search={turn(page - 1)}>
                    <ArrowLeft />
                    Previous
                  </Link>
                </Button>
              )}
              <Button asChild>
                <Link
                  to="/rules"
                  search={turn(page === rulebook.length ? 1 : page + 1)}
                >
                  {page === rulebook.length ? "First page" : "Next page"}{" "}
                  <ArrowRight />
                </Link>
              </Button>
            </nav>
          </Card>
        )}
      </div>
      <div className="bookPrint" aria-hidden="true">
        {rulebook.map(({ title }, i) => (
          <RulePage key={title} index={i} book={rulebook} audience={audience} />
        ))}
      </div>
    </div>
  );
}
