// A tournament must always have a way forward. Each test is an ordinary mishap that used to leave none.
import { describe, expect, it } from "vitest";
import { times } from "../src/domain/calendar";
import { apply, verify, type State } from "../src/domain/competition";
import { action, playerName } from "../src/domain/desk";
import { fieldSize } from "../src/domain/format";
import { notices } from "../src/domain/notices";
import { rateable, rebuild } from "../src/domain/standings";
import { deadlineWork } from "../src/processor/deadlines";
import { minute, monday, hour, Night, plan } from "./helpers/night";

const ready = (format?: ReturnType<typeof plan>, players = 16) =>
  new Night(format).join(players).draw().confirm().lock();

describe("too few players", () => {
  it("draws a smaller field with extra byes, and plays it to a champion", () => {
    const n = new Night().join(13);
    expect(() => n.act({ kind: "draw" }, n.c.close + 1)).toThrow(
      "requires 16 compatible entries",
    );
    n.draw(true);
    expect(n.s.seats).toHaveLength(13);
    expect(fieldSize(n.s.format, n.s.fixtures)).toBe(13);
    expect(n.s.format.places).toBe(16);
    n.confirm().lock();
    expect(n.now.id).toBe("Q4");
    while (n.s.phase === "Playing") {
      n.play();
    }
    expect(n.s.phase).toBe("Reconciliation");
    n.act({ kind: "finish" }, n.c.playEnd);
    expect(n.s.phase).toBe("Complete");
  });

  it("takes the most players whose times fit, and keeps the rest as reserves", () => {
    // Everyone is free only on the first two nights, which hold four matches between them.
    const n = new Night().join(16, () => [0, 1, 2, 3]);
    n.draw(true);
    expect(n.s.seats).toHaveLength(12);
    expect(n.s.reserves).toHaveLength(4);
  });

  it("refuses a field the bracket cannot hold, and says what to do", () => {
    const n = new Night().join(7);
    expect(() => n.act({ kind: "draw", smaller: true }, n.c.close + 1)).toThrow(
      "at least 8 players",
    );
    n.act({ kind: "cancel", reason: "Too few entries" }, n.c.close + 2);
    expect(n.s.phase).toBe("Cancelled");
  });

  it("draws the planned size when it fits, even when a smaller one is allowed", () => {
    const n = new Night().join(18).draw(true);
    expect(n.s.seats).toHaveLength(16);
    expect(n.s.reserves).toHaveLength(2);
  });
});

describe("silent players", () => {
  it("locks without a player who never confirmed, and offers the place to a reserve", () => {
    const n = new Night().join(17).draw();
    const silent = n.s.seats[15];
    n.confirm([silent]).lock();
    const last = n.s.fixtures.findIndex((m) => m.id === "Q8");
    expect(n.s.fixtures[last]).toMatchObject({ b: "Vacant", empty: ["b"] });
    expect(n.s.confirmed).toBe(15);

    // The reserve stands by the day before that match, and the day check seats them.
    const reserve = n.s.reserves![0];
    const date = "2027-02-11";
    const noon = Date.parse("2027-02-10T12:30:00+02:00");
    for (const uid of n.s.seats.slice(12, 15))
      n.act({ kind: "attend", date }, noon, uid, "player");
    n.act({ kind: "standby", date }, noon, reserve, "player");
    n.act({ kind: "dayCheck", date }, Date.parse("2027-02-10T20:00:01+02:00"));
    expect(n.s.seats[15]).toBe(reserve);
    expect(n.s.fixtures[last].empty).toBeUndefined();
  });

  it("locks with a silent or declined bye, which nobody else is waiting on", () => {
    const n = new Night(plan(12)).join(12).draw();
    const [silent, declined] = n.s.seats;
    n.act(
      { kind: "decline", qualifier: "Q2" },
      n.c.release + 1,
      declined,
      "player",
    );
    n.confirm([silent, declined]).lock();
    expect(n.s.phase).toBe("Playing");
    expect(n.s.acknowledgements).toContain(silent);
    expect(n.s.acknowledgements).not.toContain(declined);
  });

  it("locks when a player declined and no reserve could take the place", () => {
    const n = new Night().join(16).draw();
    const gone = n.s.seats[4];
    const { id } = n.s.fixtures.find((m) => m.seats.includes(4))!;
    n.act({ kind: "decline", qualifier: id }, n.c.release + 1, gone, "player");
    n.confirm([gone]).lock();
    expect(n.s.fixtures.find((m) => m.id === id)!.empty).toEqual(["a"]);
  });
});

