// Shared pieces for the operations screens: the action and props types, a panel, label and value rows, and a reason form.

import { useState, type ReactNode } from "react";
import { Card } from "../../components/ui/card";
import { Button } from "../../components/ui/button";
import { Label } from "../../components/ui/label";
import { Input } from "../../components/ui/input";
import type { Action, Desk } from "../../domain/desk";
import { defaultFormat } from "../../domain/format";

// What a screen calls to send one desk action to the server.
export type Send = (action: Action) => void;

// The props every desk screen receives: the desk state and the send function.
export type Props = { d: Desk; send: Send };

// The format of the tournament on the desk. A desk without one is a plain week, even before any date is set.
export const formatOf = (d: Desk) =>
  d.format ?? defaultFormat(d.monday || "2027-02-08");

// A white card with a heading, used to group related content.
export function Panel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Card className="settingPanel">
      <h2>{title}</h2>
      {children}
    </Card>
  );
}

// A simple list of label and value pairs, shown as two columns.
export function Rows({ items }: { items: [string, string][] }) {
  return (
    <div>
      {items.map(([label, value], i) => (
        <div key={i} className="timeRow">
          <strong>{label}</strong>
          <span>{value}</span>
        </div>
      ))}
    </div>
  );
}

// A small form that asks for a reason before its button can submit. The reason must be at least 3 characters.
export function Explanation({
  label,
  act,
  submit,
}: {
  label: string;
  act: string;
  submit: (reason: string) => void;
}) {
  const [value, set] = useState("");

  return (
    <div className="space-y-3">
      <Label>
        {label}
        <Input
          maxLength={240}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </Label>
      <Button
        disabled={value.trim().length < 3}
        onClick={() => submit(value.trim())}
      >
        {act}
      </Button>
    </div>
  );
}
