// Checks the tournament rules end to end: offers, swaps, attendance, frames, ratings, prizes and replays.
import { it, expect } from "vitest";
import {
  apply,
  blank,
  project,
  verify,
  type State,
} from "../scripts/competition";
import { publicBoard } from "../src/processor/organiser";
import { topTen } from "../src/domain/standings";
import { personalRecords } from "../src/domain/statements";
import { rebuild } from "../scripts/standings";
import { action, type Action, prizes } from "../src/domain/desk";
import { autoSettleGrace, calendar, regulation } from "../src/domain/calendar";
import { defaultFormat, race } from "../src/domain/format";
import type { Role } from "../src/app/demo";
import { termsVersion } from "../src/domain/terms";

// A fixed Monday, used by every test.
const c = calendar("2027-02-08");

// Helper: apply one action as a user, bump the revision and check the result.
const op = (
  s: State,
  a: Action,
  id = "owner",
  role: Role = "organiser",
  at?: number,
) => {
  // A new tournament starts from nothing. The state given is the latest finished one.
  const created = a.kind === "create";
  const next = apply(
    created ? blank() : s,
    id,
    role,
    action.parse(a),
    at,
    undefined,
    created && s.monday ? [s] : [],
  );
  next.revision = created ? 1 : s.revision + 1;
  verify(next);
  return next;
};

// Helper: a week with eighteen players joined, drawn and released, ready to confirm.
function offers() {
  let s = op(blank(), {
    kind: "create",
    name: "Test Cup",
    monday: c.monday,
    allowOverlap: false,
  });
  for (let i = 0; i < 18; i++)
    s = op(
      s,
      {
        kind: "join",
        name: "Entrant " + String.fromCharCode(65 + i),
        slots: [0, 1, 2, 3, 4, 5, 6, 7],
        knockouts: true,
        terms: termsVersion,
      },
      "p" + i,
      "player",
    );
  s = op(op(s, { kind: "draw" }), { kind: "release" });
  return s;
}

// Helper: the same as offers, but every seat is confirmed by its player.
function field() {
  let s = offers();
  for (const id of s.seats) s = op(s, { kind: "confirm" }, id, "player");
  return s;
}

it("reoffers a declined seat to the first remaining compatible reserve and protects the new deadline", () => {
  let s = offers();
  const [first, next] = s.reserves!;
  const [original, other] = s.seats;
  const leave = { kind: "decline", qualifier: null } as const;
  const decline = { kind: "decline", qualifier: "Q1" } as const;

  // The first two reserves start at positions one and two.
  expect(project(s, "player", first).reservePosition).toBe(1);
  expect(project(s, "player", next).reservePosition).toBe(2);

  // Early, wrong or late declines are refused.
  expect(() => op(s, leave, original, "player")).toThrow();
  expect(() => op(s, decline, first, "player")).toThrow();
  expect(() =>
    op(s, decline, original, "player", c.release + 86400001),
  ).toThrow();
  expect(() => op(s, leave, first, "player", c.swapDeadline)).toThrow();

  // The first reserve steps out of the line, so the next one moves up.
  s = op(s, leave, first, "player");
  expect(project(s, "player", next).reservePosition).toBe(1);

  // The other seat confirms and pays the advance.
  s = op(s, { kind: "confirm" }, other, "player");
  s = op(s, { kind: "prepay", seat: 1, reference: "advance-001" });
  expect(() => op(s, decline, other, "player")).toThrow();

  // The original player declines in time, so the next reserve takes the seat.
  s = op(s, decline, original, "player", c.release + 5000);
  expect(s.pot).toBe(100);
  expect(s.payments?.[0]).toMatchObject({
    player: other,
    state: "Received",
    seat: 1,
  });
  expect(s.seats[0]).toBe(next);
  expect(s.waiting).toBe(0);
  expect(s.confirmed).toBe(1);
  expect(project(s, "player", next)).toMatchObject({
    seat: "Q1",
    accepted: false,
    confirmBy: c.release + 86405000,
  });
  expect(project(s, "player", original)).toMatchObject({
    seat: "",
    declined: true,
  });

  // The new holder can be neither declined nor confirmed too early.
  expect(() => op(s, leave, next, "player")).toThrow();
  expect(() => op(s, { kind: "confirm" }, original, "player")).toThrow();
  expect(() => op(s, decline, original, "player")).toThrow();
  expect(() =>
    op(s, { kind: "confirm" }, next, "player", c.release + 86405001),
  ).toThrow();

  // The new holder confirms before their own deadline.
  s = op(s, { kind: "confirm" }, next, "player", c.release + 86405000);
  expect(s.confirmed).toBe(2);
});

it("holds a declined place when no compatible reserve remains, without changing the other offers", () => {
  let s = offers();
  for (const id of s.reserves!)
    s.entries.find((e) => e.player === id)!.available = [1];
  const [id] = s.seats;
  s = op(s, { kind: "decline", qualifier: "Q1" }, id, "player");
  expect(project(s, "organiser", "owner").offers?.[0].declined).toBe(true);
  const board = publicBoard(s);
  expect(board.matches[0]).toEqual({ ...s.fixtures[0], a: "Open place" });
  expect(board.matches.slice(1)).toEqual(s.fixtures.slice(1));
  expect(JSON.stringify(board)).not.toContain(s.fixtures[0].a);
  expect(project(s, "staff", "official").fixtures).toEqual([]);
  expect(project(s, "player", id).seat).toBe("");
  expect(() => op(s, { kind: "confirm" }, id, "player")).toThrow();
  for (const uid of s.seats.slice(1))
    s = op(s, { kind: "confirm" }, uid, "player");
  expect(s.waiting).toBe(2);
  expect(s.confirmed).toBe(15);
  expect(() => op(s, { kind: "lock" })).toThrow();
});

