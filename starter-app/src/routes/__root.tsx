// The root route: wraps every page in the app shell, and shows the not-found page for unknown addresses.
import { createRootRoute, retainSearchParams } from "@tanstack/react-router";
import { Missing, Shell } from "../app/screens";
import { tournamentSearch } from "../app/tournaments";

export const Route = createRootRoute({
  // Every page accepts "?t=" to pick a tournament. An invalid id is dropped.
  validateSearch: (search: Record<string, unknown>): { t?: string } => ({
    t: tournamentSearch(search.t),
  }),

  // Links between pages keep the picked tournament without naming it each time.
  search: { middlewares: [retainSearchParams(["t"])] },
  component: Shell,
  notFoundComponent: Missing,
});
