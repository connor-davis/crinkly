// Checks the rules for saved devices and the inbox: who may read, create, change and delete, and who is refused.
import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { workerRules } from "../scripts/worker-rules";

// A signed-in Google account.
const asUser = (env: RulesTestEnvironment, uid: string) =>
  env
    .authenticatedContext(uid, {
      email_verified: true,
      email: uid + "@example.test",
      firebase: { sign_in_provider: "google.com", identities: {} },
    })
    .firestore() as unknown as Firestore;

// The background worker. It is not a member.
const asWorker = (env: RulesTestEnvironment) =>
  env
    .authenticatedContext("queue-worker", {
      crinklyProcessor: true,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;

// A device record as a browser would save it.
const device = (n: number, createdAt: Timestamp = Timestamp.now()) => ({
  endpoint: "https://push.example/send/" + n,
  keys: { p256dh: "p256dh-" + n, auth: "auth-" + n },
  createdAt,
});

// A message as the worker writes it.
const message = (extra: object = {}) => ({
  title: "Will you be there?",
  body: "Playing on 2027-02-08.",
  link: "/app/player/entry?t=x",
  at: serverTimestamp(),
  read: false,
  ...extra,
});

it("lets a member keep a few devices of their own, and nobody else touch them", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db
        .doc("internal/processor")
        .set({ enabled: true, uid: "queue-worker" });
      for (const [uid, data] of Object.entries({
        me: { role: "player" },
        other: { role: "player" },
        gone: { role: "player", erased: true },
      }))
        await db
          .doc("members/" + uid)
          .set({ ...data, email: uid + "@example.test" });
    });
    const me = asUser(env, "me");
    const other = asUser(env, "other");
    const worker = asWorker(env);
    const nobody = env
      .unauthenticatedContext()
      .firestore() as unknown as Firestore;
    const mine = (db: Firestore) => doc(db, "pushSubscriptions/me");

    // The owner may save one to five devices, each with the exact shape.
    await assertSucceeds(setDoc(mine(me), { endpoints: [device(1)] }));
    await assertSucceeds(
      setDoc(mine(me), { endpoints: [1, 2, 3, 4, 5].map((n) => device(n)) }),
    );
    for (const bad of [
      { endpoints: [] },
      { endpoints: [1, 2, 3, 4, 5, 6].map((n) => device(n)) },
      { endpoints: [{ ...device(1), endpoint: "http://push.example/x" }] },
      {
        endpoints: [
          { ...device(1), endpoint: "https://x/" + "a".repeat(1000) },
        ],
      },
      { endpoints: [{ ...device(1), extra: true }] },
      { endpoints: [{ ...device(1), keys: { p256dh: "p" } }] },
      { endpoints: [{ ...device(1), keys: { ...device(1).keys, more: "x" } }] },
      { endpoints: [{ ...device(1), keys: { p256dh: 1, auth: "a" } }] },
      {
        endpoints: [device(1, Timestamp.fromMillis(Date.now() + 172_800_000))],
      },
      {
        endpoints: [device(1, Timestamp.fromMillis(Date.now() - 172_800_000))],
      },
      { endpoints: [{ ...device(1), createdAt: "now" }] },
      { endpoints: [device(1)], extra: 1 },
    ])
      await assertFails(setDoc(mine(me), bad));

    // An older device may stay, since its time was valid when it was saved.
    const old = device(7, Timestamp.fromMillis(Date.now() - 86_400_000));
    await env.withSecurityRulesDisabled((ctx) =>
      ctx
        .firestore()
        .doc("pushSubscriptions/me")
        .set({ endpoints: [old] }),
    );
    await assertSucceeds(setDoc(mine(me), { endpoints: [old, device(8)] }));
    await assertFails(
      setDoc(mine(me), {
        endpoints: [{ ...old, endpoint: "https://push.example/send/changed" }],
      }),
    );
    await assertSucceeds(getDoc(mine(me)));

    // Another member, someone signed out and an erased member can do nothing with it.
    for (const db of [other, nobody]) {
      await assertFails(getDoc(mine(db)));
      await assertFails(setDoc(mine(db), { endpoints: [device(1)] }));
      await assertFails(updateDoc(mine(db), { endpoints: [device(1)] }));
      await assertFails(deleteDoc(mine(db)));
    }
    await assertFails(
      getDocs(query(collection(other, "pushSubscriptions"), limit(10))),
    );
    await assertFails(
      getDocs(query(collection(nobody, "pushSubscriptions"), limit(10))),
    );
    await assertFails(
      getDocs(query(collection(me, "pushSubscriptions"), limit(10))),
    );
    await assertFails(
      setDoc(doc(asUser(env, "gone"), "pushSubscriptions/gone"), {
        endpoints: [device(1)],
      }),
    );

    // The worker may read and list them, and only ever remove devices.
    await assertSucceeds(getDoc(mine(worker)));
    await assertSucceeds(
      getDocs(query(collection(worker, "pushSubscriptions"), limit(10))),
    );
    await assertFails(
      setDoc(doc(worker, "pushSubscriptions/new"), { endpoints: [device(1)] }),
    );
    await assertFails(
      updateDoc(mine(worker), { endpoints: [old, device(8), device(9)] }),
    );
    await assertFails(updateDoc(mine(worker), { endpoints: [device(9)] }));
    await assertSucceeds(updateDoc(mine(worker), { endpoints: [old] }));
    await assertSucceeds(deleteDoc(mine(worker)));

    // The owner can delete their own.
    await assertSucceeds(setDoc(mine(me), { endpoints: [device(1)] }));
    await assertSucceeds(deleteDoc(mine(me)));
  } finally {
    await env.cleanup();
  }
}, 30000);

