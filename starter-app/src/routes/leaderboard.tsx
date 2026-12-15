// /leaderboard: the public leaderboard page.
import { createFileRoute } from "@tanstack/react-router";
import { LeaderboardPage } from "../features/bracket/Leaderboard";

export const Route = createFileRoute("/leaderboard")({
  component: LeaderboardPage,
});
