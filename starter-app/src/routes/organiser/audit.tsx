// /organiser/audit: the organiser audit log page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/organiser/audit")({ component: Access });