describe("a bye", () => {
  it("passes to a reserve when its holder declines or withdraws", () => {
    const n = new Night(plan(12)).join(14).draw();
    const [first, second] = n.s.seats;
    n.act(
      { kind: "decline", qualifier: "Q1" },
      n.c.release + 1,
      first,
      "player",
    );
    n.act({ kind: "confirm" }, n.c.release + 1, second, "player");
    n.act({ kind: "withdraw" }, n.c.release + 2, second, "player");
    expect(n.s.seats.slice(0, 2)).toEqual(["u12", "u13"]);
    expect(n.s.reserves).toEqual([]);
  });
});

describe("the final lock", () => {
  it("is done by the processor when everyone confirmed, and never by a member", () => {
    const n = new Night().join(16).draw();
    const jobs = () => deadlineWork(n.s).map((job) => job.action.kind);
    expect(jobs()).not.toContain("autoLock");
    n.confirm();
    const job = deadlineWork(n.s).find((j) => j.action.kind === "autoLock")!;
    expect(job.at).toBe(n.c.lock + 1);
    expect(() =>
      apply(n.s, "org", "organiser", { kind: "autoLock" }, job.at),
    ).toThrow();
    n.act(job.action, job.at);
    expect(n.s.phase).toBe("Playing");
    expect(jobs()).not.toContain("autoLock");
  });

  it("waits for an organiser while a place is unconfirmed or an incident is open", () => {
    const n = new Night().join(16).draw();
    n.confirm([n.s.seats[3]]);
    expect(() => n.act({ kind: "autoLock" }, n.c.lock + 1)).toThrow(
      "not confirmed yet",
    );
    const other = new Night().join(16).draw().confirm();
    other.act({ kind: "incident", reason: "Table broken" }, other.c.lock - 1);
    expect(deadlineWork(other.s).map((j) => j.action.kind)).not.toContain(
      "autoLock",
    );
  });

  it("keeps the fee of a dropped player only when their own answer time is over", () => {
    const n = new Night().join(16).draw().confirm();
    const seatOn = (day: string) =>
      n.s.fixtures.find((m) => m.slot !== undefined && m.day === day)!.seats[0];
    const seats = [seatOn("Monday"), seatOn("Wednesday")];
    for (const seat of seats)
      n.act(
        { kind: "prepay", seat, reference: "EFT-" + seat },
        n.c.release + 2 * hour,
      );

    // Both places lost their confirmation again, for example after a change.
    const uids = seats.map((seat) => n.s.seats[seat]);
    n.s.acknowledgements = n.s.acknowledgements.filter(
      (uid) => !uids.includes(uid),
    );
    n.s.confirmed = n.s.acknowledgements.length;
    n.act({ kind: "lock" }, n.c.lock + 2);
    expect(
      uids.map((uid) => n.s.payments!.find((p) => p.player === uid)!.state),
    ).toEqual(["Kept by bar", "Refund requested"]);
  });

  it("does not throw away the first match when the lock is late", () => {
    const n = new Night().join(16).draw().confirm();
    const late = n.times.arrival + 11 * minute;
    expect(() => n.act({ kind: "lock" }, late)).toThrow("Move the match");
    n.act(
      { kind: "retime", startsAt: late + 9 * minute, reason: "Locked late" },
      late,
    );
    n.lock(late + minute);
    n.play("a", n.times.kickoff);
    expect(n.now.id).toBe("Q2");
  });
});

