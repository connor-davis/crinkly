// The worker must record the current agreement with each entry.
import { expect, it } from "vitest";
import { apply, blank } from "../src/domain/competition";
import { action } from "../src/domain/desk";
import { calendar } from "../src/domain/calendar";
import { termsVersion } from "../src/domain/terms";

// A join with every field the schema needs, except the ones a test changes.
const join = { kind: "join", name: "Morgan", slots: [0], knockouts: true };

it("accepts a join with the current Terms version and keeps it on the entry", () => {
  const c = calendar("2027-02-08");
  const s = apply(
    blank(),
    "owner",
    "organiser",
    { kind: "create", name: "Cup", monday: c.monday, allowOverlap: false },
    c.priorityOpen,
  );
  const parsed = action.parse({ ...join, terms: termsVersion });
  const next = apply(s, "p1", "player", parsed, c.publicOpen);
  expect(next.entries[0]).toMatchObject({
    player: "p1",
    terms: termsVersion,
    receivedAt: c.publicOpen,
  });
});

it("refuses a join with no Terms version or a wrong one", () => {
  expect(action.safeParse(join).success).toBe(false);
  expect(action.safeParse({ ...join, terms: "2020-01-01" }).success).toBe(
    false,
  );

  // The rules of the competition refuse it too, even when the schema was skipped.
  const c = calendar("2027-02-08");
  const s = apply(
    blank(),
    "owner",
    "organiser",
    { kind: "create", name: "Cup", monday: c.monday, allowOverlap: false },
    c.priorityOpen,
  );
  expect(() =>
    apply(
      s,
      "p1",
      "player",
      { ...join, terms: "2020-01-01" } as never,
      c.publicOpen,
    ),
  ).toThrow("Terms and Rules");
});
