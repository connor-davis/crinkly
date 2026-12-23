import { doc, type Transaction, type Firestore } from "../app/data";
import { eventPrizes, type Action } from "../domain/desk";
import type { State } from "../domain/competition";
import { requireState } from "../domain/validation";

// Only a transition can move money. Later edits to a finished event never credit it twice.
function change(
  before: State,
  after: State,
  action: Action,
  seriesCarry: number,
) {
  const f = after.format;
  if (action.kind === "settleSeries") return seriesCarry;
  if (action.kind === "create") return -(f.carryIn ?? 0);
  if (before.phase === after.phase) return 0;
  if (after.phase === "Abandoned" || after.phase === "Cancelled")
    return (f.carryIn ?? 0) + (after.fundFees ?? 0);
  if (after.phase !== "Complete" || after.series) return 0;
  return eventPrizes(
    after.pot,
    f.split,
    after.fixtures.at(-1),
    f.sponsors,
    f.fee,
    f.carryIn,
  ).carry;
}

// The request names the amount the organiser saw. A stale request must never consume a new balance.
export async function prepareFund(
  tx: Transaction,
  db: Firestore,
  before: State,
  after: State,
  action: Action,
  id: string,
  seriesCarry = 0,
) {
  const delta = change(before, after, action, seriesCarry);
  if (!delta) return;
  const ref = doc(db, "club/prizeFund");
  const current = await tx.get(ref);
  const prior = current.get("balance") ?? 0;
  const balance = prior + delta;
  const sequence = (current.get("sequence") ?? 0) + 1;
  requireState(
    Number.isSafeInteger(balance) &&
      balance >= 0 &&
      (delta > 0 ||
        (balance === 0 &&
          action.kind === "create" &&
          action.fundSequence === sequence - 1)),
    "The prize fund has changed. Check the balance and choose again.",
  );
  return {
    receipt: { prior, delta, balance, sequence },
    write() {
      tx.set(ref, { balance, sequence, lastOperation: id });
    },
  };
}

export async function verifyFund(
  tx: Transaction,
  db: Firestore,
  id: string,
  receipt: { prior: number; delta: number; balance: number; sequence: number },
) {
  const fund = await tx.get(doc(db, "club/prizeFund"));
  requireState(
    receipt.balance >= 0 &&
      receipt.prior + receipt.delta === receipt.balance &&
      (fund.get("sequence") > receipt.sequence ||
        (fund.get("sequence") === receipt.sequence &&
          fund.get("balance") === receipt.balance &&
          fund.get("lastOperation") === id)),
    "The prize fund does not match its receipt.",
  );
}
