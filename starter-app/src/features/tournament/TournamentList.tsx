// A simple list of every published tournament: its name, its dates and its phase.
import { Card } from "../../components/ui/card";
import type { Tournament } from "../../app/tournaments";
import { weekDates } from "../../domain/week";

// Shows the tournaments in date order. Nothing is shown until one exists.
export function TournamentList({ tournaments }: { tournaments: Tournament[] }) {
  if (!tournaments.length) return null;

  // Oldest first, using the id to settle two tournaments on the same Monday.
  const sorted = [...tournaments]
    .filter((t) => t.monday)
    .sort(
      (a, b) => a.monday!.localeCompare(b.monday!) || a.id.localeCompare(b.id),
    );
  return (
    <Card className="settingPanel">
      <h2>All tournaments</h2>
      <ul>
        {sorted.map((t) => (
          <li key={t.id}>
            <strong>{t.name ?? "Tournament"}</strong>
            <small>
              {" "}
              · {weekDates(t.monday!).range} · {t.phase}
            </small>
          </li>
        ))}
      </ul>
    </Card>
  );
}
