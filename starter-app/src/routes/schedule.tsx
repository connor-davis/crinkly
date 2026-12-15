// /schedule: the public match schedule page.
import { createFileRoute } from "@tanstack/react-router";
import { SchedulePage } from "../app/screens";

export const Route = createFileRoute("/schedule")({ component: SchedulePage });
