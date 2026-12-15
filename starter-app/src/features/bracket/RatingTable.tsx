// A table of verified player ratings, highest first. Colour shows how far each rating is from the 1,500 start.
import { ArrowDown } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import "./rating-table.css";

// One player's rating: the name, the current value and the number of rated frames.
type Balance = { name: string; value: number; frames: number };

// The rating table. Players are sorted highest first, with names as the tie-break.
export function RatingTable({ players }: { players: readonly Balance[] }) {
  const sorted = [...players].sort(
    (a, b) => b.value - a.value || a.name.localeCompare(b.name, "en-ZA"),
  );

  // The biggest distance from 1,500. Colour strength is scaled against it.
  // It starts at 1 so the maths never divides by zero.
  const spread = sorted.reduce(
    (max, p) => Math.max(max, Math.abs(p.value - 1500)),
    1,
  );

  // Ties share a rank. A new rank only starts when the rounded rating changes.
  let rank = 0;

  return (
    <div className="ratingList">
      <Table aria-label="Verified player ratings, highest first">
        <TableHeader>
          <TableRow>
            <TableHead scope="col" aria-label="Rank">
              #
            </TableHead>
            <TableHead scope="col">Player</TableHead>
            <TableHead scope="col" aria-sort="descending">
              Rating <ArrowDown aria-hidden size={13} />
            </TableHead>
            <TableHead scope="col" aria-label="Rated frames">
              Frames
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map(({ value, name, frames }, index) => {
            const label = value.toFixed(2);
            if (!index || label !== sorted[index - 1].value.toFixed(2))
              rank = index + 1;

            // Above 1,500 is green, below is red. Stronger colour means further from 1,500.
            const delta = Number(label) - 1500;
            const intensity =
              delta === 0
                ? 0
                : Math.min(
                    100,
                    Math.round(40 + (60 * Math.abs(delta)) / spread),
                  );
            const color =
              "color-mix(in srgb, " +
              (delta > 0 ? "#55e8af" : "#ff9383") +
              " " +
              intensity +
              "%, #d1d4da)";
            return (
              <TableRow key={index}>
                <TableCell>{rank}</TableCell>
                <TableHead scope="row">{name}</TableHead>
                <TableCell>
                  <span className="ratingNumber" style={{ color }}>
                    {label}
                  </span>
                </TableCell>
                <TableCell>{frames}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <div className="ratingKey" aria-hidden="true">
        <span>Lower</span>
        <span>1,500 start</span>
        <span>Higher</span>
      </div>
    </div>
  );
}
