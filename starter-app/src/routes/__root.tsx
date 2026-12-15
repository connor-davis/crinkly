// The root route: wraps every page in the app shell, and shows the not-found page for unknown addresses.
import { createRootRoute } from "@tanstack/react-router";
import { Missing, Shell } from "../app/screens";

export const Route = createRootRoute({
  component: Shell,
  notFoundComponent: Missing,
});
