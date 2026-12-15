// /player/swaps: the player's swap requests page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/player/swaps")({ component: Access });
