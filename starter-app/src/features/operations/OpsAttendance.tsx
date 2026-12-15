// The staff arrival list: check-in, cash for entry and absence marking for each match.

import { useState } from "react";
import { Button } from "../../components/ui/button";
import { arrivalStatus, useMatchTime } from "../matches/matchTime";
import { Panel, type Props } from "./OpsShared";

// The staff arrival list for play. Each match shows check-in, cash-for-entry and absence buttons.
// It stays closed until the draw is locked.
export function Attendance({ d, send }: Props) {
  const [confirming, select] = useState<number>();
  const now = useMatchTime(d.monday);

  // Stop here when the draw is not locked yet.
  if (d.phase !== "Playing")
    return (
      <Panel title="Arrival list">
        <p>The arrival list opens when the draw is locked.</p>
      </Panel>
    );

  const friday = d.current >= 8;

  return (
    <>
      {d.fixtures.slice(friday ? 8 : 0, friday ? 12 : 8).map((m, i) => {
        const pos = friday ? i + 8 : i;
        const checkIn = arrivalStatus(d.monday, pos, now);
        return (
          <Panel key={m.id} title={m.id + " · " + m.day + " " + m.time}>
            <small>{checkIn.label}</small>
            {(["a", "b"] as const).map((side) => {
              const seat = pos * 2 + (side === "b" ? 1 : 0);
              const name = m[side];
              const paid = d.paid.includes(name);
              const credit = !friday && d.creditArrivals?.includes(name);
              const present = d.attendance[name];
              const empty = m.empty?.includes(side);
              const arrival = {
                kind: "attendance",
                fixture: pos,
                side,
              } as const;

              return (
                <div
                  className="checkLine"
                  key={side}
                  role="group"
                  aria-label={name + " · " + m.id}
                >
                  <div className="grid gap-1">
                    <strong>{name}</strong>
                    {!empty && (
                      <small>
                        {paid
                          ? "R100 paid"
                          : present === false
                            ? "Unpaid"
                            : credit
                              ? "R100 entry credit"
                              : "R100 due"}
                      </small>
                    )}
                  </div>
                  {empty ? (
                    <span>Empty place</span>
                  ) : present !== undefined ? (
                    <span>{present ? "Present" : "Absent"}</span>
                  ) : confirming === seat &&
                    !paid &&
                    !credit &&
                    !friday &&
                    checkIn.canArrive ? (
                    <div className="grid gap-2">
                      <p>
                        Have you received R100 in cash from {name} for {m.id}?
                      </p>
                      <Button
                        onClick={() => {
                          select(undefined);
                          send({
                            ...arrival,
                            present: true,
                            cashReceived: true,
                          });
                        }}
                      >
                        Confirm R100 and check in
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => select(undefined)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {paid || credit ? (
                        <Button
                          disabled={!checkIn.canArrive}
                          onClick={() => send({ ...arrival, present: true })}
                        >
                          {credit ? "Apply credit and check in" : "Check in"}
                        </Button>
                      ) : friday ? (
                        <span>Ask the organiser to check the receipt.</span>
                      ) : (
                        <Button
                          disabled={!checkIn.canArrive}
                          onClick={() => select(seat)}
                        >
                          Cash and check-in
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        disabled={!checkIn.canMarkAbsent}
                        onClick={() => send({ ...arrival, present: false })}
                      >
                        Absent
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </Panel>
        );
      })}
    </>
  );
}
