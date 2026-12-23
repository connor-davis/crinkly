import { Dialog } from "radix-ui";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { EightBall } from "../components/ClubEmpty";
import { Button } from "../components/ui/button";

export function Opening({ error = false }: { error?: boolean }) {
  return (
    <div className="bootScreen clubStatus" role="status">
      <EightBall state="dates" />
      <p>
        {error
          ? "Unable to load setup. Check your connection."
          : "Opening Crinkly…"}
      </p>
    </div>
  );
}

export function UpdatePrompt({
  open,
  onOpenChange,
  update,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  update: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function reload() {
    setBusy(true);
    setError(false);
    try {
      await update();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[120] bg-black" />
        <Dialog.Content className="clubStatus updatePage">
          <EightBall state="mail" />
          <Dialog.Title>Crinkly is ready to update</Dialog.Title>
          <Dialog.Description>
            Updating reloads the app. Save any changes first, or choose Later to
            finish what you’re doing.
          </Dialog.Description>
          {error && (
            <p role="alert">
              Couldn’t update. Check your connection and try again.
            </p>
          )}
          <div>
            <Dialog.Close asChild>
              <Button variant="outline">Later</Button>
            </Dialog.Close>
            <Button disabled={busy} onClick={reload}>
              <RefreshCw />
              {busy ? "Updating…" : "Update and reload"}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
