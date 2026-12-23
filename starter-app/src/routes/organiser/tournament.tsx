// /organiser/tournament: the organiser tournament settings page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/organiser/tournament")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { create?: boolean; edit?: boolean } =>
    search.create === true
      ? { create: true }
      : search.edit === true
        ? { edit: true }
        : {},
  component: Access,
});
