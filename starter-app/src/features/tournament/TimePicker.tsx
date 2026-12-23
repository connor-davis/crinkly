import { useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { Clock3, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { hhmm } from "../../domain/format";
import "./timePicker.css";

const two = (n: number) => String(n).padStart(2, "0");

export function TimePicker({
  label,
  caption = label,
  value,
  onChange,
  optional = false,
}: {
  label: string;
  caption?: string;
  value: string;
  onChange: (time: string) => void;
  optional?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [hour, setHour] = useState("");
  const [minute, setMinute] = useState("");
  const minuteInput = useRef<HTMLInputElement>(null);
  const draft = hour.padStart(2, "0") + ":" + minute.padStart(2, "0");
  const valid = !!hour && !!minute && hhmm.safeParse(draft).success;
  function save(time: string) {
    onChange(time);
    setOpen(false);
  }
  function choices(hours: boolean) {
    const selected = hours ? hour : minute;
    return (
      <div
        className="clockOptions"
        role="group"
        aria-label={hours ? "Hour" : "Minute"}
      >
        {Array.from({ length: hours ? 24 : 12 }, (_, i) => {
          const digits = two(hours ? i : i * 5);
          return (
            <Button
              key={digits}
              type="button"
              variant="plain"
              aria-pressed={!!selected && +selected === +digits}
              onClick={() => {
                if (hours) setHour(digits);
                else if (hour && Number(hour) < 24)
                  save(hour.padStart(2, "0") + ":" + digits);
                else setMinute(digits);
              }}
            >
              {digits}
            </Button>
          );
        })}
      </div>
    );
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        if (v) {
          setHour(value.slice(0, 2));
          setMinute(value.slice(3));
        }
        setOpen(v);
      }}
    >
      <div className="timeField">
        <span>{caption}</span>
        <Dialog.Trigger asChild>
          <Button
            type="button"
            className="timeTrigger"
            variant="outline"
            aria-label={label + ", " + (value || "choose time")}
          >
            <Clock3 aria-hidden />
            {value || "Select time"}
          </Button>
        </Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[105] bg-black/75" />
        <Dialog.Content
          className="clockDialog"
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              e.target instanceof HTMLInputElement &&
              valid
            )
              save(draft);
          }}
        >
          <header>
            <Dialog.Title>{label}</Dialog.Title>
            <Dialog.Close asChild>
              <Button
                variant="ghost"
                type="button"
                aria-label="Close time picker"
              >
                <X />
              </Button>
            </Dialog.Close>
          </header>
          <Dialog.Description>
            Choose an hour and minute or type an exact time.
          </Dialog.Description>
          <div className="clockDisplay">
            <Input
              aria-label="Hours"
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              placeholder="HH"
              value={hour}
              aria-invalid={Number(hour) > 23}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "");
                setHour(digits);
                if (digits.length === 2 && Number(digits) < 24)
                  minuteInput.current?.focus();
              }}
            />
            <span>:</span>
            <Input
              aria-label="Minutes"
              ref={minuteInput}
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              placeholder="MM"
              value={minute}
              aria-invalid={Number(minute) > 59}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setMinute(e.target.value.replace(/\D/g, ""))}
            />
            <small>
              24-hour
              <br />
              SAST
            </small>
          </div>
          {(Number(hour) > 23 || Number(minute) > 59) && (
            <p role="alert">Use 00–23 for hours and 00–59 for minutes.</p>
          )}
          <strong>Hour</strong>
          {choices(true)}
          <strong>Minute</strong>
          {choices(false)}
          <footer>
            {optional && value && (
              <Button type="button" variant="outline" onClick={() => save("")}>
                Clear
              </Button>
            )}
            <Button type="button" disabled={!valid} onClick={() => save(draft)}>
              {valid ? "Set " + draft : "Set time"}
            </Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
