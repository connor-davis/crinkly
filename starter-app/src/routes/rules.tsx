// /rules: the rulebook page. Its page and edition choices come from the address.
import { createFileRoute } from "@tanstack/react-router";
import { RulesPage } from "../app/screens";
import rulebook from "../features/rules/rulebook.json";

type Search = { page?: number; edition?: "staff" | "organiser" };

export const Route = createFileRoute("/rules")({
  // Unknown editions fall back to the player book. Bad page numbers open page 1.
  validateSearch: ({ page, edition }: Record<string, unknown>): Search => {
    const selected =
      edition === "staff" || edition === "organiser" ? edition : undefined;
    const valid =
      typeof page === "number" &&
      Number.isInteger(page) &&
      page >= 1 &&
      (selected || page <= rulebook.length);
    return { edition: selected, page: valid ? page : 1 };
  },
  component: RulesPage,
});
