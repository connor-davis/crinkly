// The Top 10 leaderboard card and its full page. The standings come from the database.
import { Trophy } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { z } from "zod";
import { Card } from "../../components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { useRecord } from "../../app/firebase";
import { eventId } from "../../app/demo";

// The shape of the standings data. The server must write the same fields.
// Anything else makes the card show an error, so a bad write is caught early.
const standings = z.object({
  players: z
    .array(
      z.strictObject({
        name: z.string(),
        titles: z.int().positive(),
        rank: z.int().positive(),
      }),
    )
    .max(10),
});

// The Top 10 card. In compact mode it links to the full leaderboard page.
// Shows a message while loading, on error, or before the first tournament ends.
export function Leaderboard({ compact = false }: { compact?: boolean }) {
  const state = useRecord("events/" + eventId + "/views/topTen", standings, {
    allowMissing: true,
  });

  const players = state?.value?.players;

  return (
    <Card className="settingPanel topTen">
      <div className="leaderTitle">
        <Trophy size={20} aria-hidden />
        <h2>Top 10</h2>
        {compact && <Link to="/leaderboard">Leaderboard</Link>}
      </div>
      <p>All-time tournament wins</p>
      {state?.error ? (
        <p role="alert">Standings unavailable. Check your connection.</p>
      ) : !state ? (
        <p role="status">Loading standings…</p>
      ) : !players?.length ? (
        <p>Standings appear when the first tournament is complete.</p>
      ) : (
        <Table aria-label="Top ten players">
          <TableHeader>
            <TableRow>
              <TableHead>Rank</TableHead>
              <TableHead>Player</TableHead>
              <TableHead>Titles</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {players.map((p, i) => (
              <TableRow key={i} className={p.rank === 1 ? "topRank" : ""}>
                <TableCell>{p.rank}</TableCell>
                <TableCell>{p.name}</TableCell>
                <TableCell>{p.titles}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {!compact && (
        <p>
          Each completed tournament earns its champion one title. Players with
          the same number of titles share a rank and appear in alphabetical
          order.
        </p>
      )}
    </Card>
  );
}

// The full leaderboard page. It shows the same Top 10 card under a heading.
export function LeaderboardPage() {
  return (
    <section className="settings">
      <h1>Leaderboard</h1>
      <Leaderboard />
    </section>
  );
}