// Helper: a week locked after everyone has confirmed, ready to play.
function start() {
  return op(field(), { kind: "lock" });
}

it("lets every staff account run any night and shows them the same desk", () => {
  const s = start();
  // Fixture 3 is Tuesday. Neither account was assigned to it.
  expect(() =>
    op(
      s,
      { kind: "attendance", fixture: 3, side: "b", present: false },
      "other",
      "staff",
    ),
  ).not.toThrow();
  expect(() =>
    op(s, { kind: "cash", side: "a" }, "staff", "staff"),
  ).not.toThrow();
  expect(project(s, "staff", "staff")).toEqual(project(s, "staff", "other"));
  expect(project(s, "staff", "staff")).not.toHaveProperty("officials");
  expect(project(s, "player", s.seats[0])).not.toHaveProperty("officials");
});

// Helper: both sides pay and check in, then the break is called.
function arrive(s: State) {
  for (const side of ["a", "b"] as const) {
    if (s.current < 8) s = op(s, { kind: "cash", side });
    if (s.current < 12) s = op(s, { kind: "check", side, present: true });
  }
  return op(s, { kind: "break" });
}

// The frame action used by most tests: side a wins, with no margin.
const frame = { kind: "frame", side: "a", margin: 0, reason: null } as const;

// Helper: play one whole match. Arrive, win every frame needed, then approve.
function win(s: State) {
  s = arrive(s);
  for (let i = 0; i < race(s.format, s.fixtures[s.current].id); i++)
    s = op(s, frame);
  return op(s, { kind: "approve" });
}

it("limits on-night cash and attendance to the fixture day through the staff recording grace", () => {
  const s = start();
  const at = (cmd: Action, time: number) => op(s, cmd, "staff", "staff", time);
  const cash = { kind: "cash", side: "a" } as const;
  const check = {
    kind: "attendance",
    fixture: 0,
    side: "a",
    present: true,
    cashReceived: true,
  } as const;
  const absent = { kind: "check", side: "a", present: false } as const;
  const cutoff = c.slots[0].arrival;
  for (const cmd of [cash, check]) {
    expect(() => at(cmd, c.start - 1)).toThrow(/arrival/);
    expect(at(cmd, c.start).pot).toBe(100);
    expect(at(cmd, cutoff).pot).toBe(100);
    expect(at(cmd, cutoff + autoSettleGrace).pot).toBe(100);
    expect(() => at(cmd, cutoff + autoSettleGrace + 1)).toThrow(/arrival/);
  }
  expect(() => at(absent, cutoff)).toThrow(/arrival/);
  expect(at(absent, cutoff + 1).attendance[s.fixtures[0].a]).toBe(false);
  expect(s.pot).toBe(0);
  expect(s.payments ?? []).toHaveLength(0);
});

it("checks in a later qualifier with one R100 receipt without changing the match in play", () => {
  const playing = op(arrive(start()), frame);
  const { a, b } = playing.fixtures[1];
  const at = c.slots[1].arrival;
  const pay = {
    kind: "attendance",
    fixture: 1,
    side: "a",
    present: true,
    cashReceived: true,
  } as const;
  const attempt = (s: State, when: number) =>
    op(s, pay, "staff", "staff", when);
  expect(() => attempt(playing, c.start - 1)).toThrow("deadline");
  expect(() => attempt(playing, at + autoSettleGrace + 1)).toThrow("deadline");
  expect(() =>
    op(playing, { ...pay, present: false }, "staff", "staff", at + 1),
  ).toThrow("present");
  expect(() => op(playing, pay, "p0", "player", at)).toThrow();
  expect(playing.pot).toBe(200);
  expect(playing.attendance[a]).toBeUndefined();
  const checked = attempt(playing, at);
  expect(checked.current).toBe(0);
  expect(checked.clock).toEqual(playing.clock);
  expect(checked.frames).toEqual(playing.frames);
  expect(publicBoard(checked)).toEqual({
    ...publicBoard(playing),
    pot: checked.pot,
  });
  expect(checked.pot).toBe(300);
  expect(checked.attendance[a]).toBe(true);
  expect(checked.payments?.at(-1)).toEqual({
    seat: 2,
    player: playing.seats[2],
    reference: "CASH-2027-02-08-1-A",
    state: "Received",
    amount: 100,
  });
  expect(() => attempt(checked, at)).toThrow("Attendance");
  const prepaid = op(checked, {
    kind: "prepay",
    seat: 3,
    reference: "PRE-002",
  });
  expect(() =>
    op(prepaid, { ...pay, side: "b" }, "staff", "staff", at),
  ).toThrow("Payment already");
  const arrived = op(
    prepaid,
    { kind: "attendance", fixture: 1, side: "b", present: true },
    "staff",
    "staff",
    at,
  );
  expect(arrived.pot).toBe(400);
  expect(arrived.attendance[b]).toBe(true);
  expect(arrived.payments).toHaveLength(4);
});

it("limits the staff desk to the current roll call, active scores and anonymous reports", () => {
  let s = start();
  const first = s.fixtures[0];
  s = op(arrive(s), frame);
  s = op(s, { kind: "incident", reason: "Private report" }, "mon", "staff");
  const desk = project(s, "staff", "mon");
  expect(desk.paid).toEqual(expect.arrayContaining([first.a, first.b]));
  expect(desk.attendance[first.a]).toBe(true);
  expect(desk.scoreSheet).toHaveLength(1);
  expect(desk.issues?.[0]).not.toHaveProperty("reporter");
  expect(desk.issues?.[0].reason).toBe("Private report");
  expect(project(s, "organiser", "owner").issues).toEqual(desk.issues);
  expect(project(s, "staff", "tue")).toEqual(desk);
  s = op(s, { kind: "resolve", id: s.revision, reason: "Checked table" });
  s = op(op(s, frame), { kind: "approve" });
  for (let i = 1; i < 8; i++) s = win(s);
  s = op(s, { kind: "check", side: "a", present: true }, "fri", "staff");
  // Friday is a new roll call. Qualifier payments do not carry into it.
  const friday = project(s, "staff", "mon");
  expect(friday.paid).toHaveLength(8);
  expect(friday.attendance).toEqual({ [first.a]: true });
});