describe("a night that is interrupted", () => {
  it("moves a late match and the rest of that night, and leaves other nights alone", () => {
    const n = ready();
    const [q1, q2, q3] = [0, 1, 2].map((i) => times(n.c, i, n.s.fixtures[i]));
    const at = q1.kickoff + 81 * minute;
    n.arrive("a", q1.kickoff);
    n.arrive("b", q1.kickoff);
    expect(() => n.act({ kind: "break" }, at, "staff", "staff")).toThrow(
      "too short",
    );
    n.act(
      { kind: "retime", startsAt: at + 9 * minute, reason: "Power cut" },
      at,
    );
    const by = at + 9 * minute - q1.kickoff;
    const after = [0, 1, 2].map((i) => times(n.c, i, n.s.fixtures[i]));
    expect(after[0].kickoff).toBe(q1.kickoff + by);
    expect(after[1].kickoff).toBe(q2.kickoff + by);
    expect(after[2]).toEqual(q3);
    expect(n.now.time).toBe("18:30");

    // Both players are still checked in, and the match gets its full time.
    n.play("b", n.times.kickoff);
    expect(n.now.id).toBe("Q2");
  });

  it("keeps the frames of a match that was cut short, with a fresh clock", () => {
    const n = ready();
    const t = n.times.kickoff;
    n.arrive("a", t);
    n.arrive("b", t);
    n.act({ kind: "break" }, t, "staff", "staff");
    n.frame("a", t + minute);
    n.act(
      { kind: "retime", startsAt: t + 40 * minute, reason: "Power cut" },
      t + 5 * minute,
    );
    expect(n.now).toMatchObject({ x: 1, y: 0 });
    expect(n.s.clock).toBeUndefined();
    n.act({ kind: "break" }, t + 40 * minute, "staff", "staff");
    n.frame("a", t + 41 * minute);
    n.act({ kind: "approve" }, t + 42 * minute, "staff", "staff");
    expect(n.now.id).toBe("Q2");
  });

  it("moves everything still to play by a day, and nobody has to confirm twice", () => {
    const n = ready();
    const at = n.times.kickoff;
    const startsAt = at + 24 * hour;
    expect(() =>
      n.act({ kind: "retime", startsAt, reason: "Venue closed" }, at),
    ).toThrow("run into Q3");
    n.act({ kind: "retime", startsAt, all: true, reason: "Venue closed" }, at);
    expect(n.now.day).toBe("Tuesday");
    expect(n.s.fixtures.at(-1)!.day).toBe("Saturday");

    // The next day's check runs late. The first night's players already said yes and keep their places.
    n.act({ kind: "dayCheck", date: "2027-02-09" }, at + 4 * hour);
    expect(n.now.empty).toBeUndefined();
    while (n.s.phase === "Playing") n.play();
    expect(n.s.phase).toBe("Reconciliation");
  });

  it("keeps every yes and every standby when a night moves before its answers close", () => {
    const n = new Night().join(17).draw().confirm();
    const before = n.c.lock - 2 * hour;
    const players = n.s.fixtures[0].seats.map((seat) => n.s.seats[seat]);
    const reserve = n.s.reserves![0];
    n.act(
      { kind: "prepay", seat: n.now.seats[0], reference: "EFT-1" },
      before - hour,
    );
    for (const uid of players)
      n.act({ kind: "attend", date: monday }, before, uid, "player");
    n.act({ kind: "standby", date: monday }, before, reserve, "player");
    n.act(
      {
        kind: "retime",
        startsAt: n.times.kickoff + 24 * hour,
        all: true,
        reason: "Venue closed",
      },
      before + minute,
    );
    n.act({ kind: "lock" }, n.c.lock + 2);
    n.act({ kind: "dayCheck", date: "2027-02-09" }, n.c.lock + 25 * hour);
    expect(n.now.empty).toBeUndefined();
    expect(n.s.payments![0].state).toBe("Received");

    // The other match of that night had no answers. The reserve who offered takes one of its places.
    expect(n.s.callups).toMatchObject([{ uid: reserve, date: "2027-02-09" }]);
  });

  it("still frees a player who said no, when the night moves after its answers closed", () => {
    // The worker was off, so the first night's check never ran.
    const n = new Night().join(16).draw().confirm();
    const uid = n.s.seats[n.now.seats[0]];
    n.act({ kind: "cantMakeIt", date: monday }, n.c.lock - hour, uid, "player");
    const late = n.c.lock + 25 * hour;
    n.act(
      {
        kind: "retime",
        startsAt: n.times.kickoff + 24 * hour,
        all: true,
        reason: "Worker was off",
      },
      late,
    );
    n.act({ kind: "dayCheck", date: "2027-02-09" }, late + minute);
    expect(n.now.empty).toEqual(["a"]);
  });

  it("lets a match that stopped after the break go on another day", () => {
    for (const frames of [0, 1]) {
      const n = ready();
      const t = n.times.kickoff;
      n.arrive("a", t);
      n.arrive("b", t);
      n.act({ kind: "break" }, t, "staff", "staff");
      for (let i = 0; i < frames; i++) n.frame("a", t + minute);
      n.act(
        {
          kind: "retime",
          startsAt: t + 24 * hour,
          all: true,
          reason: "Power cut",
        },
        t + 5 * minute,
      );

      // With no frames both check in again, so a player who stays away is settled as usual.
      expect(n.now.status).toBe(frames ? "Provisional" : "Scheduled");
      expect(n.s.attendance[n.now.a]).toBe(frames ? true : undefined);
      if (!frames) for (const side of ["a", "b"] as const) n.arrive(side);
      n.act({ kind: "break" }, t + 24 * hour, "staff", "staff");
      n.frame("a", t + 24 * hour + minute);
      if (!frames) n.frame("a", t + 24 * hour + 2 * minute);
      n.act({ kind: "approve" }, t + 24 * hour + 3 * minute, "staff", "staff");
      expect(n.now.id).toBe("Q2");
    }
  });

  it("refuses a move past midnight, and settles a tie after a late move", () => {
    const n = ready();
    const t = n.times.kickoff;
    expect(() =>
      n.act({ kind: "retime", startsAt: t + 6 * hour, reason: "Very late" }, t),
    ).toThrow("past midnight");

    // Two matches of ninety minutes: the first ends at 22:15, the second at 23:45.
    n.act(
      {
        kind: "retime",
        startsAt: t + 3 * hour + 45 * minute,
        reason: "Late",
      },
      t,
    );
    n.play("a", n.times.kickoff);
    const late = n.times.kickoff;
    n.arrive("a", late);
    n.arrive("b", late);
    n.act({ kind: "break" }, late + 30 * minute, "staff", "staff");
    const { end } = n.s.clock!;
    n.act({ kind: "timeout" }, end, "staff", "staff");
    n.act({ kind: "lag", winner: "a" }, end + minute, "staff", "staff");
    expect(n.now).toMatchObject({ outcome: "Lag", advance: "a" });
  });

  it("lets a walk-in reserve take a place on a night that was moved", () => {
    const n = new Night()
      .join(17, (i) => (i === 16 ? [0] : [0, 1, 2, 3, 4, 5, 6, 7]))
      .draw()
      .confirm()
      .lock();
    const uid = n.s.reserves![0];
    n.act(
      {
        kind: "retime",
        startsAt: n.times.kickoff + 24 * hour,
        all: true,
        reason: "Venue closed",
      },
      n.times.kickoff,
    );
    n.act({ kind: "dayCheck", date: "2027-02-09" }, n.times.kickoff - hour);
    n.arrive("a");
    n.act(
      { kind: "reserveHere", uid, date: "2027-02-09" },
      n.times.kickoff,
      "staff",
      "staff",
    );
    n.act(
      { kind: "autoSettle", fixture: "Q1" },
      n.times.arrival + 10 * minute + 1,
    );
    expect(n.s.callups).toMatchObject([{ uid, venue: true }]);

    // The place stays valid when the night moves once more.
    n.act(
      {
        kind: "retime",
        startsAt: n.times.kickoff + 24 * hour,
        all: true,
        reason: "Closed again",
      },
      n.times.arrival + 11 * minute,
    );
    expect(n.now.b).toBe("Player Q");
  });

  it("refuses a move onto a night of a tournament that keeps its dates to itself", () => {
    const n = ready();
    const other = new Night();
    other.s = { ...other.s, id: "2027-02-08-ffffff", name: "Other Cup" };
    const move = (allowOverlap: boolean) =>
      apply(
        n.s,
        "org",
        "organiser",
        {
          kind: "retime",
          startsAt: n.times.kickoff + 24 * hour,
          all: true,
          reason: "Closed",
        },
        n.times.kickoff,
        crypto.randomUUID(),
        [],
        n.times.kickoff,
        [{ ...other.s, allowOverlap }],
      );
    expect(() => move(false)).toThrow("Other Cup plays on one of those dates");
    expect(move(true).fixtures[0].day).toBe("Tuesday");
  });

  it("tells everyone who entered that a small event is cancelled", () => {
    const n = new Night().join(7);
    n.act({ kind: "cancel", reason: "Too few entries" }, n.c.close + 1);
    expect(notices(n.s, n.c.close + 2).map((x) => [x.uid, x.purpose])).toEqual(
      n.s.entries.map((e) => [e.player, "cancelled"]),
    );
  });

  it("uses the newest answer when a night moves away and back", () => {
    const n = new Night().join(16).draw().confirm();
    const [first, second] = n.now.seats.map((seat) => n.s.seats[seat]);
    const kickoff = n.times.kickoff;
    const at = n.c.lock - 6 * hour;
    const move = (startsAt: number, when: number) =>
      n.act({ kind: "retime", startsAt, all: true, reason: "Venue" }, when);
    for (const uid of [first, second])
      n.act({ kind: "attend", date: monday }, at, uid, "player");
    move(kickoff + 24 * hour, at + minute);

    // The window for Tuesday is not open yet, so set the change of mind directly.
    n.s.answers!["2027-02-09"][first] = "no";
    move(kickoff, at + 2 * minute);
    expect(n.s.answers![monday][first]).toBeUndefined();
    expect(n.s.answers![monday][second]).toBe("yes");
    n.act({ kind: "dayCheck", date: monday }, n.c.lock + 1);
    expect(n.now.empty).toEqual(["a"]);
  });

  it("keeps every place when a move leaves too little time to answer", () => {
    const n = new Night().join(16).draw().confirm();
    const at = n.c.lock - minute;
    n.act(
      {
        kind: "retime",
        startsAt: n.times.kickoff + 24 * hour,
        all: true,
        reason: "Out",
      },
      at - 24 * hour,
    );
    n.act(
      {
        kind: "retime",
        startsAt: n.times.kickoff - 24 * hour,
        all: true,
        reason: "Back",
      },
      at,
    );
    n.act({ kind: "dayCheck", date: monday }, n.c.lock + 1);
    expect(n.s.fixtures.slice(0, 2).some((m) => m.empty)).toBe(false);
  });

  it("refuses a move to a time before the draw locks", () => {
    const n = new Night().join(16).draw().confirm();
    expect(() =>
      n.act(
        {
          kind: "retime",
          startsAt: n.times.kickoff - 48 * hour,
          reason: "Early",
        },
        n.c.release + 2 * hour,
      ),
    ).toThrow("after the draw locks");
  });

  it("does not let a player pull out of a match that has frames", () => {
    const n = ready();
    const t = n.times.kickoff;
    const uid = n.s.seats[n.now.seats[0]];
    n.arrive("a", t);
    n.arrive("b", t);
    n.act({ kind: "break" }, t, "staff", "staff");
    n.frame("a", t + minute);
    n.act(
      {
        kind: "retime",
        startsAt: t + 48 * hour,
        all: true,
        reason: "Power cut",
      },
      t + 5 * minute,
    );
    expect(() =>
      n.act(
        { kind: "cantMakeIt", date: "2027-02-10" },
        t + 24 * hour,
        uid,
        "player",
      ),
    ).toThrow("already started");
  });

  it("gives a called-up reserve the place back too", () => {
    const n = new Night().join(17).draw().confirm();
    const at = n.c.lock - hour;
    const uid = n.s.reserves![0];
    n.act(
      { kind: "attend", date: monday },
      at,
      n.s.seats[n.now.seats[1]],
      "player",
    );
    n.act({ kind: "standby", date: monday }, at, uid, "player");
    n.act({ kind: "dayCheck", date: monday }, n.c.lock + 1);
    n.act({ kind: "lock" }, n.c.lock + 2);
    const name = n.now.a;
    const late = n.times.arrival + 10 * minute + 1;
    n.act({ kind: "autoSettle", fixture: "Q1" }, late);
    n.act({ kind: "reopen", reason: "Both were there" }, late + minute);
    expect(n.now.empty).toBeUndefined();
    expect(n.now.a).toBe(name);
  });

  it("takes back a result when a player had declined the place", () => {
    const n = new Night().join(16).draw();
    const uid = n.s.seats[n.now.seats[1]];
    n.act(
      { kind: "decline", qualifier: "Q1" },
      n.c.release + hour,
      uid,
      "player",
    );
    n.confirm([uid]).lock();
    const late = n.times.arrival + 10 * minute + 1;
    n.act({ kind: "autoSettle", fixture: "Q1" }, late);
    n.act({ kind: "reopen", reason: "The other was there" }, late + minute);
    expect(n.now.empty).toEqual(["b"]);
    expect(n.s.acknowledgements).not.toContain(uid);
  });

  it("tells players about every move, also one back to an earlier time", () => {
    const n = ready();
    const at = n.times.kickoff - hour;
    const keys = [1, 2, 1].flatMap((by) => {
      n.act(
        {
          kind: "retime",
          startsAt: at + (by + 1) * hour,
          reason: "Changed",
        },
        at,
      );
      return notices(n.s, at)
        .filter((x) => x.purpose === "moved")
        .map((x) => x.uid + x.date);
    });
    expect(new Set(keys).size).toBe(12);
  });

  it("tells both players the new time, once per move", () => {
    const n = ready();
    const at = n.times.kickoff;
    n.act(
      { kind: "retime", startsAt: at + hour, reason: "Late opening" },
      at - hour,
    );
    const moved = notices(n.s, at).filter((x) => x.purpose === "moved");
    expect(moved.map((x) => x.uid)).toEqual(n.s.seats.slice(0, 4));
    expect(moved[0].body).toContain("18:00");
    expect(new Set(moved.map((x) => x.uid + x.date)).size).toBe(4);
  });

  it("lets a match that was missed by both players be moved instead of lost", () => {
    const n = ready();
    const late = n.times.arrival + minute;
    for (const side of ["a", "b"] as const)
      n.act({ kind: "check", side, present: false }, late);
    expect(n.now.hold).toBe("Vacant");
    n.act(
      { kind: "retime", startsAt: late + hour, reason: "Doors shut" },
      late,
    );
    expect(n.now.hold).toBeUndefined();
    n.play("a", n.times.kickoff);
  });

  it("refuses staff, players, the past and a match that is already decided", () => {
    const n = ready();
    const at = n.times.kickoff;
    const move = {
      kind: "retime",
      startsAt: at + hour,
      reason: "Late",
    } as const;
    expect(() => n.act(move, at, "staff", "staff")).toThrow("Only organisers");
    expect(() => n.act(move, at, "u1", "player")).toThrow("Only organisers");
    expect(() => n.act({ ...move, startsAt: at - hour }, at)).toThrow(
      "from now",
    );
    for (const side of ["a", "b"] as const) n.arrive(side, at);
    n.act({ kind: "break" }, at, "staff", "staff");
    n.frame("a", at + minute);
    n.frame("a", at + 2 * minute);
    expect(() => n.act(move, at + 3 * minute)).toThrow("Finish the decision");
  });
});

