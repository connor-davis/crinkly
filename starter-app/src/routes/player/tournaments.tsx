// /player/tournaments: the player's list of open, upcoming and past tournaments.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/player/tournaments")({
  component: Access,
});
