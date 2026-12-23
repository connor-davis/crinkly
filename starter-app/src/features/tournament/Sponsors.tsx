// Small sponsor forms, public offers and the shared cash-and-items prize table.
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Slider } from "../../components/ui/slider";
import { Choice } from "../../components/Choice";
import { Disclosure } from "../../components/Disclosure";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from "../../components/ui/table";
import { seriesPrizeTable } from "../../domain/series";
import { eventPrizes } from "../../domain/desk";
import {
  logoLimit,
  prizePool,
  sponsorship,
  type Sponsor,
} from "../../domain/sponsors";
import type { Format } from "../../domain/format";
import type { Match } from "../../app/model";

// Shrinks a chosen logo before encoding it. The encoded data URL, including its prefix, must fit 40 KB.
async function logo(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw Error("Choose a PNG, JPEG or WebP image under 10 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas
      .getContext("2d")!
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/webp", 0.8);
    if (url.length > logoLimit)
      throw Error("That logo is still over 40 KB. Choose a simpler image.");
    return url;
  } finally {
    bitmap.close();
  }
}

export function SponsorsEditor({
  value,
  onChange,
}: {
  value: Sponsor[];
  onChange: (next: Sponsor[]) => void;
}) {
  const [error, setError] = useState("");
  const patch = (index: number, change: Partial<Sponsor>) =>
    onChange(value.map((s, i) => (i === index ? { ...s, ...change } : s)));
  return (
    <Disclosure title="Sponsors">
      <div className="grid gap-4">
        {value.map((s, i) => (
          <fieldset key={i} className="grid gap-3 border-t pt-3 min-w-0">
            <legend>Sponsor {i + 1}</legend>
            <Label>
              Sponsor name
              <Input
                value={s.name}
                maxLength={40}
                onChange={(e) => patch(i, { name: e.target.value })}
              />
            </Label>
            <Label>
              Logo (optional)
              <Input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setError("");
                  try {
                    patch(i, { logo: await logo(file) });
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
              />
            </Label>
            {s.logo && (
              <>
                <img
                  src={s.logo}
                  alt={s.name + " logo"}
                  width={64}
                  height={64}
                  className="object-contain"
                />
                <Button
                  variant="ghost"
                  onClick={() => {
                    const { logo: _logo, ...rest } = s;
                    onChange(value.map((v, j) => (i === j ? rest : v)));
                  }}
                >
                  Remove logo
                </Button>
              </>
            )}
            <Label>
              Cash in rand
              <Input
                type="number"
                min={0}
                max={100000}
                step={1}
                value={s.cash}
                onChange={(e) => patch(i, { cash: Number(e.target.value) })}
              />
            </Label>
            <Slider
              labels={["Sponsor " + (i + 1) + " cash contribution"]}
              min={0}
              max={100000}
              value={[s.cash]}
              format={(n) => "R" + n}
              onValueChange={([cash]) => patch(i, { cash })}
            />
            <Label>
              Multiply the entry pot
              <Choice
                label={"Sponsor " + (i + 1) + " multiplier"}
                value={String(s.multiplier)}
                onChange={(v) =>
                  patch(i, { multiplier: Number(v) as Sponsor["multiplier"] })
                }
                options={[1, 2, 3].map((n) => ({
                  value: String(n),
                  label: "×" + n,
                }))}
              />
            </Label>
            {s.items.map((item, j) => {
              const change = (next: Partial<typeof item>) =>
                patch(i, {
                  items: s.items.map((v, k) =>
                    j === k ? { ...v, ...next } : v,
                  ),
                });
              return (
                <fieldset key={j} className="grid gap-2 border-t pt-3">
                  <legend>Item {j + 1}</legend>
                  <Label>
                    What
                    <Input
                      maxLength={60}
                      value={item.what}
                      onChange={(e) => change({ what: e.target.value })}
                    />
                  </Label>
                  <Label>
                    How many
                    <Input
                      type="number"
                      min={1}
                      max={99}
                      value={item.count}
                      onChange={(e) =>
                        change({ count: Number(e.target.value) })
                      }
                    />
                  </Label>
                  <Slider
                    labels={[
                      "Sponsor " + (i + 1) + " item " + (j + 1) + " quantity",
                    ]}
                    min={1}
                    max={99}
                    value={[item.count]}
                    onValueChange={([count]) => change({ count })}
                  />
                  <Label>
                    Value in rand (optional)
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      value={item.value ?? ""}
                      onChange={(e) => {
                        const { value: _value, ...rest } = item;
                        patch(i, {
                          items: s.items.map((v, k) =>
                            j === k
                              ? {
                                  ...rest,
                                  ...(e.target.value === ""
                                    ? {}
                                    : { value: Number(e.target.value) }),
                                }
                              : v,
                          ),
                        });
                      }}
                    />
                  </Label>
                  <Label>
                    Prize place
                    <Choice
                      label={"Item " + (j + 1) + " place"}
                      value={String(item.place)}
                      onChange={(v) =>
                        change({ place: v === "series" ? "series" : Number(v) })
                      }
                      options={[1, 2, 3, 4, 5, "series"].map((v) => ({
                        value: String(v),
                        label: v === "series" ? "Series" : "Place " + v,
                      }))}
                    />
                  </Label>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      patch(i, { items: s.items.filter((_, k) => k !== j) })
                    }
                  >
                    Remove item {j + 1}
                  </Button>
                </fieldset>
              );
            })}
            <Button
              variant="outline"
              disabled={s.items.length >= 10}
              onClick={() =>
                patch(i, {
                  items: [...s.items, { what: "", count: 1, place: 1 }],
                })
              }
            >
              Add item
            </Button>
            <Button
              variant="ghost"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              Remove sponsor {i + 1}
            </Button>
          </fieldset>
        ))}
        {error && <p role="alert">{error}</p>}
        <Button
          variant="outline"
          disabled={value.length >= 6}
          onClick={() =>
            onChange([
              ...value,
              { name: "", cash: 0, multiplier: 1, items: [] },
            ])
          }
        >
          Add sponsor
        </Button>
      </div>
    </Disclosure>
  );
}

