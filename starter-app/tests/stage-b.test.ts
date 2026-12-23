// Checks day-before answers, reserve order, money, automatic results and private notice content.
import { describe, expect, it } from "vitest";
import { blank, project, type State } from "../src/domain/competition";
import { decide, night } from "./helpers/matchNight";
import {
  answerWindow,
  askedPlayers,
  fixtureDate,
} from "../src/domain/dayCheck";
import {
  arrivalWindow,
  autoSettleGrace,
  calendar,
} from "../src/domain/calendar";
import { defaultFormat, ids, layout, slots } from "../src/domain/format";
import { notices } from "../src/domain/notices";
import { confirmedNoShows } from "../src/domain/noShowWarnings";
import { deadlineWork } from "../src/processor/deadlines";
import { knockoutAgreement, knockoutCheckIns } from "../src/domain/week";
import { termsVersion } from "../src/domain/terms";

const monday = "2027-02-08";

const cutoff = (s: State) =>
  arrivalWindow(calendar(s.monday, s.format), s.current, s.fixtures[s.current])
    .cutoff;
const settle = (s: State) =>
  decide(
    s,
    { kind: "autoSettle", fixture: s.fixtures[s.current].id },
    cutoff(s) + autoSettleGrace + 1,
    "processor",
    "organiser",
    true,
  );
const day = (s: State, date = monday) =>
  decide(
    s,
    { kind: "dayCheck", date },
    answerWindow(s, date).deadline + 1,
    "processor",
    "organiser",
    true,
  );
const answer = (
  s: State,
  uid: string,
  kind: "attend" | "cantMakeIt" | "standby" | "skipStandby",
  date = monday,
) => decide(s, { kind, date }, answerWindow(s, date).open, uid, "player");
const yes = (s: State) =>
  askedPlayers(s, monday).reduce((s, uid) => answer(s, uid, "attend"), s);
const present = (s: State, side: "a" | "b") => {
  const seat = s.fixtures[s.current].seats[side === "a" ? 0 : 1];
  s = decide(s, { kind: "prepay", seat, reference: "ADV-" + seat });
  return decide(
    s,
    { kind: "check", side, present: true },
    cutoff(s) - 1,
    "staff",
    "staff",
  );
};

