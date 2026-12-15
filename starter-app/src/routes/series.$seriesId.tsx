// The public table for one multi-week championship series.
import { createFileRoute } from "@tanstack/react-router";
import { SeriesPage } from "../features/tournament/Series";

export const Route = createFileRoute("/series/$seriesId")({ component: Page });
function Page() {
  const { seriesId } = Route.useParams();
  return <SeriesPage id={seriesId} />;
}
