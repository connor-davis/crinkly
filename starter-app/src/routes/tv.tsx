// /tv: the TV view, a big-screen live bracket and score.
import { createFileRoute } from "@tanstack/react-router";
import { Cinema } from "../app/screens";

export const Route = createFileRoute("/tv")({ component: Cinema });
