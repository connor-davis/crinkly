// Reads the live data into an encrypted snapshot, and checks that snapshots are complete.
import {
  createCipheriv,
  createDecipheriv,
  publicEncrypt,
  privateDecrypt,
  randomBytes,
  createHash,
} from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { handbookPath, membersPath } from "../src/app/paths";

// The live project and the read-only backup account.
export const projectId = "crinkly-pool-competition";
export const accountId = "crinkly-production-backup";

// The collections kept for each tournament, under events/{id}.
const eventCollections = ["applications", "entries", "views", "duties"];

// Every top-level collection that the snapshot reads.
const collections = [
  "tournaments",
  "series",
  "publicSeries",
  "publicCompetitions",
  "registrationWindows",
  "requests",
  "operations",
  "history",
  "advanceReceipts",
  "members",
  "statements",
  "noShowWarnings",
  "handbooks",
  "club",
  "clubAudit",
  "erasureAudit",
];

// Builds the path of one collection kept for a tournament.
const eventCollection = (tid: string, name: string) =>
  "events/" + tid + "/" + name;

// Builds the path of the audit records for one week of one tournament.
const audit = (tid: string, week: string) =>
  "events/" + tid + "/weeks/" + week + "/audit";

// True for the paths that depend on a tournament id. They are read after the tournaments are known.
const perTournament = (path: string) => path.startsWith("events/");

// The shape of one Firestore document, as the REST API returns it.
type DocumentData = {
  name: string;
  fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
  createTime?: string;
  updateTime?: string;
};

// One row of a batch read: a found document, a missing one, or a read time.
type Row = {
  document?: DocumentData;
  found?: DocumentData;
  missing?: string;
  readTime?: string;
};

// The whole backup: the documents plus a count of each collection.
export type Snapshot = {
  version: 1;
  project: string;
  readTime: string;
  documents: DocumentData[];
  counts: Record<string, number>;
};

// Builds the Firestore root path for a project.
export const root = (project: string) =>
  "projects/" + project + "/databases/(default)/documents";

// Gets a document's path inside the database, without the root part.
const pathOf = (doc: DocumentData, project: string) => {
  assert(doc.name.startsWith(root(project) + "/"));
  return doc.name.slice(root(project).length + 1);
};

// Reads the tournament and week from an operation. A club-wide operation has neither.
const auditOf = (d: DocumentData) => {
  const tid = d.fields?.tournament?.stringValue;
  const week = d.fields?.week?.stringValue;
  if (!tid) return undefined;
  assert(/^\d{4}-\d\d-\d\d-[0-9a-f]{6}$/.test(tid));
  assert(week && /^\d{4}-\d\d-\d\d$/.test(week));
  return audit(tid, week);
};

