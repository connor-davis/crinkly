// Checks the standalone queue worker: its rules, its timing, its reserves and its restarts.
import {
  membersPath,
  memberPath,
  warningsPath,
  handbookPath,
  communityPath,
  tournamentPath,
  boardPath,
  eventPath,
  clubAuditPath,
} from "../src/app/paths";
import { tournamentId } from "../src/domain/tournaments";
import { fork } from "node:child_process";
import { on, once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assertFails,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDocFromServer,
  Timestamp,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { type Action, clubActions } from "../src/domain/desk";
import { autoSettleGrace, calendar } from "../src/domain/calendar";
import { defaultFormat } from "../src/domain/format";
import { workerRules, productionProcessorRules } from "../scripts/worker-rules";
import { submit } from "../src/processor/requests";
import { termsVersion } from "../src/domain/terms";

it("ships the tested worker rules for the production audience only", () => {
  // Read the real rules, then build the production version of them.
  const source = readFileSync("firestore.rules", "utf8");
  const release = productionProcessorRules(source);
  expect(release).toBe(
    workerRules(source).replace(
      "['demo-crinkly-timetable','demo-crinkly-test']",
      "['crinkly-pool-competition']",
    ),
  );

  // The owner trial must never reach the production rules.
  expect(release).not.toMatch(/trials\/owner/);
  expect(release).toContain(
    "request.auth.token.aud in ['crinkly-pool-competition']",
  );
  expect(release).toContain("get('crinklyProcessor',false) == true");
});

// Starts the queue worker as a child process and reads its status messages.
function launchWorker() {
  const child = fork("scripts/queue-worker.ts", [], {
    execArgv: ["--import", "tsx", "--max-old-space-size=128"],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const messages = on(child, "message", { close: ["exit"] });
  const exit = once(child, "exit");
  return {
    async next(status = "checked") {
      const result = await messages.next();
      if (result.done) throw Error("Worker exited before verification");
      const [note] = result.value;
      expect(note.status).toBe(status);
      return note.peakKiB as number;
    },
    async stop() {
      if (child.connected) child.disconnect();
      return (await exit)[0];
    },
  };
}

it("runs a standalone worker through stored deadlines, reserve replacement, lock and restart", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  // The organiser account that runs the tournament.
  const owner = "owner";
  const db = env
    .authenticatedContext(owner, {
      email: "owner@example.test",
      email_verified: true,
      firebase: { sign_in_provider: "google.com", identities: {} },
    })
    .firestore() as unknown as Firestore;

  // Key dates for the week.
  // A Tuesday start with hand-picked registration windows, exercised through the actual worker.
  const startDate = "2027-02-09";
  const c = calendar(startDate, {
    ...defaultFormat(startDate),
    registration: {
      priorityOpen: "2027-01-20",
      priorityClose: "2027-01-22",
      publicOpen: "2027-01-24",
      close: "2027-02-05",
    },
  });

  // Seventeen fake players, A to Q.
  const players = Array.from("ABCDEFGHIJKLMNOPQ");
  const role = (uid: string) => (uid === owner ? "organiser" : "player");

  // The revision, the running worker and the highest memory use seen.
  let revision = 0;
  let clubRevision = 0;
  let tid = "";
  let base = "";
  let agent: ReturnType<typeof launchWorker> | undefined;
  let peakKiB = 0;
  try {
    await env.clearFirestore();

    // Seed the processor switch and the members, with rules off.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const seed = ctx.firestore();
      const batch = seed.batch();
      batch.set(seed.doc("internal/processor"), {
        uid: "queue-worker",
        enabled: true,
      });
      for (const uid of [owner, "assistant", ...players])
        batch.set(seed.doc(memberPath(uid)), {
          role: role(uid),
          email: uid + "@example.test",
        });
      await batch.commit();
    });

    // The worker's own account. It is not a member of the event.
    const machine = env
      .authenticatedContext("queue-worker", {
        crinklyProcessor: true,
        email_verified: false,
        firebase: { sign_in_provider: "custom", identities: {} },
      })
      .firestore();
    expect(
      (await getDocFromServer(doc(db, memberPath("queue-worker")))).exists(),
    ).toBe(false);

    // The worker cannot read members, settings or handbooks, or switch itself off.
    await assertFails(machine.collection(membersPath).get());
    await assertFails(machine.doc(communityPath).get());
    await assertFails(machine.doc(handbookPath("organiser")).get());
    await assertFails(
      machine.doc("internal/processor").update({ enabled: false }),
    );

    // The worker can read the switch, which is on.
    expect((await machine.doc("internal/processor").get()).get("enabled")).toBe(
      true,
    );

    // Helper: write a request as a user, let the worker handle it, then check the answer.
    async function send(
      uid: string,
      action: Action,
      time: number,
      refused?: RegExp,
    ) {
      const id = randomUUID();
      const path = "requests/" + uid;
      const club = (clubActions as readonly string[]).includes(action.kind);
      const created = action.kind === "create";

      // Only the isolated fixture supplies a synthetic historical timestamp.
      // Run the real organiser transaction and receipt checks with normal rules.
      const at = Timestamp.fromMillis(time);
      await env.withSecurityRulesDisabled(async (ctx) => {
        await ctx
          .firestore()
          .doc(path)
          .set({
            uid,
            role: role(uid),
            id,
            week: club ? "" : c.monday,
            ...(club ? {} : { tournament: tid }),
            revision: club ? 0 : revision,
            action,
            at,
            pendingAt: at,
          });
      });

      // Start the worker if it is not running, then wait for its report.
      agent ??= launchWorker();
      peakKiB = Math.max(peakKiB, await agent.next());
      const result = await getDocFromServer(doc(db, path));
      const receipt = await getDocFromServer(doc(db, "operations/" + id));

      // The request is cleared once it has been handled.
      expect(result.get("pendingAt")).toBeUndefined();
      if (refused) {
        expect(result.get("error")).toMatch(refused);
        expect(receipt.exists()).toBe(false);
      } else {
        expect(result.get("error"), uid + " " + action.kind).toBeUndefined();
        expect(result.get("result")).toBe(
          created ? 1 : club ? ++clubRevision : ++revision,
        );
        if (created) {
          revision = 1;
          tid = tournamentId(c.monday, id);
          base = eventPath(tid);
        }
        expect(receipt.get("submitted").toMillis()).toBe(time);
        expect(receipt.get("operator")).toBe("queue-worker");
        expect(receipt.get("uid")).toBe(uid);
      }
    }

    // Helper: a player joins with every slot open.
    const join = (uid: string, at: number, err?: RegExp) =>
      send(
        uid,
        {
          kind: "join",
          name: "Player " + uid,
          slots: [0, 1, 2, 3, 4, 5, 6, 7],
          knockouts: true,
          terms: termsVersion,
        },
        at,
        err,
      );

    // Start the week just before the priority window opens.
    await send(
      owner,
      {
        kind: "create",
        name: "Timed Cup",
        monday: c.monday,
        format: c.format,
        allowOverlap: false,
      },
      c.priorityOpen - 2,
    );
    const published = (
      await getDocFromServer(doc(db, "registrationWindows/" + tid))
    ).data()!;
    for (const key of [
      "priorityOpen",
      "priorityClose",
      "publicOpen",
      "close",
    ] as const)
      expect(published[key].toMillis()).toBe(c[key]);

    // In production even the organiser's own login cannot read a tournament's private state.
    await assertFails(getDocFromServer(doc(db, tournamentPath(tid))));
    await assertFails(getDocFromServer(doc(db, "history/" + tid)));
    expect((await machine.doc(tournamentPath(tid)).get()).get("name")).toBe(
      "Timed Cup",
    );

    // The organiser gives the assistant staff access, through the normal submit.
    const grantId = randomUUID();
    const assigned = await submit(db, owner, {
      id: grantId,
      week: "",
      revision: 0,
      action: { kind: "role", target: "assistant", role: "staff" },
    });
    expect(assigned).toEqual({ revision: ++clubRevision });
    peakKiB = Math.max(peakKiB, await agent!.next());
    expect(
      (await getDocFromServer(doc(db, memberPath("assistant")))).get("role"),
    ).toBe("staff");

    // The audit record names the organiser who made the change.
    const audit = await getDocFromServer(doc(db, clubAuditPath(grantId)));
    expect(audit.get("role")).toBe("organiser");
    expect(audit.get("actor")).toBe("owner@example.test");

    // Helper: the assistant, as a staff member, for approvals later on.
    const duty = env
      .authenticatedContext("assistant", {
        email: "assistant@example.test",
        email_verified: true,
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore;

    // This fictional player carried priority from the preceding competition.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx
        .firestore()
        .doc(tournamentPath(tid))
        .update({ prior: ["A"] });
    });

    // Player A is refused before the priority window, then accepted inside it.
    await join("A", c.priorityOpen - 1, /closed/);
    await join("A", c.priorityClose);

    // Player B is refused before the public window opens.
    await join("B", c.publicOpen - 1, /closed/);

    // Everyone else joins in the public window. Q joins at close.
    for (const [i, uid] of players.slice(1).entries())
      await join(uid, uid === "Q" ? c.close : c.publicOpen + i);

    // The draw is refused on the wrong day, then runs after close.
    await send(owner, { kind: "draw" }, c.close, /registration closes/);

    // Q is too late to join after close.
    await join("Q", c.close + 1, /closed/);
    await send(owner, { kind: "draw" }, c.close + 1);

    // The release is refused before its time.
    await send(owner, { kind: "release" }, c.release - 1, /Release the draw/);
    // No organiser browser is subscribed. Restart after the refusal, with
    // the next request already pending when the new process starts.
    expect(await agent!.stop()).toBe(0);
    agent = undefined;

    // The release goes through after the worker restarts.
    await send(owner, { kind: "release" }, c.release);

    // Fifteen players confirm before the expiry. P confirms too late.
    const expiry = c.release + 86400000;
    for (const uid of players.slice(0, 15))
      await send(uid, { kind: "confirm" }, expiry);
    await send("P", { kind: "confirm" }, expiry + 1, /expired/);

    // Reoffer the seat to the next player in line.
    await send(owner, { kind: "reoffer" }, c.swapDeadline - 23 * 3600000);

    // Helper: read the season document from the server.
    // Rules are off for this read, because only the worker may read a tournament.
    const season = async () => {
      let snap: { get: (field: string) => any; data: () => any } | undefined;
      await env.withSecurityRulesDisabled(async (ctx) => {
        snap = await ctx.firestore().doc(tournamentPath(tid)).get();
      });
      return snap!;
    };

    // P has lapsed, and Q now holds the seat with a deadline.
    const updated = await season();
    expect(updated.get("lapsed")).toEqual(["P"]);
    const slot = updated.get("seats").indexOf("Q");
    expect(updated.get("deadlines")[slot]).toBe(c.swapDeadline);
    await send("Q", { kind: "confirm" }, c.swapDeadline);

    // Locking is refused before the lock time, then works.
    await send(owner, { kind: "lock" }, c.lock - 1, /Final lock/);
    await send(owner, { kind: "lock" }, c.lock);
    expect((await season()).get("phase")).toBe("Playing");

    // A real client submits a cash receipt while no worker is connected.
    // Reconnect only the worker and recover the exact command once.
    expect(await agent!.stop()).toBe(0);
    agent = undefined;
    const advance = {
      id: randomUUID(),
      week: c.monday,
      tournament: tid,
      revision,
      action: { kind: "prepay", seat: 0, reference: "CUP-01" },
    };

    // The request is saved as pending, so nothing is paid yet.
    expect(await submit(db, owner, advance)).toEqual({ pending: true });
    expect((await season()).get("pot")).toBe(0);

    // Helper: switch the processor on or off, with rules off.
    const enable = async (enabled: boolean) =>
      env.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().doc("internal/processor").update({ enabled });
      });

    // With the processor off, the worker reports paused and exits with code 2.
    await enable(false);
    await assertFails(machine.doc(tournamentPath("2027-02-08-000000")).get());
    agent = launchWorker();
    await agent.next("paused");
    expect(await agent.stop()).toBe(2);
    expect((await season()).get("pot")).toBe(0);
    expect(
      (await getDocFromServer(doc(db, "requests/" + owner))).get("pendingAt"),
    ).toBeTruthy();

    // Switch the processor back on. The pending request must now be paid.
    await enable(true);
    agent = launchWorker();
    peakKiB = Math.max(peakKiB, await agent.next());
    expect(await submit(db, owner, advance)).toEqual({ revision: ++revision });

    // The payment is recorded once, with the right pot.
    const paid = await season();
    expect(paid.get("pot")).toBe(100);
    expect(paid.get("payments")).toHaveLength(1);

    // The operation record names the worker and the organiser.
    const op = await getDocFromServer(doc(db, "operations/" + advance.id));
    expect(op.get("operator")).toBe("queue-worker");
    expect(op.get("uid")).toBe(owner);
    expect(op.get("submitted")).toEqual(
      (await getDocFromServer(doc(db, "requests/" + owner))).get("at"),
    );

    // Match times for the first two qualifiers.
    const { at: kickoff } = c.slots[0];
    const second = c.slots[1].arrival;

    // Helper: a check-in for side a of fixture 0.
    const checkIn = {
      kind: "attendance",
      fixture: 0,
      side: "a",
      present: true,
    } as const;

    // Check-in is refused before the arrival window, then accepted.
    await send(owner, checkIn, c.start - 1, /arrival deadline/);
    await send(owner, checkIn, kickoff - 10);

    // Side b checks in with cash. The pot is now 200.
    await send(
      owner,
      { ...checkIn, side: "b", cashReceived: true },
      kickoff - 9,
    );
    expect((await season()).get("pot")).toBe(200);

    // The break is refused before kickoff, then accepted at kickoff.
    await send(owner, { kind: "break" }, kickoff - 1, /not started/);
    await send(owner, { kind: "break" }, kickoff);

    // The match timeout is refused early, then accepted at the deadline.
    const end = kickoff + 30 * 60000;
    await send(owner, { kind: "timeout" }, end - 1, /match deadline/);
    await send(owner, { kind: "timeout" }, end);
    expect((await season()).get("lagStarted")).toBe(end);

    // Side a wins on the lag.
    await send(owner, { kind: "lag", winner: "a" }, end + 300000);

    // The assistant approves, through the normal submit.
    const approval = randomUUID();
    expect(
      await submit(duty, "assistant", {
        id: approval,
        week: c.monday,
        tournament: tid,
        revision,
        action: { kind: "approve" },
      }),
    ).toEqual({ revision: ++revision });
    await agent!.next();

    // The approval is recorded as a staff action by the assistant.
    const approved = await getDocFromServer(doc(db, "operations/" + approval));
    expect(approved.get("role")).toBe("staff");
    expect(approved.get("uid")).toBe("assistant");
    expect(approved.get("operator")).toBe("queue-worker");

    // Second night: fixture 1, side a arrives with cash.
    const q2 = {
      kind: "attendance",
      fixture: 1,
      side: "a",
      present: true,
      cashReceived: true,
    } as const;
    await send(owner, q2, second);

    // Side b's check is refused twice, then accepted as absent.
    const absent = {
      kind: "attendance",
      fixture: 1,
      side: "b",
      present: false,
    } as const;
    await send(owner, absent, second, /arrival deadline/);
    await send(
      owner,
      { ...q2, side: "b" },
      second + autoSettleGrace + 1,
      /arrival deadline/,
    );
    await send(owner, absent, second + 2);

    // Check the night's money and fixture results.
    const night = await season();
    expect(night.get("pot")).toBe(300);
    expect(night.get("fixtures").slice(0, 2)).toMatchObject([
      { outcome: "Lag", advance: "a", status: "Approved", x: 0, y: 0 },
      { outcome: "Walkover", advance: "a", status: "Provisional", x: 0, y: 0 },
    ]);
    expect(night.get("frames")).toHaveLength(0);

    // The no-show warning for side b in fixture two.
    const key = tid + "_Q2_b";
    const path = warningsPath + "/" + key;

    // Helper: read the warning from the server.
    const warning = () => getDocFromServer(doc(db, path));

    // No warning exists before approval.
    expect((await warning()).exists()).toBe(false);

    // A second approval by the assistant is refused.
    await assertFails(
      submit(duty, "assistant", {
        id: randomUUID(),
        week: c.monday,
        tournament: tid,
        revision,
        action: { kind: "approve" },
      }),
    );

    // The organiser approves, which creates the warning.
    await send(owner, { kind: "approve" }, second + 3);

    // The absent player's account, and a helper to sign in other accounts.
    const absentUid = night.get("seats")[3];
    const account = (uid: string) =>
      env
        .authenticatedContext(uid, {
          email: uid + "@example.test",
          email_verified: true,
          firebase: { sign_in_provider: "google.com", identities: {} },
        })
        .firestore();

    // The absent player can read their own warning.
    const warningReader = account(absentUid);
    expect((await warning()).get("player")).toBe(absentUid);
    expect(
      (
        await warningReader
          .collection(warningsPath)
          .where("player", "==", absentUid)
          .get()
      ).size,
    ).toBe(1);

    // Other players, the assistant and a visitor cannot read the warning.
    for (const viewer of [
      account(night.get("seats")[2]),
      account("assistant"),
      env.unauthenticatedContext().firestore(),
    ])
      await assertFails(viewer.doc(path).get());

    // The organiser corrects the warning, with a reason.
    const correction = {
      kind: "correctWarning",
      warning: key,
      reason: "Checked attendance with the duty official",
    } as const;
    await send(owner, correction, second + 4);

    // The correction is recorded on the warning and in the audit log.
    const corrected = (await warningReader.doc(path).get()).get("correctedBy");
    expect(corrected).toBeTruthy();
    expect(
      (await getDocFromServer(doc(db, clubAuditPath(corrected)))).get("reason"),
    ).toBe(correction.reason);

    // The pot is unchanged, and the public board does not show the correction.
    expect((await season()).get("pot")).toBe(300);
    expect(
      JSON.stringify((await getDocFromServer(doc(db, boardPath(tid)))).data()),
    ).not.toContain("correctedBy");

    // The startup check follows the latest operation, so end on one for this tournament.
    await send(
      owner,
      { kind: "incident", reason: "Closing check" },
      second + 5,
    );

    // The worker stops cleanly.
    expect(await agent.stop()).toBe(0);

    // Inconsistent saved state must stop processing at startup.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx
        .firestore()
        .doc(base + "/views/prizes")
        .update({ pot: 0 });
    });
    agent = launchWorker();
    await agent.next("paused");
    expect(await agent.stop()).toBe(2);

    // The revision did not move. Then print the highest memory use seen.
    expect((await season()).get("revision")).toBe(revision);
    console.info("Queue worker high-water mark (KiB)", peakKiB);
  } finally {
    // Always stop the worker and the emulator, even if a check failed.
    await agent?.stop();
    await env.cleanup();
  }
}, 60000);
