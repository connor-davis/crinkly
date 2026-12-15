// /organiser/ratings: the organiser ratings page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/organiser/ratings")({
  component: Access,
});
