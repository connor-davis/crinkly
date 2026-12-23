// The dates, places, fee and prizes players can read before entering.
import { Dialog } from "radix-ui";
import { Info, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import type { Tournament } from "../../app/tournaments";
import { Banner, useSelectedEvent } from "./Banner";
import { Link } from "@tanstack/react-router";
import { useRecord } from "../../app/firebase";
import { publicSeries } from "../../domain/series";
import { settingsFor, type Format } from "../../domain/format";
import { PrizeTable, SponsorOffers } from "./Sponsors";

type Details = {
  format: Format;
  pot?: number;
  series?: string;
  event?: Tournament;
};
const day = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Johannesburg",
  weekday: "short",
  day: "numeric",
  month: "short",
});
export function TournamentDetails(props: Details) {
  const selected = useSelectedEvent();
  const event = props.event ?? selected;
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button className="guideOpen" variant="outline">
          <Info />
          More info
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="guideShade" />
        <Dialog.Content className="clubGuide">
          <header>
            <strong>{event?.name ?? "Tournament"}</strong>
            <Dialog.Close asChild>
              <Button aria-label="Close" variant="outline">
                <X />
              </Button>
            </Dialog.Close>
          </header>
          <div className="guideInner">
            <Banner event={event} />
            <div className="guideIntro">
              <Dialog.Title>Before you enter</Dialog.Title>
              <Dialog.Description>
                {props.format.places} places · R{props.format.fee} entry fee
              </Dialog.Description>
            </div>
            <Guide {...props} event={event} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function Guide({ format, pot, series, event }: Details) {
  const final = event?.matches.find(
    (m) => m.id === "Final" && m.status === "Approved",
  );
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
    <div className="guideGrid">
      <section>
        <h2>Road to the final</h2>
        <p>
          All times SAST. A race to three means the first player to win three
          frames advances.
        </p>
        <ol>
          {format.rounds.map((r, i) => (
            <li key={i} className="clubStage">
              <span
                aria-hidden="true"
                className="stageBall"
                data-ball={i === format.rounds.length - 1 ? 8 : i + 1}
              />
              <div>
                <div className="stageTitle">
                  <h3>{r.name}</h3>
                  <small>Race to {r.race}</small>
                </div>
                {i === 0 && format.balanced && format.places === 4 ? (
                  <p>
                    Four quarter-final byes. Play starts in the semi-finals.
                  </p>
                ) : (
                  (r.days ?? [r.date]).map((date) => {
                    const plan = settingsFor(r, date);
                    return (
                      <p key={date}>
                        <time dateTime={date}>
                          {day.format(new Date(date + "T12:00:00Z"))}
                        </time>
                        <span>
                          {plan.start}–{plan.finish}
                        </span>
                      </p>
                    );
                  })
                )}
              </div>
            </li>
          ))}
        </ol>
        <h2>On match night</h2>
        <p>
          Confirm by {format.answerBy} the day before your match. If you can’t
          attend, tell the bar before the deadline to request a refund. The
          organiser must approve it. The venue keeps prepaid fees for
          unannounced no-shows.
        </p>
        <Link className="textLink" to="/rules">
          Playing rules
        </Link>
      </section>
      <section className="guideAwards">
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
        {final?.outcome === "Vacancy" ? (
          <p>The final was abandoned. No prizes were awarded.</p>
        ) : (
          <PrizeTable
            format={format}
            pot={retained}
            series={series}
            final={final}
          />
        )}
        {seriesRecord?.value?.phase === "Open" && (
          <>
            <p>
              Series pot so far: R{seriesRecord.value.pot}. This week's whole
              pool joins it when the tournament finishes. The final prizes grow
              with the series.
            </p>
            <PrizeTable
              title="Series prize table"
              individual
              format={{
                ...format,
                carryIn: seriesRecord.value.carryIn,
                fee: seriesRecord.value.prizeFee ?? format.fee,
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
    </div>
  );
}