// Helper: both sides are marked absent at the check.
function absent(s: State) {
  for (const side of ["a", "b"] as const)
    s = op(s, { kind: "check", side, present: false }, "staff", "staff");
  return s;
}

// A vacancy ruling, with a reason.
const vacancy = {
  kind: "vacancy",
  reason: "Checked arrivals at deadline",
} as const;
// A bye ruling, with a reason.
const bye = { kind: "bye", reason: "Only opponent present" } as const;

it("carries private ratings across weeks by account, including after a name change", () => {
  let previous = start();
  for (let i = 0; i < 15; i++) previous = win(previous);
  previous = op(previous, { kind: "finish" });

  // Keep a copy of the old week, to prove it is not changed later.
  const archive = structuredClone(previous);
  const closing = rebuild([previous]);
  const player = previous.seats[0];
  const oldName = previous.entries.find((e) => e.player === player)!.name;
  const oldFrames = closing.report.players.find(
    (p) => p.name === oldName,
  )!.frames;
  expect(closing.ratings.get(player)).toBeGreaterThan(1500);

  // Next week: everyone rejoins, and one player has a new display name.
  let current = op(previous, {
    kind: "create",
    name: "Next Cup",
    monday: "2027-02-22",
    allowOverlap: false,
  });
  for (const uid of previous.seats) {
    current = op(
      current,
      {
        kind: "join",
        knockouts: true,
        terms: termsVersion,
        slots: [0, 1, 2, 3, 4, 5, 6, 7],
        name:
          uid === player
            ? "New display name"
            : previous.entries.find((e) => e.player === uid)!.name,
      },
      uid,
      "player",
    );
  }

  // Draw and release the new week, using the old week as history.
  for (const kind of ["draw", "release"] as const) {
    const next = apply(
      current,
      "owner",
      "organiser",
      { kind },
      undefined,
      undefined,
      [previous],
    );
    next.revision = current.revision + 1;
    verify(next);
    current = next;
  }

  // Ratings follow the account, not the name shown.
  const opening = rebuild([current, previous]);
  expect(opening.ratings).toEqual(closing.ratings);
  expect(
    opening.report.players.find((p) => p.name === "New display name"),
  ).toEqual({
    name: "New display name",
    value: closing.ratings.get(player),
    frames: oldFrames,
  });
  expect(opening.report.players.some((p) => p.name === oldName)).toBe(false);
  expect(() => rebuild([previous, previous])).toThrow();
  expect(previous).toEqual(archive);
});

it("replays each feeder in its approved position and rejects duplicate and non-contiguous frames", () => {
  let s = start();
  for (let i = 0; i < 8; i++) s = win(s);
  const winners = s.fixtures.slice(0, 8).map((m) => m.a);
  expect(s.fixtures.slice(8, 12).flatMap((m) => [m.a, m.b])).toEqual(
    [0, 3, 4, 7, 2, 1, 6, 5].map((i) => winners[i]),
  );
  for (let i = 0; i < 4; i++) s = win(s);
  expect(s.fixtures.slice(12, 14).flatMap((m) => [m.a, m.b])).toEqual(
    [0, 4, 2, 6].map((i) => winners[i]),
  );
  s = win(win(s));
  expect(s.fixtures[14]).toMatchObject({ a: winners[0], b: winners[2] });

  // A duplicate fixture id must fail verification.
  const bad = structuredClone(s);
  bad.fixtures[1].id = bad.fixtures[0].id;
  expect(() => verify(bad)).toThrow();

  // Frames out of order must also fail verification.
  const frames = [...s.frames];
  [frames[1], frames[2]] = [frames[2], frames[1]];
  expect(() => verify({ ...s, frames })).toThrow();
});

it("retains prepaid absences but cannot take new cash against a recorded no-show", () => {
  const advance = { kind: "prepay", seat: 0, reference: "CASHIER-01" } as const;
  const absentA = { kind: "check", side: "a", present: false } as const;
  const initial = start();
  const unpaid = op(initial, absentA);
  expect(() => op(unpaid, { kind: "cash", side: "a" })).toThrow();
  expect(() => op(unpaid, advance)).toThrow();
  expect(unpaid.pot).toBe(0);
  const paid = op(op(initial, advance), absentA);
  const checked = op(op(paid, { kind: "cash", side: "b" }), {
    kind: "check",
    side: "b",
    present: true,
  });
  const approved = op(checked, { kind: "approve" });
  expect(approved.pot).toBe(100);
  expect(approved.bar).toBe(100);
  expect(approved.payments?.[0]).toMatchObject({
    player: initial.seats[0],
    state: "Kept by bar",
  });
  expect(approved.fixtures[0]).toMatchObject({
    x: 0,
    y: 0,
    advance: "b",
    outcome: "Walkover",
  });
  expect(approved.fixtures[8].a).toBe(initial.fixtures[0].b);
  expect(rebuild([approved]).report.rated).toBe(0);
});

