// Checks that competing organiser decisions (cash, incidents and refunds) settle only once, and survive a new week.
import {
  memberPath,
  tournamentPath,
  eventPath,
  historyPath,
} from "../src/app/paths";
import { tournamentId } from "../src/domain/tournaments";
import { defaultFormat } from "../src/domain/format";
import { termsVersion } from "../src/domain/terms";
import { stripHeaders, bannerImage } from "../src/domain/banner";
const banner = stripHeaders(
  "data:image/jpeg;base64," +
    readFileSync("tests/banner.jpg").toString("base64"),
);
it("accepts wide artwork and rejects malformed or oversized data", () => {
  expect(bannerImage.safeParse(banner).success).toBe(true);
  for (const bad of [
    banner.slice(0, -24),
    banner + "x".repeat(164000),
    "data:image/jpeg;base64,/9j/AAAA",
    "data:image/svg+xml;base64,AA==",
  ])
    expect(bannerImage.safeParse(bad).success).toBe(false);
});
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, runTransaction, type Firestore } from "firebase/firestore";
import { expect, it, vi } from "vitest";
import * as data from "../src/app/data";
import { clubActions, type Action } from "../src/domain/desk";
import { checkPublication, supervise } from "../src/processor/organiser";
import { digest, RejectedRequest, submit } from "../src/processor/requests";

