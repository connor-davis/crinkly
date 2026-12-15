// The ratings screen: a private replay of rating history and the verified balances.

import { ShieldCheck } from "lucide-react";
import { Button } from "../../components/ui/button";
import { eventId } from "../../app/demo";
import { useRecord } from "../../app/firebase";
import { ratingReport } from "../../domain/desk";
import { RatingTable } from "../bracket/RatingTable";
import { RatingGuide } from "../rules/RatingGuide";
import { Panel, Rows, type Props } from "./OpsShared";

// The ratings screen: a private replay of the rating history, a rebuild button and the verified balances.
export function Ratings({ d, send }: Props) {
  const result = useRecord(
    "events/" + eventId + "/views/ratings",
    ratingReport,
    { allowMissing: true },
  );

  const data = result?.value;

  return (
    <>
      <Panel title="Private replay">
        <ShieldCheck className="gold" />
        <p>
          Approved results update ratings automatically. Two calculations check
          the balances. Use a manual rebuild to check the full history again.
        </p>
        <RatingGuide />
        <Button disabled={!d.monday} onClick={() => send({ kind: "rebuild" })}>
          Verify and rebuild ratings
        </Button>
        {data && (
          <Rows
            items={[
              ["Last verified", data.week + " · #" + data.revision],
              ["Played matches", String(data.played)],
              ["Rated frames", String(data.rated)],
            ]}
          />
        )}
      </Panel>
      <Panel title="Verified balances">
        {result?.error ? (
          <p role="alert">Rating history unavailable.</p>
        ) : data?.players.length ? (
          <RatingTable players={data.players} />
        ) : (
          <p>Verified balances will appear after the first approved result.</p>
        )}
      </Panel>
    </>
  );
}
