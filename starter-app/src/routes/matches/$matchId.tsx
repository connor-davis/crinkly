// /matches/:matchId: the details page for one match.
import { createFileRoute } from "@tanstack/react-router";
import { FixturePage } from "../../app/screens";

export const Route = createFileRoute("/matches/$matchId")({
  component: FixturePage,
});
