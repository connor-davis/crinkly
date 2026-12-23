import { Checkbox } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import type { Format } from "../../domain/format";

// Keep the acknowledgement local to this entry. Opening the terms preserves the draft.
export function EntryTerms({
  format,
  checked,
  onChange,
}: {
  format: Format;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Label className="choice">
      <Checkbox
        required
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <span>
        I agree to the{" "}
        <a
          className="font-semibold text-[var(--gold)] underline underline-offset-2"
          href="/terms-of-use"
          target="_blank"
          rel="noopener noreferrer"
        >
          Terms and Rules
        </a>{" "}
        for this tournament.
        {format.fee > 0 && (
          <>
            {" "}
            The venue keeps my prepaid R{format.fee} if I miss the day-before
            check or confirm and fail to show up. To request a refund, I must
            tap “I can't make it” by {format.answerBy} the day before my
            qualifier.
          </>
        )}
      </span>
    </Label>
  );
}
