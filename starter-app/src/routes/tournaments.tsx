import { createFileRoute } from "@tanstack/react-router";
import { Tournaments } from "../features/tournament/PlayerTournaments";

export const Route = createFileRoute("/tournaments")({
  component: Tournaments,
});
