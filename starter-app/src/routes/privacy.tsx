// /privacy: the privacy notice page.
import { createFileRoute } from "@tanstack/react-router";
import { Legal } from "../features/legal/Legal";

export const Route = createFileRoute("/privacy")({
  component: () => <Legal />,
});
