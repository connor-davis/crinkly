// Run in starter-app with Java 21 available. Use a fresh, local emulator only.
// firebase emulators:exec --config firebase.test.json --project demo-crinkly-test --only firestore "node --import tsx scripts/check-spectators.ts"
// Replay public finals from two tournaments. Compare the old all-board query
// with the live single-event TanStack DB collection. Only the fixture writer has
// admin access. Viewer SDKs use the normal public Firestore rules.
// Counts snapshot deliveries, not billed reads. No staff writes, rules lookups,
// banners, reconnects or Hosting traffic are included in this comparison.

import { initializeApp, deleteApp } from "firebase/app";
import {
  initializeApp as adminApp,
  deleteApp as stopAdmin,
} from "firebase-admin/app";
import { getFirestore as writerDb } from "firebase-admin/firestore";
import {
  getFirestore,
  connectFirestoreEmulator,
  onSnapshot,
  collection,
  where,
  limit,
  query,
} from "firebase/firestore";

import assert from "node:assert/strict";
import { createBoardCollection } from "../src/app/boardCollection";
import { apply, blank, verify } from "../src/domain/competition";
import { termsVersion } from "../src/domain/terms";
import { action } from "../src/domain/desk";
import { publicBoard } from "../src/processor/organiser";

let state = blank();
const frames: ReturnType<typeof publicBoard>[] = [];
let record = false,
  previous = "";
function act(input: unknown, uid = "owner") {
  let next = apply(
    state,
    uid,
    uid === "owner" ? "organiser" : "player",
    action.parse(input),
  );
  next.revision = state.revision + 1;
  verify(next);
  state = next;
  if (record) {
    const board = publicBoard(state),
      text = JSON.stringify(board);
    if (text !== previous) frames.push(JSON.parse(text));
    previous = text;
  }
}
act({
  kind: "create",
  name: "Local Cup",
  monday: "2027-02-08",
  allowOverlap: false,
});
for (let i = 0; i < 20; i++)
  act(
    {
      kind: "join",
      name: "Player " + String.fromCharCode(65 + i),
      slots: [0, 1, 2, 3, 4, 5, 6, 7],
      knockouts: true,
      terms: termsVersion,
    },
    "p" + i,
  );
act({ kind: "draw" });
act({ kind: "release" });
for (const id of state.seats) act({ kind: "confirm" }, id);
act({ kind: "lock" });
for (let i = 0; i < 15; i++) {
  if (i === 8) {
    record = true;
    previous = JSON.stringify(publicBoard(state));
    frames.push(JSON.parse(previous));
  }
  for (const side of ["a", "b"]) {
    if (i < 8) act({ kind: "cash", side });
    if (i < 12) act({ kind: "check", side, present: true });
  }
  act({ kind: "break" });
  for (let k = 0; k < (i < 8 ? 3 : i === 14 ? 7 : 5); k++)
    act({ kind: "frame", side: k % 2 ? "b" : "a", margin: 2, reason: null });
  act({ kind: "approve" });
}
act({ kind: "rebuild" });
act({ kind: "finish" });
assert.equal(state.phase, "Complete");
assert.equal(state.frames.length, 61);
assert.equal(state.pot, 1600);
console.log(
  "finals snapshots",
  frames.length,
  "JSON bytes",
  frames.reduce((n, b) => n + Buffer.byteLength(JSON.stringify(b)), 0),
);
async function compare() {
  const projectId = "demo-crinkly-test";
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18588");
  assert.equal(process.env.GCLOUD_PROJECT, projectId);
  const admin = adminApp({ projectId });
  const writer = writerDb(admin);
  const groupSize = 50;
  const apps: ReturnType<typeof initializeApp>[] = [],
    stops: (() => void)[] = [];
  const ids = ["2027-02-08-111111", "2027-02-08-222222"];
  const put = (i: number, k: number) =>
    writer
      .doc("publicCompetitions/" + ids[i])
      .set({ ...frames[k], id: ids[i], name: "Local Cup " + (i + 1) });
  const seen = Array.from({ length: groupSize * 2 }, () => [0, 0]);
  let error: unknown;
  const wait = async (a: number, b: number) => {
    const start = Date.now();
    while (
      !seen.every(([x, y], j) => x === a && y === (j < groupSize ? b : 0))
    ) {
      if (error) throw error;
      if (Date.now() - start > 20000)
        throw Error(
          "timeout at " +
            [a, b] +
            ": " +
            JSON.stringify(seen.slice(0, 3)) +
            JSON.stringify(seen.slice(-3)),
        );
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  try {
    await Promise.all([put(0, 0), put(1, 0)]);
    const t = performance.now();
    for (let j = 0; j < groupSize * 2; j++) {
      const app = initializeApp(
        { projectId, apiKey: "demo-only", appId: "demo-only" },
        "example" + j,
      );
      apps.push(app);
      const db = getFirestore(app);
      connectFirestoreEmulator(db, "127.0.0.1", 18588);
      const accept = (id: string, value: unknown) => {
        const i = ids.indexOf(id);
        try {
          assert(i >= 0);
          const n = seen[j][i];
          assert.deepEqual(value, {
            ...frames[n],
            id: ids[i],
            name: "Local Cup " + (i + 1),
          });
          seen[j][i]++;
        } catch (e) {
          error = e;
        }
      };
      const fail = (e: Error) => {
        error = e;
      };
      if (j < groupSize) {
        stops.push(
          onSnapshot(
            query(
              collection(db, "publicCompetitions"),
              where("published", "==", true),
              limit(50),
            ),
            (s) =>
              s.docChanges().forEach((c) => accept(c.doc.id, c.doc.data())),
            fail,
          ),
        );
      } else {
        const scoped = createBoardCollection(db, ids[0]);
        const observer = scoped.subscribeChanges((changes) => {
          for (const { value } of changes) {
            if ("event" in value) accept(value.event.id, value.event);
            else if (value.error) fail(new Error("Board listener failed"));
          }
        });
        stops.push(() => observer.unsubscribe());
      }
    }
    await wait(1, 1);
    console.log(
      "100 SDK clients connected, initial sync ms",
      Math.round(performance.now() - t),
    );
    const times: number[] = [];
    for (let k = 1; k < frames.length; k++) {
      const t = performance.now();
      await Promise.all([put(0, k), put(1, k)]);
      await wait(k + 1, k + 1);
      times.push(Math.round(performance.now() - t));
    }
    times.sort((a, b) => a - b);
    assert.equal(
      seen.flat().reduce((a, b) => a + b, 0),
      3 * groupSize * frames.length,
    );
    console.log(
      JSON.stringify({
        allBoards: seen[0],
        oneBoard: seen[groupSize],
        totalDeliveries: seen.flat().reduce((a, b) => a + b),
        medianMs: times[Math.floor(times.length / 2)],
        p95Ms: times[Math.ceil(times.length * 0.95) - 1],
        maxMs: times.at(-1),
      }),
    );
  } finally {
    stops.forEach((fn) => fn());
    await Promise.all(apps.map((app) => deleteApp(app)));
    await writer.terminate();
    await stopAdmin(admin);
  }
}
compare().catch((e) => {
  console.error(String(e).slice(0, 200));
  process.exitCode = 1;
});