export function SponsorOffers({
  sponsors = [],
}: {
  sponsors?: readonly Sponsor[];
}) {
  if (!sponsors.length) return null;
  return (
    <section className="grid gap-3">
      <h2>Sponsors and offers</h2>
      {sponsors.map((s, i) => (
        <div key={i} className="min-w-0 [overflow-wrap:anywhere]">
          {s.logo && (
            <img
              src={s.logo}
              alt={s.name + " logo"}
              width={80}
              height={80}
              className="object-contain"
            />
          )}
          <strong>{s.name}</strong>
          <p>
            R{s.cash} added
            {s.multiplier > 1 ? " · entry pot ×" + s.multiplier : ""}
          </p>
          {s.items.map((v, j) => (
            <p key={j}>
              {v.what} × {v.count} →{" "}
              {v.place === "series" ? "series" : "place " + v.place}
              {v.value === undefined ? "" : " · value R" + v.value}
            </p>
          ))}
        </div>
      ))}
    </section>
  );
}

export function PrizeTable({
  format,
  pot,
  final,
  series,
  title = "Prize table",
  individual = false,
}: {
  title?: string;
  individual?: boolean;
  format: Format;
  pot: number;
  final?: Match;
  series?: string;
}) {
  const pool = prizePool(pot, format.sponsors, format.carryIn);
  if (!Number.isSafeInteger(pool) || pool < 0)
    return <p role="alert">Use whole rand amounts for sponsor cash.</p>;
  const p = eventPrizes(
    pot,
    format.split,
    final,
    format.sponsors,
    format.fee,
    format.carryIn,
  );
  const { cash, multiplier } = sponsorship(format.sponsors);
  const places = individual
    ? seriesPrizeTable(pool, format.split, format.fee)
    : [];
  const amounts = individual
    ? Array.from({ length: 5 }, (_, i) => places[i] ?? 0)
    : [p.champion, p.runnerUp, p.semi, p.semi, p.quarter];
  const carry = individual
    ? pool - amounts.reduce((a, b) => a + b, 0)
    : p.carry;
  return (
    <section>
      <h2>{title}</h2>
      <p>
        {series
          ? "The whole weekly pool rolls into the series. No weekly prizes."
          : "Cash prizes are paid by hand after reconciliation."}
      </p>
      <p>
        Entry pot R{pot} × {multiplier} + sponsor cash R{cash}
        {format.carryIn ? " + prize fund R" + format.carryIn : ""}
        {multiplier > 1 ? " · The multiplier applies before sponsor cash." : ""}
      </p>
      {!series && (
        <p>
          Prizes use whole{" "}
          {format.fee ? "R" + format.fee + " entry fees" : "rand"}. Prize fund
          carry-over · R{carry}
        </p>
      )}
      <Table>
        <caption>
          {series
            ? "Sponsor items and cash pay at the end of the series"
            : "Cash and sponsor items per place"}
        </caption>
        <TableBody>
          {amounts.map((amount, i) => {
            const items = (format.sponsors ?? []).flatMap((s) =>
              s.items.filter((v) => v.place === i + 1),
            );
            if (i >= format.split.length && !items.length && !amount)
              return null;
            return (
              <TableRow key={i}>
                <TableHead scope="row">
                  Place {i + 1}
                  {i === 4 && !series && !individual
                    ? " (each quarter-finalist)"
                    : ""}
                </TableHead>
                <TableCell>
                  {series ? "Series" : "R" + amount}
                  {items.map((v, j) => (
                    <div key={j}>
                      {v.what} × {v.count}
                    </div>
                  ))}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