it("gives a repeated no-show no automatic priority, fee, rating or opponent history", () => {
  let s = start();
  const id = s.seats[0];
  const completed: State[] = [];
  for (const next of ["2027-02-22", "2027-03-08"]) {
    const seat = s.seats.indexOf(id);
    expect(seat).toBeGreaterThanOrEqual(0);
    while (s.current < Math.floor(seat / 2)) s = win(s);
    const side = seat % 2 ? "a" : "b";
    s = op(s, {
      kind: "check",
      side: side === "a" ? "b" : "a",
      present: false,
    });
    s = op(s, { kind: "cash", side });
    s = op(s, { kind: "check", side, present: true });
    s = op(s, { kind: "approve" });
    while (s.phase === "Playing") s = win(s);
    s = op(s, { kind: "finish" });
    completed.push(s);
    expect(s.pot).toBe(1500);
    expect(s.payments?.some((p) => p.player === id)).toBe(false);
    const replay = rebuild(completed);
    expect(replay.ratings.get(id)).toBe(1500);
    expect(replay.meetings.some((pair) => pair.a === id || pair.b === id)).toBe(
      false,
    );
    const previous = s.entries;
    s = op(s, {
      kind: "create",
      name: "Next Cup",
      monday: next,
      allowOverlap: false,
    });
    expect(s.prior).not.toContain(id);
    const claim = {
      kind: "join",
      name: "Returning player",
      slots: [0, 1, 2, 3, 4, 5, 6, 7],
      knockouts: true,
      terms: termsVersion,
    } as const;
    expect(() =>
      op(
        s,
        { ...claim, slots: [...claim.slots] },
        id,
        "player",
        calendar(next).priorityOpen,
      ),
    ).toThrow("closed");
    if (completed.length === 2) break;
    for (const entry of previous.filter(
      (e) => e.player === id || !s.prior?.includes(e.player),
    ))
      s = op(
        s,
        { ...claim, name: entry.name, slots: entry.available },
        entry.player,
        "player",
      );
    s = op(op(s, { kind: "draw" }), { kind: "release" });
    for (const uid of s.seats) s = op(s, { kind: "confirm" }, uid, "player");
    s = op(s, { kind: "lock" });
  }
});

it("applies the single Friday deadline to all quarter-finals and preserves later attendance during review", () => {
  let s = start();
  while (s.current < 8) s = win(s);
  const record = (
    fixture: number,
    side: "a" | "b",
    present: boolean,
    at: number,
  ) =>
    op(s, { kind: "attendance", fixture, side, present }, "staff", "staff", at);

  // One Friday cutoff applies to every quarter-final.
  const cutoff = c.knockouts[0].arrival;
  expect(() =>
    op(
      s,
      {
        kind: "attendance",
        fixture: 11,
        side: "b",
        present: true,
        cashReceived: true,
      },
      "staff",
      "staff",
      cutoff,
    ),
  ).toThrow("Payment already recorded");
  expect(() => record(8, "a", false, cutoff)).toThrow("deadline");
  expect(() => record(11, "b", true, cutoff + autoSettleGrace + 1)).toThrow(
    "deadline",
  );

  // Records made on time are kept. Late ones are refused.
  s = record(11, "b", true, cutoff);
  s = record(8, "b", true, cutoff);
  s = record(8, "a", false, cutoff + 1);
  s = record(11, "a", false, cutoff + 1);
  expect(s.fixtures[11].status).toBe("Provisional");
  expect(s.fixtures[13].b).toBe("QF4 winner");
  const correct = {
    kind: "recheck",
    side: "a",
    reason: "Included on signed Friday arrival list",
  } as const;
  expect(() => op(s, correct, "staff", "staff")).toThrow();
  s = op(s, correct);
  expect(s.fixtures[8].status).toBe("Scheduled");
  expect(s.fixtures[11]).toMatchObject({
    outcome: "Walkover",
    advance: "b",
    x: 0,
    y: 0,
  });
  expect(s.pot).toBe(1600);
  expect(() => op(s, { kind: "cash", side: "a" })).toThrow();
});

it("permits only an organiser to resume a suspended lag with a complete five-minute window", () => {
  let s = start();
  while (s.current < 14) s = win(s);
  const run = (a: Action, at: number) => op(s, a, "owner", "organiser", at);
  s = run({ kind: "break" }, c.knockouts[6].at);
  s = run({ kind: "timeout" }, s.clock!.end);
  s = run({ kind: "lag", winner: "unresolved" }, s.lagStarted! + 300000);
  expect(s.fixtures[14].hold).toBe("Suspended");
  const resume = {
    kind: "resume",
    reason: "Organiser approved resumption",
  } as const;
  const latest = c.playEnd - 300000;
  expect(() => run(resume, latest + 1)).toThrow();
  expect(() => op(s, resume, "staff", "staff", latest)).toThrow();
  expect(() => run({ kind: "approve" }, latest)).toThrow();
  s = run(resume, latest);
  const late = run({ kind: "lag", winner: "a" }, c.playEnd + 1);
  expect(late.fixtures[14].hold).toBe("Suspended");
  s = run({ kind: "lag", winner: "b" }, c.playEnd);
  const rated = rebuild([s]).report.rated;
  s = run({ kind: "approve" }, c.playEnd);
  expect(s.fixtures[14]).toMatchObject({
    outcome: "Lag",
    x: 0,
    y: 0,
    advance: "b",
  });
  expect(rebuild([s]).report.rated).toBe(rated);
  expect(topTen([op(s, { kind: "finish" })])[0].name).toBe(s.fixtures[14].b);
});

it("corrects paid, timely arrivals before approval without changing the fee or awarding a frame", () => {
  const paid = op(op(start(), { kind: "cash", side: "a" }), {
    kind: "cash",
    side: "b",
  });
  const correct = {
    kind: "recheck",
    side: "a",
    reason: "Verified signed sheet at 17:05",
  } as const;
  const first = op(paid, { kind: "check", side: "a", present: false });
  expect(op(first, correct).fixtures[0].status).toBe("Scheduled");
  expect(() => op(absent(start()), correct)).toThrow();
  const missing = absent(paid);
  expect(() => op(missing, correct, "staff", "staff")).toThrow();
  const provisional = op(missing, correct);
  expect(provisional.fixtures[0]).toMatchObject({
    advance: "a",
    outcome: "Walkover",
  });
  expect(() => op(provisional, correct)).toThrow();
  const second = { ...correct, side: "b" } as const;
  const approved = op(provisional, { kind: "approve" });
  expect(() => op(approved, second)).toThrow();
  expect(rebuild([approved]).report.played).toBe(0);
  const ready = op(provisional, second);
  expect(ready.fixtures[0]).toEqual(paid.fixtures[0]);
  expect(ready.pot).toBe(200);
  expect(ready.payments).toEqual(paid.payments);
  expect(op(ready, { kind: "break" }).clock).toBeDefined();
});

