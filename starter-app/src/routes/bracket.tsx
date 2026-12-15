// /bracket: the public live bracket page.
import { createFileRoute } from "@tanstack/react-router";
import { BoardPage } from "../app/screens";

export const Route = createFileRoute("/bracket")({ component: BoardPage });
