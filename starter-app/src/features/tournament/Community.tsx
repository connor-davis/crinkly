// WhatsApp group invite: a floating button for members and an editor for organisers.
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from "../../components/ui/sheet";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { doc, runTransaction, serverTimestamp } from "../../app/data";
import { z } from "zod";
import { ExternalLink, MessagesSquare } from "lucide-react";
import { db, notice, useRecord } from "../../app/firebase";
import { communityPath } from "../../app/paths";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";

// Start of every WhatsApp invite link.
const prefix = "https://chat.whatsapp.com/";

// Firestore document that holds the invite code and its revision number.
const path = communityPath;

// Checks the saved invite. The revision goes up by one on every save.
const community = z.object({
  code: z.string().regex(/^(?:[A-Za-z0-9_-]{16,64})?$/),
  revision: z.int().positive(),
});

// Floating button that opens the join sheet for members. Hidden when there is no invite.
// The two consumers listen to the same document. Firestore shares the
// network subscription and the editor is mounted only for organisers.
export function CommunityAction() {
  // Load the saved invite and the current page, so the sheet can close on change.
  const saved = useRecord(path, community, { allowMissing: true });
  const [open, setOpen] = useState(false);
  const route = useLocation({ select: (s) => s.pathname });
  const code = saved?.value?.code;

  // Close the sheet when the page or the invite changes.
  useEffect(() => setOpen(false), [route, code]);

  // Show nothing until there is a usable invite.
  if (!code || saved?.cached || saved?.error) return null;

  // The button and the sheet that asks before opening WhatsApp.
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          className="communityFab"
          aria-label="WhatsApp group"
          title="WhatsApp group"
        >
          <img alt="" width="30" height="30" src="/whatsapp.svg" />
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" className="communitySheet">
        <SheetTitle>Join the WhatsApp group</SheetTitle>
        <SheetDescription>
          Joining is optional. Other group members can see your WhatsApp number.
          You can review the group in WhatsApp before joining.
        </SheetDescription>
        <Button asChild>
          <a
            href={prefix + code}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            onClick={() => setOpen(false)}
          >
            Open WhatsApp <ExternalLink aria-hidden />
          </a>
        </Button>
        <SheetClose asChild>
          <Button variant="outline">Cancel</Button>
        </SheetClose>
      </SheetContent>
    </Sheet>
  );
}

// A way to reach the organiser: the group chat when there is one, otherwise the public contact address.
export function ContactOrganiser() {
  const saved = useRecord(path, community, { allowMissing: true });
  const code = saved?.value?.code;
  if (code && !saved?.cached && !saved?.error)
    return (
      <Button asChild variant="outline" className="w-fit">
        <a
          href={prefix + code}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          Open the group chat <ExternalLink aria-hidden />
        </a>
      </Button>
    );
  const contact = notice?.contact;
  if (!contact) return null;
  return (
    <Button
      variant="outline"
      className="w-fit"
      onClick={() => {
        window.location.href = "mailto:" + atob(contact);
      }}
    >
      Email the organiser
    </Button>
  );
}

// Organiser card to add, change or remove the WhatsApp invite.
export function Community() {
  // Load the saved invite, then the editor state for the form.
  const saved = useRecord(path, community, { allowMissing: true });
  const [edit, setEdit] = useState<{ link: string; revision: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const link = saved?.value?.code ? prefix + saved.value.code : "";
  const revision = saved?.value?.revision ?? 0;

  // Saves the typed link. It checks the revision first so an old copy cannot overwrite a newer one.
  async function save() {
    if (!edit || busy) return;

    // Check the pasted link before anything is written.
    const input = edit.link.trim();
    const match =
      /^https:\/\/chat\.whatsapp\.com\/([A-Za-z0-9_-]{16,64})\/?(?:\?[^\s#]*)?$/.exec(
        input,
      );
    if (input && !match) {
      setError("Paste the group invite from chat.whatsapp.com.");
      return;
    }
    if (!input && !link) {
      setError("Paste an invite link first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const ref = doc(db, path);
      const value = { code: match?.[1] ?? "", revision: edit.revision + 1 };

      // Write only if the revision is still the one we started from.
      await runTransaction(db, async (tx) => {
        const previous = await tx.get(ref);
        if ((previous.get("revision") ?? 0) !== edit.revision)
          throw Error("stale");
        tx.set(ref, { ...value, updatedAt: serverTimestamp() });
      });

      // Read the document back to confirm the save really landed.
      const readback = await runTransaction(db, (tx) => tx.get(ref));
      if (
        readback.get("code") !== value.code ||
        readback.get("revision") !== value.revision
      )
        throw Error("stale");
      setNotice(
        input
          ? "Invite saved."
          : "Invite removed from Crinkly. Reset the invite in WhatsApp to invalidate old copies.",
      );
      setEdit(undefined);
    } catch (e) {
      // Tell the organiser whether the invite changed or the check failed.
      setError(
        e instanceof Error && e.message === "stale"
          ? "The invite has changed. Cancel and review the latest version."
          : "Unable to verify the invite. Reconnect and check the current link.",
      );
    } finally {
      setBusy(false);
    }
  }

  // The card: shows the current state, or the form while editing.
  return (
    <Card className="settingPanel communityPanel">
      <h2 className="flex items-center gap-2">
        <MessagesSquare size={18} aria-hidden />
        WhatsApp group
      </h2>
      {saved?.error ? (
        <p role="alert">Unable to load the group invite.</p>
      ) : !saved ? (
        <p role="status">Loading group…</p>
      ) : (
        <>
          {edit ? (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <Label htmlFor="invite">WhatsApp invite link</Label>
              <Input
                id="invite"
                type="url"
                inputMode="url"
                placeholder="https://chat.whatsapp.com/…"
                autoComplete="off"
                spellCheck={false}
                value={edit.link}
                disabled={busy}
                aria-invalid={!!error}
                aria-describedby="invite-help invite-error"
                onChange={(e) => {
                  setEdit({ ...edit, link: e.target.value });
                  setError("");
                }}
              />
              <p id="invite-help">
                Members can forward this invite. Enable group approval in
                WhatsApp to control who joins.
                {link ? " Clear the field to remove the invite." : ""}
              </p>
              <span id="invite-error" role="alert" className="empty:hidden">
                {error}
              </span>
              <div className="flex flex-wrap gap-3">
                <Button disabled={busy || !!saved.cached}>
                  {busy
                    ? "Saving…"
                    : link && !edit.link.trim()
                      ? "Remove invite"
                      : "Save invite"}
                </Button>
                <Button
                  variant="outline"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEdit(undefined);
                    setError("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <>
              {link && <p>The group button is visible to signed-in members.</p>}
              {!link && (
                <p>
                  Share a group link with signed-in members. Joining is
                  optional.
                </p>
              )}
              <Button
                variant="outline"
                disabled={!!saved.cached}
                onClick={() => {
                  setEdit({ link, revision });
                  setNotice("");
                }}
              >
                {link ? "Edit invite" : "Add invite"}
              </Button>
            </>
          )}
          <span role="status" className="empty:hidden">
            {saved.cached ? "Reconnect to check the current invite." : notice}
          </span>
        </>
      )}
    </Card>
  );
}
