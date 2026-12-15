// POPIA erasure: removes one player's personal details from a tournament record.
// Their results stay, under their account ID, so ratings and history still add up.

// What a removed player is called everywhere their name used to appear.
export const formerPlayer = "Former player";

// Escapes a name so it can be matched literally inside a regular expression.
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Replaces every whole-word copy of `name` in every string inside `value`.
// It walks the whole record, so names in activity notes and reasons go too.
function scrub(value: unknown, pattern: RegExp): unknown {
  if (typeof value === "string") return value.replace(pattern, formerPlayer);
  if (Array.isArray(value)) return value.map((item) => scrub(item, pattern));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, scrub(item, pattern)]),
    );
  return value;
}

// Returns a copy of `state` with the player's name replaced.
// Names are unique within a tournament, so no one else's name is touched.
// A state the player never entered comes back unchanged.
export function forget<
  T extends { entries: { player: string; name: string }[] },
>(state: T, uid: string): T {
  const name = state.entries.find((entry) => entry.player === uid)?.name;
  if (!name || name === formerPlayer) return state;

  // Whole words only, so "Al" never changes "Alice". Case is ignored, as when joining.
  const pattern = new RegExp(
    "(?<![\\p{L}\\p{N}])" + literal(name) + "(?![\\p{L}\\p{N}])",
    "giu",
  );
  return scrub(state, pattern) as T;
}
