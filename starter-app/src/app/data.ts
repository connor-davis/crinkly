// Re-exports Firestore, with helpers that add the owner trial folder to paths.
import {
  doc as documentAt,
  collection as collectionAt,
  type Firestore,
} from "firebase/firestore";
export * from "firebase/firestore";

// Keep the owner's hosted rehearsal separate even when the same project goes live.
export const ownerTrial = import.meta.env?.MODE === "owner-trial";

// Adds the owner trial folder to a Firestore path when the trial is on.
const pathFor = (path: string) => (ownerTrial ? "trials/owner/" + path : path);

// Like Firestore's doc(), but the path goes through pathFor first.
export const doc = (db: Firestore, path: string, ...segments: string[]) =>
  documentAt(db, pathFor(path), ...segments);

// Like Firestore's collection(), using the same path rule as doc().
export const collection = (
  db: Firestore,
  path: string,
  ...segments: string[]
) => collectionAt(db, pathFor(path), ...segments);
