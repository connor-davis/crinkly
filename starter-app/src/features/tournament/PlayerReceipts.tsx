import { ClubEmpty } from "../../components/ClubEmpty";
// Player's receipts page: prizes, entry fee status and receipt references per event.
import { Link } from "@tanstack/react-router";
import { useContext } from "react";
import { publicBoard } from "../../app/sessionContext";
import { Banknote, ReceiptText, Trophy } from "lucide-react";
import { Card } from "../../components/ui/card";
import { useRecord } from "../../app/firebase";
import { statementPath } from "../../app/paths";
import { statements } from "../../domain/statements";
import { weekDates } from "../../domain/week";

// Date and time format used for receipts, in South African time.
const format = new Intl.DateTimeFormat("en-ZA", {
  timeZone: "Africa/Johannesburg",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// Formats an amount in rand, for example R100.
const money = (value: number) => "R" + value.toLocaleString("en-ZA");

// Friendly text for each fee state shown to the player.
const status = {
  Received: "Entry fee received",
  "Choice due": "Choose a refund or credit",
  "Refund requested": "Refund requested",
  "Refund due": "Refund due",
  Refunded: "Refund recorded",
  Credited: "Entry credit issued",
  "Kept by bar": "Entry fee kept by the bar",
  "Moved to prize fund":
    "Entry fee moved to the prize fund, less the venue cut",
};

// Shows the signed-in player's statement for each event they took part in.
export function PlayerReceipts({
  uid,
  credit,
}: {
  uid: string;
  credit: boolean;
}) {
  // Load this player's statement; stop early with a clear message if it is not ready.
  const { tournaments } = useContext(publicBoard);
  const record = useRecord(statementPath(uid), statements, {
    allowMissing: true,
  });
  if (!record) return <p role="status">Loading your receipts…</p>;
  if (record.error)
    return (
      <p role="alert">
        Your receipts could not be verified. Reconnect or check with the
        organiser before paying again.
      </p>
    );
  if (record.cached)
    return <p role="status">Reconnect to check your latest receipts.</p>;

  // Newest event first, and add up all prizes for the total.
  const byId = new Map(tournaments?.map((t) => [t.id, t]));
  const events = Object.entries(record.value ?? {}).sort(([a], [b]) =>
    (byId.get(b)?.monday ?? b).localeCompare(byId.get(a)?.monday ?? a),
  );
  const awards = events.reduce(
    (total, [, row]) => total + (row.award?.amount ?? 0),
    0,
  );
  // What an entry credit is worth: the amount of the credit the player was issued.
  const credited = events.find(([, row]) => row.fee?.state === "Credited")?.[1]
    .fee?.amount;
  // One column with the same gap as other pages, so the cards never touch.
  return (
    <div className="grid gap-[18px]">
      <Card className="settingPanel">
        <div className="deskNumber">
          <Trophy aria-hidden />
          {money(awards)}
          <small>Prizes awarded</small>
        </div>
        <p>
          Prizes appear after the organiser finishes the tournament. Collect
          winnings in person. An award does not confirm that cash has been paid
          out.
        </p>
        {credit && (
          <strong className="gold">
            {credited ? money(credited) + " " : ""}entry credit available at
            your next qualifier check-in
          </strong>
        )}
      </Card>
      {!events.length ? (
        <ClubEmpty state="receipt">
          <Link className="textLink" to="/player/entry">
            My entry
          </Link>
        </ClubEmpty>
      ) : (
        <div className="settingsGrid operationsGrid">
          {events.map(([week, { fee, award }]) => (
            <Card key={week} className="settingPanel min-w-0">
              <h2>
                {week.startsWith("series-")
                  ? "Series winnings"
                  : weekDates(
                      byId.get(week)?.monday ?? week.slice(0, 10),
                      byId.get(week)?.format,
                    ).range}
              </h2>
              {byId.get(week)?.name && <strong>{byId.get(week)?.name}</strong>}
              {award && (
                <div className="timeRow gold">
                  <strong className="inline-flex items-center gap-2">
                    <Trophy size={18} aria-hidden />
                    {award.place}
                  </strong>
                  <span>{money(award.amount)} awarded</span>
                </div>
              )}
              {award?.items?.map((item, i) => (
                <p key={i}>Sponsor offer · {item}</p>
              ))}
              {fee && (
                <>
                  <div className="timeRow">
                    <strong className="inline-flex items-center gap-2">
                      <Banknote aria-hidden size={18} />
                      {fee.channel}
                    </strong>
                    <span>{money(fee.amount)}</span>
                  </div>
                  <strong>{status[fee.state]}</strong>
                  {fee.state === "Choice due" && (
                    <Link to="/player/entry" className="textLink">
                      Choose in My entry
                    </Link>
                  )}
                  {fee.state === "Refund due" && (
                    <p>
                      Please collect your {money(fee.amount)} refund from the
                      organiser.
                    </p>
                  )}
                  <div className="flex items-start gap-3 min-w-0 border-t border-black pt-4">
                    <ReceiptText size={18} className="shrink-0" aria-hidden />
                    <div className="min-w-0">
                      <p>Receipt reference</p>
                      <strong className="block font-mono text-sm [overflow-wrap:anywhere]">
                        {fee.reference}
                      </strong>
                      {fee.receivedAt !== undefined && (
                        <p>{format.format(fee.receivedAt)} SAST</p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
