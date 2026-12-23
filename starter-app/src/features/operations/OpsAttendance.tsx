// The staff arrival list: check-in, cash for entry and absence marking for each match.

import { useContext, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "../../components/ui/button";
import { session } from "../../app/sessionContext";
import { arrivalStatus, useMatchTime } from "../matches/matchTime";
import { roundSize, moment } from "../../domain/format";
import { formatOf, Panel, type Props } from "./OpsShared";

// The staff arrival list for play. Each match shows check-in, cash-for-entry and absence buttons.
// It stays closed until the draw is locked.
export function Attendance({ d, send }: Props) {
  const [confirming, select] = useState<number>();
  const { role } = useContext(session);
  const format = formatOf(d);
  const fee = "R" + format.fee;
  const now = useMatchTime(
    d.monday,
    false,
    format,
    d.current,
    d.fixtures[d.current],
  );

  // Stop here when the draw is not locked yet.
  if (d.phase !== "Playing")
    return (
      <Panel title="Arrival list">
        <p>The arrival list opens when the draw is locked.</p>
      </Panel>
    );

  // Once the qualifiers are over, staff can check arrivals for every later round.
  const first = roundSize(format, 0);
  const friday = d.current >= first;
  const start = friday ? first : 0;

  // Plain words for what happens next with one match. The worker settles empty places by itself.
  const note = (m: (typeof d.fixtures)[number], pos: number) => {
    const real = (["a", "b"] as const).filter(
      (side) => !m.empty?.includes(side),
    );
    if (real.length < 2)
      return (
        <p role="status">
          {real.length
            ? m[real[0]] + " has no opponent. "
            : "Nobody is playing this match. "}
          It settles by itself ten minutes after check-in closes. Nothing to do.
        </p>
      );
    if (!real.every((side) => d.attendance[m[side]])) return null;
    return pos === d.current ? (
      <Button asChild className="min-h-12 w-full">
        <Link to={role === "staff" ? "/staff/table" : "/organiser/tournament"}>
          Start the match
        </Link>
      </Button>
    ) : (
      <p role="status">Both here. Waiting for the match before.</p>
    );
  };

  return (
    <>
      {!!d.venueReserves?.length && (
        <Panel title="Reserves here">
          <p>
            Check in reserves at the venue. Record their entry fee once they
            have a place.
          </p>
          {d.venueReserves
            .filter(
              (r) =>
                !now ||
                (now >= moment(r.date, "00:00") &&
                  now < moment(r.date, "23:59")),
            )
            .map((r) => (
              <div className="checkLine" key={r.uid + r.date}>
                <strong>{r.name}</strong>
                {r.here ? (
                  <span>Here</span>
                ) : (
                  <Button
                    onClick={() =>
                      send({ kind: "reserveHere", uid: r.uid, date: r.date })
                    }
                  >
                    Check in
                  </Button>
                )}
              </div>
            ))}
        </Panel>
      )}
      {d.fixtures
        .slice(start, friday ? undefined : first)
        .map((m, i) => ({ m, pos: start + i }))
        .filter(({ m }) => m.status !== "Approved")
        .map(({ m, pos }) => {
          const checkIn = arrivalStatus(d.monday, pos, now, format, m);
          return (
            <Panel key={m.id} title={m.id + " · " + m.day + " " + m.time}>
              <small>{checkIn.label}</small>
              {note(m, pos)}
              {(["a", "b"] as const).map((side) => {
                const seat = pos * 2 + (side === "b" ? 1 : 0);
                const name = m[side];
                const paid = format.fee === 0 || d.paid.includes(name);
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
                            ? fee + " paid"
                            : present === false
                              ? "Unpaid"
                              : credit
                                ? fee + " entry credit"
                                : fee + " due"}
                        </small>
                      )}
                    </div>
                    {empty ? (
                      <span>Empty place</span>
                    ) : present !== undefined ? (
                      <div className="grid gap-2">
                        <span>{present ? "Present" : "Absent"}</span>
                        {present && !paid && pos === d.current && (
                          <>
                            <Button onClick={() => select(seat)}>
                              Record entry cash
                            </Button>
                            <Button
                              variant="outline"
                              disabled={!checkIn.canMarkAbsent}
                              onClick={() =>
                                send({ ...arrival, present: false })
                              }
                            >
                              Left without paying
                            </Button>
                          </>
                        )}
                        {present && !paid && confirming === seat && (
                          <>
                            <p>
                              Have you received {fee} from {name}?
                            </p>
                            <Button
                              onClick={() => {
                                select(undefined);
                                send({ kind: "cash", side });
                              }}
                            >
                              Confirm {fee} received
                            </Button>
                          </>
                        )}
                      </div>
                    ) : confirming === seat &&
                      !paid &&
                      !credit &&
                      !friday &&
                      checkIn.canArrive ? (
                      <div className="grid gap-2">
                        <p>
                          Have you received {fee} in cash from {name} for {m.id}
                          ?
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
                          Confirm {fee} and check in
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
