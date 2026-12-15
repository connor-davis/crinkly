// Shared panels, notes, fact lists, fixture pickers, checklists and match tools used by the workspace screens.
import { useState, type ReactNode } from "react";
import { LockKeyhole, type LucideIcon } from "lucide-react";
import { Alert } from "../../components/ui/alert";
import { Card } from "../../components/ui/card";
import { Checkbox } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import { Choice } from "../../components/Choice";
import type { Match } from "../../app/model";

// A card with a heading. Each section of a workspace screen is one panel.
export function Panel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Card className="ws-panel gap-0 shadow-none">
      <h2>{title}</h2>
      {children}
    </Card>
  );
}

// A highlighted box with an icon. The lock icon is used by default.
export function Note({
  children,
  icon: Icon = LockKeyhole,
}: {
  children: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <Alert role="note" className="ws-note">
      <Icon size={17} aria-hidden="true" />
      <div>{children}</div>
    </Alert>
  );
}

// A reminder that changes on these screens are not saved and reset when you leave.
export function Draft() {
  return (
    <Note>
      <strong>Uncommitted draft</strong>
      <p>Changes stay on this screen and reset when you leave.</p>
    </Note>
  );
}

// A list of label and value rows, for dates, rules and other short facts.
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="ws-facts">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// A dropdown of fixtures. Each option shows the id, day, time and both players.
export function FixtureField({
  matches,
  value,
  onChange,
  label = "Fixture",
}: {
  matches: Match[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  return (
    <Label className="ws-field">
      <span>{label}</span>
      <Choice
        label={label}
        value={value}
        onChange={onChange}
        options={[
          { value: "", label: "Choose a fixture" },
          ...matches.map((m) => ({
            value: m.id,
            label:
              m.id + " · " + m.day + " " + m.time + " · " + m.a + " / " + m.b,
          })),
        ]}
      />
    </Label>
  );
}

// A tick box with a label. The label text can wrap onto several lines.
export function Check({
  children,
  checked,
  onChange,
}: {
  children: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Label className="ws-check">
      <Checkbox
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <span>{children}</span>
    </Label>
  );
}

// A fixture picker with a tool for each match. Once a match is opened, its tool stays mounted so typed values are kept.
export function MatchTool({
  matches,
  title,
  children,
}: {
  matches: Match[];
  title: string;
  children: (match: Match) => ReactNode;
}) {
  const [id, setId] = useState("");
  const [opened, setOpened] = useState<string[]>([]);

  const match = matches.find((item) => item.id === id);

  return (
    <Panel title={title}>
      <FixtureField
        matches={matches}
        value={match?.id ?? ""}
        onChange={(value) => {
          setId(value);
          if (value && !opened.includes(value)) setOpened([...opened, value]);
        }}
      />
      {matches
        .filter((item) => opened.includes(item.id))
        .map((item) => (
          <div className="ws-tool" key={item.id} hidden={item.id !== id}>
            {children(item)}
          </div>
        ))}
      {matches.length === 0 && <p>Fixtures are currently unavailable.</p>}
    </Panel>
  );
}

// One choice in a dropdown: the value that is saved and the text shown.
type Option = { value: string; label: string };

// A labelled dropdown that picks one value from a list of options.
export function OptionField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
}) {
  return (
    <Label className="ws-field">
      <span>{label}</span>
      <Choice
        label={label}
        value={value}
        onChange={onChange}
        options={options}
      />
    </Label>
  );
}

// A list of tick boxes. The ticked items are kept in an array the parent owns.
export function Checklist({
  items,
  value,
  onChange,
}: {
  items: readonly string[];
  value: string[];
  onChange: (items: string[]) => void;
}) {
  return (
    <div className="ws-checklist">
      {items.map((item) => (
        <Check
          key={item}
          checked={value.includes(item)}
          onChange={(checked) =>
            onChange(
              checked
                ? [...value, item]
                : value.filter((previous) => previous !== item),
            )
          }
        >
          {item}
        </Check>
      ))}
    </div>
  );
}
