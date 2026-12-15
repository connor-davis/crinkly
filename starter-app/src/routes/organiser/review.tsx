// /organiser/review: the organiser review page for disputes and incidents.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/organiser/review")({
  component: Access,
});
