// /organiser/payments: the organiser payments page.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/organiser/payments")({
  component: Access,
});
