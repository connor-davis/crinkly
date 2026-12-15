// /account: the account page, for sign-in and profile.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../app/screens";

export const Route = createFileRoute("/account")({ component: Access });