describe("day-before answers", () => {
  it("only asks players who can reach the knockout matches on a split date", () => {
    const s = night();
    s.format = defaultFormat(monday);
    const qf = s.format.rounds[1];
    qf.days = ["2027-02-12", "2027-02-13"];
    qf.settings = qf.days.map((date) => ({
      date,
      start: "17:30",
      finish: "20:10",
      minutes: 40,
      tables: 1,
      matches: 2,
    }));
    qf.settings[1].start = "18:00";
    expect(knockoutCheckIns(s.format).map((c) => c.start)).toEqual([
      "17:30",
      "18:00",
    ]);
    expect(knockoutAgreement(s.format)).toContain(
      "Fri 12 Feb by 17:30 or Sat 13 Feb by 18:00",
    );
    s.format.rounds[2].date = "2027-02-14";
    s.format.rounds[3].date = "2027-02-14";
    s.seats = Array.from({ length: 16 }, (_, i) => "p" + i);
    s.fixtures = ids(s.format).map((id, i) => ({
      ...s.fixtures[0],
      id,
      slot: i < 8 ? i : undefined,
      seats: i < 8 ? [2 * i, 2 * i + 1] : [-1, -1],
    }));
    const friday = askedPlayers(s, qf.days[0]);
    const saturday = askedPlayers(s, qf.days[1]);
    expect(friday).toHaveLength(8);
    expect(friday).toEqual(["p0", "p1", "p6", "p7", "p8", "p9", "p14", "p15"]);
    expect(saturday).toHaveLength(8);
    expect(new Set([...friday, ...saturday])).toEqual(new Set(s.seats));
    expect(askedPlayers(s, "2027-02-14")).toEqual(s.seats);
  });
  it("opens at noon, includes the deadline and refuses early or late server receipts", () => {
    const s = night();
    const { open, deadline } = answerWindow(s, monday);
    const uid = s.seats[0];
    expect(() =>
      decide(s, { kind: "attend", date: monday }, open - 1, uid, "player"),
    ).toThrow();
    expect(
      decide(s, { kind: "attend", date: monday }, deadline, uid, "player")
        .answers?.[monday]?.[uid],
    ).toBe("yes");
    expect(() =>
      decide(s, { kind: "attend", date: monday }, deadline + 1, uid, "player"),
    ).toThrow();
    expect(() =>
      decide(s, { kind: "attend", date: monday }, open, "owner", "organiser"),
    ).toThrow();
  });

  it("allows changing a player or reserve answer until the deadline", () => {
    let s = night(100);
    const uid = s.seats[0],
      reserve = s.reserves![0];
    s = decide(s, { kind: "prepay", seat: 0, reference: "ADV-YES" });
    s = answer(s, uid, "cantMakeIt");
    expect(s.payments![0].state).toBe("Refund requested");
    s = answer(s, uid, "attend");
    expect(s.payments![0].state).toBe("Received");
    s = answer(answer(s, reserve, "standby"), reserve, "skipStandby");
    expect(s.answers?.[monday]?.[reserve]).toBe("skip");
    expect(() => answer(s, uid, "standby")).toThrow();
    expect(() => answer(s, reserve, "attend")).toThrow();
  });

  it.each(["unanswered", "no"])(
    "gives an %s place to the first compatible standby reserve",
    (kind) => {
      let s = yes(night());
      const uid = s.seats[0],
        reserve = s.reserves![0];
      if (kind === "no") s = answer(s, uid, "cantMakeIt");
      else delete s.answers![monday][uid];
      s = answer(s, reserve, "standby");
      const after = day(s);
      expect(after.seats[0]).toBe(reserve);
      expect(after.callups?.[0]).toMatchObject({
        uid: reserve,
        from: uid,
        venue: false,
      });
      expect(day(after)).toEqual(after);
    },
  );

  it("leaves an empty place when no standby reserve fits", () => {
    let s = yes(night());
    delete s.answers![monday][s.seats[0]];
    const reserve = s.reserves![0];
    s.entries.find((e) => e.player === reserve)!.available = [2];
    s = answer(s, reserve, "standby", slots(s.format)[2].date);
    s = day(s);
    expect(s.fixtures[0].a).toBe("Vacant");
    expect(s.fixtures[0].empty).toEqual(["a"]);
  });

  it("moves the no-notice net to the bar once, while timely no retains a refund request", () => {
    let s = yes(night(150, 10));
    s = decide(s, { kind: "prepay", seat: 0, reference: "ADV-BAR" });
    delete s.answers![monday][s.seats[0]];
    s = day(s);
    expect([s.pot, s.bar]).toEqual([0, 150]);
    expect(day(s).bar).toBe(150);
    let cancelled = yes(night(150, 10));
    cancelled = decide(cancelled, {
      kind: "prepay",
      seat: 0,
      reference: "ADV-REFUND",
    });
    cancelled = day(answer(cancelled, cancelled.seats[0], "cantMakeIt"));
    expect(cancelled.payments![0].state).toBe("Refund requested");
    expect([cancelled.pot, cancelled.bar]).toEqual([135, 15]);
  });

  it("honours timely notice even if staff enter the advance receipt afterwards", () => {
    let s = yes(night(150, 10));
    const uid = s.seats[0];
    const reference = "ADV-LATE-RECORD";
    s = answer(s, uid, "cantMakeIt");
    s = decide(
      s,
      { kind: "prepay", seat: 0, reference },
      answerWindow(s, monday).open + 1,
    );
    const released = day(s);
    expect(released.payments![0].state).toBe("Refund requested");
    expect([released.pot, released.bar]).toEqual([135, 15]);
    const approved = decide(released, { kind: "approveRefund", reference });
    expect([approved.pot, approved.bar]).toEqual([0, 0]);
    expect(approved.payments![0].state).toBe("Refund due");
    const refused = decide(released, { kind: "declineRefund", reference });
    expect([refused.pot, refused.bar]).toEqual([0, 150]);
  });

  it("keeps knockout players who say no or leave their check unanswered", () => {
    let s = night();
    s = settle(present(s, "a"));
    s = settle(present(s, "a"));
    const date = fixtureDate(s, s.current)!;
    const before = structuredClone(s.fixtures.at(-1));
    const uid = s.seats[s.fixtures.at(-1)!.seats[0]];
    s = day(answer(s, uid, "cantMakeIt", date), date);
    expect(s.fixtures.at(-1)).toEqual(before);
    expect(s.answers?.[date]?.[uid]).toBe("no");
  });
});

