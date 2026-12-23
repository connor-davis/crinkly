// Lets an organiser revise the public sponsor promises before play starts.
import { useBannerEditor } from "./Banner";
import { useContext, useState } from "react";
import { publicBoard } from "../../app/sessionContext";
import { Label } from "../../components/ui/label";
import { Input } from "../../components/ui/input";
import { tournamentName } from "../../domain/desk";
import { CreateTournament } from "./CreateTournament";
import { Card } from "../../components/ui/card";
import { Button } from "../../components/ui/button";
import { sponsors } from "../../domain/sponsors";
import { PrizeTable, SponsorsEditor } from "./Sponsors";
import type { Desk } from "../../domain/desk";
import type { Send } from "./tournamentShared";

export function TournamentEdit({ d, send }: { d: Desk; send: Send }) {
  const board = useContext(publicBoard);
  const [revision] = useState(d.revision);
  const [name, setName] = useState(board.name ?? "");
  const artwork = useBannerEditor(
    !!d.players || !!d.waiting || d.phase !== "Registration",
    name,
  );
  const [rows, setRows] = useState(d.format?.sponsors ?? []);
  if (d.revision !== revision)
    return (
      <p role="status">
        The tournament changed. Go back and reopen the editor to review the
        latest details.
      </p>
    );
  if (!["Registration", "Draw review", "Confirmation"].includes(d.phase))
    return <p>Editing closes when play starts.</p>;
  if (d.phase === "Registration" && !d.players && !d.waiting)
    return (
      <>
        <p>
          Dates, places, the fee and prize split lock after the first entry.
          Series membership and any prize fund allocation stay with this
          tournament.
        </p>
        <CreateTournament existing={d} send={send} />
      </>
    );
  const valid = sponsors.safeParse(rows);
  return (
    <>
      <p>
        Players have entered. Dates, places, fees and prize splits are locked.
        You can still change the name, banner and sponsors before play.
      </p>
      <Label>
        Tournament name
        <Input
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
        />
      </Label>
      <small>{name.length} / 40 characters</small>
      {artwork.editor}
      <SponsorsEditor value={rows} onChange={setRows} />
      {!valid.success && (
        <p role="alert">{valid.error.issues.map((i) => i.message).join(" ")}</p>
      )}
      <Button
        disabled={
          artwork.busy ||
          !valid.success ||
          !tournamentName.safeParse(name).success
        }
        onClick={() =>
          valid.success &&
          send({
            kind: "edit",
            ...artwork.change,
            name: name.trim(),
            sponsors: valid.data,
          })
        }
      >
        Save changes
      </Button>
    </>
  );
}

export function SponsorSettings({ d, send }: { d: Desk; send: Send }) {
  const [rows, setRows] = useState(d.format?.sponsors ?? []);
  if (!d.format) return null;
  const valid = sponsors.safeParse(rows);
  return (
    <Card className="settingPanel">
      <SponsorsEditor value={rows} onChange={setRows} />
      {!valid.success && (
        <p role="alert">{valid.error.issues.map((i) => i.message).join(" ")}</p>
      )}
      <PrizeTable
        format={{ ...d.format, sponsors: rows }}
        pot={d.pot}
        series={d.series}
      />
      <Button
        disabled={
          !valid.success ||
          JSON.stringify(rows) === JSON.stringify(d.format.sponsors ?? [])
        }
        onClick={() =>
          valid.success && send({ kind: "sponsors", sponsors: valid.data })
        }
      >
        Save sponsors
      </Button>
    </Card>
  );
}
