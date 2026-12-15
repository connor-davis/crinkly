// A dropdown that lets the user pick one option, or clear it.
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "./ui/select";

// The inputs the Choice dropdown needs.
type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
};

// Stand-in value for "nothing picked", because a select cannot hold an empty string.
const blank = "__unset__";

// A labelled dropdown built on the shared Select. Picking the blank option clears the value.
export function Choice({ label, value, onChange, options }: Props) {
  return (
    <Select
      value={value || blank}
      onValueChange={(v) => onChange(v === blank ? "" : v)}
    >
      <SelectTrigger
        aria-label={label}
        className="min-w-0 w-full min-h-11 shadow-none"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="start"
        collisionPadding={12}
        className="shadow-none"
      >
        {options.map((o) => (
          <SelectItem
            key={o.value}
            className="min-h-11 cursor-pointer"
            value={o.value || blank}
          >
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