describe("arrival cutoffs", () => {
  it("waits ten minutes for staff to finish check-in before automatically settling", () => {
    const s = night();
    const end = cutoff(s) + autoSettleGrace;
    expect(() =>
      decide(
        s,
        { kind: "autoSettle", fixture: "Q1" },
        end,
        "processor",
        "organiser",
        true,
      ),
    ).toThrow();
    expect(() =>
      decide(
        s,
        { kind: "check", side: "a", present: true },
        end + 1,
        "staff",
        "staff",
      ),
    ).toThrow();
    const here = decide(
      s,
      { kind: "check", side: "a", present: true },
      end,
      "staff",
      "staff",
    );
    expect(settle(here).fixtures[0].outcome).toBe("Walkover");
    expect(
      deadlineWork(s).find((j) => j.action.kind === "autoSettle")?.at,
    ).toBe(end + 1);
  });

  it("lets an organiser approve a walkover before the automatic grace ends", () => {
    let s = present(night(100), "a");
    s = decide(
      s,
      { kind: "check", side: "b", present: false },
      cutoff(s) + 1,
      "staff",
      "staff",
    );
    s = decide(s, { kind: "approve" }, cutoff(s) + 2);
    expect(s.fixtures[0]).toMatchObject({
      status: "Approved",
      outcome: "Walkover",
    });
    expect(s.cutoffs).toBeUndefined();
  });

  it("uses an existing credit when a venue reserve takes a place", () => {
    let s = night(100);
    const uid = s.reserves![0];
    s.credits = [
      {
        week: "2027-02-01",
        seat: 0,
        player: uid,
        name: s.entries.find((e) => e.player === uid)!.name,
        amount: 100,
      },
    ];
    s = decide(
      s,
      { kind: "reserveHere", uid, date: monday },
      cutoff(s) - 1,
      "staff",
      "staff",
    );
    s = settle(s);
    expect(s.fixtures[0].outcome).toBe("Walkover");
    expect(s.payments?.[0].credit?.player).toBe(uid);
    expect(s.credits).toEqual([]);
    expect(s.pot).toBe(100);
  });

  it("clears a provisional walkover when a venue reserve makes the match playable", () => {
    let s = present(night(100), "a");
    s = decide(
      s,
      { kind: "reserveHere", uid: s.reserves![0], date: monday },
      cutoff(s) - 1,
      "staff",
      "staff",
    );
    s = decide(
      s,
      { kind: "check", side: "b", present: false },
      cutoff(s) + 1,
      "staff",
      "staff",
    );
    expect(s.fixtures[0].outcome).toBe("Walkover");
    const before = s;
    s = settle(s);
    expect(s.fixtures[0].status).toBe("Scheduled");
    expect(s.fixtures[0].outcome).toBeUndefined();
    expect(
      confirmedNoShows(before, s, { kind: "autoSettle", fixture: "Q1" }),
    ).toHaveLength(1);
    s = decide(
      s,
      { kind: "cash", side: "b" },
      cutoff(s) + autoSettleGrace + 2,
      "staff",
      "staff",
    );
    expect(s.pot).toBe(200);
  });

  it("still allows organiser approval before the worker and locks a draw with freed places", () => {
    let s = yes(night(100));
    s = day(answer(s, s.seats[0], "cantMakeIt"));
    s = present(s, "b");
    s = decide(
      s,
      { kind: "bye", reason: "Verified the remaining player" },
      cutoff(s) - 1,
    );
    expect(s.fixtures[0]).toMatchObject({
      status: "Approved",
      outcome: "Walkover",
      advance: "b",
    });
    let waiting = night();
    waiting.phase = "Confirmation";
    waiting = day(waiting);
    expect(waiting.confirmed).toBe(0);
    expect(
      decide(
        waiting,
        { kind: "lock" },
        answerWindow(waiting, monday).deadline + 1,
      ).phase,
    ).toBe("Playing");
  });

  it("lets free entrants check in without recording a cash payment", () => {
    let s = night();
    s = decide(
      s,
      { kind: "check", side: "a", present: true },
      cutoff(s) - 1,
      "staff",
      "staff",
    );
    s = settle(s);
    expect(s.fixtures[0].outcome).toBe("Walkover");
    expect(s.payments).toBeUndefined();
  });

  it("approves a walkover and warns only about the real absent player", () => {
    const before = present(night(100, 10), "a");
    const after = settle(before);
    expect(after.fixtures[0]).toMatchObject({
      status: "Approved",
      outcome: "Walkover",
      advance: "a",
    });
    expect(
      confirmedNoShows(before, after, { kind: "autoSettle", fixture: "Q1" }),
    ).toHaveLength(1);
    expect(
      decide(
        after,
        { kind: "autoSettle", fixture: "Q1" },
        cutoff(before) + 1,
        "processor",
        "organiser",
        true,
      ),
    ).toEqual(after);
  });

  it("approves a double vacancy and carries both vacant feeders through a vacant final", () => {
    let s = settle(night());
    expect(s.fixtures[0].outcome).toBe("Vacancy");
    s = settle(s);
    expect(s.fixtures.at(-1)?.empty).toEqual(["a", "b"]);
    const before = s;
    s = settle(s);
    expect(s.phase).toBe("Reconciliation");
    expect(s.fixtures.at(-1)).toMatchObject({
      status: "Approved",
      outcome: "Vacancy",
    });
    expect(
      confirmedNoShows(before, s, { kind: "autoSettle", fixture: "Final" }),
    ).toEqual([]);
  });

  it("seats the first venue reserve in reserve order, even if a different slot that day was ticked", () => {
    let s = present(night(), "a");
    const [first, second] = s.reserves!;
    s.entries.find((e) => e.player === first)!.available = [1];
    for (const uid of [second, first])
      s = decide(
        s,
        { kind: "reserveHere", uid, date: monday },
        cutoff(s) - 1,
        "staff",
        "staff",
      );
    s = settle(s);
    expect(s.seats[1]).toBe(first);
    expect(s.attendance[s.fixtures[0].b]).toBe(true);
    expect(s.fixtures[0].status).toBe("Scheduled");
    expect(s.cutoffs).toContain("Q1");
  });

  it("records venue reserve money explicitly before granting a walkover", () => {
    let s = night(100);
    const uid = s.reserves![0];
    s = decide(
      s,
      { kind: "reserveHere", uid, date: monday },
      cutoff(s) - 1,
      "staff",
      "staff",
    );
    s = settle(s);
    expect(s.fixtures[0].status).toBe("Scheduled");
    expect(s.cutoffs).toBeUndefined();
    s = decide(
      s,
      { kind: "cash", side: "a" },
      cutoff(s) + autoSettleGrace + 2,
      "staff",
      "staff",
    );
    s = settle(s);
    expect(s.fixtures[0].outcome).toBe("Walkover");
    expect(s.pot).toBe(100);
  });

  it("approves a later-round bye without warning the empty feeder", () => {
    // Eight players provide a semi-final before the final.
    let s = night();
    const f = { ...s.format, places: 8, bracket: 8, rounds: layout(monday, 8) };
    s = decide(blank(), {
      kind: "create",
      name: "Bye Cup",
      monday,
      allowOverlap: false,
      format: f,
    });
    for (let i = 0; i < 8; i++)
      s = decide(
        s,
        {
          kind: "join",
          name: "Entrant " + String.fromCharCode(65 + i),
          slots: slots(f).map((_, i) => i),
          knockouts: true,
          terms: termsVersion,
        },
        undefined,
        "e" + i,
        "player",
      );
    s = decide(decide(s, { kind: "draw" }), { kind: "release" });
    for (const uid of s.seats)
      s = decide(s, { kind: "confirm" }, undefined, uid, "player");
    s = decide(s, { kind: "lock" });
    s = settle(s);
    s = settle(present(s, "a"));
    s = settle(s);
    s = settle(s);
    s = settle(s);
    s = decide(
      s,
      { kind: "check", side: "a", present: true },
      cutoff(s) - 1,
      "staff",
      "staff",
    );
    const before = s;
    s = settle(s);
    expect(s.fixtures[5]).toMatchObject({
      outcome: "Bye",
      advance: "a",
      status: "Approved",
    });
    expect(
      confirmedNoShows(before, s, { kind: "autoSettle", fixture: "SF2" }),
    ).toEqual([]);
    expect(s.fixtures[4].outcome).toBe("Vacancy");
  });

  it("refuses early, untrusted and player reserve operations", () => {
    const s = night();
    expect(() =>
      decide(
        s,
        { kind: "autoSettle", fixture: "Q1" },
        cutoff(s),
        "processor",
        "organiser",
        true,
      ),
    ).toThrow();
    expect(() =>
      decide(s, { kind: "autoSettle", fixture: "Q1" }, cutoff(s) + 1),
    ).toThrow();
    expect(() =>
      decide(
        s,
        { kind: "dayCheck", date: monday },
        answerWindow(s, monday).deadline + 1,
      ),
    ).toThrow();
    expect(() =>
      decide(
        s,
        { kind: "reserveHere", uid: s.reserves![0], date: monday },
        cutoff(s) - 1,
        "p0",
        "player",
      ),
    ).toThrow();
  });
});

