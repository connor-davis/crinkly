// /alerts: the signed-in member's messages and notification settings.
import { createFileRoute } from "@tanstack/react-router";
import { AlertsPage } from "../features/alerts/Alerts";

export const Route = createFileRoute("/alerts")({ component: AlertsPage });
