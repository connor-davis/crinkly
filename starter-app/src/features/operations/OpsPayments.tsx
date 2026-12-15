// Cash advances, the organiser's ledger, refund or credit choices, and the player's settlement panel.

import { useEffect, useState } from "react";
import { Banknote } from "lucide-react";
import { Disclosure } from "../../components/Disclosure";
import { Choice } from "../../components/Choice";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { timed } from "../../app/firebase";
import { calendar } from "../../domain/calendar";
import {
  canRecordAdvance,
  eventPrizes,
  receiptReference,
} from "../../domain/desk";
import { useMatchTime } from "../matches/matchTime";
import { Explanation, Panel, Rows, type Props, type Send } from "./OpsShared";

// Records a R100 cash advance for a confirmed player.
// The receipt must be valid and cannot use the reserved CASH- or CREDIT- prefixes.
export function AdvanceCash({ d, send }: Props) {
  const [seat, select] = useState(""),
    [reference, set] = useState(""),
    [confirmed, confirm] = useState(false);

  const now = useMatchTime(d.monday);
  const schedule = calendar(d.monday);
  const candidates =
    d.advanceOptions ??
    (d.roster ?? []).filter(
      (p) => p.confirmed && !p.paid && canRecordAdvance(d, p.seat),
    );
  const options = candidates.filter(
    (p) => !timed || now <= schedule.qualifiers[Math.floor(p.seat / 2)].arrival,
  );
  const payerKey = (p: (typeof options)[number]) =>
    JSON.stringify([d.monday, p.seat, p.name]);
  const current = options.find((p) => payerKey(p) === seat);

  useEffect(() => {
    if (seat && !current) {
      select("");
      confirm(false);
      set("");
    }
  }, [seat, current]);

  const receipt = receiptReference.safeParse(reference);
  const valid = receipt.success && !/^(CASH|CREDIT)-/.test(receipt.data);

  return (
    <Panel title="Advance cash">
      <p>
        Record R100 only after receiving cash. Give the player the matching
        receipt. They must still check in on the day.
      </p>
      {options.length ? (
        <>
          <Label>
            Confirmed player
            <Choice
              label="Confirmed player"
              value={current ? seat : ""}
              onChange={(v) => {
                select(v);
                set("");
                confirm(false);
              }}
              options={[
                { value: "", label: "Choose a player" },
                ...options.map((p) => ({
                  value: payerKey(p),
                  label: p.name + " · Q" + (1 + Math.floor(p.seat / 2)),
                })),
              ]}
            />
          </Label>
          <Label>
            Receipt reference
            <Input
              value={reference}
              autoComplete="off"
              placeholder="e.g. CW-0042"
              maxLength={80}
              onChange={(e) => {
                set(e.target.value);
                confirm(false);
              }}
            />
          </Label>
          {reference && !valid && (
            <small role="alert">
              Use 3–80 letters, digits or . _ / - without spaces. The CASH- and
              CREDIT- prefixes are reserved.
            </small>
          )}
          <Label className="choice">
            <Checkbox
              checked={!!current && confirmed}
              onCheckedChange={(v) => confirm(v === true)}
            />
            I received R100 cash for {current?.name ?? "this player"}
          </Label>
          <Button
            disabled={!confirmed || !current || !valid}
            onClick={() => {
              if (current && valid)
                send({
                  kind: "prepay",
                  seat: current.seat,
                  reference: receipt.data,
                });
              confirm(false);
            }}
          >
            Record advance payment
          </Button>
        </>
      ) : (
        <p>No confirmed players are awaiting advance cash.</p>
      )}
    </Panel>
  );
}

