// The dates, places, fee and prizes players can read before entering.
import { Link } from "@tanstack/react-router";
import { useRecord } from "../../app/firebase";
import { publicSeries } from "../../domain/series";
import type { Format } from "../../domain/format";
import { PrizeTable, SponsorOffers } from "./Sponsors";

export function TournamentDetails({
  format,
  pot,
  series,
}: {
  format: Format;
  pot?: number;
  series?: string;
}) {
  const seriesRecord = useRecord(
    series ? "publicSeries/" + series : undefined,
    publicSeries,
  );
  const example = pot === undefined;
  const retained =
    pot ??
    format.places *
      (format.fee - Math.round((format.fee * format.venueCut) / 100));
  return (
    <section className="settingPanel grid gap-3 min-w-0">
      <h2>Before you enter</h2>
      <p>
        {format.places} places · R{format.fee} entry fee
      </p>
      {format.rounds.map((r, i) => (
        <p key={i}>
          <strong>{r.name}</strong> · {(r.days ?? [r.date]).join(", ")} ·{" "}
          {r.start}–{r.finish} SAST · race to {r.race}
        </p>
      ))}
      {series && <p>Series · {seriesRecord?.value?.name ?? series}</p>}
      {series && (
        <Link
          to="/series/$seriesId"
          params={{ seriesId: series }}
          className="textLink"
        >
          View series standings and prizes
        </Link>
      )}
      {example && (
        <p>Prize example with every place paid, after the venue cut.</p>
      )}
      <PrizeTable format={format} pot={retained} series={series} />
      {seriesRecord?.value && (
        <>
          <p>
            Series pot so far: R{seriesRecord.value.pot}. This week's whole pool
            joins it when the tournament finishes. The final prizes grow with
            the series.
          </p>
          <PrizeTable
            title="Series prize table"
            individual
            format={{
              ...format,
              split: seriesRecord.value.split,
              sponsors: seriesRecord.value.sponsors,
            }}
            pot={seriesRecord.value.pot}
          />
          <SponsorOffers sponsors={seriesRecord.value.sponsors} />
        </>
      )}
      <SponsorOffers sponsors={format.sponsors} />
    </section>
  );
}
