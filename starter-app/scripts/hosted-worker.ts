// Standalone bundle. Each environment has a separate device and Firebase UID.
import { DevicePersistence } from "./device-persistence";
import { initializeApp, deleteApp } from "firebase/app";
import { initializeAuth, signInWithCustomToken } from "firebase/auth";
import {
  doc,
  getFirestore,
  getDocFromServer,
  onSnapshot,
  ownerTrial,
  setLogLevel,
} from "../src/app/data";
import { supervise } from "../src/processor/organiser";
import { pusher } from "../src/processor/webpush";
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";

// The live Firebase project this worker is allowed to use.
const projectId = "crinkly-pool-competition";

// True when the build was made in release mode.
const release = import.meta.env.MODE === "release";

// The signed-in worker account, which depends on whether this is the owner trial.
const uid = ownerTrial
  ? "crinkly-owner-trial-processor"
  : "crinkly-production-processor";

// File that marks a paused queue, which needs a person to check it.
const hold = "/device/verification-hold";

// File that tells other tools the queue is ready.
const ready = "/tmp/queue-ready";

// Starts the queue worker, after a series of safety checks.
async function main() {
  // Refuses to run against an emulator, or in a mode that is not release or trial.
  if (
    (!ownerTrial && !release) ||
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST
  )
    throw Error();
  // If a verification hold is set, the worker waits and does not start the queue.
  if (!process.argv[2] && existsSync(hold)) {
    console.error(
      "Verification hold. Review the last operation before resuming.",
    );
    setInterval(() => {}, 3600000);
    return;
  }

  // Reads the web config and checks it points at the right project.
  const config = JSON.parse(readFileSync("/app/web.json", "utf8"));
  if (config.projectId !== projectId || !config.apiKey) throw Error();
  setLogLevel("silent");
  const app = initializeApp({ projectId, apiKey: config.apiKey });
  const auth = initializeAuth(app, { persistence: DevicePersistence });
  await auth.authStateReady();

  // The enrol step signs the device in with a token given on standard input.
  if (process.argv[2] === "enrol") {
    if (auth.currentUser) throw Error();
    await signInWithCustomToken(auth, readFileSync(0, "utf8").trim());
  }

  // Checks the signed-in account is the worker account and has the processor grant.
  const actor = auth.currentUser;
  if (
    actor?.uid !== uid ||
    (await actor.getIdTokenResult(process.argv[2] === "identity")).claims
      .crinklyProcessor !== true
  )
    throw Error();

  // The enrol and identity modes only confirm the device works, then stop.
  if (process.argv[2] === "enrol" || process.argv[2] === "identity") {
    await deleteApp(app);
    console.info("Device authenticated");
    return;
  }

  // Reads the processor grant from the server, then checks it is still valid.
  const db = getFirestore(app);
  const grant = doc(db, "internal/processor");
  const check = (snap: { get: (field: string) => unknown }) =>
    snap.get("uid") === uid && snap.get("enabled") === true;
  if (!check(await getDocFromServer(grant))) throw Error();

  // Tracks whether the queue is paused, and holds the stop and detach functions.
  let paused = false;
  let stop: () => void = () => {};
  let detach: () => void = () => {};

  // Pauses the queue, writes a hold file, and stops listening.
  function pause() {
    if (paused) return;
    paused = true;
    if (existsSync(ready)) unlinkSync(ready);
    writeFileSync(hold, new Date().toISOString(), { mode: 0o600 });
    stop();
    detach();
    console.error(
      "Queue paused. Verify assignment, receipts and audit before restarting.",
    );
    // Keep the container alive on a verification hold. No automatic retry.
    setInterval(() => {}, 3600000);
    void deleteApp(app);
  }

  // Watches the grant live, and pauses the queue if it stops being valid.
  detach = onSnapshot(
    grant,
    (s) => {
      if (!check(s)) pause();
    },
    pause,
  );

  // Push needs a key file outside the repo. Without one, or with a bad one, alerts still reach the inbox.
  let push: ReturnType<typeof pusher>;
  try {
    push = pusher(
      process.env.CRINKLY_PUSH_KEY_FILE,
      process.env.CRINKLY_PUSH_SUBJECT,
    );
  } catch {
    console.error("Push is off. Check the key file and contact address.");
  }
  if (!push) console.info("Push is off. Alerts reach the inbox only.");

  // Starts the queue and reacts to each decision it checks.
  stop = supervise(
    db,
    { worker: uid },
    ownerTrial,
    (message) => {
      if (message) pause();
      else console.info("Decision checked");
    },
    () => {
      if (paused) return;
      writeFileSync(ready, "ready");
      console.info(
        ownerTrial
          ? "Trial queue online"
          : "Production queue online with live deadlines",
      );
    },
    { push },
  );

  // Stops the queue and the grant watch cleanly when the process is asked to stop.
  process.once("SIGTERM", () => {
    stop();
    detach();
    process.exit(0);
  });
}

// Runs main and, if it fails, waits before exiting so a restart does not loop too fast.
main().catch(() => {
  console.error("Start failed. Check identity and assignment.");
  setTimeout(() => process.exit(2), process.argv[2] ? 0 : 60000);
});