describe("a result that was wrong", () => {
  it("reopens an approved match so the right winner goes through", () => {
    const n = ready();
    const [a, b] = [n.now.a, n.now.b];
    n.play("a");
    const at = n.times.kickoff - hour;
    expect(n.s.fixtures[8].a).toBe(a);
    n.act({ kind: "reopen", reason: "Wrong player tapped" }, at);
    expect(n.now.id).toBe("Q1");
    expect(n.s.fixtures[8].a).toBe("Q1 winner");
    for (let i = 0; i < 2; i++)
      n.act({ kind: "correction", reason: "Wrong player" }, at + minute);
    n.frame("b", at + 2 * minute);
    n.frame("b", at + 3 * minute);
    n.act({ kind: "approve" }, at + 4 * minute, "staff", "staff");
    expect(n.s.fixtures[8].a).toBe(b);
  });

  it("gives back a match and the fees when both players were there but never checked in", () => {
    const n = ready();
    const t = n.times;
    n.act({ kind: "prepay", seat: 0, reference: "EFT-1" }, t.kickoff - hour);
    const { pot, bar } = n.s;
    const late = t.arrival + 10 * minute + 1;
    n.act({ kind: "autoSettle", fixture: "Q1" }, late);
    expect(n.s.fixtures[0].outcome).toBe("Vacancy");
    expect(n.s.bar).toBe(bar + 100);
    n.act({ kind: "reopen", reason: "The phone was flat" }, late + minute);
    expect(n.s).toMatchObject({ pot, bar, current: 0 });
    expect(n.now.status).toBe("Scheduled");

    // Nothing settles it again until it has a new start.
    expect(deadlineWork(n.s).map((j) => j.action.kind)).not.toContain(
      "autoSettle",
    );
    n.act(
      {
        kind: "retime",
        startsAt: t.arrival + 15 * minute,
        reason: "Play now",
      },
      late + 2 * minute,
    );
    expect(deadlineWork(n.s).map((j) => j.action.kind)).toContain("autoSettle");
    n.play("b", n.times.kickoff);
    expect(n.now.id).toBe("Q2");
  });

  it("reopens a final, played or abandoned, until money has moved", () => {
    const n = ready();
    while (n.now.id !== "Final") n.play();
    const before = structuredClone(n.s);
    n.play();
    n.act({ kind: "reopen", reason: "Score was wrong" }, n.c.playEnd);
    expect(n.s.phase).toBe("Playing");
    expect(n.now).toMatchObject({ id: "Final", status: "Provisional", x: 4 });

    n.s = before;
    n.s.attendance = {};
    const { pot } = n.s;
    n.act({ kind: "autoSettle", fixture: "Final" }, n.c.playEnd + 2 * hour);
    expect(n.s).toMatchObject({ phase: "Reconciliation", pot: 0 });
    const abandoned = structuredClone(n.s);
    n.act(
      { kind: "reopen", reason: "Both were there" },
      n.c.playEnd + 3 * hour,
    );
    expect(n.s).toMatchObject({ phase: "Playing", pot });
    expect(n.s.rulingAbsences).toEqual([]);

    n.s = abandoned;
    const paid = n.s.payments!.find((p) => p.state === "Choice due")!;
    n.act(
      { kind: "settlementChoice", choice: "Credit" },
      n.c.playEnd + 3 * hour,
      paid.player,
      "player",
    );
    expect(() =>
      n.act({ kind: "reopen", reason: "Too late" }, n.c.playEnd + 4 * hour),
    ).toThrow("already recorded");
  });

  it("refuses once the next match has started, and never undoes a bye", () => {
    const n = ready();
    expect(() => n.act({ kind: "reopen", reason: "Nothing yet" }, 1)).toThrow(
      "no result",
    );
    n.play();
    const t = n.times.kickoff;
    for (const side of ["a", "b"] as const) n.arrive(side, t);
    n.act({ kind: "break" }, t, "staff", "staff");
    expect(() => n.act({ kind: "reopen", reason: "Late" }, t + 1)).toThrow(
      "next match has started",
    );
    const byes = new Night(plan(12)).join(12).draw().confirm().lock();
    expect(() => byes.act({ kind: "reopen", reason: "A bye" }, 1)).toThrow(
      "no result",
    );
  });
});

