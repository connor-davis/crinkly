// Account screens: sign-in, first-time setup, profile photo and the menu account links.
import { Legal } from "../legal/Legal";
import { Sheet, SheetContent, SheetTitle } from "../../components/ui/sheet";
import { ScrollArea } from "../../components/ui/scroll-area";
import { useLocation } from "@tanstack/react-router";
import { welcome } from "../../app/Tour";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  GoogleAuthProvider,
  signInWithPopup,
  browserPopupRedirectResolver,
  signOut,
} from "firebase/auth";
import {
  Bell,
  Camera,
  LogOut,
  Trophy,
  Settings2,
  UserRound,
} from "lucide-react";
import { Checkbox } from "../../components/ui/checkbox";
import { Button } from "../../components/ui/button";
import {
  Avatar,
  AvatarImage,
  AvatarFallback,
} from "../../components/ui/avatar";
import { Card } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { auth, hosted, ownerTrial } from "../../app/firebase";
import { call } from "../../app/api";
import { type Role } from "../../app/demo";
import { areas } from "../../app/model";
import { RemoveDetails } from "./RemoveDetails";
import "./account.css";

// The public name and photo shown for a signed-in person.
export type Profile = {
  name?: string;
  picture?: string;
  // True once the player has asked to be removed, and while a confirmed removal runs.
  erasureRequested?: boolean;
  erasing?: boolean;
};

// Shows the avatar, name and email of the signed-in user.
// Falls back to the part of the email before the @ when no name is set.
export function Identity({ profile }: { profile?: Profile }) {
  const user = auth.currentUser;
  const name =
    profile?.name ||
    user?.displayName ||
    user?.email?.split("@")[0] ||
    "Account";
  return (
    <>
      <Avatar className="size-10 shrink-0">
        <AvatarImage alt="" src={profile?.picture || undefined} />
        <AvatarFallback>{name.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>
      <span className="identity">
        <strong>{name}</strong>
        <small title={user?.email ?? ""}>{user?.email}</small>
      </span>
    </>
  );
}

// The links in the side menu. Signed-in people see their account and sign-out
// button. Signed-out people see a sign-in link instead.
export function AccountLinks({
  profile,
  role,
  onFollow,
}: {
  profile?: Profile;
  role?: Role;
  onFollow?: () => void;
}) {
  const navigate = useNavigate();
  return (
    <>
      {role && (
        <Link
          onClick={onFollow}
          className="footerAction"
          to={areas[role][1][0]}
        >
          <Trophy size={18} />
          {role === "organiser"
            ? "Run tournament"
            : role === "staff"
              ? "Match desk"
              : "My entry"}
        </Link>
      )}
      {role && (
        <Link
          onClick={onFollow}
          className="footerAction"
          activeOptions={{ exact: true }}
          to={areas[role][0][0]}
        >
          <Settings2 size={18} />
          Settings
        </Link>
      )}
      {role && (
        <Link onClick={onFollow} className="footerAction" to="/alerts">
          <Bell size={18} />
          Alerts
        </Link>
      )}
      {auth.currentUser ? (
        <div className="userBar">
          <Link to="/account" onClick={onFollow} title="Manage account">
            <span className="sr-only">Manage account</span>
            <Identity profile={profile} />
          </Link>
          <Button
            variant="ghost"
            className="px-2"
            aria-label="Sign out"
            title="Sign out"
            onClick={async () => {
              await signOut(auth);
              onFollow?.();
              await navigate({ to: "/account" });
            }}
          >
            <LogOut />
          </Button>
        </div>
      ) : (
        <Link onClick={onFollow} className="footerAction" to="/account">
          <UserRound size={18} />
          Sign in
        </Link>
      )}
    </>
  );
}

// Turns a picked photo into a small square JPEG data link.
// Rejects files that are not PNG, JPEG or WebP, or are over 5 MB.
async function thumbnail(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 5_000_000
  )
    throw Error("Choose a PNG, JPG or WebP under 5 MB.");
  const bitmap = await createImageBitmap(file);
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const size = Math.min(bitmap.width, bitmap.height);
  c.getContext("2d")!.drawImage(
    bitmap,
    (bitmap.width - size) / 2,
    (bitmap.height - size) / 2,
    size,
    size,
    0,
    0,
    128,
    128,
  );
  bitmap.close();
  return c.toDataURL("image/jpeg", 0.84);
}

