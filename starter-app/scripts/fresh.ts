// Resets the local emulator to a fresh starting state for organiser setup.
import { seedHandbooks } from "./handbooks";
import { getFirestore } from "firebase-admin/firestore";
import { initializeApp } from "firebase-admin/app";
import assert from "node:assert/strict";

// Stops early unless the script is pointed at the local emulator.
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18587");

// Connects to the demo project in the emulator.
const db = getFirestore(initializeApp({ projectId: "demo-crinkly" }));

// Writes the starting documents in one batch.
const batch = db.batch();

// Marks the local setup as local only.
batch.create(db.doc("internal/setup"), {
  localOnly: true,
});

// Creates the installation competition, not yet ready.
batch.create(db.doc("publicCompetitions/installation"), {
  ready: false,
  published: true,
  demo: false,
});

// Creates the sample winter cup competition with no matches.
batch.create(db.doc("publicCompetitions/winter-cup"), {
  published: true,
  matches: [],
});
await batch.commit();

// Adds the handbook pages.
await seedHandbooks(db);
console.log("Start local organiser setup at http://localhost:5173/app/setup");

// Closes the database connection.
await db.terminate();
