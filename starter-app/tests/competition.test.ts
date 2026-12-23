// Checks the tournament rules: roles, money, draw timing, approvals and reserves.
import { expect, it } from "vitest";
import { apply, blank, project, verify } from "../scripts/competition";
import { type Action } from "../src/domain/desk";
import type { Role } from "../src/app/demo";
import { termsVersion } from "../src/domain/terms";

// Runs a whole tournament from start to finish, checking every step.
it("runs the entire rehearsal with independent cash, frame and approval checks", () => {
  // Start from an empty tournament.
  let s = blank();

  // Run one action as a role, then check the state still passes the independent checks.
  function act(a: Action, role: Role = "organiser") {
    s = apply(s, role, role, a);
    verify(s);
  }
  // Only the organiser can change roles.
  expect(() =>
    act({ kind: "role", target: "staff", role: "organiser" }, "staff"),
  ).toThrow();
  expect(() =>
    act({ kind: "role", target: "organiser", role: "staff" }),
  ).toThrow();
  // Start the tournament on a Monday.
  act({
    kind: "create",
    name: "Test Cup",
    monday: "2027-02-08",
    allowOverlap: false,
  });

  // A player joins with two slots and can play on Friday.
  act(
    {
      kind: "join",
      name: "Test entrant",
      slots: [0, 1],
      knockouts: true,
      terms: termsVersion,
    },
    "player",
  );
  // Fill the field and draw. Players must not see the fixtures yet.
  act({ kind: "fill" });
  act({ kind: "draw" });
  expect(project(s, "player", "player").fixtures).toEqual([]);

  // Publish the draw and confirm the samples. Locking before the player confirms must fail.
  act({ kind: "release" });
  act({ kind: "confirmSamples" });
  expect(() => act({ kind: "lock" })).toThrow();

  // The player confirms, then the lock goes through.
  act({ kind: "confirm" }, "player");
  act({ kind: "lock" });

  // Play all fifteen fixtures, one at a time.
  for (let i = 0; i < 15; i++) {
    const m = s.fixtures[i];
    expect(m.a + m.b).not.toContain("winner");
    for (const side of ["a", "b"] as const) {
      // Cash is taken for the first eight matches. Attendance is checked for twelve.
      if (i < 8) {
        act({ kind: "cash", side }, "staff");
        expect(() => act({ kind: "cash", side })).toThrow();
      }
      if (i < 12) act({ kind: "check", side, present: true }, "staff");
    }
    // Staff take a break, then enter the result for this frame.
    act({ kind: "break" }, "staff");

    // The frame record that staff repeat below.
    const frame = {
      kind: "frame",
      side: "a",
      margin: 3,
      reason: null,
    } as const;

    // A concession leaves the margin empty, so approval must wait.
    act({ kind: "frame", side: "a", margin: null, reason: "Concession" });
    expect(() => act({ kind: "approve" })).toThrow();

    // Staff repeat the frame entry the right number of times.
    for (let n = 1; n < (i < 8 ? 2 : i === 14 ? 4 : 3); n++)
      act(frame, "staff");
    expect(() => act(frame)).toThrow();
    expect(() => act({ kind: "approve" }, "player")).toThrow();

    // The first match checks that a private incident blocks approval.
    if (i === 0) {
      const hold = apply(s, "organiser", "organiser", {
        kind: "incident",
        reason: "Private evidence pending",
      });

      // Staff can see that approval is blocked, but not the incident details.
      const staffView = project(hold, "staff", "staff");
      expect(staffView.approvalBlocked).toBe(true);
      expect(staffView.issues).toEqual([]);
      expect(() =>
        apply(hold, "staff", "staff", { kind: "approve" }),
      ).toThrow();
      expect(() =>
        apply(hold, "staff", "staff", {
          kind: "resolve",
          id: hold.incidents![0].id,
          reason: "Score agreed",
        }),
      ).toThrow();
    }

    // Staff approve the frame.
    act({ kind: "approve" }, "staff");
  }

  // Check the money and the phase at the end.
  expect(s.pot).toBe(1600);
  expect(s.phase).toBe("Reconciliation");

  // Finish. The next week can then be created at once, with no rest week.
  act({ kind: "finish" });
  expect(s.phase).toBe("Complete");
  const next = apply(
    blank(),
    "organiser",
    "organiser",
    {
      kind: "create",
      name: "Next Cup",
      monday: "2027-02-15",
      allowOverlap: false,
    },
    undefined,
    undefined,
    [s],
  );
  expect(next.phase).toBe("Registration");
});

// Calendar helper used by the second test.
import { calendar } from "../src/domain/calendar";

