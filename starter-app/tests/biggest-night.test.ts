// Closes the largest event the app allows through the real worker and rules: 64 players and six full sponsors.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import {
  doc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { workerRules } from "../scripts/worker-rules";
import {
  checkPublication,
  processRequest,
  publicBoard,
} from "../src/processor/organiser";
import { blank, type State } from "../src/domain/competition";
import { clubActions, type Action } from "../src/domain/desk";
import {
  addDays,
  defaultFormat,
  layout,
  race,
  slots,
} from "../src/domain/format";
import { termsVersion } from "../src/domain/terms";
import { tournamentId } from "../src/domain/tournaments";
import { decide } from "./helpers/matchNight";

const monday = "2099-03-02";
const saturday = addDays(monday, 5);
const format = {
  ...defaultFormat(monday),
  places: 64,
  bracket: 64,
  rounds: layout(monday, 64, [
    { tables: 8 },
    ...["09:00", "12:00", "15:00", "18:00", "20:00"].map((start, i) => ({
      date: saturday,
      start,
      finish: ["12:00", "15:00", "18:00", "20:00", "22:00"][i],
      tables: 8,
      minutes: 45,
    })),
  ]),
  fee: 100,
  venueCut: 10,
};
const sponsors = Array.from({ length: 6 }, (_, i) => ({
  name: "Sponsor " + String.fromCharCode(65 + i),
  logo: "data:image/png;base64," + "A".repeat(39996),
  cash: 1000,
  multiplier: (i ? 1 : 2) as 1 | 2,
  items: Array(10).fill({ what: "Dinner for two", count: 1, place: 1 }),
}));

// Plays the whole event in the rules engine, where every step is checked.
function played(id: string) {
  let s = decide(blank(), {
    kind: "create",
    name: "Big Night",
    monday,
    allowOverlap: false,
    format,
  });
  s.id = id;
  for (let i = 0; i < 64; i++)
    s = decide(
      s,
      {
        kind: "join",
        name:
          "Player " +
          String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
        slots: slots(format).map((_, n) => n),
        knockouts: true,
        terms: termsVersion,
      },
      undefined,
      "p" + i,
      "player",
    );
  s = decide(s, { kind: "sponsors", sponsors });
  s = decide(decide(s, { kind: "draw" }), { kind: "release" });
  for (const uid of s.seats)
    s = decide(s, { kind: "confirm" }, undefined, uid, "player");
  s = decide(s, { kind: "lock" });
  while (s.phase === "Playing") {
    const m = s.fixtures[s.current];
    for (const side of ["a", "b"] as const) {
      if (!s.paid.includes(m[side])) s = decide(s, { kind: "cash", side });
      if (s.attendance[m[side]] !== true)
        s = decide(s, { kind: "check", side, present: true });
    }
    s = decide(s, { kind: "break" });
    for (let i = 0; i < race(s.format, m.id); i++)
      s = decide(s, { kind: "frame", side: "a", margin: 0, reason: null });
    s = decide(s, { kind: "approve" });
  }
  return s;
}

it("finishes a full 64 player event in one checked publication", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-test",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  const machine = env
    .authenticatedContext("robot", {
      crinklyProcessor: true,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;
  const owner = env
    .authenticatedContext("owner", {
      email_verified: true,
      email: "owner@example.test",
      firebase: { sign_in_provider: "google.com", identities: {} },
    })
    .firestore() as unknown as Firestore;
  const read = async (path: string) =>
    (await getDocFromServer(doc(machine, path))).data();
  const send = async (state: State, action: Action, id = randomUUID()) => {
    const club = (clubActions as readonly string[]).includes(action.kind);
    await setDoc(doc(owner, "requests/owner"), {
      uid: "owner",
      role: "organiser",
      id,
      week: club ? "" : state.monday,
      revision: club ? 0 : state.revision,
      ...(club ? {} : { tournament: state.id }),
      action,
      at: serverTimestamp(),
      pendingAt: serverTimestamp(),
    });
    await processRequest(machine, { worker: "robot" }, "owner", id, false);
    return (await read("requests/owner"))!.error;
  };
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const batch = ctx.firestore().batch();
      batch.set(ctx.firestore().doc("internal/processor"), {
        uid: "robot",
        enabled: true,
      });
      for (const uid of [
        "owner",
        ...Array.from({ length: 64 }, (_, i) => "p" + i),
      ])
        batch.set(ctx.firestore().doc("members/" + uid), {
          role: uid === "owner" ? "organiser" : "player",
          email: uid + "@example.test",
        });
      await batch.commit();
    });

    // Create the event through the worker, then swap in the played bracket.
    const key = randomUUID();
    const id = tournamentId(monday, key);
    expect(
      await send(
        blank(),
        {
          kind: "create",
          name: "Big Night",
          monday,
          allowOverlap: true,
          format,
        },
        key,
      ),
    ).toBeUndefined();
    let s = { ...played(id), revision: 5 };
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("tournaments/" + id).set(s);
      await db.doc("publicCompetitions/" + id).set(publicBoard(s));
      await db.doc("club/ratings").set({ week: monday, revision: 5 });
      await db.doc("registrationWindows/" + id).update({ open: false });
    });

    expect(await send(s, { kind: "rebuild" })).toBeUndefined();
    s = (await read("tournaments/" + id)) as State & { revision: number };
    expect(await send(s, { kind: "finish" })).toBeUndefined();
    expect((await read("tournaments/" + id))!.phase).toBe("Complete");
    expect((await read("history/" + id))!.entries).toHaveLength(64);
    await checkPublication(machine);
  } finally {
    await env.cleanup();
  }
}, 90000);
