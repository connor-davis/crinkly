// Checks that backups are readable only by the backup account, and that a backup seals, opens and restores safely.
import { it, expect } from "vitest";
import {
  initializeTestEnvironment,
  assertFails,
} from "@firebase/rules-unit-testing";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { workerRules } from "../scripts/worker-rules";
import {
  root,
  snapshot,
  seal,
  unseal,
  validate,
  accountId,
} from "../scripts/snapshot";
import { rehearse } from "../scripts/recover-backup";

// The two made-up tournaments in the sample data: one running and one archived.
const live = "2027-01-11-abcdef";
const old = "2026-12-07-123456";

it("uses bounded read access and restores a typed encrypted snapshot to an empty emulator", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");

  // A separate test project that the backup is restored into.
  const restore = await initializeTestEnvironment({
    projectId: "demo-crinkly-restore",
    firestore: { host: "127.0.0.1", port: 18588 },
  });
  try {
    await restore.clearFirestore();

    // Made-up sample data that the backup should hold.
    const fixture: Record<string, unknown> = {
      "internal/backup": { enabled: true, uid: accountId },
      ["tournaments/" + live]: { monday: "2027-01-11", revision: 1, pot: 100 },
      ["history/" + old]: { monday: "2026-12-07", phase: "Complete" },
      "publicCompetitions/installation": { ready: true, published: true },
      ["publicCompetitions/" + live]: { published: true, phase: "Playing" },
      ["registrationWindows/" + live]: { open: true },
      ["events/" + live + "/entries/entrant"]: { summary: "Entered" },
      ["events/" + live + "/views/organiser"]: { summary: "Organiser" },
      "series/abcdef": {
        id: "abcdef",
        name: "Winter Cup",
        standings: [{ name: "Backup Player", wins: 2 }],
        players: ["entrant"],
      },
      "publicSeries/abcdef": {
        id: "abcdef",
        name: "Winter Cup",
        standings: [{ name: "Backup Player", wins: 2 }],
      },
      "members/owner": { role: "organiser" },
      "members/staff": { role: "staff" },
      "members/entrant": { role: "player" },

      // A removed member is exactly a role, an erased flag and a time. The audit record holds no personal details.
      "members/gone": {
        role: "player",
        erased: true,
        erasedAt: new Date("2027-01-12T10:00:00.000Z"),
      },
      "erasureAudit/op": {
        uid: "gone",
        operator: "owner",
        operation: "op",
        counts: { states: 2 },
      },
      "statements/entrant": {
        [live]: {
          revision: 1,
          fee: { reference: "RECEIPT-TEST", amount: 100 },
        },
      },
      "handbooks/staff": { edition: "staff" },
      "handbooks/organiser": { edition: "organiser" },
      "club/ratings": {
        players: [{ rating: 1514.22, frames: 5 }],
      },
      "club/community": { value: "synthetic invite" },
      "operations/op": {
        week: "2027-01-11",
        tournament: live,
        at: new Date("2027-01-11T18:00:00.000Z"),
      },
      ["events/" + live + "/weeks/2027-01-11/audit/op"]: {
        actor: "Example",
        revision: 1,
      },

      // A club-wide operation has no tournament, and its audit record sits apart.
      "operations/club": {
        week: "",
        at: new Date("2027-01-11T19:00:00.000Z"),
      },
      "clubAudit/club": { actor: "Example", revision: 1 },
      "trials/owner/operations/example": { private: true },
    };

    // Use a different emulator project from any other suite.
    const isolated = await initializeTestEnvironment({
      projectId: "demo-crinkly-archive",
      firestore: {
        host: "127.0.0.1",
        port: 18588,
        rules: workerRules(readFileSync("firestore.rules", "utf8")),
      },
    });
    try {
      await isolated.clearFirestore();

      // Load the sample data, bypassing the security rules.
      await isolated.withSecurityRulesDisabled(async (ctx) => {
        for (const [path, data] of Object.entries(fixture))
          await ctx
            .firestore()
            .doc(path)
            .set(data as Record<string, unknown>);
      });

      // Sign in as the backup account. Its access is limited.
      const db = isolated
        .authenticatedContext(accountId, {
          crinklyBackup: true,
          firebase: { sign_in_provider: "custom", identities: {} },
        })
        .firestore();

      // Reads are capped at 40 documents. Writes are refused.
      const members = "members";
      expect((await db.collection(members).limit(40).get()).size).toBe(4);
      expect((await db.collection("statements").limit(40).get()).size).toBe(1);

      // Tournament states, archives and per-tournament records are covered too.
      for (const [path, size] of [
        ["tournaments", 1],
        ["history", 1],
        ["series", 1],
        ["publicSeries", 1],
        ["publicCompetitions", 2],
        ["registrationWindows", 1],
        ["events/" + live + "/entries", 1],
        ["events/" + live + "/views", 1],
        ["events/" + live + "/weeks/2027-01-11/audit", 1],
        ["clubAudit", 1],
        ["erasureAudit", 1],
      ] as const)
        expect((await db.collection(path).limit(40).get()).size).toBe(size);

      // The backup account cannot change anything.
      await assertFails(db.doc("tournaments/" + live).update({ pot: 0 }));

      // Private owner data is out of reach for the backup account.
      await assertFails(
        db.collection("trials/owner/operations").limit(40).get(),
      );

      // Reads above the cap are refused.
      await assertFails(db.collection(members).limit(41).get());

      // Signed-out visitors cannot read at all.
      await assertFails(
        isolated
          .unauthenticatedContext()
          .firestore()
          .collection(members)
          .limit(40)
          .get(),
      );

      // Export a snapshot of the sample data through the emulator.
      const data = await snapshot(
        "demo-crinkly-archive",
        async (endpoint, body) => {
          expect(endpoint.startsWith(root("demo-crinkly-archive"))).toBe(true);
          const res = await fetch("http://127.0.0.1:18588/v1/" + endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer owner",
            },
            body: JSON.stringify(body),
          });
          expect(res.status).toBe(200);
          return res.json();
        },
        2,
      );

      // Two sample documents are left out of the snapshot on purpose.
      expect(data.documents).toHaveLength(Object.keys(fixture).length - 2);

      const missingSeries = structuredClone(data);
      delete missingSeries.counts.series;
      expect(() => validate(missingSeries)).toThrow();
      expect(data.counts.publicSeries).toBe(1);

      // Make a key pair for sealing the backup.
      const keys = generateKeyPairSync("rsa", {
        modulusLength: 3072,
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
        publicKeyEncoding: { type: "spki", format: "pem" },
      });

      // An older backup has no statement counts. It fails until they are removed.
      const legacy = structuredClone(data);
      delete legacy.counts["statements"];
      expect(() => validate(legacy)).toThrow();
      legacy.documents = legacy.documents.filter(
        (d) => !d.name.includes("/statements/"),
      );
      validate(legacy);

      // Seal the backup. The plain text must not show the private note.
      const sealed = seal(data, Buffer.from(keys.publicKey));
      expect(sealed.includes("synthetic invite")).toBe(false);

      // Open the sealed backup, rehearse the restore, and compare it with the original.
      const restored = unseal(sealed, Buffer.from(keys.privateKey));
      await rehearse(restored);
      expect(restored).toEqual(data);

      // A removed member that still holds an email is not a valid backup.
      const leaky = structuredClone(restored);
      const gone = leaky.documents.find((d) =>
        d.name.endsWith("/members/gone"),
      )!;
      gone.fields!.email = { stringValue: "left@example.test" };
      expect(() => validate(leaky)).toThrow();

      // The erased marker is accepted only on a removed member's receipt.
      const marked = (uid: string) => {
        const copy = structuredClone(restored);
        const op = copy.documents.find((d) =>
          d.name.endsWith("/operations/op"),
        )!;
        op.fields = {
          ...op.fields,
          uid: { stringValue: uid },
          fingerprint: { stringValue: "erased" },
        };
        return copy;
      };
      validate(marked("gone"));
      expect(() => validate(marked("entrant"))).toThrow();

      // A single changed byte must stop the backup from opening.
      sealed[sealed.length - 19] ^= 1;
      expect(() => unseal(sealed, Buffer.from(keys.privateKey))).toThrow();

      // Without the audit records, the restore must fail validation.
      restored.documents = restored.documents.filter(
        (d) => !d.name.includes("/audit/"),
      );
      expect(() => validate(restored)).toThrow();

      // Turn the backup off. The backup account must then lose read access.
      await isolated.withSecurityRulesDisabled(async (ctx) =>
        ctx.firestore().doc("internal/backup").update({ enabled: false }),
      );
      await assertFails(db.collection(members).limit(40).get());
    } finally {
      await isolated.cleanup();
    }
  } finally {
    await restore.clearFirestore();
    await restore.cleanup();
  }
}, 60000);
