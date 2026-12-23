// Checks that every database lookup has a live index. The local emulator does not notice a missing one.
import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("has a live index for every field the app looks up", () => {
  const { fieldOverrides } = JSON.parse(
    readFileSync("firestore.indexes.json", "utf8"),
  ) as {
    fieldOverrides: {
      collectionGroup: string;
      fieldPath: string;
      indexes: unknown[];
    }[];
  };
  const find = (group: string, field: string) =>
    fieldOverrides.find(
      (o) => o.collectionGroup === group && o.fieldPath === field,
    );
  const lookup =
    /collection\(\s*db,\s*"(\w+)"\s*\),\s*(?:where|orderBy)\(\s*"(\w+)"/g;
  const used = globSync("src/**/*.{ts,tsx}").flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(lookup)].map((m) => [m[1], m[2]]),
  );
  expect(used).toContainEqual(["tournaments", "cancelledAt"]);

  // A collection with automatic indexes switched off needs its own entry for each field.
  const missing = used.filter(
    ([group, field]) => find(group, "*") && !find(group, field)?.indexes.length,
  );
  expect(missing).toEqual([]);
});
