// The shell owns one read-only collection for its current Firestore query.
// It never holds entries, contact details, member records or payment data.
import { createCollection } from "@tanstack/react-db";
import { onSnapshot, type Firestore } from "./data";
import { publicBoardQuery, type BoardScope } from "./boardSource";
import { board } from "./model";
import type { Tournament } from "./tournaments";

type Row =
  | { key: string; event: Tournament }
  | { key: "status"; cached: boolean; error: boolean };

export function createBoardCollection(db: Firestore, scope: BoardScope) {
  return createCollection<Row, string>({
    getKey: (row) => row.key,
    // In TanStack DB zero disables cleanup. Release this listener as soon
    // as the last subscriber leaves, including on route and account changes.
    gcTime: 1,
    sync: {
      rowUpdateMode: "full",
      sync({ begin, write, commit, markReady, collection }) {
        if (!scope) {
          markReady();
          return;
        }
        let replace = true;
        let cached: boolean | undefined;
        const stop = onSnapshot(
          publicBoardQuery(db, scope),
          { includeMetadataChanges: true },
          (snapshot) => {
            // Changes are relative to the preceding Firestore snapshot. If an
            // optimistic snapshot is skipped, rebuild from the next confirmed one.
            if (snapshot.metadata.hasPendingWrites) {
              replace = true;
              return;
            }
            const changes = replace
              ? snapshot.docs.map((doc) => ({ type: "added" as const, doc }))
              : snapshot.docChanges();
            const fromCache = snapshot.metadata.fromCache;
            if (!replace && !changes.length && cached === fromCache) return;
            begin({ snapshot: replace });
            for (const { doc, type } of changes) {
              const key = "event/" + doc.id;
              const known = !replace && collection.has(key);
              const parsed =
                type === "removed" ? null : board.safeParse(doc.data());
              if (!parsed?.success) {
                if (known) write({ type: "delete", key });
                continue;
              }
              write({
                type: known ? "update" : "insert",
                value: { key, event: { ...parsed.data, id: doc.id } },
              });
            }
            if (replace || cached !== fromCache)
              write({
                type: replace ? "insert" : "update",
                value: { key: "status", cached: fromCache, error: false },
              });
            cached = fromCache;
            replace = false;
            commit();
            markReady();
          },
          (error) => {
            // A key-constrained listen can lose read permission when a board is
            // withdrawn or deleted. Do not reveal whether that document exists.
            const unavailable =
              scope !== "all" && error.code === "permission-denied";
            begin({ snapshot: true });
            write({
              type: "insert",
              value: { key: "status", cached: false, error: !unavailable },
            });
            commit();
            markReady();
          },
        );
        return stop;
      },
    },
  });
}
