// Firebase setup: the app connection, sign-in, the database, and the live data hook.
import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  browserSessionPersistence,
  initializeAuth,
  connectAuthEmulator,
  setPersistence,
} from "firebase/auth";
import {
  connectFirestoreEmulator,
  disableNetwork,
  enableNetwork,
  getFirestore,
} from "./data";
import { useEffect, useState } from "react";
import { doc, onSnapshot, ownerTrial } from "./data";
export { ownerTrial };
import { z } from "zod";

import {
  rehearsalTarget,
  webTarget,
  releaseTarget,
  type releaseNotice,
} from "./target";

// The public notice text, added by the build. Null when the build has none.
declare const __PUBLIC_NOTICE__: z.infer<typeof releaseNotice> | null;

// The notice shown on the privacy and terms pages.
export const notice = __PUBLIC_NOTICE__;

// True only for the real public release build.
export const live = import.meta.env.MODE === "release";

// True for any build that uses a real or rehearsal Firebase project, not the local demo.
export const hosted =
  live ||
  import.meta.env.MODE === "owner-trial" ||
  import.meta.env.MODE === "rehearsal";

// Firebase project settings for hosted builds. They are checked here, so a bad build fails at start-up.
const target = hosted
  ? (live || ownerTrial
      ? releaseTarget
      : rehearsalTarget.extend({
          apiKey: z.string().min(20),
          appId: z.string().min(8),
        })
    ).parse({
      projectId: import.meta.env.VITE_PROJECT_ID,

      apiKey: import.meta.env.VITE_WEB_API_KEY,
      appId: import.meta.env.VITE_APP_ID,
    })
  : undefined;

// Stop the app if it runs on a site that does not match its Firebase project.
if (target && location.origin !== webTarget(target.projectId))
  throw Error("Unrecognised tournament host");

// True when the end-to-end tests are running the app.
const test = import.meta.env.MODE === "e2e";

// The timed worker is used only in test runs that turn it on.
const timedWorker = test && import.meta.env.VITE_TEST_WORKER === "1";

// Whether this build hands match work to the background processor.
export const usesWorker =
  live ||
  timedWorker ||
  (ownerTrial && import.meta.env.VITE_TRIAL_PROCESSOR === "1");

// The calendar rehearsal uses the test emulators with the same deadlines
// as a release. No browser setting can switch off a release deadline.
export const timed =
  timedWorker ||
  (hosted && !ownerTrial) ||
  (test && import.meta.env.VITE_TEST_CALENDAR === "1");

// Starts the Firebase app. Hosted builds use the real project. Local builds use a fake demo project.
const app = initializeApp(
  hosted
    ? { ...target!, authDomain: location.hostname }
    : {
        projectId: test ? "demo-crinkly-test" : "demo-crinkly",
        authDomain: "localhost",
        apiKey: "demo-key",
        appId: "demo-crinkly",
      },
  hosted || test ? "[DEFAULT]" : "crinkly-local-setup",
);

// Sign-in. It ends when the browser tab closes, except for staff. See rememberStaff.
export const auth = initializeAuth(app, {
  persistence: [browserSessionPersistence, browserLocalPersistence],
});

// Staff stay signed in on their phone, so a closed tab never locks them out during a match.
let remembered = false;
export async function rememberStaff(staff: boolean) {
  remembered = false;
  await setPersistence(
    auth,
    staff ? browserLocalPersistence : browserSessionPersistence,
  );
  remembered = staff;
}

// Tabs of a remembered account share one sign-in. When another tab signs out or changes account, this one
// starts again from what is stored. Otherwise its next refresh would sign the old account back in.
export function followOtherTabs() {
  const check = () => {
    if (!remembered || !auth.currentUser) return;
    const { apiKey } = auth.app.options;
    const stored = localStorage.getItem(
      "firebase:authUser:" + apiKey + ":" + auth.app.name,
    );
    if (!stored || JSON.parse(stored).uid !== auth.currentUser.uid)
      location.reload();
  };
  // Only when the tab comes back into view. A closing tab in Firefox can no longer read storage.
  const shown = () => {
    if (!document.hidden) check();
  };
  window.addEventListener("storage", check);
  document.addEventListener("visibilitychange", shown);
  return () => {
    window.removeEventListener("storage", check);
    document.removeEventListener("visibilitychange", shown);
  };
}

// Local builds sign in through the local auth emulator, not real accounts.
if (!hosted)
  connectAuthEmulator(
    auth,
    test ? "http://127.0.0.1:19098" : "http://127.0.0.1:19097",
    { disableWarnings: true },
  );

// The database connection that every read and write uses.
export const db = getFirestore(app);

// Local builds use the Firestore emulator on this machine.
if (!hosted) {
  if (import.meta.env.DEV)
    connectFirestoreEmulator(db, location.hostname, Number(location.port));
  else connectFirestoreEmulator(db, "127.0.0.1", test ? 18588 : 18587);
}

// A full-page navigation can leave a WebKit history entry holding a
// Firestore stream. Release it on exit, keeping ordinary background tabs live.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    void disableNetwork(db);
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void enableNetwork(db);
  });
}

// Live hook: listens to one document and returns its data. It checks the data against a schema, so bad data shows as an error.
export function useRecord<T>(
  path: string | undefined,
  schema: z.ZodType<T>,
  { allowMissing = false, nonce = 0 } = {},
) {
  const [record, setRecord] = useState<{
    path: string;
    value?: T;
    cached?: boolean;
    error?: boolean;
  }>();
  useEffect(() => {
    // A nonce re-opens the same listener without blanking what is on screen.
    setRecord((r) => (nonce && r?.path === path ? r : undefined));
    if (!path) return;

    // Start the live listener. It updates the state on every change.
    return onSnapshot(
      doc(db, path),
      { includeMetadataChanges: true },
      (snap) => {
        const result = schema.safeParse(snap.data());
        if (snap.metadata.hasPendingWrites) return;
        setRecord({
          path,
          value: result.data,
          cached: snap.metadata.fromCache,
          error: !result.success && !(allowMissing && !snap.exists()),
        });
      },
      () => setRecord({ path, error: true }),
    );
  }, [path, schema, allowMissing, nonce]);

  // Only return data for the path that is currently asked for.
  return record?.path === path ? record : undefined;
}
