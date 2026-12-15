// Standalone rehearsal. This entry point has no production target or credentials.
// It uses the same real-time queue, rules and calendar as the web client.
import { initializeApp, deleteApp } from "firebase/app";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { supervise } from "../src/processor/organiser";

// Stops unless the script is pointed at the local test emulator.
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:18588")
  throw Error("Requires the isolated local Firestore test emulator.");

// The name this worker uses when it signs in to the emulator.
const operator = "queue-worker";

// Starts the app, using a test project name if the browser flag is set.
const app = initializeApp({
  projectId: process.argv.includes("--browser")
    ? "demo-crinkly-test"
    : "demo-crinkly-timetable",
});
const db = getFirestore(app);

// Signs the worker in to the emulator with a fake processor token.
connectFirestoreEmulator(db, "127.0.0.1", 18588, {
  mockUserToken: {
    sub: operator,
    crinklyProcessor: true,
    email_verified: false,
    firebase: { sign_in_provider: "custom", identities: {} },
  },
});

// Tracks whether the worker is already shutting down.
let closing = false;

// Sends a short status message with the memory used.
function report(status: "checked" | "paused") {
  const summary = { status, peakKiB: process.resourceUsage().maxRSS };

  // Never send player information, commands or exception details to the process log.
  if (process.connected && process.send) process.send(summary);
  else console.info(JSON.stringify(summary));
}

// Shuts the worker down once, then sets the exit code.
async function close(code: number) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  stop();
  await deleteApp(app);
  if (process.connected) process.disconnect?.();
}

// Starts watching the queue and reports each check or pause.
const stop = supervise(db, { worker: operator }, false, (message) => {
  if (closing) return;
  if (message) {
    report("paused");
    void close(2);
  } else report("checked");
});

// Shuts down cleanly when the process is asked to stop.
process.once("SIGINT", () => void close(0));
process.once("SIGTERM", () => void close(0));
process.once("disconnect", () => void close(0));