// The organiser's money screen: cash totals, advance payments, cancellation, receipts and refunds.
export function Ledger({ d, send }: Props) {
  const final = d.fixtures.at(-1);
  const split = eventPrizes(d.pot, final);
  const abandoned = final?.outcome === "Vacancy";
  const walkover = final?.outcome === "Walkover";
  const cancellable =
    ["Registration", "Draw review", "Confirmation", "Playing"].includes(
      d.phase,
    ) &&
    d.current === 0 &&
    d.fixtures.every((m) => m.status === "Scheduled" && !m.hold);

  return (
    <>
      <div className="flex flex-col gap-4">
        <Panel title="Cash reconciliation">
          <div className="deskNumber">
            <Banknote /> R{d.pot}
            <small>Retained fees</small>
          </div>
          <Rows
            items={[
              [d.paid.length + " paid", "R100 per player"],
              ...(abandoned
                ? [["Prizes", "None awarded"] as [string, string]]
                : [
                    ["Champion", "R" + split.champion] as [string, string],
                    ["Runner-up", walkover ? "None" : "R" + split.runnerUp] as [
                      string,
                      string,
                    ],
                  ]),
              [
                "Awaiting refund or credit choice",
                String(
                  (d.ledger ?? []).filter((r) => r.state === "Choice due")
                    .length,
                ),
              ],
              [
                "Refunds due",
                "R" +
                  100 *
                    (d.ledger ?? []).filter((r) => r.state === "Refund due")
                      .length,
              ],
            ]}
          />
          <p>
            Check the counted cash against the ledger and set aside outstanding
            credit balances. Cash refunds and prize payments are manual.
          </p>
        </Panel>
        {["Confirmation", "Playing"].includes(d.phase) && (
          <AdvanceCash d={d} send={send} />
        )}
        {cancellable && (
          <Panel title="Cancellation">
            <p>
              Cancellation closes the event and marks all received fees for
              manual return. This cannot be undone.
            </p>
            <Explanation
              label="Cancellation reason"
              act="Cancel before play"
              submit={(reason) => send({ kind: "cancel", reason })}
            />
          </Panel>
        )}
      </div>
      <Panel title="Receipts">
        {d.ledger?.length ? (
          d.ledger.map((row) => (
            <div className="recordLine" key={row.reference}>
              <strong>
                {row.name} · {row.qualifier}
              </strong>
              <small>{row.reference}</small>
              <div>
                R{row.amount} · {row.state}
                {row.source && " · funded by entry credit"}
              </div>
              {row.state === "Choice due" && (
                <RecordedSettlement
                  name={row.name}
                  reference={row.reference}
                  send={send}
                />
              )}
              {row.state === "Refund due" && (
                <Button
                  variant="outline"
                  onClick={() =>
                    send({ kind: "refund", reference: row.reference })
                  }
                >
                  I returned R100 to {row.name}
                </Button>
              )}
            </div>
          ))
        ) : (
          <p>Recorded advances and on-night payments will appear here.</p>
        )}
      </Panel>
      {!!d.creditBalances?.length && (
        <Panel title="Outstanding entry credit">
          <Rows
            items={d.creditBalances.map(({ name, week }) => [
              name,
              "R100 · issued " + week,
            ])}
          />
        </Panel>
      )}
    </>
  );
}

// Lets the organiser record a refund or credit choice that the player has confirmed.
function RecordedSettlement({
  name,
  reference,
  send,
}: {
  name: string;
  reference: string;
  send: Send;
}) {
  const [choice, choose] = useState("");
  const [reason, setReason] = useState("");

  return (
    <Disclosure title={"Record choice confirmed by " + name}>
      <Choice
        label="Confirmed settlement choice"
        value={choice}
        onChange={choose}
        options={[
          { value: "", label: "Choose a settlement" },
          { value: "Refund", label: "R100 manual refund" },
          {
            value: "Credit",
            label: "R100 entry credit and next-event priority",
          },
        ]}
      />
      <Label>
        How did the player confirm their choice?
        <Input
          value={reason}
          maxLength={240}
          onChange={(e) => setReason(e.target.value)}
        />
      </Label>
      <Button
        disabled={!choice || reason.trim().length < 3}
        onClick={() => {
          if (choice === "Refund" || choice === "Credit")
            send({ kind: "recordSettlement", reference, choice, reason });
        }}
      >
        Record confirmed choice
      </Button>
    </Disclosure>
  );
}

// The player's R100 entry fee choice after an abandoned final, or their entry credit.
export function PlayerSettlement({ d, send }: Props) {
  const [choice, choose] = useState("");
  const state = d.mySettlement;
  if (!state && !d.myCredit) return null;

  return (
    <Panel title={state ? "Your R100 entry fee" : "Your R100 entry credit"}>
      {state === "Choose" ? (
        <>
          <p>
            The final was abandoned. Choose a manual R100 refund or an R100
            entry credit with priority registration for the next event. Your
            confirmed choice is final.
          </p>
          <Choice
            label="Your settlement choice"
            value={choice}
            onChange={choose}
            options={[
              { value: "", label: "Choose refund or credit" },
              { value: "Refund", label: "R100 refund" },
              { value: "Credit", label: "R100 credit and priority" },
            ]}
          />
          <Button
            disabled={!choice}
            onClick={() => {
              if (choice === "Refund" || choice === "Credit")
                send({ kind: "settlementChoice", choice });
            }}
          >
            Confirm {choice.toLowerCase() || "choice"}
          </Button>
        </>
      ) : state === "Refund due" ? (
        <p>R100 refund due. Arrange the cash return with the organiser.</p>
      ) : state === "Refunded" ? (
        <p>The organiser recorded your R100 refund as returned.</p>
      ) : null}
      {d.myCredit && (
        <p>
          Your R100 credit applies when you check in for a future qualifier and
          stays available until you use it.{" "}
          {state === "Credit" &&
            "You have priority registration for the next competition."}
        </p>
      )}
    </Panel>
  );
}
