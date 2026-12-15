// Takes an encrypted snapshot of the live data, using the read-only backup device login.
import { initializeApp, deleteApp } from "firebase/app";
import { initializeAuth, signInWithCustomToken } from "firebase/auth";
import { readFileSync } from "node:fs";
import { DevicePersistence } from "./device-persistence";
import { accountId, projectId, snapshot, seal, hash } from "./snapshot";

// Runs the backup. The mode is taken from the first command line argument.
async function main() {
  // Refuses to run against any emulator, so it only touches live data.
  if (
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST
  )
    throw Error();

  // Reads the web config and checks it points at the right project.
  const web = JSON.parse(readFileSync("/app/web.json", "utf8"));
  if (web.projectId !== projectId || !web.apiKey) throw Error();
  const app = initializeApp({ projectId, apiKey: web.apiKey });
  const mode = process.argv[2];
  const auth = initializeAuth(app, { persistence: DevicePersistence });
  try {
    await auth.authStateReady();

    // The enrol step signs the device in with a token given on standard input.
    if (mode === "enrol") {
      if (auth.currentUser) throw Error();
      await signInWithCustomToken(auth, readFileSync(0, "utf8").trim());
    }

    // Checks the signed-in account is the backup account and has the backup grant.
    const actor = auth.currentUser;
    if (actor?.uid !== accountId) throw Error();
    const id = await actor.getIdTokenResult(mode === "identity");
    if (id.claims.crinklyBackup !== true || id.signInProvider !== "custom")
      throw Error();

    // The identity and enrol modes only confirm the device works, then stop.
    if (mode === "identity" || mode === "enrol") {
      console.log("Device authenticated");
      return;
    }
    if (mode !== "export") throw Error();

    // Reads every document from Firestore over the REST API.
    const data = await snapshot(projectId, async (endpoint, body) => {
      const res = await fetch(
        "https://firestore.googleapis.com/v1/" + endpoint,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(40000),
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + id.token,
          },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        console.error(
          "Firestore read failed",
          res.status,
          endpoint.split(":").at(-1),
        );
        throw Error();
      }
      return await res.json();
    });

    // Encrypts the snapshot with the recipient key, then logs a short summary.
    const bytes = seal(data, readFileSync("/app/recipient.pem"));
    console.error(
      "Verified snapshot",
      data.readTime,
      data.documents.length,
      "documents",
      hash(bytes),
    );

    // Sends the encrypted bytes to standard output.
    process.stdout.write(bytes);
  } finally {
    // Always closes the app, even if something failed.
    await deleteApp(app);
  }
}

// Runs main and sets a failure exit code with a plain message if it fails.
main().catch((e) => {
  console.error(
    "Snapshot stopped. Check service identity, quota, consistency and storage.",
    e?.name === "AssertionError" ? "validation" : "",
  );
  process.exitCode = 1;
});
