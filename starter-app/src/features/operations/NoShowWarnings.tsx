// Shows no-show warnings live. Players see only their own; organisers see all and can correct them.
import { useEffect, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Disclosure } from "../../components/Disclosure";
import { collection, onSnapshot, query, where } from "../../app/data";
import {
  correctWarningAction,
  warningKey,
  type WarningCorrection,
} from "../../domain/noShowWarnings";
import { db } from "../../app/firebase";
import { warningPath, warningRecord } from "./noShowWarningStore";
import { weekDates } from "../../domain/week";
import type { z } from "zod";

// One stored warning, typed from the same schema the database records are checked against.
type Warning = z.infer<typeof warningRecord>;

// The state of the list: the warnings, a load error, or nothing loaded yet.
type Feed = { warnings: Warning[]; offline: boolean } | "error";

// One warning in the list. Organisers can open a form to correct it, with a reason.
function WarningRow({
  warning,
  correct,
  disabled,
}: {
  warning: Warning;
  correct?: (action: WarningCorrection) => void;
  disabled: boolean;
}) {
  const [reason, setReason] = useState("");

  const action = correctWarningAction.safeParse({
    kind: "correctWarning",
    warning: warningKey(warning),
    reason,
  });

  return (
    <li className="space-y-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center gap-2">
        {correct && <strong>{warning.name}</strong>}
        <Badge variant={warning.correctedBy ? "outline" : "secondary"}>
          {warning.correctedBy ? "Corrected" : "Confirmed no-show"}
        </Badge>
      </div>
      <p>
        {warning.fixture} · {weekDates(warning.week).range}
      </p>
      {correct && !warning.correctedBy && (
        <Disclosure title="Correct warning">
          <Label>
            Reason for correction
            <Input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={240}
              disabled={disabled}
            />
          </Label>
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !action.success}
            onClick={() => {
              if (action.success) correct(action.data);
            }}
          >
            Save correction
          </Button>
        </Disclosure>
      )}
    </li>
  );
}

// The warnings panel. Organisers see every warning; players see only their own.
export function NoShowWarnings({
  uid,
  correct,
  disabled = false,
}: {
  uid: string;
  correct?: (action: WarningCorrection) => void;
  disabled?: boolean;
}) {
  const [feed, setFeed] = useState<Feed>();
  const organiser = !!correct;

  useEffect(() => {
    const warnings = collection(db, warningPath);

    return onSnapshot(
      organiser ? warnings : query(warnings, where("player", "==", uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
          setFeed((last) =>
            last && last !== "error" ? { ...last, offline: true } : last,
          );
          return;
        }
        const items: Warning[] = [];
        for (const record of snapshot.docs) {
          const parsed = warningRecord.safeParse(record.data());
          if (!parsed.success || warningKey(parsed.data) !== record.id) {
            setFeed("error");
            return;
          }
          items.push(parsed.data);
        }
        items.sort((a, b) => b.at.toMillis() - a.at.toMillis());
        setFeed({ warnings: items, offline: false });
      },
      () => setFeed("error"),
    );
  }, [uid, organiser]);

  if (!organiser && (!feed || (feed !== "error" && !feed.warnings.length)))
    return null;

  return (
    <Card className="settingPanel min-w-0">
      <h2>{organiser ? "No-show warnings" : "Your no-show warnings"}</h2>
      {!feed ? (
        <p role="status">Loading warnings…</p>
      ) : feed === "error" ? (
        <p role="alert">Warnings are unavailable. Reconnect and try again.</p>
      ) : feed.warnings.length ? (
        <>
          {!organiser && (
            <p>
              Only you and the organisers can see these warnings. Contact an
              organiser if an attendance record is incorrect.
            </p>
          )}
          <ul className="space-y-3">
            {feed.warnings.map((warning) => (
              <WarningRow
                key={warningKey(warning)}
                warning={warning}
                correct={correct}
                disabled={disabled || feed.offline}
              />
            ))}
          </ul>
        </>
      ) : (
        <p>No warnings recorded.</p>
      )}
    </Card>
  );
}
