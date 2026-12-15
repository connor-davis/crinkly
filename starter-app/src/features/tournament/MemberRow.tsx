// One row on the users and roles screen: identity, and a role picker with save.
import { useState } from "react";
import {
  Avatar,
  AvatarImage,
  AvatarFallback,
} from "../../components/ui/avatar";
import { Button } from "../../components/ui/button";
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
