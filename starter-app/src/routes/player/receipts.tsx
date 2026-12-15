// /player/receipts: the player's receipts and winnings page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/player/receipts")({ component: Access });
