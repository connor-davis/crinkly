// /organiser/tournament: the organiser tournament settings page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/organiser/tournament")({
  component: Access,
});
