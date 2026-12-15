// Organiser payments page: refund calculator for fee scenarios and reconciliation notes.
import { useContext, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { publicBoard } from "../../app/sessionContext";
import { Facts, OptionField, Panel } from "./WorkspaceParts";

// The fee scenarios and the result each one gives. Only the exception needs a person to decide.
const feeCases = [
  {
    value: "replacement",
    label: "Replaced withdrawal",
    result: "Refund eligible",
  },
  {
    value: "cancelled",
    label: "Cancellation before play",
    result: "Refund eligible",
  },
  { value: "retained", label: "Other confirmed fee", result: "Retain the fee" },
  {
    value: "exception",
    label: "Exception or disputed payment",
    result: "Manual review required",
  },
];

// Formats amounts as South African rand, for example refund figures.
const rand = new Intl.NumberFormat("en-ZA", {
  style: "currency",
  currency: "ZAR",
  maximumFractionDigits: 2,
});

// The refund calculator. It gives a result for each scenario and points to the audit checks.
export function Payments() {
  const [scenario, setScenario] = useState("replacement");
  const { format } = useContext(publicBoard);
  const [amount, setAmount] = useState(String(format.fee));

  const rule = feeCases.find((item) => item.value === scenario);
  const fee = Number(amount.replace(",", "."));
  const validAmount = /^\d{1,7}([.,]\d{1,2})?$/.test(amount) && fee > 0;

  return (
    <div className="ws-split">
      <Panel title="Refund calculator">
        <OptionField
          label="Fee scenario"
          value={scenario}
          onChange={setScenario}
          options={feeCases}
        />
        <Label className="ws-field">
          <span>Example fee (ZAR)</span>
          <Input
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Label>
        <div className="ws-result" role="status">
          <strong>{rule?.result}</strong>
          <p>
            {!validAmount
              ? "Enter a positive amount with up to two decimal places."
              : scenario === "exception"
                ? "Resolve the exception before deciding on a refund."
                : "Example refund " +
                  rand.format(scenario === "retained" ? 0 : fee)}
          </p>
        </div>
      </Panel>
      <Panel title="Reconciliation">
        <Facts
          items={[
            ["Refund", "Replaced withdrawal or cancellation before play"],
            ["Retain", "Other confirmed fees"],
            ["Exception", "Manual organiser review"],
          ]}
        />
        <p>
          Check the committed receipt and event balance before retrying a
          payment. Refunds and payouts require manual handling.
        </p>
        <Button asChild variant="outline" className="ws-related">
          <Link to="/organiser/audit">
            Open audit checks <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </Panel>
    </div>
  );
}
