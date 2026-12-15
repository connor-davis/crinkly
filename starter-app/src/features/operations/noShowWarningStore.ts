// Stores and checks no-show warnings. The write and verify steps run inside the same database transaction as the action.
import { z } from "zod";
import {
  doc,
  serverTimestamp,
  Timestamp,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from "../../app/data";
import type { Action } from "../../domain/desk";
import type { Role } from "../../app/demo";
import type { State } from "../../domain/competition";
import {
  confirmedNoShows,
  noShowWarning,
  requireWarningCorrection,
  warningId,
  warningKey,
} from "../../domain/noShowWarnings";
import { requireState } from "../../domain/validation";
import { base } from "../../processor/requests";

// The database path where no-show warnings are stored.
export const warningPath = base + "/noShowWarnings";
// A stored warning with its timestamps. A correction must set both the corrector and the time, or neither.
export const warningRecord = noShowWarning
  .extend({
    at: z.instanceof(Timestamp),
    correctedAt: z.instanceof(Timestamp).optional(),
  })
  .refine((record) => !!record.correctedAt === !!record.correctedBy);

// Works out which warnings an action creates or corrects. Returns the keys and a write step to run in the same transaction.
export async function prepareWarnings(
  tx: Transaction,
  db: Firestore,
  before: State,
  after: State,
  action: Action,
  role: Role,
  operation: string,
) {
  if (action.kind === "correctWarning") {
    const ref = doc(db, warningPath, action.warning);
    const snapshot = await tx.get(ref);
    const existing = snapshot.exists()
      ? warningRecord.parse(snapshot.data())
      : undefined;
    requireWarningCorrection(role, existing, action.warning);

    return {
      keys: [action.warning],
      write: () =>
        tx.update(ref, {
          correctedBy: operation,
          correctedAt: serverTimestamp(),
        }),
    };
  }

  const warnings = confirmedNoShows(before, after, action).map((warning) => {
    const key = warningId.parse(warningKey(warning));
    return { key, data: noShowWarning.parse({ ...warning, operation }) };
  });

  return {
    keys: warnings.map(({ key }) => key),
    write: () => {
      for (const { key, data } of warnings)
        tx.set(doc(db, warningPath, key), { ...data, at: serverTimestamp() });
    },
  };
}

// Checks, after the fact, that the saved receipt still matches the warnings in the database.
export async function verifyWarnings(
  tx: Transaction,
  db: Firestore,
  saved: DocumentSnapshot,
) {
  const keys = z
    .array(warningId)
    .max(2)
    .parse(saved.get("warnings") ?? []);

  const correction = saved.get("action.kind") === "correctWarning";

  requireState(
    new Set(keys).size === keys.length &&
      (!correction ||
        (keys.length === 1 && saved.get("action.warning") === keys[0])),
    "The saved warning references do not match.",
  );

  for (const key of keys) {
    const snapshot = await tx.get(doc(db, warningPath, key));
    const parsed = warningRecord.safeParse(snapshot.data());
    const warning = parsed.data;
    requireState(
      warning &&
        warningKey(warning) === key &&
        (correction
          ? warning.correctedBy === saved.id &&
            warning.correctedAt?.isEqual(saved.get("at"))
          : warning.operation === saved.id &&
            warning.week === saved.get("week") &&
            warning.at.isEqual(saved.get("at"))),
      "The saved warning does not match its operation receipt.",
    );
  }
}
