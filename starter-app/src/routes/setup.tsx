// /setup: the first-time setup address, which shows the championship overview.
import { createFileRoute } from "@tanstack/react-router";
import { Championship } from "../app/screens";

export const Route = createFileRoute("/setup")({ component: Championship });
