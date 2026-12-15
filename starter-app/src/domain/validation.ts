// Small guard helpers that stop an action when the competition is not ready for it.

// The error for a rule refusal. The screen can show its message to the user.
export class DecisionError extends Error {}

// Stops the action with a DecisionError when `ok` is false.
// The `asserts ok` tells TypeScript that `ok` is true after this line.
export function requireState(
  ok: unknown,
  msg = "This action is unavailable at this stage.",
): asserts ok {
  if (!ok) throw new DecisionError(msg);
}