// Checks the server time windows, reserves and the draw rules in order.
it("enforces server windows, prior overflow and reoffers only to the earliest compatible reserve", () => {
  const c = calendar("2027-02-08");
  // A finished tournament with one player waiting in reserve.
  const previous = {
    ...blank(),
    phase: "Complete" as const,
    reserves: ["prior"],
    entries: [
      {
        id: "prior",
        name: "Prior",
        player: "prior",
        sample: false,
        receivedAt: 1,
        knockouts: true as const,
        available: [0],
      },
    ],
  };
  const start = {
    kind: "create" as const,
    name: "Test Cup",
    monday: c.monday,
    allowOverlap: false,
  };
  // Creating the tournament, with the finished one as the latest in history.
  const create = (at: number) =>
    apply(blank(), "o", "organiser", start, at, undefined, [previous]);

  // Creating too late fails. Creating in the priority window works.
  expect(() => create(c.priorityOpen + 1)).toThrow();
  let s = create(c.priorityOpen);

  // Helper: a player joins with the given slots at the given time.
  const join = (id: string, slots: number[], at: number) =>
    apply(
      s,
      id,
      "player",
      { kind: "join", name: id, slots, knockouts: true, terms: termsVersion },
      at,
    );
  // Only earlier reserves may join in the priority window.
  expect(() => join("other", [0], c.priorityOpen)).toThrow();
  s = join("prior", [0], c.priorityOpen);

  // Fifteen more players join in the public window.
  for (let i = 1; i < 16; i++)
    s = join("player" + i, [Math.floor(i / 2)], c.publicOpen + i);

  // Three more players join. One is on the wrong slot and two are reserves.
  s = join("wrongslot", [1], c.publicOpen + 20);
  s = join("next", [0], c.publicOpen + 21);
  s = join("later", [0], c.publicOpen + 22);

  // Joining after close is refused.
  expect(() => join("late", [1], c.close + 1)).toThrow();

  // Helper: run one draw-stage action at the given time.
  const act = (kind: "draw" | "release" | "lock" | "reoffer", at: number) =>
    apply(s, "o", "organiser", { kind }, at);

  // The draw cannot run at close or at the swap deadline.
  expect(() => act("draw", c.close)).toThrow();
  expect(() => act("draw", c.swapDeadline)).toThrow("publication deadline");
  s = act("draw", c.close + 1);
  expect(() => act("draw", c.close + 2)).toThrow();

  // Only the organiser sees the draw checks.
  expect(project(s, "staff", "staff")).not.toHaveProperty("drawChecks");
  expect(project(s, "player", "prior")).not.toHaveProperty("drawChecks");
  expect(project(s, "organiser", "o").drawChecks).toMatchObject({
    seats: 16,
    priority: 1,
    admittedPriority: 1,
  });

  // A wrong stored cost must stop the release.
  const wrongCost = structuredClone(s);
  wrongCost.drawChecks!.currentCost += 1;
  expect(() =>
    apply(wrongCost, "o", "organiser", { kind: "release" }, c.release),
  ).toThrow("draw checks changed");

  // A changed stored pairing must stop the release.
  const tampered = structuredClone(s);
  tampered.fixtures[0].a = "Unapproved change";
  expect(() =>
    apply(tampered, "o", "organiser", { kind: "release" }, c.release),
  ).toThrow("stored pairings");

  // A seat with a duplicate player must stop the release.
  const duplicate = structuredClone(s);
  duplicate.seats[1] = duplicate.seats[0];
  expect(() =>
    apply(duplicate, "o", "organiser", { kind: "release" }, c.release),
  ).toThrow("draw changed");

  // The release is only allowed inside its window.
  expect(() => act("release", c.release - 1)).toThrow();
  s = act("release", c.release);
  expect(() => act("release", c.release + 1)).toThrow();

  // Helper: a player confirms their seat.
  const end = c.release + 86400000;
  const confirm = (uid: string, at: number) =>
    apply(s, uid, "player", { kind: "confirm" }, at);

  // Everyone except the reserve confirms. The reserve is then too late.
  for (const uid of s.seats) if (uid !== "prior") s = confirm(uid, end);
  expect(() => confirm("prior", end + 1)).toThrow();
  expect(() => act("reoffer", end)).toThrow();

  // The unconfirmed reserve expires, and the next player is offered the seat.
  s = act("reoffer", end + 1);
  expect(project(s, "player", "prior").expired).toBe(true);
  expect(project(s, "player", "next").seat).toBe("Q1");
  expect(project(s, "player", "next").confirmBy).toBe(end + 1 + 86400000);
  expect(project(s, "staff", "staff")).not.toHaveProperty("reserves");
  expect(project(s, "player", "next")).not.toHaveProperty("prior");

  // Reoffer cannot happen at the swap deadline.
  expect(() => act("reoffer", c.swapDeadline)).toThrow();

  // The offered player confirms. The lock is refused before its time.
  s = confirm("next", end + 2);
  expect(() => act("lock", c.lock - 1)).toThrow();
  s = act("lock", c.lock);
  expect(s.phase).toBe("Playing");
  expect(s.waiting).toBe(2);
  verify(s);
});
