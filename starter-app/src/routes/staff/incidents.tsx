// /staff/incidents: the staff page for reporting incidents.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/staff/incidents")({ component: Access });
