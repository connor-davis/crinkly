// /player/fixtures: the player's own fixtures page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/player/fixtures")({ component: Access });
