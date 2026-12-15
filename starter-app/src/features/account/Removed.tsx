// What a person sees once their details are being removed, or have been removed.
// The only things left to do are deleting the sign-in account and signing out.
import { useState } from "react";
import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  deleteUser,
  reauthenticateWithPopup,
  signOut,
} from "firebase/auth";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { auth } from "../../app/firebase";
import "./account.css";

// Deletes the Firebase sign-in account. When Firebase wants a fresh sign-in, the same Google account is asked once more.
export async function deleteSignIn() {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await deleteUser(user);
  } catch (e) {
    if ((e as { code?: string }).code !== "auth/requires-recent-login") throw e;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ login_hint: user.email ?? "" });
    await reauthenticateWithPopup(user, provider, browserPopupRedirectResolver);
    await deleteUser(user);
  }
  await signOut(auth);
}

// The screen. While the job runs it only explains. Once it is done it offers to delete the sign-in account.
export function Removed({ done }: { done: boolean }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  return (
    <div className="settings">
      <Card className="settingPanel">
        <h1>
          {done
            ? "Your details have been removed"
            : "Your details are being removed"}
        </h1>
        {done ? (
          <>
            <p>
              Your name, email address and photo are gone. Your match results
              stay under an anonymous ID and show as “Former player”.
            </p>
            <p>
              One thing is left: your sign-in account. Delete it to finish, or
              ask an organiser to delete it for you.
            </p>
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setStatus("");
                try {
                  await deleteSignIn();
                } catch (e) {
                  const code = (e as { code?: string }).code;
                  setStatus(
                    code === "auth/popup-closed-by-user" ||
                      code === "auth/cancelled-popup-request"
                      ? "Sign-in cancelled. You can try again."
                      : "Could not delete the sign-in account. Try again, or ask an organiser.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              Delete my sign-in account
            </Button>
          </>
        ) : (
          <p role="status">
            This takes a moment. This page updates when it is finished.
          </p>
        )}
        {status && <p role="status">{status}</p>}
        <Button variant="ghost" onClick={() => signOut(auth)}>
          Sign out
        </Button>
      </Card>
    </div>
  );
}
