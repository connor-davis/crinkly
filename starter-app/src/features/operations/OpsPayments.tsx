// Cash advances, the organiser's ledger, refund or credit choices, and the player's settlement panel.

import { PrizeTable } from "../tournament/Sponsors";
import { sponsorship } from "../../domain/sponsors";
import { useContext, useEffect, useState } from "react";
import { publicBoard } from "../../app/sessionContext";
import { Banknote } from "lucide-react";
import { Disclosure } from "../../components/Disclosure";
import { Choice } from "../../components/Choice";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { timed } from "../../app/firebase";
import { arrivalWindow, calendar } from "../../domain/calendar";
import { roundSize } from "../../domain/format";
import {
  canRecordAdvance,
  eventPrizes,
  receiptReference,
} from "../../domain/desk";
import { useMatchTime } from "../matches/matchTime";
import {
  Explanation,
  formatOf,
  Panel,
  Rows,
  type Props,
  type Send,
} from "./OpsShared";

// Records a cash advance for a confirmed player.
// The receipt must be valid and cannot use the reserved CASH- or CREDIT- prefixes.
export function AdvanceCash({ d, send }: Props) {
  const [seat, select] = useState(""),
    [reference, set] = useState(""),
    [confirmed, confirm] = useState(false);

  const format = formatOf(d);
  const now = useMatchTime(d.monday, false, format);
  const schedule = calendar(d.monday, format);
  const candidates =
    d.advanceOptions ??
    (d.roster ?? []).filter(
      (p) => p.confirmed && !p.paid && canRecordAdvance(d, p.seat),
    );
  // The next match a seat plays, which says when its check-in closes.
  const nextMatch = (seat: number) =>
    d.fixtures.find((m) => m.status !== "Approved" && m.seats.includes(seat));
  const options = candidates.filter((p) => {
    const m = nextMatch(p.seat);
    return (
      !timed ||
      !m ||
      now <= arrivalWindow(schedule, d.fixtures.indexOf(m), m).cutoff
    );
  });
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
        Record R{format.fee} only after receiving cash. Give the player the
        matching receipt. They must still check in on the day.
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
                  label: p.name + " · " + (nextMatch(p.seat)?.id ?? ""),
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
            I received R{format.fee} cash for {current?.name ?? "this player"}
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

// The count and the rand total of the ledger rows in one state.
function total(d: Props["d"], state: string) {
  const rows = (d.ledger ?? []).filter((r) => r.state === state);
  return rows.length + " · R" + rows.reduce((sum, r) => sum + r.amount, 0);
}

export function CancelTournament({ d, send }: Props) {
  const { name } = useContext(publicBoard);
  const [fees, setFees] = useState("venue");
  if (
    !["Registration", "Draw review", "Confirmation", "Playing"].includes(
      d.phase,
    )
  )
    return null;

  // Once a match has started, only the players still in are refunded.
  const started =
    !!d.clock ||
    !d.fixtures.every(
      (m, i) =>
        (m.status === "Scheduled" && !m.x && !m.y) ||
        (m.outcome === "Bye" && i < roundSize(formatOf(d), 0)),
    );
  // The choice about fees matters only once somebody is out.
  const someoneOut = d.fixtures.some(
    (m) => m.status === "Approved" && m.outcome !== "Bye",
  );
  if (started)
    return (
      <Disclosure title="Stop tournament for good">
        <p className="wrap-anywhere">
          Only use this if <strong>{name ?? "this tournament"}</strong> can
          never be finished. To play on another day, use Move this match.
        </p>
        <p>
          Players still in get a full refund. There is no winner and there are
          no prizes. This cannot be undone.
        </p>
        {someoneOut && (
          <div className="grid gap-2">
            <p>Where do the fees of players already knocked out go?</p>
            <Choice
              label="Fees of knocked-out players"
              value={fees}
              onChange={setFees}
              options={[
                { value: "venue", label: "The venue keeps them" },
                { value: "fund", label: "Into the next prize pot" },
              ]}
            />
            <p>
              {fees === "fund"
                ? "They go to the prize fund, less the venue cut. You can add the fund to the pot of a later tournament."
                : "The venue keeps the whole fee."}{" "}
              Players who entered under older terms get a refund instead. If a
              player was already ruled out as a no-show, the venue keeps their
              fee.
            </p>
          </div>
        )}
        <Explanation
          label="Why is it stopping?"
          act="Stop and refund"
          submit={(reason) =>
            send({
              kind: "cancel",
              reason,
              ...(someoneOut && fees === "fund" ? { fees: "fund" } : {}),
            })
          }
        />
      </Disclosure>
    );

  return (
    <Disclosure title="Cancel tournament">
      <p className="wrap-anywhere">
        Cancelling <strong>{name ?? "this tournament"}</strong> closes entries
        and stops all matches. Return any fees due by hand and record them in
        Cash and refunds. This cannot be undone.
      </p>
      <Explanation
        label="Cancellation reason"
        act="Confirm cancellation"
        submit={(reason) => send({ kind: "cancel", reason })}
      />
    </Disclosure>
  );
}

// The organiser's money screen: cash totals, advance payments, cancellation, receipts and refunds.
export function Ledger({ d, send }: Props) {
  const format = formatOf(d);
  const final = d.fixtures.at(-1);
  const split = eventPrizes(
    d.series ? 0 : d.pot,
    format.split,
    final,
    d.series ? [] : format.sponsors,
    format.fee,
    d.series ? 0 : format.carryIn,
  );
  const requested = (d.ledger ?? []).filter(
    (r) => r.state === "Refund requested",
  );
  const due = (d.ledger ?? []).filter((r) => r.state === "Refund due");
  const abandoned = final?.outcome === "Vacancy";
  const walkover = final?.outcome === "Walkover";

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
              [d.paid.length + " paid", "R" + format.fee + " per player"],
              ["Kept by the bar", "R" + (d.bar ?? 0)],
              ["Added from prize fund", "R" + (format.carryIn ?? 0)],
              ["Sponsor cash", "R" + sponsorship(format.sponsors).cash],
              [
                "Entry pot multiplier",
                "×" + sponsorship(format.sponsors).multiplier,
              ],
              ...(abandoned
                ? [["Prizes", "None awarded"] as [string, string]]
                : [
                    ["Prize fund carry-over", "R" + split.carry] as [
                      string,
                      string,
                    ],
                    ["Champion", "R" + split.champion] as [string, string],
                    ["Runner-up", walkover ? "None" : "R" + split.runnerUp] as [
                      string,
                      string,
                    ],
                    ...(format.split.length > 2
                      ? [
                          ["3rd and 4th, each", "R" + split.semi] as [
                            string,
                            string,
                          ],
                        ]
                      : []),
                    ...(format.split.length > 4
                      ? [["5th, each", "R" + split.quarter] as [string, string]]
                      : []),
                  ]),
              [
                "Awaiting refund or credit choice",
                String(
                  (d.ledger ?? []).filter((r) => r.state === "Choice due")
                    .length,
                ),
              ],
              ["Refunds requested", total(d, "Refund requested")],
              ["Refunds due", total(d, "Refund due")],
              ["Refunded", total(d, "Refunded")],
              ...(d.fundFees
                ? [
                    ["Fees moved to the prize fund", "R" + d.fundFees] as [
                      string,
                      string,
                    ],
                  ]
                : []),
            ]}
          />
          <PrizeTable
            format={format}
            pot={d.pot}
            final={final}
            series={d.series}
          />
          <p>
            Check the counted cash against the ledger and set aside outstanding
            credit balances. Cash refunds and prize payments are manual.
          </p>
        </Panel>
        {!!requested.length && (
          <Panel title="Refund requests">
            <p>
              A declined refund goes to the bar. An approved one moves to
              refunds due.
            </p>
            {requested.map((row) => (
              <div className="recordLine" key={row.reference}>
                <strong>
                  {row.name} · R{row.amount}
                </strong>
                <small>{row.reference}</small>
                <Button
                  onClick={() =>
                    send({ kind: "approveRefund", reference: row.reference })
                  }
                >
                  Approve refund for {row.name}
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    send({ kind: "declineRefund", reference: row.reference })
                  }
                >
                  Decline refund for {row.name}
                </Button>
              </div>
            ))}
          </Panel>
        )}
        {!!due.length && (
          <Panel title="Refunds due">
            {due.map((row) => (
              <div className="recordLine" key={row.reference}>
                <strong>
                  {row.name} · R{row.amount}
                </strong>
                <small>{row.reference}</small>
                <Button
                  variant="outline"
                  onClick={() =>
                    send({ kind: "refund", reference: row.reference })
                  }
                >
                  I returned R{row.amount} to {row.name}
                </Button>
              </div>
            ))}
          </Panel>
        )}
        {["Confirmation", "Playing"].includes(d.phase) && (
          <AdvanceCash d={d} send={send} />
        )}
        <CancelTournament d={d} send={send} />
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
                  fee={row.amount}
                  send={send}
                />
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
            items={d.creditBalances.map(({ name, week, amount }) => [
              name,
              "R" + amount + " · issued " + week,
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
  fee,
  send,
}: {
  name: string;
  reference: string;
  fee: number;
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
          { value: "Refund", label: "R" + fee + " manual refund" },
          {
            value: "Credit",
            label: "R" + fee + " entry credit and next-event priority",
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

// The player's entry fee choice after an abandoned final, or their entry credit.
export function PlayerSettlement({ d, send }: Props) {
  const [choice, choose] = useState("");
  const state = d.mySettlement;
  const fee = "R" + formatOf(d).fee;
  const credit = "R" + (d.myCreditAmount ?? formatOf(d).fee);
  if (!state && !d.myCredit) return null;

  return (
    <Panel
      title={
        state
          ? "Your " + fee + " entry fee"
          : "Your " + credit + " entry credit"
      }
    >
      {state === "Choose" ? (
        <>
          <p>
            The final was abandoned. Choose a manual {fee} refund or an {fee}
            entry credit with priority registration for the next event. Your
            confirmed choice is final.
          </p>
          <Choice
            label="Your settlement choice"
            value={choice}
            onChange={choose}
            options={[
              { value: "", label: "Choose refund or credit" },
              { value: "Refund", label: fee + " refund" },
              { value: "Credit", label: fee + " credit and priority" },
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
        <p>{fee} refund due. Arrange the cash return with the organiser.</p>
      ) : state === "Refunded" ? (
        <p>The organiser recorded your {fee} refund as returned.</p>
      ) : null}
      {d.myCredit && (
        <p>
          Your {credit} credit applies when you check in for a future qualifier
          and stays available until you use it.{" "}
          {(d.myCreditAmount ?? Infinity) < formatOf(d).fee &&
            "It is smaller than the entry fee, so ask the organiser to return it by hand. "}
          {state === "Credit" &&
            "You have priority registration for the next competition."}
        </p>
      )}
    </Panel>
  );
}