describe("the desk", () => {
  it("takes back a wrong check-in before the first break", () => {
    const n = ready();
    const t = n.times;
    n.arrive("a", t.kickoff);
    n.arrive("b", t.kickoff);
    const absent = { kind: "check", side: "b", present: false } as const;
    expect(() => n.act(absent, t.arrival + 1, "staff", "staff")).toThrow();
    n.act(absent, t.arrival + 1);
    expect(n.now).toMatchObject({ outcome: "Walkover", advance: "a" });
  });

  it("lets staff release a called-up reserve who left without paying", () => {
    const n = new Night().join(17).draw().confirm().lock();
    const t = n.times;
    n.arrive("a", t.kickoff);
    n.act(
      { kind: "reserveHere", uid: n.s.reserves![0], date: monday },
      t.kickoff,
      "staff",
      "staff",
    );
    const late = t.arrival + 10 * minute + 1;
    n.act({ kind: "autoSettle", fixture: "Q1" }, late);
    expect(n.s.attendance[n.now.b]).toBe(true);
    n.act(
      { kind: "check", side: "b", present: false },
      late + minute,
      "staff",
      "staff",
    );
    expect(n.now).toMatchObject({ outcome: "Walkover", advance: "a" });
    n.act({ kind: "approve" }, late + 2 * minute);
    expect(n.now.id).toBe("Q2");
  });

  it("cancels an event with byes or empty places before any play", () => {
    const n = new Night(plan(12)).join(12).draw();
    n.confirm([n.s.seats[6]]).lock();
    n.act({ kind: "cancel", reason: "Burst pipe" }, n.c.lock + hour);
    expect(n.s.phase).toBe("Cancelled");
  });

  it("refunds a player with a bye when the event stops before play", () => {
    const n = new Night(plan(12)).join(12).draw().confirm();
    n.act(
      { kind: "prepay", seat: 0, reference: "EFT-BYE" },
      n.c.release + 2 * hour,
    );
    n.lock();
    n.act({ kind: "cancel", reason: "Burst pipe" }, n.c.lock + hour);
    expect(n.s.payments).toMatchObject([
      { reference: "EFT-BYE", state: "Refund due" },
    ]);
  });

  it("refuses names the code itself owns", () => {
    for (const name of ["toString", "valueof", "Constructor", "Bye"])
      expect(playerName.safeParse(name).success).toBe(false);
    expect(playerName.safeParse("Tostring Smith").success).toBe(true);
  });

  it("accepts the new actions only in their exact shape", () => {
    const ok = (a: unknown) => action.safeParse(a).success;
    expect(ok({ kind: "draw" })).toBe(true);
    expect(ok({ kind: "draw", smaller: false })).toBe(false);
    expect(ok({ kind: "autoLock", force: true })).toBe(false);
    expect(ok({ kind: "retime", startsAt: 1.5, reason: "abc" })).toBe(false);
    expect(ok({ kind: "retime", startsAt: 60000, reason: "" })).toBe(false);
    expect(ok({ kind: "reopen", reason: "abc" })).toBe(true);
  });
});