describe("notices and projections", () => {
  it("asks the right players and reserves exactly from noon the day before", () => {
    const s = night();
    const { open } = answerWindow(s, monday);
    expect(notices(s, open - 1)).toEqual([]);
    const due = notices(s, open);
    expect(due.filter((n) => n.purpose === "check").map((n) => n.uid)).toEqual(
      askedPlayers(s, monday),
    );
    expect(due.filter((n) => n.purpose === "standby")).toHaveLength(2);
    expect(due[0]).toMatchObject({
      tournament: s.id,
      date: monday,
      title: "Will you be there?",
      link: "/app/player/entry?t=" + s.id,
    });
    expect(
      notices(answer(s, s.seats[0], "attend"), open).some(
        (n) => n.uid === s.seats[0],
      ),
    ).toBe(false);
  });

  it("sends only the current prompt for scheduled slots, excluding declined and expired offers", () => {
    const s = night();
    const { open, deadline } = answerWindow(s, monday);
    const reminder = deadline - 2 * 60 * 60 * 1000;
    const [available, wrongTime] = s.reserves!;
    s.entries.find((e) => e.player === wrongTime)!.available = [
      s.fixtures[1].slot!,
    ];
    s.fixtures[1].slot = 2; // That time on Monday is now unused.
    expect(project(s, "player", wrongTime).dayChecks).toEqual([]);
    expect(
      project(s, "player", available).dayChecks?.map((c) => c.date),
    ).toEqual([monday, "2027-02-09"]);
    const [first, second] = askedPlayers(s, monday);
    expect(notices(s, reminder - 1).map((n) => n.uid)).toEqual([
      first,
      second,
      available,
    ]);
    expect(notices(s, reminder).map((n) => [n.uid, n.purpose])).toEqual([
      [first, "checkReminder"],
      [second, "checkReminder"],
      [available, "standbyReminder"],
    ]);
    expect(notices(s, open)[0].body).toContain(s.fixtures[0].time);
    expect(notices(s, reminder)[0].body).toContain("20:00 SAST");
    expect(notices(s, deadline + 1)).toEqual([]);
    expect(notices(s, answerWindow(s, "2027-02-10").open)).toEqual([]);
    s.phase = "Confirmation";
    s.acknowledgements = [];
    s.declines = [first];
    s.deadlines = s.seats.map(() => reminder - 1);
    expect(notices(s, open).map((n) => n.uid)).toEqual([second, available]);
    expect(notices(s, reminder).map((n) => n.uid)).toEqual([available]);
    // A cancelled event sends no prompts, only one message each to say so.
    s.phase = "Cancelled";
    const cancelled = notices(s, reminder);
    expect(new Set(cancelled.map((n) => n.purpose))).toEqual(
      new Set(["cancelled"]),
    );
    expect(cancelled.map((n) => n.uid).sort()).toEqual(
      s.entries.map((e) => e.player).sort(),
    );
  });

  it("announces call-ups, freed places and refund decisions with stable purposes", () => {
    let s = yes(night(100));
    const uid = s.seats[0],
      reserve = s.reserves![0];
    s = decide(s, { kind: "prepay", seat: 0, reference: "ADV-NOTICE" });
    s = day(answer(answer(s, uid, "cantMakeIt"), reserve, "standby"));
    s = decide(s, { kind: "approveRefund", reference: "ADV-NOTICE" });
    const due = notices(s, answerWindow(s, monday).deadline + 1);
    expect(due.map((n) => n.purpose)).toEqual(
      expect.arrayContaining(["reserveSeated", "placeFreed", "refundApproved"]),
    );
    const player = project(s, "player", reserve);
    expect(player.dayChecks?.find((c) => c.date === monday)?.answer).toBe(
      "standby",
    );
    expect(player.venueReserves).toBeUndefined();
    expect(project(s, "staff", "staff").venueReserves).toHaveLength(4);
  });

  it("schedules passed deadlines and only the current fixture cutoff", () => {
    const s = night();
    expect(
      deadlineWork(s).filter((j) => j.action.kind === "autoSettle"),
    ).toHaveLength(1);
    expect(deadlineWork(s)[0].action).toEqual({
      kind: "dayCheck",
      date: monday,
    });
  });
});
