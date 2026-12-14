import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from './ui/select'
type Props = {
  label: string
  value: string
  onChange: (value: string) => void
  options: ReadonlyArray<{ value: string; label: string }>
}
const blank = '__unset__'
export function Choice({ label, value, onChange, options }: Props) {
  return (
    <Select
      value={value || blank}
      onValueChange={(v) => onChange(v === blank ? '' : v)}
    >
      <SelectTrigger
        aria-label={label}
        className="min-w-0 w-full min-h-11 shadow-none"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start" className="shadow-none">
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
  )
}
