// Plays many tournaments where almost everything goes wrong, and checks that each one still reaches an end.
import { expect, it } from "vitest";
import { apply, verify, type State } from "../src/domain/competition";
import type { Action } from "../src/domain/desk";
import { rateable, rebuild } from "../src/domain/standings";
import { fieldSize } from "../src/domain/format";
import { deadlineWork } from "../src/processor/deadlines";
import { hour, minute, monday, Night, plan } from "./helpers/night";

// A small repeatable random source, so a failure can be played again from its seed.
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sizes = [
  () => undefined,
  () => plan(12),
  () => plan(8, {}, true),
  () => plan(6, { 0: { days: [monday, "2027-02-09"] } }, true),
];

function tournament(seed: number) {
  const chance = random(seed);
  const below = (n: number) => Math.floor(chance() * n);
  const n = new Night(sizes[seed % sizes.length]());
  const { bracket, places } = n.s.format;
  const log: string[] = [];
  let at = n.c.close + 1;

  // Tries an action the way a person would. A refusal is allowed, a broken state is not.
  const attempt = (
    a: Action,
    uid = "org",
    role: "organiser" | "staff" | "player" = "organiser",
  ) => {
    try {
      n.act(a, at, uid, role);
      log.push(a.kind);
      return true;
    } catch (e) {
      const message = (e as Error).message;
      // The state checks speak only when an accepted action broke the records.
      if (message.includes("do not agree"))
        throw Error(a.kind + ": " + message);
      return false;
    }
  };
  // The processor does everything that is due, exactly as the worker schedules it.
  const deadlines = () => {
    for (let i = 0; i < 50; i++) {
      const due = deadlineWork(n.s)
        .filter((job) => job.at <= at)
        .sort((x, y) => x.at - y.at)[0];
      if (!due) return;
      const before =
        JSON.stringify(n.s.fixtures) +
        n.s.phase +
        n.s.cutoffs +
        n.s.completedChecks;
      // A refused job would stay due for ever.
      n.act(due.action, at);
      log.push(due.action.kind);
      if (
        before ===
        JSON.stringify(n.s.fixtures) +
          n.s.phase +
          n.s.cutoffs +
          n.s.completedChecks
      )
        throw Error(
          due.action.kind + " changed nothing and would run for ever",
        );
    }
    throw Error("The deadlines never settle");
  };

  // Moves what is left to a little later. When tonight is too late for that, the same time on a later day always fits.
  const moveOn = (wait: number) =>
    [
      Math.ceil(at / minute) * minute + wait,
      n.times.kickoff +
        Math.ceil((at - n.times.kickoff) / (24 * hour)) * 24 * hour,
    ].some((startsAt) =>
      attempt({
        kind: "retime",
        startsAt,
        all: true,
        reason: "Play it after all",
      }),
    );

  // Entries: from one too few players to a few too many, some free on only a few nights.
  const count = bracket / 2 - 1 + below(places - bracket / 2 + 5);
  n.join(count, () => {
    const all = n.c.slots.map((_, i) => i);
    const some = all.filter(() => chance() < 0.8);
    return some.length ? some : all;
  });
  if (!attempt({ kind: "draw", smaller: true })) {
    expect(attempt({ kind: "cancel", reason: "Times do not fit" })).toBe(true);
    return { phase: n.s.phase, log, state: n.s };
  }
  at = n.c.release;
  expect(attempt({ kind: "release" })).toBe(true);
  at += hour;
  for (const uid of [...n.s.seats]) {
    const luck = chance();
    if (luck < 0.8) attempt({ kind: "confirm" }, uid, "player");
    else if (luck < 0.9)
      attempt(
        {
          kind: "decline",
          qualifier: n.s.fixtures.find((m) =>
            m.seats.includes(n.s.seats.indexOf(uid)),
          )!.id,
        },
        uid,
        "player",
      );
  }
  at = n.c.lock + 1;
  deadlines();
  if (n.s.phase === "Confirmation")
    expect(attempt({ kind: "lock" }), "lock").toBe(true);

  // The nights themselves. Every step must move on in the end, whatever goes wrong.
  for (let step = 0; n.s.phase === "Playing"; step++) {
    if (step > 400)
      throw Error(
        "Stuck at " + JSON.stringify(n.now) + " after " + log.slice(-12),
      );
    const t = n.times;
    at = Math.max(at, t.kickoff - hour);

    // Some players answer the day before, and some reserves stand by.
    for (const job of deadlineWork(n.s).filter(
      (j) => j.action.kind === "dayCheck",
    )) {
      if (job.at > t.kickoff) continue;
      const date = "date" in job.action ? job.action.date! : "";
      const now = at;
      at = Math.min(at, job.at - hour);
      for (const uid of n.s.seats)
        if (chance() < 0.9) attempt({ kind: "attend", date }, uid, "player");
      for (const uid of n.s.reserves ?? [])
        if (chance() < 0.5) attempt({ kind: "standby", date }, uid, "player");
      at = Math.max(now, job.at);
      deadlines();
    }
    if (n.s.phase !== "Playing" || n.times.kickoff !== t.kickoff) continue;
    const pos = n.s.current;

    // Once in a while the venue closes for good, before a match or with one on the table.
    if (chance() < 0.01) {
      expect(
        attempt({
          kind: "cancel",
          reason: "Venue closed",
          ...(chance() < 0.5 ? { fees: "fund" as const } : {}),
        }),
      ).toBe(true);
      log.push("closed");
      return { phase: n.s.phase, log, state: n.s };
    }

    // Now and then the power goes, or the organiser takes back the last result.
    if (chance() < 0.12)
      attempt({
        kind: "retime",
        startsAt: Math.ceil((at + below(26) * hour) / minute) * minute,
        ...(chance() < 0.7 ? { all: true as const } : {}),
        reason: "Power cut",
      });
    if (chance() < 0.1 && attempt({ kind: "reopen", reason: "Wrong result" })) {
      if (n.now.status === "Scheduled")
        expect(moveOn(30 * minute), "a reopened match can be moved").toBe(true);
      else if (chance() < 0.5)
        attempt({ kind: "correction", reason: "Wrong player" });
      else {
        attempt({ kind: "approve" });
        continue;
      }
    }

    // Arrivals. A few players never come, and a reserve may be waiting at the venue.
    at = Math.max(at, n.times.kickoff);
    for (const uid of n.s.reserves ?? [])
      if (chance() < 0.3)
        attempt(
          {
            kind: "reserveHere",
            uid,
            date: new Date(at + 2 * hour).toISOString().slice(0, 10),
          },
          "staff",
          "staff",
        );
    for (const side of ["a", "b"] as const)
      if (n.s.attendance[n.now[side]] === undefined && chance() < 0.85) {
        const paid = n.s.paid.includes(n.now[side]);
        attempt(
          {
            kind: "attendance",
            fixture: n.s.current,
            side,
            present: true,
            ...(paid ? {} : { cashReceived: true as const }),
          },
          "staff",
          "staff",
        );
      }

    // Play, or wait for the automatic decision.
    if (attempt({ kind: "break" }, "staff", "staff") || n.s.clock) {
      while (n.s.clock && n.now.status === "Provisional" && !n.now.advance) {
        at += 7 * minute;

        // The power can go in the middle of a match too. It goes on later, often on another day.
        if (
          chance() < 0.05 &&
          attempt({
            kind: "retime",
            startsAt:
              Math.ceil((at + (1 + below(30)) * hour) / minute) * minute,
            all: true,
            reason: "Power cut",
          })
        ) {
          log.push("stopped");
          break;
        }
        if (chance() < 0.003) {
          expect(
            attempt({
              kind: "cancel",
              reason: "Venue closed",
              ...(chance() < 0.5 ? { fees: "fund" as const } : {}),
            }),
          ).toBe(true);
          log.push("closed mid-match");
          return { phase: n.s.phase, log, state: n.s };
        }
        const side = chance() < 0.5 ? "a" : "b";
        if (attempt({ kind: "approve" }, "staff", "staff")) break;
        if (
          attempt(
            { kind: "frame", side, margin: 2, reason: null },
            "staff",
            "staff",
          )
        )
          continue;
        if (attempt({ kind: "timeout" }, "staff", "staff")) {
          attempt(
            { kind: "lag", winner: chance() < 0.8 ? side : "unresolved" },
            "staff",
            "staff",
          );
          if (n.now.hold === "Suspended") {
            // Noon the next day.
            at = (Math.floor(at / (24 * hour)) + 1) * 24 * hour + 10 * hour;
            expect(
              attempt({ kind: "resume", reason: "Next day" }),
              "resume",
            ).toBe(true);
            attempt({ kind: "lag", winner: side }, "staff", "staff");
          }
        }
      }
      attempt({ kind: "approve" });
      if (n.s.current !== pos || n.s.phase !== "Playing") continue;
    }
    at = Math.max(at, n.times.arrival + 10 * minute + 1);
    deadlines();
    if (n.s.phase !== "Playing" || n.s.current !== pos) continue;

    // A called-up reserve pays, or leaves. Two present players who are out of time get a new start.
    for (const side of ["a", "b"] as const)
      if (n.s.attendance[n.now[side]] && !n.s.paid.includes(n.now[side]))
        attempt(
          chance() < 0.6
            ? { kind: "cash", side }
            : { kind: "check", side, present: false },
          "staff",
          "staff",
        );
    deadlines();
    attempt({ kind: "approve" });
    if (
      n.s.phase === "Playing" &&
      n.s.current === pos &&
      at > n.times.end - 10 * minute
    )
      expect(moveOn(minute), "a late match can be moved").toBe(true);
  }

  // Close the books: every refund and choice can be settled, and the event can finish.
  for (const p of [...(n.s.payments ?? [])]) {
    const reference = p.reference;
    attempt({ kind: "approveRefund", reference });
    attempt({
      kind: "recordSettlement",
      reference,
      choice: "Refund",
      reason: "Asked at the bar",
    });
    attempt({ kind: "refund", reference });
  }
  expect(attempt({ kind: "finish" }), "finish").toBe(true);
  return { phase: n.s.phase, log, state: n.s };
}