describe("an event stopped for good halfway", () => {
  // Q1 is decided, and Q2 stops with one frame played.
  const halfway = () => {
    const n = ready();
    n.play();
    const t = n.times.kickoff;
    n.arrive("a", t);
    n.arrive("b", t);
    n.act({ kind: "break" }, t, "staff", "staff");
    n.frame("a", t + minute);
    return { n, at: t + 2 * minute };
  };
  const stop = { kind: "cancel", reason: "The roof fell in" } as const;
  const states = (s: State) =>
    [0, 1, 2, 3].map(
      (seat) => s.payments!.find((p) => p.player === s.seats[seat])?.state,
    );

  it("refunds everyone still in, and keeps the fee of a player already out", () => {
    const { n, at } = halfway();
    const { fee } = n.s.format;
    expect(() => n.act(stop, at, "staff", "staff")).toThrow();
    n.act(stop, at);
    expect(n.s.phase).toBe("Cancelled");
    expect(n.s.clock).toBeUndefined();
    expect(states(n.s)).toEqual([
      "Refund due",
      "Kept by bar",
      "Refund due",
      "Refund due",
    ]);
    expect(n.s).toMatchObject({ pot: 0, bar: fee, paid: [] });

    // Each refund is paid back once, and nothing else can happen to the event.
    const { reference } = n.s.payments!.find((p) => p.state === "Refund due")!;
    n.act({ kind: "refund", reference }, at);
    expect(() => n.act({ kind: "refund", reference }, at)).toThrow();
    for (const a of [
      stop,
      { kind: "reopen", reason: "Try again" },
      { kind: "approve" },
      { kind: "finish" },
    ] as const)
      expect(() => n.act(a, at)).toThrow();
  });

  it("can move the fees of players already out to the prize fund, less the venue cut", () => {
    const n = ready({ ...plan(16), venueCut: 10 });
    n.play();
    const { fee } = n.s.format;
    const old = structuredClone(n.s);
    n.act({ ...stop, fees: "fund" }, n.times.kickoff);
    expect(states(n.s).slice(0, 2)).toEqual([
      "Refund due",
      "Moved to prize fund",
    ]);
    expect(n.s).toMatchObject({
      pot: 0,
      bar: fee * 0.1,
      fundFees: fee * 0.9,
      paid: [],
    });

    // The ledger check catches a wrong amount, and older terms still mean a refund.
    expect(() => verify({ ...n.s, fundFees: fee })).toThrow();
    n.s = old;
    n.s.entries.find((e) => e.player === n.s.seats[1])!.terms = "2026-12-16.2";
    n.act({ ...stop, fees: "fund" }, n.times.kickoff);
    expect(n.s.fundFees).toBeUndefined();
    expect(n.s.bar).toBe(0);
  });

  it("refunds a knocked-out player who entered under the older terms", () => {
    const { n, at } = halfway();
    n.s.entries.find((e) => e.player === n.s.seats[1])!.terms = "2026-12-16.2";
    n.act(stop, at);
    expect(new Set(states(n.s))).toEqual(new Set(["Refund due"]));
    expect(n.s).toMatchObject({ pot: 0, bar: 0 });
  });

  it("counts only the approved matches in the ratings", () => {
    const { n, at } = halfway();
    const { length } = n.s.frames;
    n.act(stop, at);
    expect(rateable(n.s)).toBe(true);
    expect(rebuild([n.s], true).report.rated).toBe(length - 1);
    const early = new Night().join(7);
    early.act(stop, early.c.close + 1);
    expect(rateable(early.s)).toBe(false);
  });

  it("cannot be stopped once the final is decided", () => {
    const n = ready();
    while (n.s.phase === "Playing") n.play();
    expect(() => n.act(stop, n.c.playEnd)).toThrow("already over");
  });
});