it("removes only the last unapproved frame and rates the corrected record once", () => {
  const correct = {
    kind: "correction",
    reason: "Wrong winner on the score sheet",
  } as const;
  const first = op(arrive(start()), frame);
  const provisional = op(first, frame);
  expect(() => op(provisional, correct, "staff", "staff")).toThrow();
  const corrected = op(provisional, correct);
  expect(corrected.frames).toEqual(first.frames);
  expect(rebuild([corrected]).report.rated).toBe(0);
  const tied = op(corrected, {
    ...frame,
    side: "b",
    reason: "Early black",
    margin: null,
  });
  const finished = op(op(tied, { ...frame, side: "b" }), { kind: "approve" });
  expect(finished.fixtures[8].a).toBe(finished.fixtures[0].b);
  expect(rebuild([finished]).report.rated).toBe(2);
  expect(() => op(finished, correct)).toThrow();
  const invalid = structuredClone(finished);
  invalid.frames[1].reason = "Unknown";
  expect(() => rebuild([invalid])).toThrow();
});

it("rejects wrong feeders, missing fixtures, invented advances and conflicting decisions on replay", () => {
  const played = win(start());
  const walkover = op(
    op(
      op(op(start(), { kind: "cash", side: "a" }), {
        kind: "check",
        side: "a",
        present: true,
      }),
      { kind: "check", side: "b", present: false },
    ),
    { kind: "approve" },
  );

  // Each bad change below must fail both verify and rebuild.
  for (const [source, mutate] of [
    [played, (s) => (s.fixtures[8].a = s.fixtures[0].b)],
    [played, (s) => (s.fixtures[8].b = "Q3 winner")],
    [played, (s) => s.fixtures.pop()],
    [played, (s) => s.fixtures.reverse()],
    [played, (s) => s.current++],
    [played, (s) => (s.fixtures[0].hold = "Suspended")],
    [played, (s) => (s.fixtures[0].outcome = "Walkover")],
    [
      played,
      (s) => Object.assign(s.fixtures[0], { outcome: "Time", advance: "a" }),
    ],
    [walkover, (s) => delete s.fixtures[0].outcome],
    [walkover, (s) => delete s.fixtures[0].advance],
    [walkover, (s) => (s.fixtures[0].outcome = "Bye")],
  ] as [State, (s: State) => unknown][]) {
    const bad = structuredClone(source);
    mutate(bad);
    expect(() => verify(bad)).toThrow();
    expect(() => rebuild([bad])).toThrow();
  }
});

it("holds double absence until reviewed, advances by a separately reviewed bye and skips both for ratings", () => {
  let s = absent(start());
  expect(s.fixtures[0].hold).toBe("Vacant");
  expect(() => op(s, vacancy, "staff", "staff")).toThrow();
  expect(() => op(s, { kind: "approve" })).toThrow();
  s = op(s, vacancy);
  expect(s.fixtures[0].advance).toBeUndefined();
  expect(s.fixtures[8].empty).toEqual(["a"]);
  expect(() => op(s, bye)).toThrow();
  while (s.current < 8) s = win(s);
  expect(s.fixtures[8].hold).toBe("Bye review");
  expect(() => op(s, bye)).toThrow();

  // The bye is only allowed after side b is checked in.
  s = op(s, { kind: "check", side: "b", present: true });
  s = op(s, bye);
  expect(s.fixtures[12].a).toBe(s.fixtures[3].a);
  expect(s.fixtures[8]).toMatchObject({
    outcome: "Bye",
    x: 0,
    y: 0,
    advance: "b",
  });
  expect(rebuild([s]).report.played).toBe(7);
  expect(topTen([s])).toEqual([]);
  while (s.phase === "Playing") s = win(s);
  expect(op(s, { kind: "finish" }).phase).toBe("Complete");
});

it("awards one title per completed event, merges renamed champions and shares ranks", () => {
  let s = start();
  while (s.phase === "Playing") s = win(s);
  expect(topTen([s])).toEqual([]);
  s = op(s, { kind: "finish" });
  const id = s.seats[0];
  const original = s.entries.find((e) => e.player === id)!.name;
  expect(topTen([s])).toEqual([{ name: original, rank: 1, titles: 1 }]);
  expect(() => topTen([s, s])).toThrow();
  const events = [s];
  // Twelve more copies of the event. The champion is renamed, then given new accounts.
  for (let i = 1; i <= 12; i++) {
    const copy = structuredClone(s);
    copy.id = s.id + "-" + i;
    copy.monday = new Date(Date.UTC(2027, 1, 8 + 14 * i))
      .toISOString()
      .slice(0, 10);
    const entrant = copy.entries.find((e) => e.player === id)!;
    const name = i === 1 ? "New name" : "Winner " + String.fromCharCode(63 + i);
    entrant.name = name;
    if (i !== 1) entrant.player = copy.seats[0] = "account-" + i;
    for (const match of copy.fixtures)
      for (const side of ["a", "b"] as const)
        if (match[side] === original) match[side] = name;
    events.push(copy);
  }

  // Build one board from all the events, in reverse order.
  const board = topTen(events.reverse());
  expect(board).toHaveLength(10);
  expect(board.slice(0, 3)).toEqual([
    { name: "New name", rank: 1, titles: 2 },
    { name: "Winner A", rank: 2, titles: 1 },
    { name: "Winner B", rank: 2, titles: 1 },
  ]);
  expect(board[9]).toEqual({ name: "Winner I", rank: 2, titles: 1 });
});

