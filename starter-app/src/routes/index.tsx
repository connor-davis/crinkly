// /: the home page, the championship overview.
import { createFileRoute } from "@tanstack/react-router";
import { Championship } from "../app/screens";

export const Route = createFileRoute("/")({ component: Championship });
