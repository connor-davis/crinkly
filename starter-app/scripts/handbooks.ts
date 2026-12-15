// Loads the rule handbooks and the ratings guide into the local emulator.
import { existsSync, readFileSync } from "node:fs";
import type { Firestore } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { handbook, ratingGuideHash } from "../src/features/rules/handbook";
import { eventId } from "../src/app/demo";

// Restricted text is supplied separately from the public checkout.
export async function seedHandbooks(db: Firestore) {
  // Refuses to run unless it is pointed at a local emulator.
  if (
    !["127.0.0.1:18587", "127.0.0.1:18588"].includes(
      process.env.FIRESTORE_EMULATOR_HOST ?? "",
    )
  )
    throw Error("Local emulators only");

  // Finds the private handbook file, if it exists.
  const source = new URL(
    "../../project/revised/handbooks.json",
    import.meta.url,
  );

  // Stops early if there is no private pack and this is not the test emulator.
  if (
    !existsSync(source) &&
    process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:18588"
  ) {
    console.warn("No private handbook pack. Only player rules are available.");
    return;
  }

  // A clean checkout can exercise access and pagination with synthetic copy.
  const sample = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      title: "Test chapter " + (i + 1),
      lead: "Emulator fixture",
      rows: [],
      parts: [["Topic", "Synthetic example"]],
    }));

  // Uses the private pack if present, otherwise the synthetic sample.
  const editions = existsSync(source)
    ? JSON.parse(readFileSync(source, "utf8"))
    : { staff: sample(4), organiser: sample(11) };

  // Collects all the writes into one batch.
  const batch = db.batch();

  // Adds a staff and an organiser handbook to the batch.
  for (const edition of ["staff", "organiser"] as const) {
    // Each page contains paired labels and text. Firestore does not store arrays inside arrays.
    const value = { edition, pages: JSON.stringify(editions[edition]) };
    handbook.parse(value);
    batch.set(db.doc("events/" + eventId + "/handbooks/" + edition), value);
  }

  // Adds the ratings guide, checking its hash first when the file exists.
  const guide = new URL(
    "../../project/revised/Crinkly-Ratings.html",
    import.meta.url,
  );
  if (existsSync(guide)) {
    const html = readFileSync(guide, "utf8").replaceAll("\r\n", "\n");
    if (createHash("sha256").update(html).digest("hex") !== ratingGuideHash)
      throw Error("Review the changed organiser guide before seeding it.");
    batch.set(db.doc("events/" + eventId + "/handbooks/ratings"), {
      edition: "ratings",
      html,
    });
  } else if (process.env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:18588") {
    batch.set(db.doc("events/" + eventId + "/handbooks/ratings"), {
      edition: "ratings",
      html: "Synthetic test guide",
    });
  }

  // Writes everything at once.
  await batch.commit();
}
