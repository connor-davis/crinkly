// Organiser decision review page: review checklists for draws, swaps, absences, results and fees.
import { useState } from "react";
import { Checklist, Note, OptionField, Panel } from "./WorkspaceParts";

// The decisions an organiser can review, each with the checks to tick before deciding.
const reviewCases = [
  {
    value: "draw",
    label: "Draw release",
    checks: [
      "Full field or owner-approved adjusted draw",
      "Allocation recomputed against the current entries",
      "Approval matches the current draw revision",
      "Release time reached and prior publication checked",
    ],
  },
  {
    value: "swap",
    label: "Qualifier swap",
    checks: [
      "Both players available at the proposed times",
      "Each player’s consent bound to this proposal revision",
      "Neither group started and neither fixture has a result",
      "Ordinary window open or emergency reason documented",
      "Payment ownership preserved",
    ],
  },
  {
    value: "absence",
    label: "Double absence",
    checks: [
      "Both absences verified after the arrival deadline",
      "Slot remains vacant while under review",
      "Knockout-day roster checked for the no-replacement rule",
    ],
  },
  {
    value: "result",
    label: "Interrupted or abnormal result",
    checks: [
      "Official ruling verified against the score sheet",
      "Abnormal winner and reason captured",
      "Margin and rating change omitted for abnormal frames",
    ],
  },
  {
    value: "fee",
    label: "Fee exception",
    checks: [
      "Original payment and receipt reconciled",
      "Replacement or pre-play cancellation verified where applicable",
      "Manual decision and supporting records available to authorised reviewers",
    ],
  },
] as const;

// The decision review screen. Ticking checks is a personal aid; it does not approve anything.
export function Review() {
  const [scenario, setScenario] = useState("draw");
  const [checked, setChecked] = useState<string[]>([]);

  const current =
    reviewCases.find((item) => item.value === scenario) ?? reviewCases[0];

  return (
    <div className="ws-split">
      <Panel title="Review worksheet">
        <OptionField
          label="Decision type"
          value={scenario}
          onChange={(value) => {
            setScenario(value);
            setChecked([]);
          }}
          options={reviewCases}
        />
        <Checklist
          items={current.checks}
          value={checked}
          onChange={setChecked}
        />
        <div className="ws-result" role="status">
          <strong>
            {checked.length} of {current.checks.length} checks marked
          </strong>
          <p>Decision status remains pending verification.</p>
        </div>
      </Panel>
      <Panel title="Decision authority">
        <p>
          Confirm times from the trusted clock. Resolve disputed evidence
          through the authorised review process and bind decisions to the
          current revision.
        </p>
        <Note>
          Approval and publication require separate authorised actions.
        </Note>
      </Panel>
    </div>
  );
}
