// Practice registration: a player picks the slots they can attend and sends one entry.
import { Label } from "../../components/ui/label";
import { Choice } from "../../components/Choice";
import { Checkbox } from "../../components/ui/checkbox";
import { useState } from "react";
import {
  doc,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from "../../app/data";
import { z } from "zod";
import { db, useRecord } from "../../app/firebase";
import { Button } from "../../components/ui/button";
import { calendar } from "../../domain/calendar";
import { knockoutAgreement } from "../../domain/week";
import { termsVersion } from "../../domain/terms";
import { EntryTerms } from "./EntryTerms";

// Checks the registration window from the server before the form opens.
const windowSchema = z.object({
  monday: z.string(),
  close: z.instanceof(Timestamp),
  open: z.literal(true),
});

// Checks a player's saved entry, so the screen never shows bad data.
const entry = z.object({
  available: z.array(z.string()),
  preferred: z.string().nullable(),
  knockouts: z.literal(true),
  receivedAt: z.instanceof(Timestamp),
});

// Date and time format for the times shown on this screen, in South African time.
const fmt = new Intl.DateTimeFormat("en-ZA", {
  timeZone: "Africa/Johannesburg",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// The practice registration screen for one signed-in player.
export function Registration({ uid }: { uid: string }) {
  // Load the registration window and this player's existing entry, if any.
  const dates = useRecord("registrationWindows/practice", windowSchema);
  const path = "events/practice/applications/" + uid;
  const claim = useRecord(path, entry, { allowMissing: true });

  // Form inputs, kept here until the player submits.
  const [slots, setSlots] = useState<string[]>([]);
  const [friday, setFriday] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [preferred, setPreferred] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  // Wait for data, and stop with a message if the window cannot be read.
  if (!dates || !claim) return <p role="status">Checking registration…</p>;
  if (!dates.value || claim.error) return <p>Registration unavailable</p>;
  const c = calendar(dates.value.monday);

  // Sends the entry after the player chooses slots and confirms the knockout days.
  async function submit() {
    if (pending || !friday || !agreed || !slots.length) return;
    setPending(true);
    setAgreed(false);
    setError("");
    try {
      // The transaction stops a second entry for the same player.
      await runTransaction(db, async (tx) => {
        const ref = doc(db, path);
        if ((await tx.get(ref)).exists()) throw Error("Already submitted");
        tx.set(ref, {
          available: [...slots].sort(),
          preferred: preferred || null,
          knockouts: friday,
          terms: termsVersion,
          receivedAt: serverTimestamp(),
        });
      });
    } catch {
      setError(
        "Could not confirm submission. Check the registration window and connection before retrying.",
      );
    } finally {
      setPending(false);
    }
  }

  // Show the saved application, or the form if the player has not applied yet.
  return (
    <section className="my-3">
      <h2>Practice registration</h2>
      <p className="text-sm text-neutral-300">
        Separate demo event · Week of {c.monday} · R{c.format.fee} entry
      </p>
      {claim.value ? (
        <div className="note mt-5" role="status">
          <strong>Application received</strong>
          <p>{claim.value.available.join(", ")} · Awaiting the draw</p>
        </div>
      ) : (
        <>
          <p className="mt-4 text-sm">
            Returning reserve window from {fmt.format(c.priorityOpen)} to{" "}
            {fmt.format(c.priorityClose)}. Public entry from{" "}
            {fmt.format(c.publicOpen)} to {fmt.format(c.close)}.
          </p>
          <fieldset className="my-6">
            <legend className="mb-3 font-semibold">
              Select every slot you can attend
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {c.slots
                .map((slot, i) => ({ id: "Q" + (i + 1), kickoff: slot.at }))
                .map((q) => (
                  <Label className="choice" key={q.id}>
                    <Checkbox
                      checked={slots.includes(q.id)}
                      onCheckedChange={(value) => {
                        setSlots(
                          value === true
                            ? [...slots, q.id]
                            : slots.filter((s) => s !== q.id),
                        );
                        if (preferred === q.id) setPreferred("");
                      }}
                    />
                    {q.id} · {fmt.format(q.kickoff)}
                  </Label>
                ))}
            </div>
          </fieldset>
          <Label className="grid gap-2 my-3">
            Preferred slot
            <Choice
              label="Preferred slot"
              value={preferred}
              onChange={setPreferred}
              options={[
                { label: "No preference", value: "" },
                ...slots.map((id) => ({ label: id, value: id })),
              ]}
            />
          </Label>
          <Label className="choice">
            <Checkbox
              checked={friday}
              onCheckedChange={(value) => setFriday(value === true)}
            />
            {knockoutAgreement(c.format)}
          </Label>
          <EntryTerms format={c.format} checked={agreed} onChange={setAgreed} />
          <Button
            className="mt-4 w-full"
            onClick={submit}
            disabled={
              !slots.length ||
              !friday ||
              !agreed ||
              pending ||
              dates.cached ||
              claim.cached
            }
          >
            {pending ? "Submitting…" : "Submit practice entry"}
          </Button>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
