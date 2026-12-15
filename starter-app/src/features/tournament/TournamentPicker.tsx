// A compact picker that switches the selected tournament. It is hidden when there is only one.
import { useContext } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Choice } from "../../components/Choice";
import { sortTournaments, tournamentLabel } from "../../app/tournaments";
import { publicBoard } from "../../app/sessionContext";

// Shows every tournament as "name · dates · phase". Picking one puts its id in "?t=".
export function TournamentPicker() {
  const { tournament, tournaments } = useContext(publicBoard);
  const navigate = useNavigate();
  const list = sortTournaments(tournaments ?? []);

  // One tournament, or none, leaves nothing to pick.
  if (list.length < 2 || !tournament) return null;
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