it("settles competing cash, incident and refund decisions once across two organiser queues and rollover", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-decisions",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: readFileSync("firestore.rules", "utf8"),
    },
  });

  // Helper: a database handle for a signed-in user.
  const client = (uid: string) => ({
    uid,
    db: env
      .authenticatedContext(uid, {
        email: uid + "@example.test",
        email_verified: true,
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore,
  });

  // Two organisers and one staff member.
  const lead = client("lead"),
    deputy = client("deputy"),
    staff = client("staff");

  // The two organisers who race each other.
  const managers = [lead, deputy];
  // Use a separate transaction for the evidence. A second watch on a
  // supervisor's stream cannot establish independent server readback.
  const evidence = client("lead").db;
  const read = (path: string) =>
    runTransaction(evidence, (tx) => tx.get(doc(evidence, path)));

  // Helper: read the season, and the receipt registry for a reference.
  const season = () => read(tournamentPath(tid));
  const registry = async (reference: string) =>
    read("advanceReceipts/" + (await digest(reference)));

  // Stop functions for the listeners, and any warnings they report.
  const stops: (() => void)[] = [];
  const warnings: string[] = [];

  // The current week and revision, kept in step with the server.
  let week = "",
    revision = 0;

  // The tournaments this run creates, the current one, and the club revision.
  const tids: string[] = [];
  let tid = "",
    base = "",
    clubRevision = 0;

  // Helper: build a command with a new id. A club-wide action names no tournament.
  const command = (action: Action) =>
    (clubActions as readonly string[]).includes(action.kind)
      ? { id: randomUUID(), week: "", revision: 0, action }
      : { id: randomUUID(), week, revision, tournament: tid, action };

  // Helper: send one action as a user, and check the server accepted it.
  async function act(action: Action, actor = lead) {
    const cmd = command(action);
    const created = action.kind === "create";
    const club = action.kind === "role";
    expect(await submit(actor.db, actor.uid, cmd)).toEqual({
      revision: created ? 1 : club ? ++clubRevision : ++revision,
    });
    if (created) {
      revision = 1;
      week = action.monday;
      tid = tournamentId(action.monday, cmd.id);
      base = eventPath(tid);
      tids.push(tid);
    }
    return cmd;
  }

  // Helper: start a week and get it ready to play.
  async function open(monday: string) {
    await act({
      kind: "create",
      name: "Cup " + monday,
      ...(tids.length === 0 ? { banner } : {}),
      monday,
      allowOverlap: false,
    });
    if (tids.length === 1) {
      const imagePath = base + "/views/banner";
      expect((await read(imagePath)).get("image")).toBe(banner);
      await expect(
        data.setDoc(doc(staff.db, imagePath), { image: banner, version: 3 }),
      ).rejects.toMatchObject({ code: "permission-denied" });
      const date = "2027-02-09";
      const plan = {
        monday: date,
        format: defaultFormat(date),
        allowOverlap: true,
      };
      const edit = { kind: "edit", name: "Rescheduled Cup", plan } as const;
      const stale = command(edit);
      await act(edit);
      week = date;
      expect((await season()).get("auditWeeks")).toEqual([monday, date]);
      expect((await read("registrationWindows/" + tid)).get("monday")).toBe(
        date,
      );
      expect(
        (await read("publicCompetitions/" + tid)).get("planRevision"),
      ).toBe(revision);
      await expect(submit(lead.db, lead.uid, stale)).rejects.toThrow(
        /event changed/,
      );
      const player = client("helper");
      const enter = command({
        kind: "join",
        terms: termsVersion,
        name: "Sam",
        knockouts: true,
        slots: [0],
      });
      await expect(
        submit(player.db, player.uid, { ...enter, revision: 0 }),
      ).rejects.toThrow(/details changed/);
      await act({ kind: "fill" });
      await expect(submit(lead.db, lead.uid, command(edit))).rejects.toThrow(
        /first entry/,
      );
      await act({
        kind: "edit",
        name: "Winter Cup",
        sponsors: [],
        banner: null,
      });
      expect((await season()).get("name")).toBe("Winter Cup");
      expect((await read(imagePath)).get("image")).toBeNull();
      expect(
        (await read("publicCompetitions/" + tid)).get("bannerVersion"),
      ).toBeUndefined();
    } else await act({ kind: "fill" });
    for (const kind of ["draw", "release", "confirmSamples"] as const)
      await act({ kind });
  }

  // Helper: two organisers send competing actions at the same time. Exactly one must win.
  async function compete(first: Action, second: Action) {
    const cmds = [command(first), command(second)];
    const results = await Promise.allSettled(
      managers.map(({ db, uid }, i) => submit(db, uid, cmds[i])),
    );

    // Exactly one must succeed. The other must be rejected.
    const winner = results.findIndex((r) => r.status === "fulfilled");
    expect(winner, JSON.stringify(results)).toBeGreaterThanOrEqual(0);
    expect(results[winner]).toEqual({
      status: "fulfilled",
      value: { revision: ++revision },
    });
    expect(results[1 - winner]).toMatchObject({
      status: "rejected",
      reason: expect.any(RejectedRequest),
    });

    // Only the winner leaves a receipt and an audit record.
    for (const [i, cmd] of cmds.entries()) {
      const receipt = await read("operations/" + cmd.id);
      const audit = await read(base + "/weeks/" + week + "/audit/" + cmd.id);
      expect(receipt.exists()).toBe(i === winner);
      expect(audit.exists()).toBe(i === winner);
      if (i === winner) {
        expect(receipt.get("uid")).toBe(managers[i].uid);
        expect(audit.get("actor")).toBe(managers[i].uid + "@example.test");
        expect(audit.get("revision")).toBe(revision);
        expect(audit.get("at")).toEqual(receipt.get("at"));
        if ("reason" in cmd.action)
          expect(audit.get("reason")).toBe(cmd.action.reason);
      }
    }

    // The public state must still pass the independent check.
    await checkPublication(lead.db);
    return winner;
  }
  try {
    await env.clearFirestore();

    // Seed the member records, with the security rules off.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const seed = ctx.firestore(),
        batch = seed.batch();
      batch.set(seed.doc(memberPath("helper")), {
        role: "player",
        email: "helper@example.test",
      });
      for (const { uid } of [...managers, staff])
        batch.set(seed.doc(memberPath(uid)), {
          role: uid === "staff" ? "staff" : "organiser",
          email: uid + "@example.test",
        });
      await batch.commit();
    });
    const listen = ({ db, uid }: typeof lead) =>
      stops.push(
        supervise(db, uid, true, (message) => {
          if (message) warnings.push(message);
        }),
      );
    // The deputy watches the queue first.
    listen(deputy);

    // Open the first week.
    await open("2027-02-08");
    // Only the deputy is processing the queue. The human actor remains the
    // lead even when the acknowledgement listener never delivers a snapshot.
    const silent = vi
      .spyOn(data, "onSnapshot")
      .mockImplementationOnce(() => () => {});
    try {
      const grant = await act({
        kind: "role",
        target: "helper",
        role: "staff",
      });
      const saved = await read("operations/" + grant.id);
      expect(saved.get("uid")).toBe(lead.uid);
      expect(saved.get("operator")).toBe(deputy.uid);
      expect((await read(memberPath("helper"))).get("role")).toBe("staff");
      expect(silent).toHaveBeenCalledOnce();
    } finally {
      silent.mockRestore();
    }

    // The lead watches the queue as well.
    listen(lead);

    // Helper: a prepay action for a seat and reference.
    const prepay = (seat: number, reference: string): Action => ({
      kind: "prepay",
      seat,
      reference,
    });

    // Two references race for the same seat. Only one may win.
    const refs = ["ENTRY-100", "ENTRY-101"];
    const winner = await compete(prepay(0, refs[0]), prepay(0, refs[1]));
    const reference = refs[winner];

    // The winning reference is recorded once, for the right player.
    const original = (await registry(reference)).data();
    expect(original).toMatchObject({
      week,
      amount: 100,
      player: (await season()).get("seats")[0],
    });
    expect((await registry(refs[1 - winner])).exists()).toBe(false);

    // Retrying the same reference with different spacing and case must be ignored.
    const retry = command(prepay(0, " " + reference.toLowerCase() + " "));
    expect(await submit(deputy.db, deputy.uid, retry)).toEqual({ revision });
    expect((await read("operations/" + retry.id)).exists()).toBe(false);
    expect((await season()).get("pot")).toBe(100);

    // Two payments race and both use ENTRY-102. Only one may win.
    const seat =
      1 + (await compete(prepay(1, "entry-102"), prepay(2, " ENTRY-102 ")));

    // Check the money after the two payments.
    const paid = await season();
    expect(paid.get("pot")).toBe(200);
    expect(paid.get("payments")).toHaveLength(2);
    expect((await registry("ENTRY-102")).get("player")).toBe(
      paid.get("seats")[seat],
    );

    // Staff report an incident. Locking must wait until it is resolved.
    const report = await act(
      { kind: "incident", reason: "Inspect the table" },
      staff,
    );
    const id = revision;
    expect(await submit(staff.db, staff.uid, report)).toEqual({ revision });
    await expect(
      submit(lead.db, lead.uid, command({ kind: "lock" })),
    ).rejects.toThrow(/incidents/);

    // Two organisers resolve the same incident with different reasons. One must win.
    const reasons = ["Inspection complete", "Table repaired"];
    const resolved = await compete(
      { kind: "resolve", id, reason: reasons[0] },
      { kind: "resolve", id, reason: reasons[1] },
    );
    expect((await season()).get("incidents")).toEqual([
      expect.objectContaining({
        id,
        reporter: "staff",
        decision: reasons[resolved],
      }),
    ]);

    // Cancel the week. The pot must go back to zero.
    await act({ kind: "cancel", reason: "Venue unavailable" });
    expect((await season()).get("pot")).toBe(0);

    // Two identical refunds race. One must win.
    const refund: Action = { kind: "refund", reference };
    await compete(refund, refund);

    // Starting a new week is refused at this point.
    await expect(
      submit(
        deputy.db,
        deputy.uid,
        command({
          kind: "create",
          name: "Next Cup",
          monday: "2027-02-22",
          allowOverlap: false,
        }),
      ),
    ).rejects.toBeInstanceOf(RejectedRequest);

    // The second payment is refunded too.
    await act({ kind: "refund", reference: "ENTRY-102" });
    const cancelled = await season();
    expect(cancelled.get("cancelledAt")).toBeGreaterThan(0);
    expect(
      cancelled.get("payments").map((p: { state: string }) => p.state),
    ).toEqual(["Refunded", "Refunded"]);

    // Open a new week. The old reference must stay used.
    await open("2027-02-22");

    // The old reference cannot be used again.
    await expect(
      submit(lead.db, lead.uid, command(prepay(0, reference))),
    ).rejects.toThrow(/already allocated/);

    // The recorded reference and the old history must not change.
    expect((await registry(reference)).data()).toEqual(original);
    expect((await read(historyPath(tids[0]))).data()).toEqual(cancelled.data());
    expect((await season()).get("pot")).toBe(0);

    // No warnings appeared during the whole run.
    expect(warnings).toEqual([]);
  } finally {
    stops.forEach((stop) => stop());
    await env.cleanup();
  }
}, 60000);