it("lets the worker write messages, and the member read them and mark them read, nothing else", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db
        .doc("internal/processor")
        .set({ enabled: true, uid: "queue-worker" });
      for (const [uid, role] of [
        ["me", "player"],
        ["other", "player"],
        ["boss", "organiser"],
      ])
        await db
          .doc("members/" + uid)
          .set({ role, email: uid + "@example.test" });
    });
    const me = asUser(env, "me");
    const other = asUser(env, "other");
    const boss = asUser(env, "boss");
    const worker = asWorker(env);
    const nobody = env
      .unauthenticatedContext()
      .firestore() as unknown as Firestore;
    const at = (db: Firestore, uid: string, id: string) =>
      doc(db, "inbox/" + uid + "/messages/" + id);
    const folder = (db: Firestore, uid: string) =>
      collection(db, "inbox/" + uid + "/messages");

    // Only the worker creates messages, with exactly the allowed fields.
    await assertSucceeds(setDoc(at(worker, "me", "m1"), message()));
    await assertSucceeds(setDoc(at(worker, "me", "m2"), message()));
    for (const bad of [
      message({ read: true }),
      message({ extra: 1 }),
      message({ at: Timestamp.now() }),
      message({ link: "https://evil.example/" }),
      message({ title: "" }),
      message({ body: "x".repeat(301) }),
    ])
      await assertFails(setDoc(at(worker, "me", "bad"), bad));
    for (const db of [me, other, boss, nobody])
      await assertFails(setDoc(at(db, "me", "m3"), message()));

    // The owner reads their own, at most a hundred at a time. Others and signed-out visitors cannot.
    await assertSucceeds(getDoc(at(me, "me", "m1")));
    expect(
      (await assertSucceeds(getDocs(query(folder(me, "me"), limit(100))))).size,
    ).toBe(2);
    await assertFails(getDocs(query(folder(me, "me"), limit(101))));
    await assertFails(getDocs(folder(me, "me")));
    for (const db of [other, boss, nobody]) {
      await assertFails(getDoc(at(db, "me", "m1")));
      await assertFails(getDocs(query(folder(db, "me"), limit(10))));
    }

    // The worker may read one and list up to two hundred, to check for repeats and to trim.
    await assertSucceeds(getDoc(at(worker, "me", "m1")));
    await assertSucceeds(getDocs(query(folder(worker, "me"), limit(200))));
    await assertFails(getDocs(query(folder(worker, "me"), limit(201))));

    // The owner may only mark a message read. Nobody else may change it.
    await assertFails(updateDoc(at(me, "me", "m1"), { read: false }));
    await assertFails(updateDoc(at(me, "me", "m1"), { title: "Changed" }));
    await assertFails(
      updateDoc(at(me, "me", "m1"), { read: true, title: "Changed" }),
    );
    for (const db of [other, boss, nobody, worker])
      await assertFails(updateDoc(at(db, "me", "m1"), { read: true }));
    await assertSucceeds(updateDoc(at(me, "me", "m1"), { read: true }));

    // Only the worker deletes, when it trims.
    for (const db of [me, other, boss, nobody])
      await assertFails(deleteDoc(at(db, "me", "m2")));
    await assertSucceeds(deleteDoc(at(worker, "me", "m2")));
  } finally {
    await env.cleanup();
  }
});
