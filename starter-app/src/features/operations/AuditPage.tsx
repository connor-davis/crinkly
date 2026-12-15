// Organiser audit checks page: post-commit verification worksheet and audit procedure.
import { useState } from "react";
import { Checklist, Note, OptionField, Panel } from "./WorkspaceParts";

// The four kinds of post-commit check. Each lists what a person must confirm by hand.
const auditCases = [
  {
    value: "result",
    label: "Result and bracket",
    checks: [
      "Official result matches the confirmed score sheet",
      "Correct winner and bracket destination",
      "One recorded transition for the idempotency key",
      "Public projection contains only approved public fields",
    ],
  },
  {
    value: "draw",
    label: "Draw publication",
    checks: [
      "Committed fixtures match the approved revision",
      "All fixture and reserve counts reconcile",
      "One recorded transition for the idempotency key",
      "Public projection excludes intake and approval records",
    ],
  },
  {
    value: "payment",
    label: "Payment and balance",
    checks: [
      "Receipt reference reconciles against prior events",
      "One ledger record for the idempotency key",
      "Event balance independently recalculated",
    ],
  },
  {
    value: "ratings",
    label: "Rating replay",
    checks: [
      "Verified results replayed independently in chronological order",
      "Changes are equal and opposite in every eligible frame",
      "All abnormal frames leave ratings unchanged",
    ],
  },
] as const;

// The audit worksheet. Staff tick each check, then record whether the independent read matches.
export function Audit() {
  const [scenario, setScenario] = useState("result");
  const [checks, setChecks] = useState<string[]>([]);
  const [outcome, setOutcome] = useState("pending");

  const current =
    auditCases.find((item) => item.value === scenario) ?? auditCases[0];
  return (
    <div className="ws-split">
      <Panel title="Post-commit worksheet">
        <OptionField
          label="Check type"
          value={scenario}
          onChange={(value) => {
            setScenario(value);
            setChecks([]);
            setOutcome("pending");
          }}
          options={auditCases}
        />
        <Checklist items={current.checks} value={checks} onChange={setChecks} />
        <OptionField
          label="Independent read"
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: "pending", label: "Unknown or pending" },
            { value: "match", label: "Matches expected state" },
            { value: "mismatch", label: "Discrepancy found" },
          ]}
        />
        <div className="ws-result" role="status">
          <strong>
            {outcome === "mismatch"
              ? "Discrepancy needs review"
              : outcome === "match" && checks.length === current.checks.length
                ? "Worksheet complete"
                : "Pending verification"}
          </strong>
          <p>
            {checks.length} of {current.checks.length} checks marked in this
            draft.
          </p>
        </div>
      </Panel>
      <Panel title="Audit procedure">
        <p>
          Read committed state independently after the operation. Check the
          server timestamp, authorised actor, transition and idempotency key
          against the expected state.
        </p>
        <Note>
          When the outcome is unknown, verify the original operation before
          retrying. Keep audit records private.
        </Note>
      </Panel>
    </div>
  );
}
