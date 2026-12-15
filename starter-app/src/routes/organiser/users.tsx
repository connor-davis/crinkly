// /organiser/users: the organiser page for users and roles.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/organiser/users")({ component: Access });
