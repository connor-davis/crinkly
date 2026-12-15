// One row on the users and roles screen: identity, and a role picker with save.
import { useState } from "react";
import {
  Avatar,
  AvatarImage,
  AvatarFallback,
} from "../../components/ui/avatar";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Choice } from "../../components/Choice";
import { type Role, roles } from "../../app/demo";
import { type Desk } from "../../domain/desk";
import type { Send } from "./tournamentShared";

// Shows one member, and lets an organiser change their role unless it is their own row.
export function Member({
  item,
  send,
  own,
}: {
  item: NonNullable<Desk["members"]>[number];
  send: Send;
  own: boolean;
}) {
  // Role chosen in the picker, before it is saved.
  const [role, setRole] = useState(item.role);

  // A removed member has no name or email left. Their sign-in account may still exist.
  if (item.erased || item.erasing)
    return (
      <div className="memberRow">
        <div className="memberIdentity">
          <Avatar className="size-12 shrink-0">
            <AvatarFallback>FP</AvatarFallback>
          </Avatar>
          <span>
            <strong>
              {item.erased
                ? "Former player · sign-in account may still exist"
                : "Former player · being removed"}
            </strong>
            {item.erased && (
              <small>
                If they can’t delete it themselves, delete the account in the
                Firebase console → Authentication.
              </small>
            )}
          </span>
        </div>
      </div>
    );

  // Older profiles saved the email's first part as a placeholder name.
  const set = item.name?.trim();
  const name = set && set !== item.email.split("@")[0] ? set : "";

  // Two-letter initials for the avatar fallback, taken from the name or email.
  const initials = (name || item.email.split("@")[0])
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return (
    <div className="memberRow">
      <div className="memberIdentity">
        <Avatar className="size-12 shrink-0">
          <AvatarImage src={item.picture || undefined} alt="" />
          <AvatarFallback>{initials}</AvatarFallback>
        </Avatar>
        <span>
          <strong>{name || item.email}</strong>
          {name && <small>{item.email}</small>}
        </span>
      </div>
      {own ? (
        <span className="ownMember">Organiser · You</span>
      ) : (
        <>
          <Choice
            value={role}
            onChange={(v) => setRole(v as Role)}
            label={"Role for " + item.email}
            options={roles.map((value) => ({
              value,
              label: value[0].toUpperCase() + value.slice(1),
            }))}
          />
          <Button
            disabled={role === item.role}
            onClick={() => send({ kind: "role", role, target: item.id })}
          >
            Save role
          </Button>
        </>
      )}
    </div>
  );
}

// The players who asked to be removed, each with a button for the organiser to confirm it.
export function Removals({
  members,
  send,
  busy,
}: {
  members: NonNullable<Desk["members"]>;
  send: Send;
  busy: boolean;
}) {
  const waiting = members.filter((m) => m.requested && !m.erasing && !m.erased);
  if (!waiting.length) return null;
  return (
    <Card className="settingPanel" aria-labelledby="removalsTitle">
      <h2 id="removalsTitle">Removal requests</h2>
      <p>
        These players asked for their details to be removed. Confirming wipes
        their name, email, photo and phone for good. Results stay as “Former
        player”. It can’t be undone.
      </p>
      {waiting.map((item) => (
        <div className="memberRow removalRow" key={item.id}>
          <div className="memberIdentity">
            <span>
              <strong>{item.name || item.email}</strong>
              {item.name && <small>{item.email}</small>}
            </span>
          </div>
          <Button
            disabled={busy}
            onClick={() => send({ kind: "forget", target: item.id })}
          >
            Confirm removal
          </Button>
        </div>
      ))}
    </Card>
  );
}
