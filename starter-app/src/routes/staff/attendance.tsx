// /staff/attendance: the staff page for checking players in.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../app/screens";

export const Route = createFileRoute("/staff/attendance")({
  component: Access,
});
