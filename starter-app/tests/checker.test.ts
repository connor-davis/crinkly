// Checks the organiser's request handling end to end: rules, receipts, publication checks and recovery.
import {
  memberPath,
  statementPath,
  ratingsPath,
  topTenPath,
  tournamentPath,
  boardPath,
  eventPath,
  historyPath,
  controlPath,
} from "../src/app/paths";
import { demoTournament } from "../src/app/demo";
import { tournamentId } from "../src/domain/tournaments";
import {
  initializeTestEnvironment,
  assertFails,
} from "@firebase/rules-unit-testing";
import { it, expect, vi } from "vitest";
import {
  doc,
  getDocFromServer,
  onSnapshot,
  setDoc,
  serverTimestamp,
  Transaction,
  type Firestore,
} from "firebase/firestore";
import { randomUUID } from "node:crypto";
import { submit, digest, RejectedRequest } from "../src/processor/requests";
import {
  checkPublication,
  processRequest,
  supervise,
} from "../src/processor/organiser";
import { type Action, clubActions } from "../src/domain/desk";
import { termsVersion } from "../src/domain/terms";

// OPS-01. Count SDK transaction calls and the actual public payload received
// by a spectator. Rule reads, protocol overhead and billing are out of scope.
function fridayTraffic(guest: () => Firestore, board: string) {
  // The public board document that the spectator watches.

  // Spies that count each kind of transaction read and write.
  const reads = vi.spyOn(Transaction.prototype, "get");
  const sets = vi.spyOn(Transaction.prototype, "set");
  const updates = vi.spyOn(Transaction.prototype, "update");
  const deletes = vi.spyOn(Transaction.prototype, "delete");

  // State filled in by the spectator's listener.
  let disconnect = () => {};
  let approved = -1;
  let error: Error | undefined;
  let connections = 0;
  let snapshots = 0;
  let bytes = 0;
  let largest = 0;
  // Wait until the spectator has seen the expected number of approved matches.
  const caughtUp = async (count: number) => {
    await expect.poll(() => error ?? approved, { timeout: 5000 }).toBe(count);
  };

  // The methods the test calls: connect, verify and stop.
  return {
    async connect(count: number) {
      // Wait for the last session to catch up before reconnecting.
      if (connections) await caughtUp(count);
      disconnect();
      approved = -1;
      connections++;

      // A new browser session has no previous public snapshot in memory.
      disconnect = onSnapshot(
        doc(guest(), board),
        (snap) => {
          // Ignore local cache copies. Count only copies from the server.
          if (snap.metadata.fromCache) return;
          const size = Buffer.byteLength(JSON.stringify(snap.data()));
          bytes += size;
          largest = Math.max(largest, size);
          snapshots++;
          approved = snap
            .get("matches")
            .filter(
              (match: { status: string }) => match.status === "Approved",
            ).length;
        },
        (err) => {
          error = err;
        },
      );
      await caughtUp(count);
    },
    async verify() {
      await caughtUp(15);

      // Count the publications, and all writes made in transactions.
      const publications = sets.mock.calls.filter(
        ([ref]) => ref.path === board,
      ).length;
      const writes =
        sets.mock.calls.length +
        updates.mock.calls.length +
        deletes.mock.calls.length;

      // Seven starts, 22 frames and seven approvals. Attendance is private.
      expect(publications).toBe(36);
      expect(connections).toBe(3);
      expect(snapshots).toBe(publications + connections);
      expect(reads.mock.calls.length).toBeGreaterThan(0);
      expect(bytes).toBeGreaterThan(largest);

      // Print the traffic summary for the record.
      console.info(
        "Friday emulator traffic",
        JSON.stringify({
          transactionGets: reads.mock.calls.length,
          transactionWrites: writes,
          publications,
          reconnects: connections - 1,
          snapshots,
          bytes,
          largest,
        }),
      );
    },

    // Stop the listener and restore the spies.
    stop() {
      disconnect();
      for (const spy of [reads, sets, updates, deletes]) spy.mockRestore();
    },
  };
}

