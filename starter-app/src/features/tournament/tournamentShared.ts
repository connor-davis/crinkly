// Shared tournament type and desk-state checks used by several screens.
import { z } from "zod";
import type { Action, Desk } from "../../domain/desk";

// Function type for sending an action to the desk server.
export type Send = (a: Action) => void;

// Plain words for a failed request. Raw database and validation text is never shown.
export function plainError(e: unknown) {
  return e instanceof Error && !(e instanceof z.ZodError) && !("code" in e)
    ? e.message
    : "Could not confirm the update. Check your connection and the latest state before trying again.";
}

// True when an incident has no organiser decision yet.
export function openIncidents(d: Desk) {
  return d.issues?.some((issue) => !issue.decision) ?? false;
}

// True when a payment still needs a refund recorded.
export function pendingRefunds(d: Desk) {
  return d.ledger?.some((payment) => payment.state === "Refund due") ?? false;
}

// True when a player still has to choose between a refund and a credit.
export function pendingChoices(d: Desk) {
  return d.ledger?.some((payment) => payment.state === "Choice due") ?? false;
}
