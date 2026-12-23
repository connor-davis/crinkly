// Live public series standings and the organiser's manual settlement card.
import { useContext, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { collection, limit, onSnapshot, query, where } from "../../app/data";
import { db, useRecord } from "../../app/firebase";
import { publicBoard } from "../../app/sessionContext";
import { publicSeries } from "../../domain/series";
import { finished } from "../../domain/tournaments";
import { prizePool } from "../../domain/sponsors";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from "../../components/ui/table";
import { SponsorOffers } from "./Sponsors";
import type { Send } from "./tournamentShared";
import type { z } from "zod";

export function useOpenSeries() {
  const [rows, setRows] = useState<z.infer<typeof publicSeries>[]>([]);
  useEffect(
    () =>
      onSnapshot(
        query(
          collection(db, "publicSeries"),
          where("phase", "==", "Open"),
          limit(50),
        ),
        (snap) =>
          setRows(
            snap.docs.flatMap((d) => {
              const p = publicSeries.safeParse(d.data());
              return p.success ? [p.data] : [];
            }),
          ),
        () => setRows([]),
      ),
    [],
  );
  return rows;
}

export function SeriesPage({ id }: { id: string }) {
  const record = useRecord(
    /^[a-f0-9]{6}$/.test(id) ? "publicSeries/" + id : undefined,
    publicSeries,
    { allowMissing: true },
  );
  const { tournaments } = useContext(publicBoard);
  if (!/^[a-f0-9]{6}$/.test(id)) return <p>Series not found.</p>;
  if (!record) return <p role="status">Loading series…</p>;
  if (record.error)
    return (
      <p role="alert">
        The series could not be loaded. Reconnect to try again.
      </p>
    );
  if (!record.value) return <p>Series not found.</p>;
  const s = record.value;
  return (
    <div className="settings workspace">
      <h1>{s.name}</h1>
      <p>
        {s.phase} · Rolled-over pot R{s.pot}
      </p>
      {record.cached && <p role="status">Offline · Saved standings</p>}
      <p>
        Final pool R{prizePool(s.pot, s.sponsors, s.carryIn)} · Prize split{" "}
        {s.split.map((v, i) => "place " + (i + 1) + ": " + v + "%").join(" · ")}
        . Shared places share the occupied prize shares.
      </p>
      <SponsorOffers sponsors={s.sponsors} />
      {!!s.carryIn && <p>From the prize fund · R{s.carryIn}</p>}
      {s.prizeFee !== undefined && <p>Prize unit · R{s.prizeFee || 1}</p>}
      {s.carry !== undefined && <p>Prize fund carry-over · R{s.carry}</p>}
      {s.tournaments.map((tid) => {
        const offers = tournaments?.find((t) => t.id === tid)?.format?.sponsors;
        return offers?.length ? (
          <SponsorOffers key={tid} sponsors={offers} />
        ) : null;
      })}
      <h2>{s.phase === "Settled" ? "Final places" : "Standings"}</h2>
      <Table>
        <caption>
          Wins, then frame difference; equal totals share a place
        </caption>
        <TableBody>
          {(s.places ?? s.standings).map((r, i) => (
            <TableRow key={i}>
              <TableHead scope="row">
                {s.places?.[i]?.place ??
                  s.standings.findIndex(
                    (v) =>
                      v.wins === r.wins &&
                      v.frames - v.lost === r.frames - r.lost,
                  ) + 1}
                . {r.name}
              </TableHead>
              <TableCell>
                {r.wins} wins · {r.frames - r.lost} frames
                {s.places?.[i] ? " · R" + s.places[i].amount : ""}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!s.standings.length && <p>No approved matches yet.</p>}
      <h2>Tournaments</h2>
      {s.tournaments.map((tid) => (
        <Link key={tid} className="textLink" to="/bracket" search={{ t: tid }}>
          {tournaments?.find((t) => t.id === tid)?.name ?? tid}
        </Link>
      ))}
      {s.phase === "Settled" && (
        <p>
          Collect prizes from the organiser. These are manual payment records.
        </p>
      )}
    </div>
  );
}

export function SeriesCard({ id, send }: { id: string; send: Send }) {
  const record = useRecord("publicSeries/" + id, publicSeries);
  const { tournaments } = useContext(publicBoard);
  if (!record?.value)
    return (
      <Card className="settingPanel">
        <p>Loading series…</p>
      </Card>
    );
  const s = record.value;
  const ready =
    !record.cached &&
    !record.error &&
    s.phase === "Open" &&
    s.tournaments.every((tid) =>
      finished(tournaments?.find((t) => t.id === tid)?.phase ?? ""),
    );
  return (
    <Card className="settingPanel">
      <h2>{s.name}</h2>
      <p>
        Series pot R{s.pot} · {s.phase}
      </p>
      {s.prizeFee !== undefined && <p>Prize unit · R{s.prizeFee || 1}</p>}
      {s.carry !== undefined && <p>Prize fund carry-over · R{s.carry}</p>}
      {s.tournaments.map((tid) => (
        <p key={tid}>
          {tournaments?.find((t) => t.id === tid)?.name ?? tid} ·{" "}
          {tournaments?.find((t) => t.id === tid)?.phase ?? "Loading"}
        </p>
      ))}
      <Link
        to="/series/$seriesId"
        params={{ seriesId: id }}
        className="textLink"
      >
        Series standings
      </Link>
      <Button
        disabled={!ready}
        onClick={() => send({ kind: "settleSeries", series: id })}
      >
        Settle series
      </Button>
      {s.phase === "Open" && !ready && (
        <p>Finish every tournament before settling the series.</p>
      )}
    </Card>
  );
}
