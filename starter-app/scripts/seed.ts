// Fills the local emulators with demo users, demo data and a practice event.
import { seedHandbooks } from "./handbooks";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { demoBoard, demoTournament, roles } from "../src/app/demo";
import { eventPath, memberPath, boardPath } from "../src/app/paths";
import assert from "node:assert/strict";
import { calendar } from "../src/domain/calendar";
import { defaultFormat, slots } from "../src/domain/format";
import { Timestamp } from "firebase-admin/firestore";

// True when the script is seeding the separate test emulators.
const test = process.argv.includes("--test");

// Stops unless the Firestore emulator address matches the chosen mode.
assert.equal(
  process.env.FIRESTORE_EMULATOR_HOST,
  test ? "127.0.0.1:18588" : "127.0.0.1:18587",
);

// Stops unless the Auth emulator address matches the chosen mode.
assert.equal(
  process.env.FIREBASE_AUTH_EMULATOR_HOST,
  test ? "127.0.0.1:19098" : "127.0.0.1:19097",
);

// Starts the admin app for the chosen demo project.
const app = initializeApp({
  projectId: test ? "demo-crinkly-test" : "demo-crinkly",
});
const db = getFirestore(app);

// Loads the handbooks first.
await seedHandbooks(db);
const auth = getAuth(app);

// Makes one demo user and one member record for each role.
for (const role of roles) {
  const uid = "demo-" + role;
  try {
    await auth.createUser({
      uid,
      email: role + "@example.test",
      emailVerified: true,
      displayName: role[0].toUpperCase() + role.slice(1) + " Demo",
      password: "demo-pool-2027",
    });
  } catch (err) {
    if ((err as { code: string }).code !== "auth/uid-already-exists") throw err;
  }
  // Verifies the email and makes sure the member record exists.
  const base = eventPath(demoTournament);
  await auth.updateUser(uid, { emailVerified: true });
  const grant = db.doc(memberPath(uid));
  if (!(await grant.get()).exists)
    await grant.create({ role, email: role + "@example.test" });

  // Adds a demo summary for this role, if one is not there yet.
  const path = role === "player" ? "/entries/" + uid : "/views/" + role;
  const info = {
    player: "Thabo M. · QF1 · Check in by 17:00 on Friday",
    staff:
      "Table 1 · Friday check-in opens before 17:00. Confirm all eight players.",
    organiser: "16 confirmed entrants · 4 waiting · 8 qualifiers complete",
  };
  if (!(await db.doc(base + path).get()).exists)
    await db.doc(base + path).create({ summary: info[role] });
}

// Creates the installation record if it is missing.
const install = db.doc("publicCompetitions/installation");
if (!(await install.get()).exists)
  await install.create({ published: true, ready: true, demo: true });

// Adds the organiser desk with the demo members, if it is not there yet.
const { blank, project } = await import("./competition");
const org = db.doc(eventPath(demoTournament) + "/views/organiser");
if (!(await org.get()).get("desk"))
  await org.update({
    desk: {
      ...project(blank(), "organiser", "demo-organiser"),
      members: roles.map((role) => ({
        id: "demo-" + role,
        email: role + "@example.test",
        role,
      })),
    },
  });

// Creates the public competition board, using demo data in test mode.
// The local demo starts with no tournament, so the organiser creates the first one.
const ref = db.doc(boardPath(demoTournament));
if (test && !(await ref.get()).exists) await ref.create(demoBoard);

// Adds the demo prize view in test mode.
const prizes = db.doc(eventPath(demoTournament) + "/views/prizes");
if (test && !(await prizes.get()).exists)
  await prizes.create({ monday: demoBoard.monday, pot: 800 });

// Separate practice event. Use the emulator clock and preserve an existing draw.
const window = db.doc("registrationWindows/practice");
const snap = await window.get();

// Creates the practice registration window and its two practice members, once.
if (!snap.exists) {
  const local = new Date(snap.readTime.toMillis() + 7200000);
  local.setUTCDate(local.getUTCDate() + ((8 - local.getUTCDay()) % 7 || 7));
  const c = calendar(local.toISOString().slice(0, 10));
  const batch = db.batch();
  batch.create(window, {
    monday: c.monday,
    open: true,
    priorityOpen: Timestamp.fromMillis(c.priorityOpen),
    priorityClose: Timestamp.fromMillis(c.priorityClose),
    publicOpen: Timestamp.fromMillis(c.publicOpen),
    close: Timestamp.fromMillis(c.close),
    slots: slots(defaultFormat(c.monday)).map((_, i) => "Q" + (i + 1)),
  });
  // The member profiles are shared with the main demo, so they are merged, not created.
  batch.set(
    db.doc(memberPath("demo-player")),
    { role: "player", priorOverflow: true },
    { merge: true },
  );
  batch.set(
    db.doc(memberPath("demo-organiser")),
    { role: "organiser" },
    { merge: true },
  );
  await batch.commit();
}
console.log("Demo ready");
await db.terminate();
