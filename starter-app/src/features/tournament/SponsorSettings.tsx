// Lets an organiser revise the public sponsor promises before play starts.
import { useState } from "react";
import { Card } from "../../components/ui/card";
import { Button } from "../../components/ui/button";
import { Disclosure } from "../../components/Disclosure";
import { sponsors } from "../../domain/sponsors";
import { PrizeTable, SponsorsEditor } from "./Sponsors";
import type { Desk } from "../../domain/desk";
import type { Send } from "./tournamentShared";

export function SponsorSettings({ d, send }: { d: Desk; send: Send }) {
  const [rows, setRows] = useState(d.format?.sponsors ?? []);
  if (!d.format) return null;
  const valid = sponsors.safeParse(rows);
  return (
    <Card className="settingPanel">
      <Disclosure title="More options">
        <SponsorsEditor value={rows} onChange={setRows} />
        {!valid.success && (
          <p role="alert">
            {valid.error.issues.map((i) => i.message).join(" ")}
          </p>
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
      </Disclosure>
    </Card>
  );
}
