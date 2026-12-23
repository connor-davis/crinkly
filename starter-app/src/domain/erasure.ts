// POPIA erasure: removes one player's personal details from a tournament record.
// Their results stay, under their account ID, so ratings and history still add up.

import { inboxPath, subscriptionPath } from "../app/paths";

// What a removed player is called everywhere their name used to appear.
export const formerPlayer = "Former player";

// True for "Former player" and its numbered forms, such as "Former player 2".
export const isFormer = (name: string) =>
  name === formerPlayer || /^Former player \d+$/.test(name);

// Escapes a name so it can be matched literally inside a regular expression.
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Who is being removed: the names they went by, and their email address.
export type Identity = { names: string[]; email?: string };

// Builds the patterns that find an identity. Longer names go first, so "Al Smith" is found before "Al".
// Names match as whole words, ignoring case, as when joining. An email matches wherever it appears.
function patterns({ names, email }: Identity) {
  const list = [...new Set(names.filter((n) => n && !isFormer(n)))]
    .sort((a, b) => b.length - a.length)
    .map(
      (name) =>
        new RegExp(
          "(?<![\\p{L}\\p{N}])" + literal(name) + "(?![\\p{L}\\p{N}])",
          "giu",
        ),
    );
  if (email) list.unshift(new RegExp(literal(email), "gi"));
  return list;
}

// True for a plain object. Dates, timestamps and other class instances are left alone.
const plain = (value: object) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// Fields that hold fixed words or ids, never a name. A player called "Cash" must not change a receipt's kind.
const structural = new Set([
  "kind",
  "phase",
  "status",
  "outcome",
  "state",
  "channel",
  "purpose",
  "hold",
  "advance",
  "role",
  "id",
  "tournament",
  "series",
  "operation",
  "uid",
  "player",
]);

// Maps whose keys are player names, so the keys need scrubbing too.
const namedKeys = new Set(["attendance"]);

// Walks a whole record and replaces every copy of the identity in every string.
// It also reaches names in activity notes and reasons. It reports whether anything changed.
function walk(
  value: unknown,
  list: RegExp[],
  label: string,
  hit: { changed: boolean },
  keyed = false,
): unknown {
  const swap = (text: string) => {
    let next = text;
    for (const pattern of list) next = next.replace(pattern, label);
    if (next !== text) hit.changed = true;
    return next;
  };
  if (typeof value === "string") return swap(value);
  if (Array.isArray(value))
    return value.map((item) => walk(item, list, label, hit));
  if (value && typeof value === "object" && plain(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        keyed ? swap(key) : key,
        structural.has(key)
          ? item
          : walk(item, list, label, hit, namedKeys.has(key)),
      ]),
    );
  return value;
}

// Returns a copy of the record with the identity replaced, and whether anything changed.
export function scrubbed<T>(value: T, who: Identity, label = formerPlayer) {
  const hit = { changed: false };
  const result = walk(value, patterns(who), label, hit) as T;
  return { value: result, changed: hit.changed };
}

// True when a record still holds any part of the identity.
export const leaks = (value: unknown, who: Identity) =>
  scrubbed(value, who).changed;

// What to call this player in one tournament, and the names they used there.
// The label is unique inside the tournament, so two removed players never share a name.
export function erasurePlan<
  T extends { entries: { player: string; name: string }[] },
>(state: T, uid: string) {
  const name = state.entries.find((entry) => entry.player === uid)?.name;
  if (!name || isFormer(name)) return undefined;
  const taken = new Set(state.entries.map((entry) => entry.name));
  let label: string = formerPlayer;
  for (let n = 2; taken.has(label); n++) label = formerPlayer + " " + n;
  return { names: [name], label };
}

// Returns a copy of `state` with the player's name replaced.
// Names are unique within a tournament, so no one else's name is touched.
// A state the player never entered comes back unchanged.
export function forget<
  T extends { entries: { player: string; name: string }[] },
>(state: T, uid: string): T {
  const plan = erasurePlan(state, uid);
  if (!plan) return state;
  return scrubbed(state, { names: plan.names }, plan.label).value;
}

// The parts of a tournament that decide whether a player may be removed.
type Ledger = {
  name: string;
  phase: string;
  entries: { player: string }[];
  credits?: { player: string }[];
  payments?: { player: string; state: string }[];
};

// Says why a player cannot be removed yet, or nothing when they can.
// `live` holds the tournaments that have not finished. `archived` holds the finished ones.
export function erasureBlock(
  uid: string,
  live: Ledger[],
  archived: Ledger[],
  series: { name: string; phase: string; players?: string[] }[] = [],
) {
  const running = live.find((t) => t.entries.some((e) => e.player === uid));
  if (running)
    return (
      "This player is still entered in " +
      running.name +
      ", which has not finished."
    );
  // A series pays its places by account, so the player stays until it settles.
  const open = series.find(
    (x) => x.phase !== "Settled" && x.players?.includes(uid),
  );
  if (open)
    return (
      "This player is in the series " +
      open.name +
      ", which has not been settled. Settle the series first, then remove them."
    );
  const all = [...live, ...archived];
  const owed = all.find((t) =>
    t.payments?.some(
      (p) => p.player === uid && ["Refund due", "Choice due"].includes(p.state),
    ),
  );
  if (owed)
    return (
      "This player has a payment still to settle in " +
      owed.name +
      ". Record the refund or their choice first."
    );
  const credit = all.find((t) => t.credits?.some((c) => c.player === uid));
  if (credit)
    return (
      "This player has an unused entry credit from " +
      credit.name +
      ". It must be used or refunded first."
    );
}

// What replaces the fingerprint of a removed player's receipts. The real one is a hash of their request,
// and a hash of a name can be guessed. Only a receipt of an erased member may carry this.
export const erasedFingerprint = "erased";

// The records that belong to one member's alerts: saved devices, and the folder of messages.
// The removal deletes them, and the final check looks for them.
export const alertRecords = (uid: string) => ({
  documents: [subscriptionPath(uid)],
  folders: [inboxPath(uid)],
});

// The only fields an erased member profile may hold.
export const erasedFields = ["role", "erased", "erasedAt"] as const;

// Shared tables contain names from every week and are scrubbed and checked as whole-club records.
export const seriesScopes = ["series", "publicSeries"] as const;