describe("credits when tournaments overlap", () => {
  it("rescues a credit no later tournament took, and never offers a spent one", () => {
    const credit = {
      week: "2027-01-04",
      player: "holder",
      seat: 3,
      name: "Holder",
      amount: 100,
    };
    const event = (id: string, more: Partial<State>) =>
      ({
        ...new Night().s,
        id,
        monday: id.slice(0, 10),
        phase: "Complete",
        ...more,
      }) as State;
    const older = event("2027-01-04-aaaaaa", { credits: [credit] });
    const newer = event("2027-01-11-bbbbbb", {});
    const next = new Night(undefined, [], [newer, older]).s;
    expect(next.credits).toEqual([credit]);
    expect(next.prior).toContain("holder");

    // It is gone once a payment used it, or while another running tournament holds it.
    const spent = event("2027-01-11-bbbbbb", {
      payments: [
        {
          player: "holder",
          seat: 1,
          reference: "CREDIT-2027-01-04-3",
          amount: 100,
          state: "Received",
          credit,
        },
      ],
    });
    expect(new Night(undefined, [], [spent, older]).s.credits).toBeUndefined();
    const live = event("2027-01-18-cccccc", {
      phase: "Playing",
      credits: [credit],
    });
    expect(
      new Night(undefined, [live], [newer, older]).s.credits,
    ).toBeUndefined();
  });
});
