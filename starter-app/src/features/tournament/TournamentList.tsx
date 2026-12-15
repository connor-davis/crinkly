// A list of every published tournament: its name, its dates and its phase. Each row selects that tournament.
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { Card } from "../../components/ui/card";
import { sortTournaments, type Tournament } from "../../app/tournaments";
import { weekDates } from "../../domain/week";

// Shows the tournaments in date order. Nothing is shown until one exists.
// Choosing a row sets the selected tournament and opens the organiser tournament page for it.
export function TournamentList({
  tournaments,
  selected,
}: {
  tournaments: Tournament[];
  selected?: string;
}) {
  if (!tournaments.length) return null;

  // Oldest first, using the id to settle two tournaments on the same Monday.
  const sorted = sortTournaments(tournaments);
  return (
    <Card className="settingPanel">
      <h2>All tournaments</h2>
      <ul className="grid gap-2">
        {sorted.map((t) => (
          <li key={t.id}>
            <Link
              to="/organiser/tournament"
              search={{ t: t.id }}
              aria-current={t.id === selected ? "true" : undefined}
              className="flex min-h-11 items-center justify-between gap-3"
            >
              <span>
                <strong>{t.name ?? "Tournament"}</strong>
                <small>
                  {" "}
                  · {weekDates(t.monday!, t.format).range} · {t.phase}
                </small>
              </span>
              <ChevronRight size={16} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
