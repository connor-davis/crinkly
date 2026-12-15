// /player: the player home page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/player/")({ component: Access });