it("always brings a tournament to an end", () => {
  const phases = new Set<string>();
  const used = new Set<string>();
  let smaller = 0;
  for (let seed = 1; seed <= 160; seed++) {
    let run: ReturnType<typeof tournament>;
    try {
      run = tournament(seed);
    } catch (e) {
      throw Error("Seed " + seed + ": " + (e as Error).message);
    }
    phases.add(run.phase);
    run.log.forEach((kind) => used.add(kind));
    if (
      fieldSize(run.state.format, run.state.fixtures) < run.state.format.places
    )
      smaller++;

    // The finished event replays into ratings, and takes no more changes.
    verify(run.state as State);
    if (rateable(run.state)) rebuild([run.state], true);
    if (run.phase === "Cancelled")
      expect(run.state).toMatchObject({ pot: 0, paid: [] });
    for (const a of [
      { kind: "reopen", reason: "Too late" },
      { kind: "retime", startsAt: 4e12, reason: "Too late" },
      { kind: "cancel", reason: "Too late" },
    ] as Action[])
      expect(() => apply(run.state, "org", "organiser", a, 1)).toThrow();
  }

  // The runs really did meet each mishap.
  expect([...phases].sort()).toEqual(["Abandoned", "Cancelled", "Complete"]);
  expect(smaller).toBeGreaterThan(20);
  for (const kind of [
    "retime",
    "reopen",
    "autoLock",
    "autoSettle",
    "dayCheck",
    "lag",
    "resume",
    "correction",
    "decline",
    "standby",
    "reserveHere",
    "cash",
    "check",
    "stopped",
    "closed",
    "closed mid-match",
  ])
    expect(used).toContain(kind);
}, 60000);
