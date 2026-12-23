// Organiser draw page: synthetic allocation preview and reserve offer calculator.
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { confirmationDeadline } from "../../domain/calendar";
import { allocate, nextReserve, type Entry } from "../../domain/draw";
import { dayName, roundSize } from "../../domain/format";
import { Check, Facts, Note, OptionField, Panel } from "./WorkspaceParts";
import { demoCalendar, localDate } from "./workspaceHelpers";

// The demo tournament's places and qualifier slots.
const { places } = demoCalendar.format;
const slotCount = demoCalendar.slots.length;

// Builds four more fake entries than there are places and runs the real allocation rules on them. Nothing is saved.
function simulateDraw(restricted: boolean) {
  const slots = Array.from(
    { length: slotCount - (restricted ? 1 : 0) },
    (_, index) => index,
  );
  const entries: Entry[] = Array.from({ length: places + 4 }, (_, index) => ({
    id: "entry-" + String(index + 1).padStart(2, "0"),
    player: "Entrant " + (index + 1),
    receivedAt:
      (index < 4 ? demoCalendar.priorityOpen : demoCalendar.publicOpen) +
      index * 60_000,
    knockouts: true,
    available: index < places ? slots : [index - places],
    preferred:
      index < places
        ? Math.min(Math.floor(index / 2), slots.length - 1)
        : index - places,
  }));

  const prior = new Set(entries.slice(0, 4).map((entry) => entry.player));

  return allocate(demoCalendar, entries, prior, new Map(), []);
}

// The organiser draw screen: a sample allocation and the reserve offer calculator.
export function Draw() {
  const [restricted, setRestricted] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof simulateDraw>>();

  return (
    <div className="ws-split">
      <Panel title="Allocation preview">
        <p>
          Try {places + 4} synthetic entries for {places} seats, including four
          eligible returning reserves.
        </p>
        <Check
          checked={restricted}
          onChange={(checked) => {
            setRestricted(checked);
            setResult(undefined);
          }}
        >
          Leave Q{roundSize(demoCalendar.format, 0)} without compatible entrants
        </Check>
        <Button
          type="button"
          onClick={() => setResult(simulateDraw(restricted))}
        >
          Run sample allocation
        </Button>
        {result && (
          <div className="ws-tool">
            <div role="status" className="ws-result">
              <strong>
                {result.complete
                  ? "Complete sample draw"
                  : "Incomplete sample draw"}
              </strong>
              <p>
                {result.byes.length + result.matches.length * 2} of {places}{" "}
                seats filled · {result.waiting.length} waiting · Unpublished
              </p>
            </div>
            <ul className="ws-preview-list">
              {Array.from(
                { length: roundSize(demoCalendar.format, 0) },
                (_, index) => {
                  // The byes come first, then the real matches in order.
                  const bye = result.byes[index];
                  const match = result.matches[index - result.byes.length];
                  return (
                    <li key={index}>
                      <strong>Q{index + 1}</strong>
                      <span>
                        {bye
                          ? bye.player + " / Bye"
                          : (match?.a.player ?? "Vacant") +
                            " / " +
                            (match?.b.player ?? "Vacant")}
                      </span>
                    </li>
                  );
                },
              )}
            </ul>
            <ReserveOffer waiting={result.waiting} />
          </div>
        )}
      </Panel>
      <Panel title="Draw checks">
        <Facts
          items={[
            [
              "Entry order",
              "Eligible returning reserves first, then new claim timestamp, then submission ID",
            ],
            [
              "Availability",
              "At least one eligible qualifier slot and mandatory knockout check-in",
            ],
            [
              "Opponent balance",
              "Apply after allocation priority and availability",
            ],
            [
              "Release",
              localDate(demoCalendar.release) + " with organiser approval",
            ],
          ]}
        />
        <Note>
          Incomplete fields require an adjusted draw and owner approval. A
          missing approval keeps the draw unpublished.
        </Note>
      </Panel>
    </div>
  );
}

// Example times a reserve offer could be made. The calculator uses them to show the deadline.
const sampleOfferTimes = [
  { value: String(demoCalendar.release), label: "Friday 12:00" },
  {
    value: String(demoCalendar.release + 30 * 3_600_000),
    label: "Saturday 18:00",
  },
  {
    value: String(demoCalendar.swapDeadline - 2 * 3_600_000),
    label: "Sunday 16:00",
  },
];

// Shows who is next in line for a seat and when their confirmation is due.
function ReserveOffer({ waiting }: { waiting: Entry[] }) {
  const [slot, setSlot] = useState("0");
  const [offeredAt, setOfferedAt] = useState(sampleOfferTimes[0].value);
  const reserve = nextReserve(waiting, Number(slot));

  return (
    <section className="ws-tool">
      <h3>Reserve offer calculator</h3>
      <div className="ws-pair">
        <OptionField
          label="Seat to reoffer"
          options={demoCalendar.slots.map((slot, index) => ({
            value: String(index),
            label: dayName(slot.date).slice(0, 3) + " " + slot.time,
          }))}
          value={slot}
          onChange={setSlot}
        />
        <OptionField
          label="Example offer time"
          options={sampleOfferTimes}
          value={offeredAt}
          onChange={setOfferedAt}
        />
      </div>
      <div className="ws-result" role="status">
        <strong>
          {reserve
            ? reserve.player + " is next eligible"
            : "No eligible reserve in this sample"}
        </strong>
        {reserve && (
          <p>
            Confirm by{" "}
            {localDate(confirmationDeadline(demoCalendar, Number(offeredAt)))}
          </p>
        )}
      </div>
      <p>
        Offers expire after 24 hours or at 18:00 the day before play, whichever
        comes first. Reoffer an expired seat to the next eligible reserve.
      </p>
    </section>
  );
}
