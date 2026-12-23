// Runs message delivery against isolated Firestore rules: a due notice reaches the inbox once, dead devices go, old messages are trimmed.
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { workerRules } from "../scripts/worker-rules";
import { answerWindow, askedPlayers } from "../src/domain/dayCheck";
import {
  deliverDue,
  inboxSize,
  messageId,
  trim,
  type Device,
  type Push,
} from "../src/processor/notify";
import { night } from "./helpers/matchNight";

// A push sender that records what it was given. Devices listed in `fail` are refused with that status.
function recorder(fail: Record<string, number> = {}) {
  const sent: { device: Device; payload: string; expiresAt?: number }[] = [];
  const push: Push = {
    send: async (device, payload, expiresAt) => {
      sent.push({ device, payload, expiresAt });
      const statusCode = fail[device.endpoint];
      if (statusCode) throw Object.assign(new Error("refused"), { statusCode });
    },
  };
  return { push, sent };
}

// Opens the test project with the worker rules, and returns the worker's connection.
async function open() {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled((ctx) =>
    ctx
      .firestore()
      .doc("internal/processor")
      .set({ enabled: true, uid: "queue-worker" }),
  );
  const machine = env
    .authenticatedContext("queue-worker", {
      crinklyProcessor: true,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;
  return { env, machine };
}

// The ids of the messages in one inbox, read as the worker.
const inbox = async (db: Firestore, uid: string) =>
  (
    await getDocsFromServer(
      query(collection(db, "inbox/" + uid + "/messages"), limit(200)),
    )
  ).docs;

// Saves devices for a member, with the rules off.
const subscribe = (
  env: RulesTestEnvironment,
  uid: string,
  endpoints: string[],
) =>
  env.withSecurityRulesDisabled((ctx) =>
    ctx
      .firestore()
      .doc("pushSubscriptions/" + uid)
      .set({
        endpoints: endpoints.map((endpoint) => ({
          endpoint,
          keys: { p256dh: "p", auth: "a" },
          createdAt: Timestamp.now(),
        })),
      }),
  );

it("puts a due day-before notice in the inbox exactly once across two runs, and pushes it once", async () => {
  const { env, machine } = await open();
  try {
    const state = night();
    const uid = askedPlayers(state, state.monday)[0];
    const now = answerWindow(state, state.monday).open + 1000;
    await subscribe(env, uid, ["https://push.example/one"]);
    const { push, sent } = recorder();

    // The first run saves the message and pushes it. The second run, with no memory of the first, does neither.
    await deliverDue(machine, push, [state], now);
    await deliverDue(machine, push, [state], now);

    const check = (await inbox(machine, uid)).filter(
      (d) => d.get("title") === "Will you be there?",
    );
    expect(check).toHaveLength(1);
    expect(check[0].id).toBe(
      await messageId({
        purpose: "check",
        tournament: state.id,
        uid,
        date: state.monday,
      }),
    );
    expect(check[0].data()).toMatchObject({
      read: false,
      link: "/app/player/entry?t=" + state.id,
    });
    expect(check[0].get("at")).toBeInstanceOf(Timestamp);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0].payload)).toEqual({
      title: "Will you be there?",
      body: expect.stringContaining(state.monday),
      link: "/app/player/entry?t=" + state.id,
    });

    // A reserve is asked to stand by, once. Nothing is due before noon.
    const reserve = state.reserves![0];
    expect((await inbox(machine, reserve)).map((d) => d.get("title"))).toEqual([
      "Can you stand by?",
    ]);
    const before = (await inbox(machine, uid)).length;
    await deliverDue(
      machine,
      push,
      [state],
      answerWindow(state, state.monday).open - 1,
    );
    expect((await inbox(machine, uid)).length).toBe(before);
  } finally {
    await env.cleanup();
  }
});