it("requires a vacancy review for two empty feeders and holds a suspended match", () => {
  let s = start();
  for (let i = 0; i < 8; i++)
    s = [0, 3].includes(i) ? op(absent(s), vacancy) : win(s);
  expect(s.fixtures[8].hold).toBe("Decision required");
  expect(() => op(s, bye)).toThrow();
  expect(() => op(s, { kind: "approve" })).toThrow();
  expect(op(s, vacancy).fixtures[8]).toMatchObject({
    status: "Approved",
    outcome: "Vacancy",
  });
  s = start();
  while (s.current < 12) s = win(s);
  s = arrive(s);
  // A suspended match must never be inferred to have a winner.
  s = op(op(s, { kind: "timeout" }), { kind: "lag", winner: "unresolved" });
  expect(s.fixtures[12].hold).toBe("Suspended");
  expect(() => op(s, { kind: "approve" })).toThrow();
});

it("starts at first break, leaves room for changeover and enforces the final shot and lag limits", () => {
  const t = c.slots[0].at;
  let s = start();
  for (const side of ["a", "b"] as const) {
    s = op(s, { kind: "cash", side });
    s = op(s, { kind: "check", side, present: true });
  }

  // Helper: run an organiser action at the given time.
  const act = (a: Action, at: number) => op(s, a, "owner", "organiser", at);
  expect(() => act(frame, t)).toThrow("first break");
  expect(() => act({ kind: "break" }, t - 1)).toThrow("scheduled");
  s = act({ kind: "break" }, t + 60000);
  const end = t + 31 * 60000;
  expect(s.clock?.end).toBe(end);
  expect(() => act({ kind: "break" }, t + 120000)).toThrow("already running");
  expect(() => act({ kind: "timeout" }, end - 1)).toThrow("deadline");
  expect(() => act(frame, end + 1)).toThrow("out of time");
  const first = s;
  s = act({ ...frame, lastShot: true }, end + 1);
  expect(() => act({ ...frame, lastShot: true }, end + 2)).toThrow();
  expect(act({ kind: "timeout" }, end + 3).fixtures[0].advance).toBe("a");
  s = first;
  s = act({ kind: "timeout" }, end);
  expect(
    act({ kind: "lag", winner: "b" }, end + 300000).fixtures[0].outcome,
  ).toBe("Lag");
  expect(act({ kind: "lag", winner: "a" }, end + 300001).fixtures[0].hold).toBe(
    "Suspended",
  );
  for (const [index, minutes] of [
    [8, 30],
    [12, 35],
    [14, 50],
  ]) {
    const kickoff = c.knockouts[index - 8].at;
    expect(regulation(c, index, kickoff + 60000).deadline).toBe(
      kickoff + minutes * 60000,
    );
  }
});

it("keeps clock decisions separate from normal and abnormal frames and validates independent replay", () => {
  let s = arrive(start());

  // Each round needs a set number of frames to win.
  expect([
    race(defaultFormat("2027-02-08"), "Q8"),
    race(defaultFormat("2027-02-08"), "QF1"),
    race(defaultFormat("2027-02-08"), "SF2"),
    race(defaultFormat("2027-02-08"), "Final"),
  ]).toEqual([2, 3, 3, 4]);
  s = op(s, frame);
  s = op(s, { ...frame, side: "b", margin: null, reason: "Official ruling" });
  s = op(s, { kind: "timeout" });
  expect(() => op(s, frame)).toThrow();
  s = op(op(s, { kind: "lag", winner: "b" }), { kind: "approve" });
  expect(s.fixtures[0]).toMatchObject({
    x: 1,
    y: 1,
    outcome: "Lag",
    advance: "b",
  });
  const r = rebuild([s]);
  expect(r.ratings.get(s.seats[0])).toBe(1512);
  expect(r.ratings.get(s.seats[1])).toBe(1488);
  expect(r.report.rated).toBe(1);
  const altered = structuredClone(s);
  altered.frames.pop();
  expect(() => verify(altered)).toThrow();
  expect(() => rebuild([s, s])).toThrow();
  s = op(arrive(s), { ...frame, margin: 7 });
  s = op(op(s, { kind: "timeout" }), { kind: "approve" });
  expect(s.fixtures[1]).toMatchObject({ x: 1, y: 0, outcome: "Time" });
  expect(rebuild([s]).ratings.get(s.seats[2])).toBe(1518);
});

it("shows live rating movement for recorded frames and undoes it when a frame is removed", () => {
  let s = op(arrive(start()), frame);
  expect(s.fixtures[0].status).toBe("Provisional");
  // Draw seeding only trusts approved results.
  expect(rebuild([s]).report.rated).toBe(0);
  const live = rebuild([s], true);
  expect(live.report.rated).toBe(1);
  expect(live.ratings.get(s.seats[0])).not.toBe(1500);
  const removed = structuredClone(s);
  removed.frames.pop();
  removed.fixtures[0].x = 0;
  removed.fixtures[0].y = 0;
  expect(rebuild([removed], true).report.rated).toBe(0);
  s = op(op(s, frame), { kind: "approve" });
  expect(rebuild([s], true).report).toEqual(rebuild([s]).report);
});