it("processes authenticated requests in the organiser browser and archives the reconciled event", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-test",
    firestore: { host: "127.0.0.1", port: 18588 },
  });
  // Three accounts: the organiser, a player and a staff member.
  const owner = "demo-organiser";

  // Helper: a database handle for a signed-in user.
  const client = (uid: string) =>
    env
      .authenticatedContext(uid, {
        email_verified: true,
        email: uid + "@example.test",
      })
      .firestore() as unknown as Firestore;

  // The organiser, player and staff database handles.
  const db = client(owner),
    player = client("demo-player"),
    staff = client("demo-staff");

  // The current revision and week, and the failures the watchers report.
  let revision = 0,
    week = "";

  // The tournaments this run creates, the current one, and the path of its records.
  const tids: string[] = [];
  let tid = "";
  let base = "";

  // Sends a request. Tournament actions name the current tournament. Club-wide ones name none.
  const send = (
    from: Firestore,
    uid: string,
    payload: {
      id: string;
      revision: number;
      week: string;
      action: { kind: string; [field: string]: unknown };
    },
  ) =>
    submit(
      from,
      uid,
      (clubActions as readonly string[]).includes(payload.action.kind)
        ? payload
        : { ...payload, tournament: tid },
    );
  const failures: string[] = [];
  let stop = () => {};
  let stopPeer = () => {};
  let traffic: ReturnType<typeof fridayTraffic> | undefined;

  // Save the starting public data, so it can be put back at the end.
  const seeded = await getDocFromServer(doc(db, boardPath(demoTournament)));
  const previous = await Promise.all(
    ["views/organiser", "entries/demo-player", "views/prizes"].map((path) =>
      getDocFromServer(
        doc(
          path.startsWith("entries")
            ? player
            : path.endsWith("staff")
              ? staff
              : db,
          eventPath(demoTournament) + "/" + path,
        ),
      ),
    ),
  );
  try {
    // Helper: send an action, retry once if it is still pending, then check the new revision.
    const act = async (action: Action, other = db, uid = owner) => {
      const club = (clubActions as readonly string[]).includes(action.kind);
      const payload = {
        id: randomUUID(),
        action,
        week: club ? "" : week,
        revision: club ? 0 : revision,
      };
      const initial = await send(other, uid, payload);
      const result = initial.pending
        ? await send(other, uid, payload)
        : initial;

      // A new tournament starts at revision one, with an id taken from this request.
      const created = action.kind === "create";
      expect(result, JSON.stringify([action, failures])).toEqual({
        revision: created ? 1 : revision + 1,
      });
      revision = created ? 1 : revision + 1;
      if (created) {
        week = action.monday;
        tid = tournamentId(action.monday, payload.id);
        base = eventPath(tid);
        tids.push(tid);
      }
    };

    // Players and staff cannot forge a request or read private data.
    await assertFails(
      setDoc(doc(player, "requests/demo-player"), {
        uid: "demo-player",
        role: "player",
        id: randomUUID(),
        week: "",
        revision,
        action: { kind: "approve" },
        at: serverTimestamp(),
        pendingAt: serverTimestamp(),
      }),
    );
    await assertFails(
      getDocFromServer(doc(staff, tournamentPath("2027-02-08-000000"))),
    );
    await assertFails(getDocFromServer(doc(player, "requests/demo-staff")));

    // Start the organiser's watcher, then open the first week.
    stop = supervise(db, owner, true, (msg) => {
      if (msg) failures.push(msg);
    });
    await act({
      kind: "create",
      name: "Winter Cup",
      monday: "2027-02-08",
      allowOverlap: false,
    });

    // Every staff member shares one desk. Players and the public cannot read it.
    expect(
      (await getDocFromServer(doc(staff, base + "/views/staff"))).get(
        "desk.phase",
      ),
    ).toBe("Registration");
    await assertFails(getDocFromServer(doc(player, base + "/views/staff")));
    expect(
      (await getDocFromServer(doc(player, boardPath(tid)))).get("duty"),
    ).toBeUndefined();

    // A stale client can submit a value that needs normalising. It must
    // settle as a rejection rather than stall the next person's request.
    const malformed = doc(staff, "requests/demo-staff");
    await setDoc(malformed, {
      uid: "demo-staff",
      role: "staff",
      id: randomUUID(),
      week,
      tournament: tid,
      revision,
      action: { kind: "incident", reason: "  Needs trimming  " },
      at: serverTimestamp(),
      pendingAt: serverTimestamp(),
    });
    await expect
      .poll(async () => (await getDocFromServer(malformed)).get("error"), {
        timeout: 5000,
      })
      .toContain("Check the submitted details");
    expect(
      (await getDocFromServer(malformed)).get("pendingAt"),
    ).toBeUndefined();
    stop();

    // A player's join request, reused below.
    const entry = {
      id: randomUUID(),
      week,
      revision,
      action: {
        kind: "join",
        name: "Local Player",
        slots: [0, 1, 2, 3, 4, 5, 6, 7],
        knockouts: true,
        terms: termsVersion,
      },
    };

    // Wait for the real pending response. A parallel read on this same
    // client can observe the old request slot before the transaction commits.
    expect(await send(player, "demo-player", entry)).toEqual({
      pending: true,
    });
    const pending = await getDocFromServer(doc(db, "requests/demo-player"));
    expect(pending.get("id")).toBe(entry.id);
    expect(pending.get("pendingAt")).toBeTruthy();
    await expect(
      send(player, "demo-player", { ...entry, id: randomUUID() }),
    ).rejects.toThrow("awaiting verification");
    stop = supervise(db, owner, true, (msg) => {
      if (msg) failures.push(msg);
    });

    // Once the watcher is back, the join is accepted. Repeats are ignored.
    expect(await send(player, "demo-player", entry)).toEqual({
      revision: ++revision,
    });
    expect(await send(player, "demo-player", entry)).toEqual({ revision });

    // A private entry with a different agreement must fail independent read-back.
    const receipt = await getDocFromServer(doc(db, "operations/" + entry.id));
    const checkEntry = () =>
      checkPublication(db, entry.id, revision, receipt.get("fingerprint"));
    await checkEntry();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const event = ctx.firestore().doc(tournamentPath(tid));
      const entries = (await event.get()).get("entries");
      expect(entries[0]).toMatchObject({ id: entry.id, terms: termsVersion });
      try {
        await event.update({
          entries: [{ ...entries[0], terms: "2020-01-01" }],
        });
        await expect(checkEntry()).rejects.toThrow("entry agreement");
      } finally {
        await event.update({ entries });
      }
    });

    // The command parser refuses missing and outdated terms on another submission.
    const { terms: _terms, ...unsigned } = entry.action;
    for (const action of [{ ...entry.action, terms: "2020-01-01" }, unsigned])
      await expect(
        send(player, "demo-player", { ...entry, id: randomUUID(), action }),
      ).rejects.toThrow();

    // Fill the field and draw. No fixtures are public yet.
    await act({ kind: "fill" });
    await act({ kind: "draw" });
    expect(
      (await getDocFromServer(doc(db, boardPath(tid)))).get("matches"),
    ).toEqual([]);
    await act({ kind: "release" });

    // The player confirms their seat, then the samples are confirmed.
    await act({ kind: "confirm" }, player, "demo-player");
    await act({ kind: "confirmSamples" });

    // Sixteen players are eligible for the advance payment before anyone pays.
    const eligible = (
      await getDocFromServer(doc(staff, base + "/views/staff"))
    ).get("desk.advanceOptions");
    expect(eligible).toHaveLength(16);

    // Staff record the first cash payment, so one fewer player is eligible.
    await act(
      { kind: "prepay", seat: 0, reference: "rec-123" },
      staff,
      "demo-staff",
    );
    expect(
      (await getDocFromServer(doc(staff, base + "/views/staff"))).get(
        "desk.advanceOptions",
      ),
    ).toHaveLength(15);
    await expect(
      send(db, owner, {
        id: randomUUID(),
        revision,
        week,
        action: { kind: "prepay", seat: 1, reference: "REC-123" },
      }),
    ).rejects.toThrow("already allocated");

    // Retrying with spaces around the same reference changes nothing.
    const retryId = randomUUID();
    expect(
      await send(db, owner, {
        id: retryId,
        revision,
        week,
        action: { kind: "prepay", seat: 0, reference: " REC-123 " },
      }),
    ).toEqual({ revision });

    // Process the retry directly. It leaves no receipt behind.
    await processRequest(db, owner, owner, retryId, true);
    expect(
      (await getDocFromServer(doc(db, "operations/" + retryId))).exists(),
    ).toBe(false);
    expect(
      (await getDocFromServer(doc(db, tournamentPath(tid)))).get("pot"),
    ).toBe(100);
    await act({ kind: "lock" });

    // Read the stored receipt for the reference.
    const key = await digest("REC-123");
    const advanceRef = doc(db, "advanceReceipts/" + key);
    const advance = await getDocFromServer(advanceRef);

    // The original operation and its details, used for the publication check.
    const originalId = advance.get("operation");
    const originalReceipt = await getDocFromServer(
      doc(db, "operations/" + originalId),
    );

    // Change the receipt's player. The publication check must catch it, then the receipt is put back.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const registry = ctx.firestore().doc("advanceReceipts/" + key);
      await registry.update({ player: "incorrect-payer" });
      try {
        await expect(
          checkPublication(
            db,
            originalId,
            originalReceipt.get("revision"),
            originalReceipt.get("fingerprint"),
          ),
        ).rejects.toThrow("cash receipt");
      } finally {
        await registry.set(advance.data()!);
      }
    });

    // Staff see one paid player in the desk view.
    const restricted = doc(staff, base + "/views/staff");
    expect((await getDocFromServer(restricted)).get("desk.paid")).toHaveLength(
      1,
    );

    // Play all fifteen matches. The public board is watched at some points.
    for (let match = 0; match < 15; match++) {
      // Start counting traffic at match eight.
      if (match === 8) {
        traffic = fridayTraffic(
          () =>
            env.unauthenticatedContext().firestore() as unknown as Firestore,
          boardPath(tid),
        );
      }
      // Reconnect the spectator at these three matches.
      if (match === 8 || match === 12 || match === 14)
        await traffic!.connect(match);
      for (const side of ["a", "b"] as const) {
        // Cash is taken for the first eight matches. Match 0 side a is handled below.
        if (match < 8 && (match > 0 || side === "b"))
          await act({ kind: "cash", side }, staff, "demo-staff");
        // Match 0 side a arrived late. Staff check them out, then the organiser fixes it.
        if (match === 0 && side === "a") {
          await act(
            { kind: "check", side, present: false },
            staff,
            "demo-staff",
          );
          // The fix needs a reason. Staff cannot make it, so the organiser must.
          const fix = {
            kind: "recheck",
            side,
            reason: "Arrived before cutoff on signed sheet",
          } as const;
          await expect(
            send(staff, "demo-staff", {
              action: fix,
              week,
              revision,
              id: randomUUID(),
            }),
          ).rejects.toMatchObject({ code: "permission-denied" });
          await act(fix);

          // The pot stays at 100, and the fix has an audit record with its reason.
          const fixed = await getDocFromServer(doc(db, tournamentPath(tid)));
          expect(fixed.get("pot")).toBe(100);
          const proof = doc(
            db,
            base + "/weeks/" + week + "/audit/" + fixed.get("lastOperation"),
          );
          expect((await getDocFromServer(proof)).get("reason")).toBe(
            fix.reason,
          );
        } else if (match < 12)
          await act(
            { kind: "check", side, present: true },
            staff,
            "demo-staff",
          );
      }

      // Staff take a break, then play the frames for this match.
      await act({ kind: "break" }, staff, "demo-staff");
      for (let i = 0; i < (match < 8 ? 2 : match === 14 ? 4 : 3); i++)
        await act(
          { kind: "frame", side: "a", margin: 2, reason: null },
          staff,
          "demo-staff",
        );
      // A second organiser watches from match one, and stops after match two.
      if (match === 1)
        stopPeer = supervise(client(owner), owner, true, (msg) => {
          if (msg) failures.push(msg);
        });

      // Approve the match, then stop the second watcher after match two.
      await act({ kind: "approve" });
      if (match === 2) stopPeer();

      // After the first match, break the public board on purpose. The check must catch it.
      if (match === 0) {
        const state = await getDocFromServer(doc(db, tournamentPath(tid)));
        const id = state.get("lastOperation");
        const receipt = await getDocFromServer(doc(db, "operations/" + id));

        // Helper: run the publication check against this receipt.
        const check = () =>
          checkPublication(db, id, revision, receipt.get("fingerprint"));
        await check();
        stop();
        await env.withSecurityRulesDisabled(async (ctx) => {
          // Break the public board, then check the pause warning and its retry.
          const publicRef = ctx.firestore().doc(boardPath(tid));
          const original = (await publicRef.get()).data()!;
          try {
            await publicRef.update({ matches: [] });

            // Watch for the pause warning and its retry function.
            let warning = "";
            let recheck: (() => Promise<void>) | undefined;
            stop = supervise(db, owner, true, (message, retry) => {
              warning = message;
              recheck = retry;
            });
            await expect
              .poll(() => warning, { timeout: 5000 })
              .toContain("Queue paused");
            expect(recheck).toBeTypeOf("function");
            await expect(recheck!()).rejects.toThrow(
              "bracket and tournament records disagree",
            );
            stop();

            // With the public board still broken, the check must fail.
            await expect(check()).rejects.toThrow(
              "bracket and tournament records disagree",
            );
          } finally {
            await publicRef.set(original);
          }
        });
        await check();
        stop = supervise(db, owner, true, (msg) => {
          if (msg) failures.push(msg);
        });

        // Nothing in the season changed during the broken spell.
        expect(
          (await getDocFromServer(doc(db, tournamentPath(tid)))).data(),
        ).toEqual(state.data());
      }
    }

    // Check the spectator's traffic numbers from the Friday run.
    await traffic!.verify();
    traffic!.stop();
    traffic = undefined;

    // The ratings are published automatically. Only the organiser can read them.
    const autoRatings = await getDocFromServer(doc(db, ratingsPath));
    expect(autoRatings.get("revision")).toBe(revision);
    expect(autoRatings.get("played")).toBe(15);
    await assertFails(getDocFromServer(doc(staff, ratingsPath)));
    await assertFails(getDocFromServer(doc(player, ratingsPath)));

    // The player's own statement shows the fee as received.
    const myStatement = doc(player, statementPath("demo-player"));
    const firstFee = (await getDocFromServer(myStatement)).data()![tid].fee;
    expect(firstFee).toMatchObject({
      amount: 100,
      state: "Received",
      receivedAt: expect.any(Number),
    });
    await assertFails(
      getDocFromServer(doc(staff, statementPath("demo-player"))),
    );
    await assertFails(
      getDocFromServer(doc(player, statementPath("demo-staff"))),
    );

    // Nobody but the processor can write statements.
    await assertFails(setDoc(myStatement, { [tid]: { revision } }));

    // The top-ten table is empty until the event finishes.
    const leaders = doc(player, topTenPath);
    expect((await getDocFromServer(leaders)).get("players")).toEqual([]);

    // Finish the event. The whole pot is the prize.
    await act({ kind: "finish" });
    const complete = await getDocFromServer(doc(db, tournamentPath(tid)));
    expect(complete.get("phase")).toBe("Complete");
    expect(complete.get("pot")).toBe(1600);

    // The prize view shows the pot to players, who cannot change it.
    const prizeView = doc(player, base + "/views/prizes");
    expect((await getDocFromServer(prizeView)).data()).toEqual({
      monday: "2027-02-08",
      pot: 1600,
    });
    await assertFails(setDoc(prizeView, { monday: "2027-02-08", pot: 1 }));
    await assertFails(
      getDocFromServer(
        doc(
          env.unauthenticatedContext().firestore() as unknown as Firestore,
          base + "/views/prizes",
        ),
      ),
    );
    expect((await getDocFromServer(doc(db, ratingsPath))).get("played")).toBe(
      15,
    );

    // The top-ten table has one champion with one title.
    const table = (await getDocFromServer(leaders)).get("players");
    expect(table).toEqual([{ rank: 1, name: expect.any(String), titles: 1 }]);

    // Players cannot change the top ten. Visitors cannot read it.
    await assertFails(setDoc(leaders, { players: [] }));
    await assertFails(
      getDocFromServer(
        doc(
          env.unauthenticatedContext().firestore() as unknown as Firestore,
          topTenPath,
        ),
      ),
    );

    // Creating the next tournament must not change the old statement or the old prize view.
    const oldStatement = (await getDocFromServer(myStatement)).data();
    await act({
      kind: "create",
      name: "Spring Cup",
      monday: "2027-02-22",
      allowOverlap: false,
    });
    expect((await getDocFromServer(myStatement)).data()).toEqual(oldStatement);
    expect((await getDocFromServer(prizeView)).data()).toEqual({
      monday: "2027-02-08",
      pot: 1600,
    });
    expect(
      (await getDocFromServer(doc(player, base + "/views/prizes"))).data(),
    ).toEqual({ monday: "2027-02-22", pot: 0 });
    expect(
      (await getDocFromServer(doc(db, historyPath(tids[0])))).data(),
    ).toEqual(complete.data());

    // The shared staff desk now follows the new competition.
    expect(
      (await getDocFromServer(doc(staff, base + "/views/staff"))).get(
        "desk.monday",
      ),
    ).toBe("2027-02-22");

    // Three more players, used to test requests that arrive at the same time.
    const peers = ["test-river", "test-lake", "test-hill"].map((id) => ({
      id,
      db: client(id),
    }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      // Make member records for the three players, with rules off.
      for (const peer of peers)
        await ctx
          .firestore()
          .doc(memberPath(peer.id))
          .set({ role: "player", email: peer.id + "@example.test" });
    });

    // Helper: send one request per peer at the same time. Each must get a unique revision.
    const race = async (actions: Action[]) => {
      // Distinct sessions see the same revision, including when a second
      // organiser is also online. Each request gets one unique receipt.
      const responses = await Promise.all(
        peers.map(async (peer, i) => {
          const payload = {
            id: randomUUID(),
            week,
            revision,
            action: actions[i],
          };
          const response = await send(peer.db, peer.id, payload);
          const settled = response.pending
            ? await send(peer.db, peer.id, payload)
            : response;
          expect(
            (await getDocFromServer(doc(db, "operations/" + payload.id))).get(
              "revision",
            ),
          ).toBe(settled.revision);
          return settled.revision;
        }),
      );
      expect(responses.sort((a, b) => a! - b!)).toEqual(
        peers.map((_, i) => revision + 1 + i),
      );
      revision += peers.length;
    };

    // Three players join at the same time.
    stopPeer = supervise(client(owner), owner, true, (msg) => {
      if (msg) failures.push(msg);
    });
    await race(
      ["River", "Lake", "Hill"].map((name) => ({
        ...entry.action,
        kind: "join",
        knockouts: true,
        terms: termsVersion,
        name,
      })),
    );
    stopPeer();

    // Brook joins with the player account, after the three others.
    await act(
      {
        ...entry.action,
        kind: "join",
        knockouts: true,
        terms: termsVersion,
        name: "Brook",
      },
      player,
      "demo-player",
    );
    await act({ kind: "fill" });
    await act({ kind: "draw" });
    await act({ kind: "release" });

    // Helper: read the season document from the server.
    const season = () => getDocFromServer(doc(db, tournamentPath(tid)));

    // The draw is released. Check the seat offered to the player.
    const offered = await season();
    const index = offered.get("seats").indexOf("demo-player");
    expect(index).toBeGreaterThanOrEqual(0);
    expect(offered.get("drawChecks")).toBeUndefined();

    // The player declines the seat.
    await act(
      { kind: "decline", qualifier: "Q" + (1 + Math.floor(index / 2)) },
      player,
      "demo-player",
    );

    // After the decline, the first reserve takes the seat.
    const reoffered = await season();
    expect(reoffered.get("seats")[index]).toBe(offered.get("reserves")[0]);

    // Three players are still waiting. The public board does not name Brook.
    expect(reoffered.get("waiting")).toBe(3);
    expect(
      (await getDocFromServer(doc(player, base + "/entries/demo-player"))).get(
        "desk.declined",
      ),
    ).toBe(true);
    expect(
      JSON.stringify(
        (await getDocFromServer(doc(player, boardPath(tid)))).data(),
      ),
    ).not.toContain("Brook");

    // Reproduce a competing publication interrupting the second decision.
    // Fail one season read after the first of three confirmations commits.

    // Keep the real read, then spy on reads so one publication can be failed.
    const read = Transaction.prototype.get;
    let interrupted = false;
    const publishing = new WeakSet<Transaction>();
    const observe = vi
      .spyOn(Transaction.prototype, "get")
      .mockImplementation(async function (this: Transaction, ref) {
        if (ref.path.startsWith("requests/")) publishing.add(this);
        const snap = await read.call(this, ref);
        if (
          ref.path === tournamentPath(tid) &&
          snap.get("confirmed") === 1 &&
          !interrupted
        ) {
          // Only the publication transaction counts. Independent verification
          // after the first commit must remain untouched.
          if (publishing.has(this)) {
            interrupted = true;
            throw Object.assign(new Error("Concurrent publication"), {
              code: "permission-denied",
            });
          }
        }
        return snap;
      });
    try {
      // All three confirm at the same time, but one publication is interrupted.
      await race(peers.map(() => ({ kind: "confirm" })));
      expect(interrupted).toBe(true);
    } finally {
      observe.mockRestore();
    }

    // The top ten did not change during the race.
    expect((await getDocFromServer(leaders)).get("players")).toEqual(table);

    // Pick two players in different qualifiers to swap seats.
    const original = (await season()).get("seats") as string[];
    const from = peers[0],
      left = original.indexOf(from.id);
    const to = peers.find(
      (p) => Math.floor(original.indexOf(p.id) / 2) !== Math.floor(left / 2),
    )!;
    const right = original.indexOf(to.id);

    // The first player pays for their seat, with spaces around the reference.
    await act({ kind: "prepay", seat: left, reference: "  sc-909  " });

    // The swap offer is made. It is only accepted with the current revision.
    const offer = { kind: "swap", seat: right } as const;
    await expect(
      send(from.db, from.id, {
        id: randomUUID(),
        revision: revision - 1,
        week,
        action: offer,
      }),
    ).rejects.toThrow("event changed");
    await act(offer, from.db, from.id);

    // The proposal is saved. The organiser's approval waits for both players to agree.
    const proposal = revision;
    const approve = {
      kind: "reviewSwap",
      proposal,
      approve: true,
      reason: "Both consents checked",
    } as const;
    await expect(
      send(db, owner, { id: randomUUID(), revision, week, action: approve }),
    ).rejects.toThrow();

    // The other player accepts the swap.
    await act({ kind: "respond", proposal, accept: true }, to.db, to.id);

    // Queue a second receipt so the consent's independent readback finishes
    // before we remove that consent to simulate missing evidence.
    await act({ kind: "prepay", seat: right, reference: "SC-910" });
    const consent = (await season()).get("proposals")[0].consent;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const evidence = ctx.firestore().doc("operations/" + consent);
      const saved = (await evidence.get()).data()!;
      await evidence.delete();
      try {
        await expect(
          send(db, owner, {
            id: randomUUID(),
            revision,
            week,
            action: approve,
          }),
        ).rejects.toThrow("could not be verified");
        expect((await season()).get("seats")).toEqual(original);
      } finally {
        await evidence.set(saved);
      }
    });

    // Record the state before each approval that is meant to fail.
    const stable = (await season()).data();
    const publicRef = doc(db, boardPath(tid));
    const priorBoard = (await getDocFromServer(publicRef)).data();
    await env.withSecurityRulesDisabled(async (ctx) => {
      // Each change below breaks one piece of the evidence. The approval must refuse each time.
      const envDb = ctx.firestore();
      for (const [path, changes, reason] of [
        ["operations/" + consent, { ownSeat: left }, "could not be verified"],
        [
          "operations/" + consent,
          { fingerprint: "mismatch" },
          "could not be verified",
        ],
        [memberPath(to.id), { role: "staff" }, "could not be verified"],
        [
          "advanceReceipts/" + (await digest("SC-910")),
          { player: from.id },
          "advance receipts",
        ],
      ] as const) {
        const target = envDb.doc(path);
        const prior = (await target.get()).data()!;
        await target.update(changes);
        try {
          await expect(
            send(db, owner, {
              id: randomUUID(),
              revision,
              week,
              action: approve,
            }),
          ).rejects.toThrow(reason);
          expect((await season()).data()).toEqual(stable);
          expect((await getDocFromServer(publicRef)).data()).toEqual(
            priorBoard,
          );
        } finally {
          await target.set(prior);
        }
      }
    });

    // Interrupt the last write after the new seats, cash, audit and public
    // board have been staged. Firestore must leave every record unchanged.
    stop();

    // Submit the approval as a pending request, ready to be processed.
    const exchange = { id: randomUUID(), revision, week, action: approve };
    expect(await send(db, owner, exchange)).toEqual({ pending: true });

    // Make the next write in the publication fail on purpose.
    const fail = vi
      .spyOn(Transaction.prototype, "update")
      .mockImplementationOnce(() => {
        throw new Error("Interrupted swap publication");
      });
    try {
      await expect(
        processRequest(db, owner, owner, exchange.id, true),
      ).rejects.toThrow("Interrupted swap publication");
    } finally {
      fail.mockRestore();
    }
    expect((await season()).data()).toEqual(stable);
    expect((await getDocFromServer(publicRef)).data()).toEqual(priorBoard);

    // Nothing from the failed publication may be visible.
    const auditRef = doc(db, base + "/weeks/" + week + "/audit/" + exchange.id);
    expect((await getDocFromServer(auditRef)).exists()).toBe(false);
    expect(
      (await getDocFromServer(doc(db, "operations/" + exchange.id))).exists(),
    ).toBe(false);
    expect(
      (await getDocFromServer(doc(db, "requests/" + owner))).get("pendingAt"),
    ).toBeTruthy();

    // A simulated resource refusal while publishing must pause the listener.
    // Leave the same request intact until the organiser explicitly reconnects.
    const limit = vi
      .spyOn(Transaction.prototype, "update")
      .mockImplementationOnce(() => {
        throw Object.assign(new Error("Usage limit"), {
          code: "resource-exhausted",
        });
      });

    // Messages the watcher reports. The usage limit warning should be among them.
    const alerts: string[] = [];
    try {
      // Start the watcher. It should pause on the usage limit.
      stop = supervise(db, owner, true, (msg) => alerts.push(msg));
      await expect
        .poll(() => alerts.at(-1), { timeout: 5000 })
        .toContain("usage limit");
      expect(limit).toHaveBeenCalledTimes(1);
      expect((await season()).data()).toEqual(stable);
      expect((await getDocFromServer(publicRef)).data()).toEqual(priorBoard);
      expect((await getDocFromServer(auditRef)).exists()).toBe(false);
      expect(
        (await getDocFromServer(doc(db, "operations/" + exchange.id))).exists(),
      ).toBe(false);
      expect(
        (await getDocFromServer(doc(db, "requests/" + owner))).get("pendingAt"),
      ).toBeTruthy();
    } finally {
      stop();
      limit.mockRestore();
    }
    stop = supervise(db, owner, true, (msg) => {
      if (msg) failures.push(msg);
    });

    // Reconnect and process the exchange. It now completes once.
    expect(await send(db, owner, exchange)).toEqual({ revision: ++revision });
    expect((await getDocFromServer(auditRef)).get("revision")).toBe(revision);

    // Check the seats, payments and audit after the swap.
    const changed = await season();
    expect(changed.get("payments")).toMatchObject([
      { reference: "SC-909", player: from.id, seat: right },
      { reference: "SC-910", player: to.id, seat: left },
    ]);
    expect(changed.get("seats")[left]).toBe(to.id);
    expect(changed.get("seats")[right]).toBe(from.id);
    expect(
      (await getDocFromServer(doc(from.db, base + "/entries/" + from.id))).get(
        "desk.seat",
      ),
    ).toBe("Q" + (Math.floor(right / 2) + 1));
    expect(
      (await getDocFromServer(doc(db, historyPath(tids[0])))).data(),
    ).toEqual(complete.data());

    // The samples are confirmed and the week is locked. Then check the player's desk.
    await act({ kind: "confirmSamples" });
    await act({ kind: "lock" });
    const playerDesk = doc(from.db, base + "/entries/" + from.id);
    const seen = (await getDocFromServer(playerDesk)).get("desk.revision");
    expect(seen).toBe(revision);

    // An incident is logged, but the player's desk view does not change.
    await act({ kind: "incident", reason: "Check lighting before play" });
    expect((await getDocFromServer(playerDesk)).get("desk.revision")).toBe(
      seen,
    );

    // An emergency swap. A stale revision is refused, and the current one is accepted.
    const emergency = {
      kind: "swap",
      seat: left,
      reason: "Emergency transport change",
    } as const;
    await expect(
      send(from.db, from.id, {
        id: randomUUID(),
        revision: seen - 1,
        week,
        action: emergency,
      }),
    ).rejects.toThrow("event changed");
    expect(
      await send(from.db, from.id, {
        id: randomUUID(),
        revision: seen,
        week,
        action: emergency,
      }),
    ).toEqual({ revision: ++revision });

    // The other player accepts the urgent swap, then staff approve it.
    const urgent = revision;
    await act(
      { kind: "respond", proposal: urgent, accept: true },
      to.db,
      to.id,
    );
    await act({
      kind: "reviewSwap",
      proposal: urgent,
      approve: true,
      reason: "Verified transport change",
    });
    expect((await season()).get("seats")).toEqual(original);
    expect((await season()).get("pot")).toBe(200);

    // The incident is resolved.
    await act({ kind: "resolve", id: seen + 1, reason: "Lighting checked" });

    // Helper: two or more players send competing actions. Exactly one may win.
    const compete = async (
      actors: { id: string; db: Firestore; action: Action }[],
    ) => {
      const attempts = await Promise.all(
        actors.map(async (actor) => ({
          actor,
          cmd: {
            id: randomUUID(),
            week,
            revision:
              actor.action.kind === "swap"
                ? (
                    await getDocFromServer(
                      doc(actor.db, base + "/entries/" + actor.id),
                    )
                  ).get("desk.revision")
                : revision,
            action: actor.action,
          },
        })),
      );
      const outcomes = await Promise.allSettled(
        attempts.map(({ actor, cmd }) => send(actor.db, actor.id, cmd)),
      );
      const winner = outcomes.findIndex((r) => r.status === "fulfilled");
      expect(winner).toBeGreaterThanOrEqual(0);
      expect(outcomes[winner]).toEqual({
        status: "fulfilled",
        value: { revision: ++revision },
      });
      expect(outcomes[1 - winner]).toMatchObject({
        status: "rejected",
        reason: expect.any(RejectedRequest),
      });
      for (const [i, { cmd }] of attempts.entries()) {
        const saved = await getDocFromServer(doc(db, "operations/" + cmd.id));
        const audit = await getDocFromServer(
          doc(db, base + "/weeks/" + week + "/audit/" + cmd.id),
        );
        expect(saved.exists()).toBe(i === winner);
        expect(audit.exists()).toBe(i === winner);
        if (i === winner) expect(audit.get("revision")).toBe(revision);
      }
      return attempts[winner].actor;
    };

    // Two compatible players compete for one partner. Only the winning
    // proposal may be consented to and neither changes the original seats.
    const qualifier = (id: string) => Math.floor(original.indexOf(id) / 2);
    const partner = peers.find((p) =>
      peers.every((q) => p === q || qualifier(q.id) !== qualifier(p.id)),
    )!;
    const applicants = peers.filter((p) => p !== partner);
    const sharedSeat = original.indexOf(partner.id);
    const sender = await compete(
      applicants.map((p) => ({
        ...p,
        action: { ...emergency, seat: sharedSeat },
      })),
    );
    const competingProposal = revision;
    const offers = (await season())
      .get("proposals")
      .filter((r: { state: string }) => r.state === "Offered");
    expect(offers).toMatchObject([
      { proposal: competingProposal, first: sender.id, second: partner.id },
    ]);
    await act(
      { kind: "respond", proposal: competingProposal, accept: true },
      partner.db,
      partner.id,
    );
    const beforeRace = await season();
    expect(beforeRace.get("seats")).toEqual(original);

    // A staff attendance decision and approval both saw the same seats.
    // If attendance wins the pending exchange must close in the same commit.
    const paidId = [sender.id, partner.id].find(
      (id) => id === from.id || id === to.id,
    )!;
    const winningDecision = await compete([
      { id: owner, db, action: { ...approve, proposal: competingProposal } },
      {
        id: "demo-staff",
        db: staff,
        action: {
          kind: "attendance",
          fixture: qualifier(paidId),
          side: original.indexOf(paidId) % 2 ? "b" : "a",
          present: true,
        },
      },
    ]);

    // Check the final seats, proposal state, payments and public board.
    const final = await season();
    const moved = winningDecision.id === owner;
    const expected = [...original];
    if (moved) {
      expected[sharedSeat] = sender.id;
      expected[original.indexOf(sender.id)] = partner.id;
    }
    expect(final.get("seats")).toEqual(expected);
    expect(final.get("proposals").at(-1).state).toBe(
      moved ? "Approved" : "Expired",
    );
    expect(final.get("payments")).toEqual(
      beforeRace.get("payments").map((p: { player: string }) => ({
        ...p,
        seat: expected.indexOf(p.player),
      })),
    );
    expect(final.get("pot")).toBe(200);
    expect((await getDocFromServer(publicRef)).get("matches")).toEqual(
      final.get("fixtures"),
    );

    // An absent player cannot be charged an advance payment.
    const seat = expected.findIndex((id) => id !== from.id && id !== to.id);
    await act({
      kind: "attendance",
      fixture: Math.floor(seat / 2),
      side: seat % 2 ? "b" : "a",
      present: false,
    });
    const beforeCharge = (await season()).data();
    const reference = "SC-ABSENT";
    await expect(
      send(db, owner, {
        id: randomUUID(),
        week,
        revision,
        action: { kind: "prepay", seat, reference },
      }),
    ).rejects.toBeInstanceOf(RejectedRequest);
    expect((await season()).data()).toEqual(beforeCharge);
    expect(
      (
        await getDocFromServer(
          doc(db, "advanceReceipts/" + (await digest(reference))),
        )
      ).exists(),
    ).toBe(false);

    // No watcher reported a failure during the whole run.
    expect(failures).toEqual([]);
  } finally {
    // Clean up: stop the watchers, then delete the test records.
    traffic?.stop();
    stopPeer();
    stop();
    await env.withSecurityRulesDisabled(async (ctx) => {
      // Delete the test records, so the emulator is left as it was.
      const sys = ctx.firestore();
      for (const path of [
        "requests",
        "operations",
        "advanceReceipts",
        "statements",
        "history",
        "tournaments",
        "clubAudit",
        ...tids.flatMap((id) => [
          eventPath(id) + "/views",
          eventPath(id) + "/entries",
          eventPath(id) + "/weeks/2027-02-08/audit",
          eventPath(id) + "/weeks/2027-02-22/audit",
        ]),
      ]) {
        const docs = await sys.collection(path).get();
        await Promise.all(docs.docs.map((d) => d.ref.delete()));
      }
      for (const id of ["test-river", "test-lake", "test-hill"])
        await sys.doc(memberPath(id)).delete();
      for (const id of tids) await sys.doc(boardPath(id)).delete();
      await sys.doc(controlPath).delete();
      await sys.doc(topTenPath).delete();
      await sys.doc(ratingsPath).delete();

      // Put back the starting public data.
      for (const old of [seeded, ...previous])
        if (old.exists()) await sys.doc(old.ref.path).set(old.data()!);
    });

    // Close the emulator connection.
    await env.cleanup();
  }
}, 90000);