it("reminds only unanswered players and reserves once, even across worker restarts", async () => {
  const { env, machine } = await open();
  try {
    const s = night();
    const [pending, yes, no, alsoYes] = askedPlayers(s, s.monday);
    const [reserve, answered] = s.reserves!;
    const { open, deadline } = answerWindow(s, s.monday);
    const reminder = deadline - 7200000;
    const { push, sent } = recorder();
    for (const uid of [...s.seats, ...s.reserves!])
      await subscribe(env, uid, ["https://push.example/" + uid]);
    await deliverDue(machine, push, [s], open);
    expect(sent).toHaveLength(6);
    expect(sent.every((p) => p.expiresAt === reminder)).toBe(true);
    s.answers = {
      [s.monday]: {
        [yes]: "yes",
        [no]: "no",
        [alsoYes]: "yes",
        [answered]: "skip",
      },
    };
    await deliverDue(machine, push, [s], reminder);
    await deliverDue(machine, push, [s], reminder + 60000);
    await deliverDue(machine, push, [s], deadline + 1);
    expect(sent.slice(6).map((p) => [p.device.endpoint, p.expiresAt])).toEqual([
      ["https://push.example/" + pending, deadline],
      ["https://push.example/" + reserve, deadline],
    ]);
    for (const uid of [...s.seats, ...s.reserves!])
      expect(await inbox(machine, uid)).toHaveLength(
        [pending, reserve].includes(uid) ? 2 : 1,
      );
  } finally {
    await env.cleanup();
  }
});

it("works without a push key, and a failed push never stops the inbox", async () => {
  const { env, machine } = await open();
  try {
    const state = night();
    const [first, second] = askedPlayers(state, state.monday);
    const now = answerWindow(state, state.monday).open + 1000;
    await subscribe(env, second, ["https://push.example/slow"]);

    // No sender at all: the inbox still fills.
    await deliverDue(machine, undefined, [state], now);
    expect((await inbox(machine, first)).length).toBe(1);

    // A sender that fails with a server error keeps the device and the saved message.
    const failing = recorder({ "https://push.example/slow": 500 });
    await env.withSecurityRulesDisabled(async (ctx) => {
      const rows = await ctx
        .firestore()
        .collection("inbox/" + second + "/messages")
        .get();
      for (const d of rows.docs) await d.ref.delete();
    });
    await deliverDue(machine, failing.push, [state], now);
    expect(failing.sent).toHaveLength(1);
    expect((await inbox(machine, second)).length).toBe(1);
    expect(
      (
        await getDocFromServer(doc(machine, "pushSubscriptions/" + second))
      ).exists(),
    ).toBe(true);
  } finally {
    await env.cleanup();
  }
});

it("removes a device the push service says is gone, and the record once none are left", async () => {
  const { env, machine } = await open();
  try {
    const state = night();
    const [first, second] = askedPlayers(state, state.monday);
    const now = answerWindow(state, state.monday).open + 1000;
    await subscribe(env, first, [
      "https://push.example/dead",
      "https://push.example/live",
    ]);
    await subscribe(env, second, [
      "https://push.example/gone-a",
      "https://push.example/gone-b",
    ]);
    const { push, sent } = recorder({
      "https://push.example/dead": 410,
      "https://push.example/gone-a": 404,
      "https://push.example/gone-b": 410,
    });
    await deliverDue(machine, push, [state], now);
    expect(sent).toHaveLength(4);

    const left = await getDocFromServer(
      doc(machine, "pushSubscriptions/" + first),
    );
    expect(left.get("endpoints").map((d: Device) => d.endpoint)).toEqual([
      "https://push.example/live",
    ]);
    expect(
      (
        await getDocFromServer(doc(machine, "pushSubscriptions/" + second))
      ).exists(),
    ).toBe(false);
  } finally {
    await env.cleanup();
  }
});

it("keeps only the newest hundred messages in an inbox", async () => {
  const { env, machine } = await open();
  try {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (let start = 0; start < 130; start += 50) {
        const batch = db.batch();
        for (let i = start; i < Math.min(start + 50, 130); i++)
          batch.set(
            db.doc("inbox/u1/messages/m" + String(i).padStart(3, "0")),
            {
              title: "Message " + i,
              body: "",
              link: "/app/alerts",
              at: Timestamp.fromMillis(1_700_000_000_000 + i * 1000),
              read: false,
            },
          );
        await batch.commit();
      }
    });
    expect(await trim(machine, "u1")).toBe(30);
    const rest = (await inbox(machine, "u1")).map((d) => d.id).sort();
    expect(rest).toHaveLength(inboxSize);
    expect(rest[0]).toBe("m030");
    expect(rest.at(-1)).toBe("m129");
    expect(await trim(machine, "u1")).toBe(0);
  } finally {
    await env.cleanup();
  }
});