// The main account page. It shows sign-in, first-time setup or the profile,
// depending on who is signed in and which mode the page is in.
export function Account({
  profile,
  setup = false,
  children,
}: {
  profile?: Profile;
  setup?: boolean;
  children?: ReactNode;
}) {
  // Whether the 18+ box is ticked. The refs point at the photo picker and the notice title.
  const [adult, setAdult] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const noticeTitle = useRef<HTMLHeadingElement>(null);
  // Reads ?notice=terms or ?notice=privacy from the URL, so a link can open a notice.
  const notice = useLocation({
    select: (s) =>
      s.pathname === "/account"
        ? new URLSearchParams(s.searchStr).get("notice")
        : null,
  });
  const [legal, setLegal] = useState<"privacy" | "terms" | undefined>(
    notice === "terms" || notice === "privacy" ? notice : undefined,
  );
  const [name, setName] = useState<string>(),
    [picture, setPicture] = useState<string>();
  const [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);

  const user = auth.currentUser;
  const step = user ? 2 : 1;
  useEffect(() => {
    setAdult(false);
    setName(undefined);
    setPicture(undefined);
    setStatus("");
  }, [user?.uid, setup]);

  // Opens the Google sign-in popup. Accounts without a verified email are signed out again.
  async function google() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const { user } = await signInWithPopup(
      auth,
      provider,
      browserPopupRedirectResolver,
    );
    if (!user.emailVerified || !user.email) {
      await signOut(auth);
      throw Error("Choose a Google account with a verified email address.");
    }
    return "";
  }

  // Runs one action with a busy lock. It turns any error into a short message people can read.
  async function run(job: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      setStatus(await job());
    } catch (e) {
      const errorCode = (e as { code?: string }).code;
      setStatus(
        errorCode === "auth/popup-closed-by-user" ||
          errorCode === "auth/cancelled-popup-request"
          ? "Sign-in cancelled. You can try again at any time."
          : errorCode === "auth/popup-blocked"
            ? "Allow pop-ups for Crinkly and try again."
            : errorCode === "auth/unauthorized-domain" ||
                errorCode === "auth/operation-not-allowed"
              ? "Google sign-in is unavailable here. Contact the organiser."
              : errorCode === "auth/network-request-failed"
                ? "Unable to connect. Please try again."
                : e instanceof Error &&
                    e.constructor === Error &&
                    e.message.length < 100
                  ? e.message
                  : "Could not finish. Check your details or try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings">
      <h1>
        {ownerTrial && !profile && !setup
          ? "Organiser test"
          : setup
            ? "Set up Crinkly"
            : user
              ? profile
                ? "My account"
                : "Join Crinkly"
              : "Sign in"}
      </h1>
      {setup && (
        <ol className="setupSteps" aria-label="First-time setup">
          {["Google account", "Organiser"].map((label, i) => (
            <li
              key={label}
              aria-current={i + 1 === step ? "step" : undefined}
              data-done={i + 1 < step}
            >
              <b>{i + 1 < step ? "✓" : i + 1}</b>
              {label}
            </li>
          ))}
        </ol>
      )}
      <p>
        {ownerTrial && !profile
          ? "Private test for the nominated organiser. Use your Google account and fictional tournament records only."
          : setup
            ? step === 1
              ? "Sign in with the Google account nominated for first-time setup."
              : "Confirm this account as the first organiser."
            : user
              ? profile
                ? "Manage your profile and sign-in."
                : "Confirm your account to join as a player."
              : hosted
                ? "Use your Google account to join or return to the championship."
                : "Local rehearsal. Choose a fictional account in the Google sign-in simulator."}
      </p>
      <div className="settingsGrid">
        <Card className="settingPanel">
          {!user ? (
            <>
              <h2>Welcome to Crinkly</h2>
              <p>
                {ownerTrial
                  ? "Use your nominated Google account. Firebase processes sign-in information in the United States."
                  : "Players must be 18 or older. Google and Firebase process your sign-in information, including in the United States."}{" "}
                <Button
                  variant="plain"
                  className="textLink"
                  onClick={() => setLegal("privacy")}
                >
                  Read the privacy notice
                </Button>
              </p>
              <Button
                className="googleAction"
                variant="outline"
                disabled={busy}
                onClick={() => run(google)}
              >
                <img src="/google.svg" width="20" height="20" alt="" />
                {busy ? "Signing in…" : "Continue with Google"}
              </Button>
              {children}
            </>
          ) : ownerTrial && !setup && !profile ? (
            <>
              <h2>Organiser access only</h2>
              <p>
                Player registration is closed during testing. If you are the
                organiser, check that you used the nominated Google account.
              </p>
              <Button variant="outline" onClick={() => signOut(auth)}>
                Switch account
              </Button>
            </>
          ) : !profile || setup ? (
            <>
              <h2>{setup ? "First organiser" : "Player account"}</h2>
              <p className="accountEmail">{user.email}</p>
              <p>
                Review the privacy notice and terms of use before continuing.
              </p>
              {!setup && (
                <Label className="flex items-center gap-3">
                  <Checkbox
                    checked={adult}
                    onCheckedChange={(value) => setAdult(value === true)}
                  />
                  I confirm I am 18 or older
                </Label>
              )}
              <Button
                disabled={busy || (!setup && !adult)}
                onClick={() =>
                  run(async () => {
                    await call(setup ? "setup" : "enrol", { adult });
                    welcome();
                    return "Account ready.";
                  })
                }
              >
                {setup ? "Complete setup" : "Join championship"}
              </Button>
              <Button variant="ghost" onClick={() => signOut(auth)}>
                Switch account
              </Button>
            </>
          ) : (
            <>
              <h2>Profile</h2>
              <div className="photoEditor">
                <Button
                  type="button"
                  variant="plain"
                  className="editPhoto"
                  disabled={busy}
                  onClick={() => picker.current?.click()}
                >
                  <span className="photoTarget" aria-hidden="true">
                    <Avatar className="size-20">
                      <AvatarImage
                        src={(picture ?? profile.picture) || undefined}
                        alt=""
                      />
                      <AvatarFallback>
                        {(name || profile.name || user.email || "Me")
                          .slice(0, 2)
                          .toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span className="cameraBadge">
                      <Camera aria-hidden />
                    </span>
                  </span>
                  <span>
                    {(picture ?? profile.picture)
                      ? "Change photo"
                      : "Add photo"}
                  </span>
                </Button>
                <div className="photoInfo">
                  <strong>{user.email}</strong>
                  <small>JPG, PNG or WebP · Up to 5 MB</small>
                  {(picture ?? profile.picture) && (
                    <Button
                      disabled={busy}
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setPicture("");
                        setStatus("Save your profile to remove the photo.");
                      }}
                    >
                      Remove photo
                    </Button>
                  )}
                </div>
                <Input
                  ref={picker}
                  hidden
                  className="hidden"
                  type="file"
                  aria-label="Choose profile photo"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (file)
                      run(async () => {
                        const photo = await thumbnail(file);
                        if (photo.length > 30000)
                          throw Error("Choose a smaller image.");
                        setPicture(photo);
                        return "Photo ready. Save your profile to apply it.";
                      });
                  }}
                />
              </div>
              <Label>
                Display name
                <Input
                  name="displayName"
                  autoComplete="nickname"
                  maxLength={28}
                  value={
                    name ??
                    profile.name ??
                    user.displayName ??
                    user.email?.split("@")[0] ??
                    ""
                  }
                  onChange={(e) => setName(e.target.value)}
                />
              </Label>
              <Button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await call("profile", {
                      name:
                        name ??
                        profile.name ??
                        user.displayName ??
                        user.email?.split("@")[0],
                      picture: picture ?? profile.picture ?? "",
                    });
                    return "Profile saved.";
                  })
                }
              >
                Save profile
              </Button>
            </>
          )}
          {status && <p role="status">{status}</p>}
        </Card>
        <Card className="settingPanel">
          {user && profile && !setup ? (
            <>
              <h2>This device</h2>
              <p>Sign out when you’re finished on a shared device.</p>
              <Button variant="ghost" onClick={() => signOut(auth)}>
                Sign out of this device
              </Button>
            </>
          ) : (
            <>
              <div className="accountPhoto" aria-hidden="true" />
              <h2>
                {setup || ownerTrial
                  ? "Run the championship"
                  : "Play at Crinkly Waterfall"}
              </h2>
              <p>
                {setup || ownerTrial
                  ? "Choose dates, manage staff and review results from your organiser account."
                  : "Choose your qualifier times, confirm your place and follow the draw from one account."}
              </p>
            </>
          )}
          {!profile && (
            <div className="guestLinks">
              {!ownerTrial && (
                <>
                  <Link to="/bracket">Bracket</Link>
                  <Link to="/schedule">Schedule</Link>
                </>
              )}
              <Link to="/rules">Rules</Link>
            </div>
          )}
          <Sheet
            open={!!legal}
            onOpenChange={(v) => {
              if (!v) setLegal(undefined);
            }}
          >
            <SheetContent
              side="right"
              aria-describedby={undefined}
              className="noticeSheet"
              onOpenAutoFocus={(event) => {
                if (!noticeTitle.current) return;
                event.preventDefault();
                noticeTitle.current.focus({ preventScroll: true });
              }}
            >
              <SheetTitle ref={noticeTitle} tabIndex={-1}>
                {legal === "terms" ? "Terms of use" : "Privacy notice"}
              </SheetTitle>
              <ScrollArea className="min-h-0 flex-1">
                <Legal termsPage={legal === "terms"} embedded />
              </ScrollArea>
            </SheetContent>
          </Sheet>
          <div className="legalLinks">
            <a href="/privacy">Privacy</a>
            <a href="/terms-of-use">Terms of use</a>
          </div>
        </Card>
        {user && profile && !setup && !ownerTrial && (
          <RemoveDetails profile={profile} />
        )}
      </div>
    </div>
  );
}
