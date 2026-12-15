// Checks that the owner trial keeps setup and decisions private, with and without the background worker.
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertFails,
} from "@firebase/rules-unit-testing";
import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { Firestore } from "firebase/firestore";
import { ownerRules } from "../scripts/owner-rules";
import { tournamentId } from "../src/domain/tournaments";
import {
  boardPath,
  eventPath,
  historyPath,
  tournamentPath,
} from "../src/app/paths";

import { ownerProcessorRules } from "../scripts/worker-rules";

it.each([false, true])(
  "keeps setup and decisions isolated in the owner trial (worker %s)",
  async (worker) => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");

    // A separate emulator project ensures these rules never replace the ordinary suite's rules.
    const env = await initializeTestEnvironment({
      projectId: "demo-crinkly-owner-trial",
      firestore: {
        host: "127.0.0.1",
        port: 18588,
        rules: worker
          ? ownerProcessorRules(readFileSync("firestore.rules", "utf8"), true)
          : ownerRules(readFileSync("firestore.rules", "utf8")),
      },
    });

    // Document paths used by the trial.
    const root = "trials/owner/";
    const install = root + "publicCompetitions/installation";
    // The first request creates the tournament, so its id is known before it is sent.
    const firstRequest = randomUUID();
    const tid = tournamentId("2027-02-08", firstRequest);
    const board = root + boardPath(tid);
    const nominee = root + "internal/setup";
    const member = root + "members/";
    const email = "nominee@example.test";

    // Helper: a signed-in user with the given email and sign-in provider.
    const client = (
      uid: string,
      address: string,
      provider: "google.com" | "password" = "google.com",
      verified = true,
    ) =>
      env
        .authenticatedContext(uid, {
          email: address,
          email_verified: verified,
          firebase: { sign_in_provider: provider, identities: {} },
        })
        .firestore();
    try {
      // Start from empty, then seed the owner's setup data with rules off.
      await env.clearFirestore();
      await env.withSecurityRulesDisabled(async (ctx) => {
        const admin = ctx.firestore();
        const batch = admin.batch();
        batch.set(admin.doc(root + "internal/access"), { ownerEmail: email });
        if (worker)
          batch.set(admin.doc(root + "internal/processor"), {
            uid: "machine",
            enabled: true,
          });
        batch.set(admin.doc(nominee), { ownerEmail: email });
        batch.set(admin.doc(install), {
          published: true,
          ready: false,
          demo: false,
        });
        batch.set(admin.doc(board), { published: true, matches: [] });
        for (const edition of ["staff", "organiser"])
          batch.set(admin.doc(root + "handbooks/" + edition), {
            edition,
            pages: "[]",
          });
        await batch.commit();
      });

      // Four users to try: the owner, another user, a guest and a broken login.
      const owner = client("owner", email);
      const other = client("other", "other@example.test");
      const guest = env.unauthenticatedContext().firestore();
      expect((await guest.doc(install).get()).get("ready")).toBe(false);

      // None of these users may read the trial data or change setup.
      for (const user of [
        guest,
        other,
        client("local", email, "password"),
        client("unverified", email, "google.com", false),
      ]) {
        await assertFails(user.doc(board).get());
        await assertFails(user.doc(root + "internal/access").get());
        await assertFails(user.doc(install).update({ ready: true }));
      }

      // Switch the app into owner-trial mode for the steps below.
      vi.stubEnv("MODE", "owner-trial");
      const { ownerTrial } = await import("../src/app/data");
      expect(ownerTrial).toBe(true);
      const { enrol, submit } = await import("../src/processor/requests");
      const { supervise } = await import("../src/processor/organiser");
      const db = owner as unknown as Firestore;

      // The owner enrols as the organiser.
      await enrol(db, "owner", email, true);

      // Only the owner can read the handbooks.
      for (const edition of ["staff", "organiser"]) {
        const path = root + "handbooks/" + edition;
        expect((await owner.doc(path).get()).get("edition")).toBe(edition);
        await assertFails(other.doc(path).get());
        await assertFails(
          env.unauthenticatedContext().firestore().doc(path).get(),
        );
        await assertFails(owner.doc(path).delete());
      }

      // The owner is the organiser of the trial event.
      expect((await owner.doc(member + "owner").get()).get("role")).toBe(
        "organiser",
      );

      // The owner sees the trial board, but not the real competition.
      expect((await owner.doc(board).get()).get("matches")).toEqual([]);
      await assertFails(owner.doc(boardPath(tid)).get());

      // The owner cannot change who the owner is.
      await assertFails(
        owner
          .doc(root + "internal/access")
          .set({ ownerEmail: "other@example.test" }),
      );

      // Guests and other users cannot read the board or make themselves members.
      await assertFails(guest.doc(board).get());
      await assertFails(other.doc(board).get());
      await assertFails(
        other.doc(member + "other").set({
          email: "other@example.test",
          role: "player",
          adultConfirmed: true,
        }),
      );

      // Other users cannot read the owner's membership.
      await assertFails(other.doc(member + "owner").get());

      // Messages from the independent checks. Empty means the check passed.
      const checks: string[] = [];
      const machine = env
        .authenticatedContext("machine", {
          crinklyProcessor: true,
          email_verified: false,
          firebase: { sign_in_provider: "custom", identities: {} },
        })
        .firestore();

      // The worker cannot read the season, handbooks, community settings or requests.
      if (worker) {
        await assertFails(machine.doc(tournamentPath(tid)).get());
        await assertFails(machine.doc(root + "handbooks/staff").get());
        await assertFails(machine.doc(root + "club/community").get());
        await assertFails(
          owner
            .collection(root + "requests")
            .limit(1)
            .get(),
        );
        await assertFails(machine.collection(member.slice(0, -1)).get());
      }

      // Start the independent checker. It reads back each write.
      const stop = supervise(
        worker ? (machine as unknown as Firestore) : db,
        worker ? { worker: "machine" } : "owner",
        true,
        (reason) => checks.push(reason),
      );
      try {
        // Run the setup actions, checking each one is accepted.
        let revision = 0;
        let processed = 0;
        for (const action of [
          {
            kind: "create",
            name: "Trial Cup",
            monday: "2027-02-08",
            allowOverlap: false,
          },
          { kind: "fill" },
          { kind: "draw" },
          { kind: "release" },
          { kind: "confirmSamples" },
          { kind: "prepay", seat: 0, reference: "trial-123" },
        ]) {
          const result = await submit(db, "owner", {
            id: revision ? randomUUID() : firstRequest,
            week: revision ? "2027-02-08" : "",
            revision,
            ...(revision ? { tournament: tid } : {}),
            action,
          });
          processed++;
          expect(result, checks.join(",")).toEqual({ revision: ++revision });
        }

        // The board must show fifteen matches, and the pot must be 100.
        expect((await owner.doc(board).get()).get("matches")).toHaveLength(15);
        expect(
          (await owner.doc(root + eventPath(tid) + "/views/prizes").get()).get(
            "pot",
          ),
        ).toBe(100);
        if (worker) {
          // Rehearse an abandoned event with one genuine played qualifier.
          // The qualifier winner misses Friday and the other player takes credit.
          // Only the worker may read a tournament's private state.
          let current = tid;
          const season = {
            get: () => machine.doc(root + tournamentPath(current)).get(),
          };
          const send = async (action: import("../src/domain/desk").Action) => {
            const created = action.kind === "create";
            const id = randomUUID();
            const result = await submit(db, "owner", {
              id,
              week: created ? "" : "2027-02-08",
              revision: created ? 0 : revision,
              ...(created ? {} : { tournament: current }),
              action,
            });
            processed++;
            expect(
              result,
              action.kind + " " + checks.filter(Boolean).join(","),
            ).toEqual({ revision: created ? 1 : ++revision });
            if (created) {
              revision = 1;
              current = tournamentId(action.monday, id);
            }
          };

          // Pay for seat 1, then play the qualifier.
          await send({ kind: "prepay", seat: 1, reference: "TRIAL-456" });
          await send({ kind: "lock" });
          for (const side of ["a", "b"] as const)
            await send({ kind: "check", side, present: true });
          await send({ kind: "break" });
          for (let i = 0; i < 2; i++)
            await send({ kind: "frame", side: "a", margin: 2, reason: null });
          await send({ kind: "approve" });

          // Seven rounds where both players are absent. Each becomes a vacancy.
          for (let i = 1; i < 8; i++) {
            for (const side of ["a", "b"] as const)
              await send({ kind: "check", side, present: false });
            await send({
              kind: "vacancy",
              reason: "Both absent at qualifying check-in",
            });
          }

          // Record one attendance as absent.
          await send({
            kind: "attendance",
            fixture: 8,
            side: "a",
            present: false,
          });

          // Six more empty places, with no eligible player.
          for (let i = 8; i < 14; i++)
            await send({
              kind: "vacancy",
              reason: "No eligible player after check-in",
            });
          await send({
            kind: "finalReview",
            winner: null,
            reason: "Both places empty",
          });

          // The pot is zero, and the two payments are due.
          const summary = await season.get();
          expect(summary.get("pot")).toBe(0);
          expect(summary.get("frames")).toHaveLength(2);
          expect(summary.get("payments")).toMatchObject([
            { state: "Refund due" },
            { state: "Choice due" },
          ]);

          // Settle one payment with a credit, and refund the other.
          await send({
            kind: "recordSettlement",
            reference: "TRIAL-456",
            choice: "Credit",
            reason: "Player requested next entry",
          });
          await send({ kind: "refund", reference: "TRIAL-123" });

          // Rebuild the history, then finish the event.
          await send({ kind: "rebuild" });
          await send({ kind: "finish" });

          // The event is abandoned, so its top ten is empty.
          expect((await season.get()).get("phase")).toBe("Abandoned");
          expect(
            (await owner.doc(root + "club/topTen").get()).get("players"),
          ).toEqual([]);

          // A new tournament starts with one credit carried over.
          await send({
            kind: "create",
            name: "Second Cup",
            monday: "2027-02-22",
            allowOverlap: false,
          });
          expect((await season.get()).get("credits")).toHaveLength(1);
          expect(
            (await machine.doc(root + historyPath(tid)).get()).get("phase"),
          ).toBe("Abandoned");
        }

        // Empty messages acknowledge successful independent readbacks.
        await vi.waitFor(
          () => expect(checks).toEqual(Array(processed).fill("")),
          {
            timeout: 5000,
          },
        );
      } finally {
        stop();
      }
    } finally {
      vi.unstubAllEnvs();
      await env.cleanup();
    }
  },
  90000,
);
