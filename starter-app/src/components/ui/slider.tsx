import { Slider as SliderPrimitive } from "radix-ui";

// Keep the two ends of a range independently named for keyboard and screen reader users.
export function Slider({
  labels,
  value,
  min,
  max,
  onValueChange,
  format = String,
  minStepsBetweenThumbs = 0,
}: {
  labels: string[];
  value: number[];
  min: number;
  max: number;
  onValueChange: (value: number[]) => void;
  format?: (value: number) => string;
  minStepsBetweenThumbs?: number;
}) {
  return (
    <div className="min-w-0">
      <SliderPrimitive.Root
        data-slot="slider"
        className="relative flex h-11 w-full touch-none select-none items-center"
        min={min}
        max={max}
        step={1}
        minStepsBetweenThumbs={minStepsBetweenThumbs}
        value={value}
        onValueChange={onValueChange}
        onKeyDownCapture={(event) => {
          if (
            event.currentTarget.closest("fieldset:disabled") &&
            event.key !== "Tab"
          )
            event.preventDefault();
        }}
      >
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-[#56575e]"
        >
          <SliderPrimitive.Range
            data-slot="slider-range"
            className="absolute h-full bg-[var(--gold)]"
          />
        </SliderPrimitive.Track>
        {labels.map((label, i) => (
          <SliderPrimitive.Thumb
            key={label}
            data-slot="slider-thumb"
            aria-label={label}
            aria-valuetext={format(value[i])}
            className="relative block size-5 cursor-grab rounded-full border-2 border-[var(--gold)] bg-[#1b1c1f] shadow-sm outline-none after:absolute after:-inset-3 after:rounded-full focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#1b1c1f] active:cursor-grabbing active:bg-[var(--gold)]"
          />
        ))}
      </SliderPrimitive.Root>
      <div
        className="flex justify-between text-xs tabular-nums text-[#b0b1b9]"
        aria-hidden="true"
      >
        <span>{format(min)}</span>
        <span>{format(max)}</span>
      </div>
    </div>
  );
}