it("lets any staff account take early cash and leaves check-in separate", () => {
  const s = field();
  const request = { kind: "prepay", seat: 6, reference: "TUE/006" } as const;
  const preview = project(s, "staff", "staff");
  expect(preview.advanceOptions?.map((p) => p.seat)).toContain(6);
  expect(preview.ledger).toBeUndefined();
  expect(project(s, "player", s.seats[6]).advanceOptions).toBeUndefined();
  expect(() => op(s, request, s.seats[6], "player")).toThrow();
  expect(() =>
    op(s, request, "staff", "staff", c.slots[3].arrival + 1),
  ).toThrow();
  const paid = op(s, request, "staff", "staff", c.release);
  expect(paid.attendance).toEqual({});
  expect(paid.pot).toBe(100);
  expect(
    project(paid, "staff", "other").advanceOptions?.map((p) => p.seat),
  ).not.toContain(6);
  expect(personalRecords(paid).get(s.seats[6])?.fee).toEqual({
    state: "Received",
    channel: "Advance cash",
    reference: "TUE/006",
    amount: 100,
  });
  expect(() =>
    op(paid, { ...request, reference: "TUE/007" }, "staff", "staff"),
  ).toThrow();
  const locked = op(paid, { kind: "lock" });
  const checked = op(
    locked,
    { kind: "attendance", fixture: 3, side: "a", present: true },
    "staff",
    "staff",
  );
  expect(checked.pot).toBe(100);
  expect(checked.payments).toHaveLength(1);
});

it("recognises only reconciled championship prizes for the two final accounts", () => {
  let s = start();
  for (let i = 0; i < 15; i++) s = win(s);
  expect([...personalRecords(s).values()].some((row) => row.award)).toBe(false);
  const complete = op(s, { kind: "finish" });
  const rows = personalRecords(complete);
  expect([...rows.values()].filter((row) => row.award)).toHaveLength(2);
  for (const side of ["a", "b"] as const) {
    const uid = complete.entries.find(
      (e) => e.name === complete.fixtures[14][side],
    )!.player;
    expect(rows.get(uid)).toEqual({
      fee: expect.objectContaining({ channel: "Match-day cash", amount: 100 }),
      award:
        side === "a"
          ? { place: "Champion", amount: 1100 }
          : { place: "Runner-up", amount: 500 },
    });
  }
});

it("requires compatible consent and keeps the advance attached to the payer", () => {
  let s = field();
  const [first, , second] = s.seats;
  const pay = { kind: "prepay", seat: 0, reference: " rec/001 " } as const;
  s = op(s, pay);
  expect(s.payments![0].reference).toBe("REC/001");
  expect(() => op(s, pay)).toThrow();
  const swap = { kind: "swap", seat: 2 } as const;
  expect(() => op(s, swap, first, "player", c.swapDeadline + 1)).toThrow();

  // A player who cannot use the slot must not be able to take part.
  const invalid = structuredClone(s);
  invalid.entries.find((e) => e.player === second)!.available = [1];
  expect(() => op(invalid, swap, first, "player")).toThrow();
  s = op(s, swap, first, "player", c.swapDeadline);
  const proposal = s.revision;
  const respond = { kind: "respond", accept: true, proposal } as const;
  const approve = {
    kind: "reviewSwap",
    approve: true,
    proposal,
    reason: "Both consented",
  } as const;
  expect(() => op(s, approve)).toThrow();
  expect(() => op(s, respond, first, "player")).toThrow();
  s = op(s, respond, second, "player");
  expect(() => op(s, approve, "staff", "staff")).toThrow();
  s = op(s, approve);
  expect(s.seats[2]).toBe(first);
  expect(s.payments![0]).toMatchObject({
    seat: 2,
    player: first,
    reference: "REC/001",
  });
  expect(s.pot).toBe(100);
  expect(() => op(s, approve)).toThrow();
  for (const role of ["player", "staff"] as const)
    expect(JSON.stringify(project(s, role, second))).not.toContain("REC/001");
  expect(project(s, "player", s.seats[3]).swaps).toEqual([]);
});

it("requires an emergency reason immediately after the ordinary Sunday cutoff and blocks checked-in pairs", () => {
  const s = field();
  const first = s.seats[0];
  const request = { kind: "swap", seat: 2 } as const;
  expect(
    op(s, request, first, "player", c.swapDeadline).proposals,
  ).toHaveLength(1);
  expect(() => op(s, request, first, "player", c.swapDeadline + 1)).toThrow();
  const locked = op(s, { kind: "lock" });
  const checked = op(locked, {
    kind: "attendance",
    fixture: 0,
    side: "b",
    present: false,
  });
  expect(() =>
    op(
      checked,
      { ...request, reason: "Travel delay" },
      first,
      "player",
      c.start,
    ),
  ).toThrow();
});

it("rejects an emergency exchange once the earlier group starts and enforces timed check-in", () => {
  let s = start();
  const [, , id] = s.seats;
  const a = { kind: "swap", seat: 5, reason: "Transport problem" } as const;
  expect(() => op(s, a, id, "player", c.slots[1].groupStart)).toThrow();
  expect(
    op(s, a, id, "player", c.slots[1].groupStart - 1).proposals?.length,
  ).toBe(1);
  s = op(s, { kind: "cash", side: "a" });
  const check = { kind: "check", side: "a", present: true } as const;
  expect(() =>
    op(s, check, "staff", "staff", c.slots[0].arrival + autoSettleGrace + 1),
  ).toThrow();
  expect(() =>
    op(s, { ...check, present: false }, "staff", "staff", c.slots[0].arrival),
  ).toThrow();
  expect(op(s, check, "staff", "staff", c.slots[0].arrival).paid.length).toBe(
    1,
  );
});

it("closes late slots when their earlier match begins and releases the other party", () => {
  let s = start();
  const [first, second] = [s.seats[2], s.seats[5]];
  const request = { kind: "swap", seat: 5, reason: "Transport delay" } as const;
  s = op(s, request, first, "player");
  const proposal = s.revision;
  s = op(s, { kind: "respond", proposal, accept: true }, second, "player");
  expect(
    project(s, "player", s.seats[7]).choices?.map((c) => c.seat),
  ).not.toContain(2);
  for (const side of ["a", "b"] as const) {
    s = op(s, { kind: "cash", side });
    s = op(s, { kind: "check", side, present: true });
  }
  // Neither of the Q2 or Q3 players has checked in yet.
  expect(s.proposals?.[0].state).toBe("For approval");
  s = op(s, { kind: "break" });
  expect(s.proposals?.[0].state).toBe("Expired");
  expect(project(s, "player", first).choices).toEqual([]);
  expect(project(s, "player", second).choices?.some((c) => c.seat === 8)).toBe(
    true,
  );
  expect(() =>
    op(s, {
      kind: "reviewSwap",
      proposal,
      approve: true,
      reason: "Consent received",
    }),
  ).toThrow();
  expect(() => op(s, request, first, "player", c.start)).toThrow();
});

