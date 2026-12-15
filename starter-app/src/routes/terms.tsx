// /terms: the terms of use page.
import { createFileRoute } from "@tanstack/react-router";
import { Legal } from "../features/legal/Legal";

export const Route = createFileRoute("/terms")({
  component: () => <Legal termsPage />,
});
