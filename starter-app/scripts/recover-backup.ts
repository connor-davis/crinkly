// Checks that an encrypted backup can be opened, and can restore it to a test emulator.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { hash, projectId, root, unseal, type Snapshot } from "./snapshot";

// Recovery deliberately supports only an empty, isolated emulator project.
// A live restore requires a separate maintenance decision and review.
export async function rehearse(data: Snapshot) {
  // Stops unless the test emulator is the target.
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18588");

  // The restore target project name in the emulator.
  const target = root("demo-crinkly-restore");

  // Sends one request to the emulator and returns the reply, or fails.
  const post = async (method: string, body: unknown) => {
    const r = await fetch(
      "http://127.0.0.1:18588/v1/" + target + ":" + method,
      {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer owner",
        },
        body: JSON.stringify(body),
      },
    );
    if (!r.ok) throw Error("Emulator restore failed " + r.status);
    return r.json();
  };

  // The app uses typed REST values. Preserve timestamps, numeric types and maps.
  const docs = data.documents.map((d) => ({
    name: target + d.name.slice(root(data.project).length),
    fields: d.fields ?? {},
  }));

  // Restores the documents five at a time, then checks each one was saved exactly.
  for (let i = 0; i < docs.length; i += 5) {
    const batch = docs.slice(i, i + 5);
    await post("commit", {
      writes: batch.map((update) => ({
        update,
        currentDocument: { exists: false },
      })),
    });
    const read = (await post("batchGet", {
      documents: batch.map((d) => d.name),
    })) as { found: { name: string; fields: unknown } }[];
    assert.equal(read.length, batch.length);
    for (const doc of batch) {
      const saved = read.find((r) => r.found.name === doc.name);
      assert(saved);
      assert.deepEqual(saved.found.fields ?? {}, doc.fields);
    }
  }
}

// Opens a backup file with its key, checks the project, and optionally restores it.
export async function verifyFile(
  filename: string,
  keyfile: string,
  restore = false,
) {
  // Reads the backup file and decrypts it with the key.
  const bytes = readFileSync(filename);
  const data = unseal(bytes, readFileSync(keyfile));

  // Stops if the backup is from a different project.
  assert.equal(data.project, projectId);

  // Only restores to the emulator when asked to.
  if (restore) await rehearse(data);

  // Prints a short summary of what was checked.
  console.log(
    restore ? "Emulator restored" : "Decryption verified",
    data.readTime,
    data.documents.length,
    "documents",
    hash(bytes),
  );
}
