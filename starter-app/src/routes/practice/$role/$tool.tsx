// /practice/:role/:tool: the practice tools for each role, used in local testing only.
import { createFileRoute } from "@tanstack/react-router";
import { Access } from "../../../app/screens";

export const Route = createFileRoute("/practice/$role/$tool")({
  component: Access,
});