// Checks a snapshot is complete and consistent before it is used.
export function validate(data: Snapshot) {
  assert.equal(data.version, 1);
  assert(Number.isFinite(Date.parse(data.readTime)));

  // Starts empty counts and an empty set of seen paths.
  const paths = new Set<string>();
  const counts: Record<string, number> = Object.fromEntries(
    [...collections, "internal"].map((p) => [p, 0]),
  );
  const expected = new Set<string>();
  let organiser = false;
  const erased = new Set<string>();
  const marked: string[] = [];

  // Goes through every document and checks its path and parent collection.
  for (const d of data.documents) {
    const p = pathOf(d, data.project);
    assert(!paths.has(p));
    paths.add(p);
    const at = p.lastIndexOf("/"),
      parent = p.slice(0, at),
      id = p.slice(at + 1);
    assert(
      id &&
        (collections.includes(parent) ||
          new RegExp(
            "^events/\\d{4}-\\d\\d-\\d\\d-[0-9a-f]{6}/(" +
              eventCollections.join("|") +
              ")$",
          ).test(parent) ||
          /^events\/[\d-]+-[0-9a-f]{6}\/weeks\/\d{4}-\d\d-\d\d\/audit$/.test(
            parent,
          )),
    );
    counts[parent] = (counts[parent] ?? 0) + 1;
    if (parent === "operations") {
      const path = auditOf(d);
      expected.add((path ?? "clubAudit") + "/" + id);
    }
    if (parent === membersPath && d.fields?.role?.stringValue === "organiser")
      organiser = true;

    if (parent === membersPath && d.fields?.erased?.booleanValue)
      erased.add(id);
    if (
      parent === "operations" &&
      d.fields?.fingerprint?.stringValue === "erased"
    )
      marked.push(d.fields.uid?.stringValue ?? "");

    // A removed member is exactly a role, an erased flag and a time. Anything more means a trace was left.
    if (parent === membersPath && d.fields?.erased?.booleanValue)
      assert.deepEqual(Object.keys(d.fields).sort(), [
        "erased",
        "erasedAt",
        "role",
      ]);
  }

  // Only a removed member's receipts may carry the erased marker. Any other tampered fingerprint is refused.
  for (const uid of marked) assert(erased.has(uid));

  // Checks the required records exist: an organiser, the installation record and both handbooks.
  assert(organiser && paths.has("publicCompetitions/installation"));
  for (const role of ["staff", "organiser"])
    assert(paths.has(handbookPath(role)));

  // Every expected audit record must be present, and every audit record must be expected.
  for (const p of expected) assert(paths.has(p));
  for (const p of paths)
    if (p.includes("/audit/") || p.startsWith("clubAudit/"))
      assert(expected.has(p));

  // Earlier v1 exports predate personal statements. Accept the missing
  // count only when the archive contains no such documents.
  const statements = "statements";
  if (!Object.hasOwn(data.counts, statements) && counts[statements] === 0)
    delete counts[statements];

  // Snapshots from before series existed may omit their empty collection counts.
  for (const folder of ["series", "publicSeries"])
    if (!Object.hasOwn(data.counts, folder) && counts[folder] === 0)
      delete counts[folder];

  // The counts we worked out must match the counts in the file.
  assert.deepEqual(counts, data.counts);
}

// Reads the whole live database in pages, then checks the result.
export async function snapshot(
  project: string,
  request: (endpoint: string, body: unknown) => Promise<Row[]>,
  size = 40,
) {
  // The page size must be between 1 and 40.
  assert(size >= 1 && size <= 40);

  // Reads the install record first, to get one fixed read time for the whole snapshot.
  const base = root(project);
  const install = base + "/publicCompetitions/installation";
  const [clock] = await request(base + ":batchGet", { documents: [install] });
  assert(clock?.found?.name === install && clock.readTime);
  const readTime = clock.readTime;

  // Starts an empty snapshot that uses that read time.
  const data: Snapshot = {
    version: 1,
    project,
    readTime,
    documents: [],
    counts: {},
  };

  // The tournaments to read records for, and the audit folders their operations name.
  const tournaments = new Set<string>();
  const audits = new Set<string>();

  // No setup or processor records are kept in a snapshot.
  data.counts.internal = 0;

  // Stops the snapshot from running too many queries.
  let budget = 10000;

  // Reads one whole collection, one page at a time, using the last document as the cursor.
  async function page(path: string) {
    const parts = path.split("/"),
      collectionId = parts.pop();
    const parent = [base, ...parts].join("/");
    let cursor: string | undefined;
    data.counts[path] = 0;

    // Keeps asking for the next page until a short page comes back.
    for (;;) {
      assert((budget -= size) >= 0, "Snapshot query budget exceeded");
      const result = await request(parent + ":runQuery", {
        readTime,
        structuredQuery: {
          from: [{ collectionId }],
          orderBy: [
            { field: { fieldPath: "__name__" }, direction: "ASCENDING" },
          ],
          limit: size,
          ...(cursor
            ? {
                startAt: {
                  values: [{ referenceValue: cursor }],
                  before: false,
                },
              }
            : {}),
        },
      });
      // Checks every row is a document or a read time, then keeps the documents.
      assert(
        result.length > 0 && result.every((r) => r.readTime || r.document),
      );
      const docs = result.flatMap((r) => (r.document ? [r.document] : []));
      assert(docs.length <= size);

      // Adds each document to the snapshot, and records any new week it finds.
      for (const d of docs) {
        assert(pathOf(d, project).startsWith(path + "/"));
        if (path === "operations") {
          const folder = auditOf(d);
          if (folder) audits.add(folder);
        }
        if (["tournaments", "history", "publicCompetitions"].includes(path)) {
          const tid = pathOf(d, project).split("/")[1];
          if (tid !== "installation") tournaments.add(tid);
        }
        data.documents.push(d);
      }
      data.counts[path] += docs.length;

      // A short page means this was the last page.
      if (docs.length < size) break;

      // Stops if the cursor would not move forward, to avoid looping forever.
      assert(cursor !== docs.at(-1)!.name);
      cursor = docs.at(-1)!.name;
    }
  }

  // Reads every top-level collection, then the records of each tournament, then its audit folders.
  for (const path of collections) await page(path);
  for (const tid of [...tournaments].sort())
    for (const name of eventCollections) await page(eventCollection(tid, name));
  for (const folder of [...audits].sort()) await page(folder);

  // A collection with no documents has no count, unless it is always read.
  for (const path of Object.keys(data.counts))
    if (perTournament(path) && !data.counts[path]) delete data.counts[path];

  // Checks the finished snapshot before returning it.
  validate(data);
  return data;
}

