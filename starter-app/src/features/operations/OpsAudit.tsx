// The audit screen: the latest committed decisions for this competition.

import { useContext, useEffect, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
} from "../../app/data";
import { db } from "../../app/firebase";
import { publicBoard } from "../../app/sessionContext";
import { ScrollArea } from "../../components/ui/scroll-area";
import type { Desk } from "../../domain/desk";
import { Panel, Rows } from "./OpsShared";

// The audit screen: the latest 50 committed decisions for this competition, newest first.
export function Audit({ d }: { d: Desk }) {
  const [lines, set] =
    useState<
      { id: string; description: string; actor: string; time: string }[]
    >();
  const [fail, error] = useState(false);
  const { tournament } = useContext(publicBoard);

  useEffect(() => {
    // Without a tournament there is nothing to list.
    if (!tournament || !d.monday) {
      set([]);
      return;
    }
    // Each receipt stays in its original audit folder after a date change.
    const folders = new Map<
      string,
      (NonNullable<typeof lines>[number] & { revision: number })[]
    >();
    const weeks = d.auditWeeks ?? [d.monday];
    error(false);
    const stops = weeks.map((week) => {
      const stream = query(
        collection(db, "events", tournament, "weeks", week, "audit"),
        orderBy("revision", "desc"),
        limit(50),
      );

      return onSnapshot(
        stream,
        (snap) => {
          folders.set(
            week,
            snap.docs.map((doc) => {
              const time = doc.get("at");
              return {
                id: doc.id,
                revision: doc.get("revision"),
                description:
                  doc.get("description") +
                  (doc.get("reason") ? " · " + doc.get("reason") : ""),
                actor: doc.get("actor") + " · " + doc.get("role"),
                time:
                  time instanceof Timestamp
                    ? time.toDate().toLocaleString("en-GB", {
                        timeZone: "Africa/Johannesburg",
                      })
                    : "Awaiting server time",
              };
            }),
          );
          if (folders.size === weeks.length)
            set(
              [...folders.values()]
                .flat()
                .sort((a, b) => b.revision - a.revision)
                .slice(0, 50),
            );
        },
        () => {
          set([]);
          error(true);
        },
      );
    });
    return () => stops.forEach((stop) => stop());
  }, [d.monday, d.auditWeeks, tournament]);

  return (
    <>
      <Panel title="Activity">
        <ClipboardCheck className="gold" />
        <p>
          Latest 50 committed decisions for this competition. All times SAST.
        </p>
        <Rows
          items={[
            ["Revision", String(d.revision)],
            [
              "Approved results",
              String(d.fixtures.filter((m) => m.status === "Approved").length),
            ],
            ["Cash retained", "R" + d.pot],
          ]}
        />
      </Panel>
      <Panel title="Decision history">
        {fail ? (
          <p role="alert">Audit unavailable</p>
        ) : !lines ? (
          <p>Loading activity…</p>
        ) : !lines.length ? (
          <p>No recorded decisions.</p>
        ) : (
          <ScrollArea className="h-[55dvh]">
            <div>
              {lines.map((l) => (
                <div className="recordLine" key={l.id}>
                  <strong>{l.description}</strong>
                  <p>{l.actor}</p>
                  <small>{l.time}</small>
                </div>
              ))}
            </div>
          </ScrollArea>
        )}
      </Panel>
    </>
  );
}
