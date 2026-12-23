// The web push sender, for the standalone worker only. It is kept apart from the notice logic
// so the browser build never loads the Node push library.
import { existsSync, readFileSync } from "node:fs";
import { sendNotification, setVapidDetails } from "web-push";
import { z } from "zod";
import type { Push } from "./notify";

// The key file made once on the server: {"publicKey": "...", "privateKey": "..."}.
const keyFile = z.strictObject({
  publicKey: z.string().min(40),
  privateKey: z.string().min(20),
});

// Builds the sender from the key file and a contact address such as "mailto:someone@example.org".
// Returns nothing when no key file is set or the file is missing, so the inbox still works without push.
export function pusher(file?: string, subject?: string): Push | undefined {
  if (!file || !existsSync(file)) return undefined;
  const keys = keyFile.parse(JSON.parse(readFileSync(file, "utf8")));
  if (!subject || !/^(mailto:|https:\/\/)/.test(subject))
    throw Error("Set CRINKLY_PUSH_SUBJECT to a mailto: or https: contact.");
  setVapidDetails(subject, keys.publicKey, keys.privateKey);
  return {
    send: async (device, payload, expiresAt) => {
      const TTL =
        expiresAt === undefined
          ? 86400
          : Math.floor((expiresAt - Date.now()) / 1000);
      if (TTL < 0) return;
      // A silent push service must not hold the worker.
      await sendNotification(device, payload, { TTL, timeout: 10_000 });
    },
  };
}