it("invalidates a proposal on attendance and refuses to repair a mismatched ledger by swapping", () => {
  let s = field();
  const [first, , second] = s.seats;
  s = op(s, { kind: "prepay", seat: 0, reference: "ADV-45" });
  s = op(s, { kind: "swap", seat: 2 }, first, "player");
  const proposal = s.revision;
  s = op(s, { kind: "respond", proposal, accept: true }, second, "player");

  // A ledger with a wrong seat must not be repaired by a swap.
  const corrupt = structuredClone(s);
  corrupt.payments![0].seat = 2;
  expect(() =>
    op(corrupt, {
      kind: "reviewSwap",
      proposal,
      approve: true,
      reason: "Consent received",
    }),
  ).toThrow();
  s = op(
    op(s, { kind: "lock" }),
    { kind: "swap", seat: 2, reason: "Vehicle broke down" },
    first,
    "player",
  );
  s = op(s, { kind: "check", side: "a", present: true });
  expect(s.proposals?.map((r) => r.state)).toEqual(["Expired", "Expired"]);
  expect(s.payments![0].seat).toBe(0);
});

it("closes both slots after a walkover or approved vacancy in the first fixture", () => {
  for (const present of [true, false]) {
    let s = start();
    s = op(
      s,
      { kind: "swap", seat: 5, reason: "Travel delay" },
      s.seats[2],
      "player",
    );
    if (present) s = op(s, { kind: "cash", side: "a" });
    s = op(s, { kind: "check", side: "a", present });
    s = op(s, { kind: "check", side: "b", present: false });
    if (!present) s = op(s, { kind: "vacancy", reason: "Both players absent" });
    expect(s.proposals?.[0].state).toBe("Expired");
    expect(project(s, "player", s.seats[2]).choices).toEqual([]);
  }
});

it("keeps on-night cash at the table even before attendance is saved", () => {
  let s = start();
  const sender = s.seats[0];
  const exchange = { kind: "swap", seat: 3, reason: "Shift changed" } as const;
  s = op(s, exchange, sender, "player");
  s = op(s, { kind: "cash", side: "a" });
  expect(s.proposals?.[0].state).toBe("Expired");
  expect(project(s, "player", sender).choices).toEqual([]);
  expect(() => op(s, exchange, sender, "player")).toThrow();
  expect(s.payments).toEqual([
    {
      player: sender,
      seat: 0,
      state: "Received",
      amount: 100,
      reference: "CASH-" + s.monday + "-0-A",
    },
  ]);
});

it("refunds replacement and cancellation only once, blocks reconciliation on open incidents", () => {
  let s = field();
  const who = s.seats[0];
  s = op(s, { kind: "prepay", seat: 0, reference: "ABC" });
  s = op(s, { kind: "withdraw" }, who, "player");
  expect(s.pot).toBe(0);
  expect(s.seats[0]).not.toEqual(who);
  expect(s.confirmed).toBe(15);

  // A refund is paid once only. The reference is not case-sensitive.
  const refund = { kind: "refund", reference: "abc" } as const;
  s = op(s, refund);
  expect(() => op(s, refund)).toThrow();
  s = op(s, { kind: "prepay", seat: 1, reference: "XYZ" });
  s = op(s, { kind: "cancel", reason: "Venue closed" });
  expect(s.pot).toBe(0);
  expect(s.payments![1].state).toBe("Refund due");
  for (const invalid of [-1, NaN, Infinity, 10.5])
    expect(() => prizes(invalid, [70, 30])).toThrow();
  expect([0, 500, 1500, 1600].map((p) => prizes(p, [70, 30]).champion)).toEqual(
    [0, 400, 1100, 1100],
  );
  s = op(
    field(),
    { kind: "incident", reason: "Unverified check" },
    "staff",
    "staff",
  );
  expect(() => op(s, { kind: "lock" })).toThrow();
  s = op(s, { kind: "resolve", id: s.revision, reason: "Verified decision" });
  expect(op(s, { kind: "lock" }).phase).toBe("Playing");
});

it("preserves earlier approved 3–1 qualifiers when reviewing a vacancy after the format change", () => {
  let s = start();

  // Two earlier qualifiers were approved under the old best-of-five format.
  for (let i = 0; i < 2; i++) {
    s = arrive(s);
    const m = s.fixtures[i];
    for (const winner of ["b", "a", "b", "b"] as const)
      s.frames.push({ match: m.id, winner, margin: 2, reason: null });
    m.x = 1;
    m.y = 3;
    m.status = "Provisional";
    m.legacyBestOf = 5;
    m.status = "Approved";
    s.fixtures[i ? 10 : 8][i ? "b" : "a"] = m.b;
    delete s.clock; // The imported results predate stored clocks.
    s.current++;
  }
  s = win(s);
  s = absent(s);
  delete s.formatVersion;
  for (const m of s.fixtures) delete m.legacyBestOf;
  s = op(s, vacancy);
  expect(s.current).toBe(4);
  expect(s.fixtures[8].hold).toBe("Bye review");
  expect(s.fixtures[0]).toMatchObject({ x: 1, y: 3, legacyBestOf: 5 });
  expect(s.fixtures[4].legacyBestOf).toBeUndefined();
});
