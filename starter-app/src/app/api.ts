// The request handler the screens use, for things like saving a profile or sending a match action.
import { auth, db } from "./firebase";
import { enrol, submit } from "../processor/requests";
import { memberPath } from "./paths";
import { doc, runTransaction } from "./data";
import { z } from "zod";

// Sends a request by its path. It first checks that the user is signed in with a verified email and is online.
export async function call(
  path: string,
  body: unknown,
): Promise<{ pending?: true; revision?: number }> {
  const user = auth.currentUser;
  if (!user?.emailVerified || !user.email)
    throw Error("Use a Google account with a verified email.");
  if (!navigator.onLine) throw Error("Reconnect before making changes.");

  // Match actions go to the shared submit handler.
  if (path === "act") return submit(db, user.uid, body);

  // Profile save: check the fields, write them, then confirm the save worked.
  if (path === "profile") {
    const fields = z
      .strictObject({
        name: z.string().trim().min(2).max(28),
        picture: z
          .string()
          .max(30000)
          .regex(/^(data:image\/jpeg;base64,[a-zA-Z0-9+/=]+)?$/),
      })
      .parse(body);

    // Where this member's profile is stored.
    const ref = doc(db, memberPath(user.uid));
    await runTransaction(db, async (tx) => {
      await tx.get(ref);
      tx.update(ref, fields);
    });

    // Read the profile back to make sure the save really happened.
    const saved = await runTransaction(db, (tx) => tx.get(ref));
    if (
      saved.get("name") !== fields.name ||
      saved.get("picture") !== fields.picture
    )
      throw Error("Please check the latest profile and try again.");
  } else if (path === "enrol" || path === "setup") {
    await enrol(
      db,
      user.uid,
      user.email,
      path === "setup",
      path === "enrol" &&
        z.object({ adult: z.literal(true) }).parse(body).adult,
    );
  } else throw Error("Unknown request.");

  // Most requests send nothing back, so return an empty result.
  return {};
}