// The file starts with this text, so we know it is a snapshot file.
const header = Buffer.from("CRINKLY-SNAPSHOT-01\n");

// Decrypts the file body with the key and checks the header is right.
function decrypt(buf: Buffer, key: Buffer) {
  assert(buf.subarray(0, header.length).equals(header));
  const end = header.length + 384 + 12;
  const dec = createDecipheriv("aes-256-gcm", key, buf.subarray(end - 12, end));
  dec.setAAD(buf.subarray(0, end));
  dec.setAuthTag(buf.subarray(-16));
  return Buffer.concat([dec.update(buf.subarray(end, -16)), dec.final()]);
}

// Encrypts a snapshot for the recipient. A random key is wrapped with their public key.
export function seal(data: Snapshot, pem: Buffer) {
  validate(data);

  // Compresses the snapshot to JSON.
  const packed = gzipSync(JSON.stringify(data));

  // Makes a fresh random key and a random starting value.
  const key = randomBytes(32),
    iv = randomBytes(12);

  // Locks the random key with the recipient public key.
  const wrapped = publicEncrypt({ key: pem, oaepHash: "sha256" }, key);
  assert.equal(wrapped.length, 384);

  // Encrypts the data, with the header as extra checked data.
  const aad = Buffer.concat([header, wrapped, iv]);
  const enc = createCipheriv("aes-256-gcm", key, iv);
  enc.setAAD(aad);
  const blob = Buffer.concat([
    aad,
    enc.update(packed),
    enc.final(),
    enc.getAuthTag(),
  ]);

  // Checks the file can be opened again before returning it, then wipes the key.
  assert(packed.equals(decrypt(blob, key)));
  key.fill(0);
  return blob;
}

// Opens an encrypted snapshot with the private key, and checks it.
export function unseal(buf: Buffer, pem: Buffer) {
  // Unlocks the random key with the private key.
  const key = privateDecrypt(
    { key: pem, oaepHash: "sha256" },
    buf.subarray(header.length, header.length + 384),
  );

  // Decrypts and unzips the data, then parses the JSON.
  const data: Snapshot = JSON.parse(
    gunzipSync(decrypt(buf, key), {
      maxOutputLength: 256 * 1024 * 1024,
    }).toString(),
  );

  // Wipes the key, then checks the data.
  key.fill(0);
  validate(data);
  return data;
}

// Makes a SHA-256 fingerprint of some bytes, as a hex string.
export const hash = (buf: Buffer) =>
  createHash("sha256").update(buf).digest("hex");
