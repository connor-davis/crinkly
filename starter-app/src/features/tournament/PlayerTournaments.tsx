import { useContext } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  CalendarDays,
  Plus,
  Medal,
  Clock,
  Users,
  Ticket,
  GitFork,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Banner } from "./Banner";
import { PrizeChart } from "../bracket/Bracket";
import { Card } from "../../components/ui/card";
import { ClubEmpty } from "../../components/ClubEmpty";
import { Disclosure } from "../../components/Disclosure";
import { sortTournaments, type Tournament } from "../../app/tournaments";
import { publicBoard, session } from "../../app/sessionContext";
import { calendar } from "../../domain/calendar";
import { defaultFormat } from "../../domain/format";
import { finished } from "../../domain/tournaments";
import { prizePool } from "../../domain/sponsors";
import { weekDates } from "../../domain/week";
import { TournamentDetails } from "./TournamentDetails";
import { useEventTime } from "./tournamentTime";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Johannesburg",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const when = (time: number) => dateTime.format(time);

function TournamentCard({ t }: { t: Tournament }) {
  const { role } = useContext(session);
  const f = t.format ?? defaultFormat(t.monday!);
  const c = calendar(t.monday!, f);
  const now = useEventTime({
    monday: t.monday!,
    format: t.format,
    phase: "Registration",
  });
  const name = t.name ?? "Tournament";
  const past = finished(t.phase ?? "");
  const cancelled = t.phase === "Cancelled" || t.phase === "Abandoned";
  const registration = t.phase === "Registration";
  const [status, deadline] = !registration
    ? [t.phase, ""]
    : now < c.priorityOpen
      ? ["Upcoming", "Priority opens " + when(c.priorityOpen)]
      : now <= c.priorityClose
        ? ["Priority entry", "Closes " + when(c.priorityClose)]
        : now < c.publicOpen
          ? ["Public entry soon", "Opens " + when(c.publicOpen)]
          : now <= c.close
            ? ["Entries open", "Closes " + when(c.close)]
            : ["Entries closed", ""];
  const projected =
    registration || t.phase === "Draw review" || t.phase === "Confirmation";
  const full = prizePool(
    f.places * (f.fee - Math.round((f.fee * f.venueCut) / 100)),
    f.sponsors,
    f.carryIn,
  );
  const final = t.matches.find(
    (m) => m.id === "Final" && m.status === "Approved",
  );
  const desk =
    role === "organiser"
      ? "/organiser/tournament"
      : past
        ? "/bracket"
        : role === "staff"
          ? "/staff/table"
          : "/player/entry";
  const action =
    role === "organiser"
      ? past
        ? "Review tournament"
        : "Manage tournament"
      : past
        ? "View bracket"
        : role === "staff"
          ? "Open match desk"
          : registration && now <= c.close
            ? "View and enter"
            : "View my entry";
  return (
    <Card className="clubEvent" role="group" aria-label={name}>
      <Banner event={t} />
      <div className="eventBody">
        <div className="eventLayout">
          <div>
            <div className="eventStatus">
              <strong
                data-live={status === "Entries open" || status === "Playing"}
              >
                {status}
              </strong>
              {deadline && <small>{deadline}</small>}
              {t.series && <small>Series</small>}
            </div>
            <h2>{name}</h2>
            <p className="eventFact">
              <CalendarDays />
              {weekDates(t.monday, f).range}
            </p>
            <p className="eventFact">
              <Users />
              {f.places} places <Ticket />
              {f.fee ? "R" + f.fee + " cash entry" : "Free entry"}
            </p>
            {t.phase === "Playing" && (
              <p>
                {t.matches.filter((m) => m.status === "Approved").length} of{" "}
                {t.matches.length} matches approved
              </p>
            )}
          </div>
          {!cancelled && (
            <div className="eventPrize">
              {t.pot === undefined ? (
                <p>Current pot unavailable</p>
              ) : (
                <PrizeChart currentPot={t.pot} event={t} final={final} />
              )}
              {projected && (
                <p>
                  At full capacity{" "}
                  <strong>R{full.toLocaleString("en-US")}</strong>
                </p>
              )}
            </div>
          )}
        </div>
        {registration && (
          <div className="eventWindows">
            <div>
              <Medal />
              <p>
                <small>Priority registration</small>
                {when(c.priorityOpen)} – {when(c.priorityClose)}
              </p>
            </div>
            <div>
              <Clock />
              <p>
                <small>Public registration</small>
                {when(c.publicOpen)} – {when(c.close)}
              </p>
            </div>
          </div>
        )}
        <div className="eventActions">
          <Button asChild variant={past ? "outline" : "default"}>
            <Link
              to={desk}
              search={{ t: t.id }}
              aria-label={action + " " + name}
            >
              {action}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
          {role === "organiser" &&
            ["Registration", "Draw review", "Confirmation"].includes(
              t.phase ?? "",
            ) && (
              <Button asChild variant="outline">
                <Link
                  to="/organiser/tournament"
                  search={{ t: t.id, edit: true }}
                  aria-label={"Edit " + name}
                >
                  Edit tournament
                </Link>
              </Button>
            )}
          {!cancelled && (
            <TournamentDetails
              event={t}
              format={f}
              pot={t.pot}
              series={t.series}
            />
          )}
          {!past && (
            <Button asChild variant="outline">
              <Link to="/bracket" search={{ t: t.id }}>
                <GitFork />
                Bracket
              </Link>
            </Button>
          )}
          {!past && (
            <Button asChild variant="outline">
              <Link to="/schedule" search={{ t: t.id }}>
                <CalendarDays />
                Schedule
              </Link>
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

export function Tournaments() {
  const { tournaments, loaded, error } = useContext(publicBoard);
  const { role } = useContext(session);
  const all = sortTournaments(tournaments ?? []);
  const current = all.filter((t) => !finished(t.phase ?? ""));
  const past = all.filter((t) => finished(t.phase ?? "")).reverse();
  const create = role === "organiser" && (
    <Button asChild>
      <Link to="/organiser/tournament" search={{ create: true, t: undefined }}>
        <Plus aria-hidden /> New tournament
      </Link>
    </Button>
  );
  return (
    <div className="settings workspace settingsStack clubEvents">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Tournaments</h1>
        {!!current.length && create}
      </div>
      {error ? (
        <p role="alert">Tournaments are unavailable. Check your connection.</p>
      ) : !loaded ? (
        <p role="status">Loading tournaments…</p>
      ) : current.length ? (
        current.map((t) => <TournamentCard key={t.id} t={t} />)
      ) : (
        <ClubEmpty
          description={
            create
              ? "Pick dates and set the entry fee for the next tournament."
              : undefined
          }
        >
          {create}
        </ClubEmpty>
      )}
      {past.length > 0 && (
        <Disclosure title="Past tournaments">
          <div className="settingsStack">
            {past.map((t) => (
              <TournamentCard key={t.id} t={t} />
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  );
}
