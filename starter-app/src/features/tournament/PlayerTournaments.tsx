// The player's Tournaments page: every open and upcoming tournament with its details, before they enter.
import { TournamentDetails } from "./TournamentDetails";
import { useContext } from "react";
import { Link } from "@tanstack/react-router";
import { Banknote, CalendarDays, Clock, Users } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Disclosure } from "../../components/Disclosure";
import { sortTournaments, type Tournament } from "../../app/tournaments";
import { publicBoard } from "../../app/sessionContext";
import { calendar } from "../../domain/calendar";
import { dayName, defaultFormat } from "../../domain/format";
import { finished } from "../../domain/tournaments";
import { weekDates } from "../../domain/week";

// Formats a moment in South African time, such as "Mon 7 Dec, 12:00".
const when = (value: number) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Johannesburg",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);

// Says whether entries are open right now. Only a tournament in registration can take entries.
// The worker still decides each entry by the server clock. This line is a guide.
function entryStatus(t: Tournament, now: number) {
  const c = calendar(t.monday!, t.format);
  if (t.phase !== "Registration") return "Entries are closed";
  if (now < c.priorityOpen) return "Entries open " + when(c.priorityOpen);
  if (now <= c.priorityClose)
    return (
      "Entries are open now for returning reserves. Everyone from " +
      when(c.publicOpen)
    );
  if (now < c.publicOpen)
    return "Entries open to everyone " + when(c.publicOpen);
  if (now <= c.close) return "Entries are open now";
  return "Entries are closed";
}

// One card of facts about a tournament. An open or upcoming one also gets the way in to enter.
function TournamentCard({ t, past }: { t: Tournament; past?: boolean }) {
  const f = t.format ?? defaultFormat(t.monday!);
  const week = weekDates(t.monday, f);
  const c = calendar(t.monday!, f);
  const name = t.name ?? "Tournament";
  const short = (date: string) => dayName(date).slice(0, 3);
  const first = f.rounds[0];
  const nights = (first.days ?? [first.date])
    .map((date) => short(date) + " " + Number(date.slice(8)))
    .join(" · ");
  return (
    <Card className="settingPanel" role="group" aria-label={name}>
      <h2>{name}</h2>
      <small>{t.phase}</small>
      <div className="flex items-start gap-3">
        <CalendarDays size={18} className="shrink-0" aria-hidden />
        <p>
          <strong>Playing week</strong>
          <br />
          {week.range} ({short(first.date)} to {short(f.rounds.at(-1)!.date)})
        </p>
      </div>
      <p>
        <strong>Qualifier nights</strong>
        <br />
        {nights} · from {first.start}
        <br />
        Finals {dayName(f.rounds.at(-1)!.date)}
      </p>
      <div className="flex items-start gap-3">
        <Banknote size={18} className="shrink-0" aria-hidden />
        <p>
          <strong>Entry fee</strong>
          <br />
          {f.fee ? "R" + f.fee + " cash" : "Free"}
        </p>
      </div>
      <div className="flex items-start gap-3">
        <Clock size={18} className="shrink-0" aria-hidden />
        <p>
          <strong>Registration</strong>
          <br />
          Priority: {when(c.priorityOpen)} to {when(c.priorityClose)}
          <br />
          Public: {when(c.publicOpen)} to {when(c.close)}
        </p>
      </div>
      <div className="flex items-start gap-3">
        <Users size={18} className="shrink-0" aria-hidden />
        <p>
          <strong>Spaces</strong>
          <br />
          {f.places} places, plus a reserve list
        </p>
      </div>
      <Disclosure title="Dates, prizes and sponsors">
        <TournamentDetails format={f} pot={t.pot} series={t.series} />
      </Disclosure>
      {past ? (
        <Button asChild variant="outline" className="min-h-11">
          <Link to="/bracket" search={{ t: t.id }}>
            View bracket
          </Link>
        </Button>
      ) : (
        <>
          <strong className="gold" role="status">
            {entryStatus(t, Date.now())}
          </strong>
          <Button asChild className="min-h-11">
            <Link
              to="/player/entry"
              search={{ t: t.id }}
              aria-label={"View and enter " + name}
            >
              View and enter
            </Link>
          </Button>
        </>
      )}
    </Card>
  );
}

// Lists the open and upcoming tournaments as cards. Finished ones wait in a collapsed section.
export function PlayerTournaments() {
  const { tournaments, loaded } = useContext(publicBoard);
  const all = sortTournaments(tournaments ?? []);
  const current = all.filter((t) => !finished(t.phase ?? ""));
  const past = all.filter((t) => finished(t.phase ?? "")).reverse();
  return (
    <div className="settings workspace">
      <h1>Tournaments</h1>
      <p>
        See the dates, fee and entry times before you enter. You enter each
        tournament separately.
      </p>
      {!loaded ? (
        <p role="status">Loading tournaments…</p>
      ) : current.length ? (
        <div className="settingsGrid">
          {current.map((t) => (
            <TournamentCard key={t.id} t={t} />
          ))}
        </div>
      ) : (
        <Card className="settingPanel">
          <h2>No tournaments open</h2>
          <p>The organiser has not announced the next tournament yet.</p>
        </Card>
      )}
      {past.length > 0 && (
        <Disclosure title="Past tournaments" className="mt-[18px]">
          <div className="settingsGrid">
            {past.map((t) => (
              <TournamentCard key={t.id} t={t} past />
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  );
}
