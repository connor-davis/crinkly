// Drives a whole tournament through the real rules, for tests that need a night to go wrong.
import { apply, blank, verify, type State } from "../../src/domain/competition";
import { calendar, times } from "../../src/domain/calendar";
import type { Action } from "../../src/domain/desk";
import type { Role } from "../../src/app/demo";
import {
  bracketFor,
  defaultFormat,
  layout,
  type Format,
  type Round,
} from "../../src/domain/format";
import { termsVersion } from "../../src/domain/terms";

export const monday = "2027-02-08";
export const hour = 3600000,
  minute = 60000;

// A format for a number of places, with changes to any round.
export const plan = (
  places: number,
  rounds: Record<number, Partial<Round>> = {},
  balanced = false,
): Format => ({
  ...defaultFormat(monday),
  places,
  bracket: bracketFor(places, balanced),
  rounds: layout(monday, places, undefined, balanced).map((r, i) => ({
    ...r,
    ...rounds[i],
  })),
  ...(balanced ? { balanced: true as const } : {}),
});

// A player name for a number. Names hold letters only.
const nameOf = (i: number) =>
  "Player " + String.fromCharCode(65 + (i % 26)) + (i > 25 ? "x" : "");

// One tournament. Each step is applied and verified, just as the worker does it.
export class Night {
  s: State;
  constructor(format?: Format, others: State[] = [], archives: State[] = []) {
    this.s = {
      ...apply(
        blank(),
        "org",
        "organiser",
        {
          kind: "create",
          name: "Test night",
          monday,
          allowOverlap: true,
          ...(format ? { format } : {}),
        },
        calendar(monday, format).priorityOpen - hour,
        crypto.randomUUID(),
        archives,
        undefined,
        others,
      ),
      revision: 1,
    };
  }
  get c() {
    return calendar(this.s.monday, this.s.format);
  }
  get now() {
    return this.s.fixtures[this.s.current];
  }
  get times() {
    return times(this.c, this.s.current, this.now);
  }

  // Applies one action. A refusal throws and changes nothing.
  act(a: Action, at: number, uid = "org", role: Role = "organiser") {
    const system = ["dayCheck", "autoSettle", "autoLock"].includes(a.kind);
    const next = apply(
      this.s,
      uid,
      role,
      a,
      at,
      crypto.randomUUID(),
      [],
      at,
      [],
      system,
    );
    verify(next);
    this.s = { ...next, revision: this.s.revision + 1 };
  }
  join(count: number, slots?: (i: number) => number[]) {
    for (let i = 0; i < count; i++)
      this.act(
        {
          kind: "join",
          name: nameOf(i),
          slots: slots?.(i) ?? this.c.slots.map((_, j) => j),
          knockouts: true,
          terms: termsVersion,
        },
        this.c.publicOpen + i,
        "u" + i,
        "player",
      );
    return this;
  }
  draw(smaller = false) {
    this.act(
      { kind: "draw", ...(smaller ? { smaller: true as const } : {}) },
      this.c.close + 1,
    );
    this.act({ kind: "release" }, this.c.release);
    return this;
  }
  confirm(silent: string[] = []) {
    for (const uid of [...this.s.seats])
      if (!silent.includes(uid))
        this.act({ kind: "confirm" }, this.c.release + hour, uid, "player");
    return this;
  }
  // Every seated player says yes to the first day's check, the check runs, and the draw locks.
  lock(at = this.c.lock + 2) {
    for (const uid of this.s.seats)
      try {
        this.act(
          { kind: "attend", date: monday },
          this.c.lock - hour,
          uid,
          "player",
        );
      } catch {
        // This player does not play on the first day.
      }
    this.act({ kind: "dayCheck", date: monday }, this.c.lock + 1);
    this.act({ kind: "lock" }, at);
    return this;
  }
  // Staff check in one side of the current match, taking cash when it is due.
  arrive(side: "a" | "b", at = this.times.kickoff) {
    const paid =
      this.s.format.fee === 0 || this.s.paid.includes(this.now[side]);
    this.act(
      {
        kind: "attendance",
        fixture: this.s.current,
        side,
        present: true,
        ...(paid ? {} : { cashReceived: true as const }),
      },
      at,
      "staff",
      "staff",
    );
  }
  frame(side: "a" | "b", at: number) {
    this.act(
      { kind: "frame", side, margin: 1, reason: null },
      at,
      "staff",
      "staff",
    );
  }
  // Plays the current match to the end. Side a wins unless told otherwise.
  play(side: "a" | "b" = "a", at = this.times.kickoff) {
    const m = this.now;
    for (const s of ["a", "b"] as const)
      if (!this.s.attendance[m[s]])
        this.arrive(s, Math.min(at, this.times.arrival));
    this.act({ kind: "break" }, at, "staff", "staff");
    const race =
      this.s.format.rounds[
        Math.log2(this.s.format.bracket) -
          Math.ceil(Math.log2(this.s.fixtures.length - this.s.current + 1))
      ].race;
    for (let i = 0; i < race; i++) this.frame(side, at + (i + 1) * minute);
    this.act({ kind: "approve" }, at + 20 * minute, "staff", "staff");
  }
}
