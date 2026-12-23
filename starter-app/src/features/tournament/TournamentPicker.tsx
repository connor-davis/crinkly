// A compact picker, or just the tournament name when there is only one.
import { useContext, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Choice } from "../../components/Choice";
import { sortTournaments, tournamentLabel } from "../../app/tournaments";
import { publicBoard } from "../../app/sessionContext";

import { ChevronRight } from "lucide-react";
import { Banner } from "./Banner";
import { weekDates } from "../../domain/week";
import { finished } from "../../domain/tournaments";

// A direct link selects its event. A stale link must never display someone else's draw.
export function EventSelection({
  to,
  children,
}: {
  to: "/bracket" | "/schedule" | "/tv";
  children: ReactNode;
}) {
  const { tournaments, tournament, loaded, error, cached, matches } =
    useContext(publicBoard);
  const requested = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).get("t"),
  });
  if (error)
    return (
      <p role="alert">Tournaments are unavailable. Check your connection.</p>
    );
  if (!loaded || (cached && !tournaments?.length && matches)) return children;
  const list = sortTournaments(tournaments ?? []).sort(
    (a, b) => Number(finished(a.phase ?? "")) - Number(finished(b.phase ?? "")),
  );
  if (
    requested !== null
      ? requested === tournament
      : list.length < (to === "/tv" ? 1 : 2)
  )
    return children;
  return (
    <section className="eventChoice">
      <h1>Choose a tournament</h1>
      {requested !== null && (
        <p role="status">That tournament is no longer available.</p>
      )}
      {requested !== null && !list.length && (
        <p>
          <Link className="textLink" to={to} search={{ t: undefined }}>
            Choose another tournament <ChevronRight aria-hidden />
          </Link>
        </p>
      )}
      {list.length > 0 && (
        <p>
          {to === "/tv"
            ? "Select the tournament to show on this screen."
            : "Which " + to.slice(1) + " would you like to see?"}
        </p>
      )}
      {list.map((t) => (
        <Link key={t.id} to={to} search={{ t: t.id }}>
          <Banner event={t} />
          <div>
            <h2>{t.name ?? "Tournament"}</h2>
            <p>{weekDates(t.monday, t.format).range}</p>
            <small>{t.phase}</small>
          </div>
          <ChevronRight aria-hidden />
        </Link>
      ))}
    </section>
  );
}

// Shows every tournament as "name · dates · phase". Picking one puts its id in "?t=".
export function TournamentPicker() {
  const { tournament, tournaments, name } = useContext(publicBoard);
  const navigate = useNavigate();
  const list = sortTournaments(tournaments ?? []);

  if (list.length < 2 || !tournament)
    return name ? (
      <p className="gold mb-3 font-semibold wrap-anywhere">{name}</p>
    ) : null;
  return (
    <div className="tournamentPicker mb-[18px] max-w-xl">
      <Choice
        label="Tournament"
        value={tournament}
        options={list.map((t) => ({ value: t.id, label: tournamentLabel(t) }))}
        onChange={(t) =>
          // The current page stays open. Only "?t=" changes, so the type is relaxed for any page.
          void navigate({
            search: ((prev: Record<string, unknown>) => ({
              ...prev,
              t,
            })) as never,
            replace: true,
          })
        }
      />
    </div>
  );
}
