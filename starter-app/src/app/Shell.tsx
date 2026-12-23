// The app shell: the outer frame that handles sign-in, the side navigation, the mobile menu, and the page outlet.
import { Opening, UpdatePrompt } from "./AppStatus";
import { useInstallApp } from "./InstallApp";
import { call } from "./api";
import { Tour } from "./Tour";
import { Access } from "./Access";
import { Week, upcomingMonday, weekDates } from "../domain/week";
import { clockOf, defaultFormat } from "../domain/format";
import { PublicView } from "../domain/week";
import { Account, AccountLinks } from "../features/account/Account";
import { AlertsBell } from "../features/alerts/Alerts";
import { NotifyBanner } from "../features/alerts/NotifyBanner";
import { Removed } from "../features/account/Removed";
import { CommunityAction } from "../features/tournament/Community";
import { installation } from "../domain/desk";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  SheetClose,
} from "../components/ui/sheet";
import { Ellipsis } from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { z } from "zod";
import { onAuthStateChanged } from "firebase/auth";
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  GitFork,
  LayoutGrid,
  ListChecks,
  Monitor,
  Trophy,
} from "lucide-react";
import { Badge } from "../components/ui/badge";
import { ScrollArea } from "../components/ui/scroll-area";
import { Button } from "../components/ui/button";
import { roles } from "./demo";
import { memberPath } from "./paths";
import {
  auth,
  db,
  followOtherTabs,
  hosted,
  live,
  ownerTrial,
  rememberStaff,
  usesWorker,
  timed,
  useRecord,
} from "./firebase";
import { areas, board } from "./model";
import { pickSelected, useTournaments } from "./tournaments";
import { boardScope } from "./boardSource";
import { session, publicBoard } from "./sessionContext";
import "../styles/shell.css";
import "../styles/club.css";

// Logo image used in the navigation and on the sign-in pages.
const crest = "/crest-192.png";

// What the pages see before any tournament has been published.
const noBoard: z.infer<typeof board> = { published: true, matches: [] };

// Shape of the saved member record. It gives the signed-in user their role, name and picture.
const membership = z.object({
  role: z.enum(roles),
  name: z.string().optional(),
  picture: z.string().optional(),
  erasureRequested: z.boolean().optional(),
  erasing: z.boolean().optional(),
  erased: z.boolean().optional(),
});

// Links in the side navigation and mobile menu: path, label, and icon.
const nav = [
  ["/", "Overview", LayoutGrid],
  ["/tournaments", "Tournaments", ListChecks],
  ["/bracket", "Bracket", GitFork],
  ["/schedule", "Schedule", CalendarDays],
  ["/rules", "Rules", BookOpen],
  ["/leaderboard", "Leaderboard", Trophy],
  ["/tv", "TV view", Monitor],
] as const;

// The app shell. It works out who is signed in and which layout to show, then renders the page inside it.
export function Shell() {
  const path = useLocation({ select: (s) => s.pathname });
  const [uid, setUid] = useState<string>();
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(navigator.onLine);

  useEffect(() => {
    const update = () => setConnected(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(
    () =>
      onAuthStateChanged(auth, (user) => {
        // The next person on this device starts out forgotten, until they turn out to be staff.
        if (!user) void rememberStaff(false).catch(() => {});
        setUid(user?.uid);
        setReady(true);
      }),
    [],
  );

  // A role view can be refused when the role changes before its listener hears it.
  const [nonce, setNonce] = useState(0);
  const grant = useRecord(uid ? memberPath(uid) : undefined, membership, {
    nonce,
  });
  const role = grant?.value?.role;
  const member = !!uid && !!role;

  // Only staff are remembered after the tab closes. A changed or lost role changes that too.
  const known = !!role || grant?.cached === false;
  useEffect(() => {
    if (known) void rememberStaff(role === "staff").catch(() => {});
  }, [uid, role, known]);
  useEffect(followOtherTabs, []);

  // Members without a saved name start with their Google name. Once per account.
  const named = useRef<string>(undefined);
  useEffect(() => {
    const google = auth.currentUser?.displayName?.trim().slice(0, 28).trim();
    if (
      !uid ||
      !grant?.value ||
      grant.cached ||
      grant.value.name ||
      named.current === uid
    )
      return;
    if (!google || google.length < 2 || auth.currentUser?.uid !== uid) return;
    named.current = uid;
    void call("profile", {
      name: google,
      picture: grant.value.picture ?? "",
    }).catch(() => {});
  }, [uid, grant]);

  // Pages anyone can read without signing in.
  const spectator =
    !ownerTrial &&
    (["/bracket", "/schedule"].includes(path) || path.startsWith("/series/"));
  const publicRoute =
    ["/rules", "/privacy", "/terms"].includes(path) || spectator;
  const guestView = !member && publicRoute;

  // A direct spectator link requests only its board. Choosers need the directory.
  const picked = useSearch({
    strict: false,
    select: (s) => (s as { t?: string }).t,
  });
  const scope = boardScope(path, picked, member || spectator);
  const listed = useTournaments(scope);
  const selected = listed && pickSelected(listed.list, listed.featured, picked);
  const latest = useMemo(
    () =>
      listed && {
        value: selected ?? noBoard,
        cached: listed.cached,
        error: listed.error,
      },
    [listed, selected],
  );

  // Persist only strict, published score fields. All private snapshots stay in memory.
  const cacheName =
    "crinkly.board." +
    (ownerTrial ? "owner-trial." : "") +
    auth.app.options.projectId +
    "." +
    auth.app.name;
  // The saved scores from the browser. Owner trial mode never uses them.
  const [saved, setSaved] = useState<z.infer<typeof board> | undefined>(() => {
    try {
      if (ownerTrial) return undefined;
      return board.safeParse(
        JSON.parse(localStorage.getItem(cacheName) ?? "null"),
      ).data;
    } catch {
      return undefined;
    }
  });

  // When the saved copy was taken, so the offline note can say how old it is.
  const [savedAt, setSavedAt] = useState<number | undefined>(() => {
    try {
      return Number(localStorage.getItem(cacheName + ".at")) || undefined;
    } catch {
      return undefined;
    }
  });

  // Store the latest live scores in the browser, so they still show offline.
  useEffect(() => {
    if (ownerTrial || !latest || latest.cached || latest.error) return;
    setSaved(latest.value);
    setSavedAt(Date.now());
    try {
      localStorage.setItem(cacheName + ".at", String(Date.now()));
      if (latest.value)
        localStorage.setItem(cacheName, JSON.stringify(latest.value));
      else localStorage.removeItem(cacheName);
    } catch {
      /* Private browsing may disallow storage. */
    }
  }, [cacheName, latest]);

  // The scores to show. Use the saved copy when offline and no live data has arrived.
  const data =
    scope &&
    (!connected || latest?.cached) &&
    !latest?.error &&
    (!latest?.value || (latest.cached && !selected)) &&
    saved &&
    (!picked || saved.id === picked)
      ? { value: saved, cached: true, error: false }
      : latest;

  // The installation record: whether the event is set up, and whether it runs in demo mode.
  const install = useRecord(
    guestView ? undefined : "publicCompetitions/installation",
    installation,
  );

  // Mobile menu state, the update prompt, and the install button from its hook.
  const [open, setOpen] = useState(false);
  const [updateApp, setUpdateApp] = useState<() => Promise<void>>();
  const [showUpdate, setShowUpdate] = useState(false);
  const { mobile, action: installAction } = useInstallApp();

  // In production, register the service worker. It offers an update when a new version is ready.
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      void import("virtual:pwa-register").then(({ registerSW }) => {
        const update = registerSW({
          onNeedRefresh() {
            setUpdateApp(() => () => update(true));
            setShowUpdate(true);
          },
        });
      });
    }
  }, []);

  // Organiser queue state: the warning text, the recheck action, and whether a check is running.
  const [alert, setAlert] = useState("");
  const [check, setCheck] = useState<() => Promise<void>>();
  const [checking, setChecking] = useState(false);
  const [connection, reconnect] = useState(0);

  // Organisers only: start the supervisor that watches pending requests.
  useEffect(() => {
    if (usesWorker || role !== "organiser" || !uid || !install?.value?.ready)
      return;
    let stopped = false;
    let stop: (() => void) | undefined;
    void import("../processor/organiser")
      .then(({ supervise }) => {
        if (!stopped)
          stop = supervise(db, uid, !timed, (message, recheck) => {
            if (stopped) return;
            setAlert(message);
            setCheck(() => recheck);
          });
      })
      .catch(() => setAlert("Reconnect to review pending requests."));
    return () => {
      stopped = true;
      stop?.();
      setAlert("");
      setCheck(undefined);
    };
  }, [uid, role, install?.value?.ready, connection]);

  // TV mode, the setup state, and whether this is a standalone page.
  const isTV = member && path === "/tv";
  const installed =
    install?.value?.ready ?? (!connected && data?.value ? true : undefined);

  // Private pages need setup first. Public pages do not.
  const setupRoute = !publicRoute;
  const setupPage = setupRoute && installed === false;

  const navigate = useNavigate();
  // True while the setup screen is open and waiting for setup to finish.
  const [settingUp, setSettingUp] = useState(false);

  // Once setup is done, send an organiser to the tournament page.
  useEffect(() => {
    if (setupPage) setSettingUp(true);
    if (settingUp && installed && role === "organiser") {
      setSettingUp(false);
      void navigate({ to: "/organiser/tournament", replace: true });
    }
  }, [setupPage, installed, settingUp, role, navigate]);

  // Which screen to show: sign-in, setup, or the normal app.
  const authPage = !guestView && !member;
  const standalone = authPage || setupPage;

  // Show a loading screen until sign-in and setup have been checked.
  if (!ready || (setupRoute && installed === undefined))
    return <Opening error={!!install?.error && connected} />;

  // A person whose details are being, or have been, removed sees only that, and can no longer use the app.
  if (uid && (grant?.value?.erased || grant?.value?.erasing))
    return (
      <div className="authScene">
        <Removed done={!!grant.value.erased} />
      </div>
    );

  // The format of the tournament on show. A board without one is a plain week.
  const format =
    data?.value?.format ??
    defaultFormat(data?.value?.monday ?? upcomingMonday());
  // The page layout. The providers pass the session and live scores down to every page.
  return (
    <session.Provider
      value={{
        uid,
        role,
        profile: grant?.value,
        demo: !hosted && install?.value?.demo,
        installed,
        installError: install?.error,
        failed: grant?.error,
        relisten: () => setNonce((n) => n + 1),
        ready,
      }}
    >
      <publicBoard.Provider
        value={{
          matches: data?.value && (data.value.phase ? data.value.matches : []),
          name: data?.value?.name,
          planRevision: data?.value?.planRevision,
          phase: data?.value?.phase,
          monday: data?.value?.monday,
          format,
          pot: data?.value?.pot,
          series: data?.value?.series,
          tournament: selected?.id,
          tournaments: listed?.list,
          singleBoard: !!scope && scope !== "all",
          loaded: !!listed,
          paused: !!alert,
          cached: !connected || data?.cached || grant?.cached,
          error: data?.error,
        }}
      >
        {updateApp && (
          <UpdatePrompt
            open={showUpdate}
            onOpenChange={setShowUpdate}
            update={updateApp}
          />
        )}
        <div
          className={
            standalone
              ? "authScene"
              : guestView
                ? "guestFrame"
                : isTV
                  ? "cinema"
                  : "appFrame"
          }
        >
          {!isTV && !standalone && (
            <a
              className="skipLink"
              href="#main-content"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById("main-content")?.focus();
              }}
            >
              Skip to content
            </a>
          )}
          {!isTV && !standalone && !guestView && (
            <aside className="navRail" aria-label="App navigation">
              <Link className="brand" to="/">
                <img src={crest} width="60" height="60" alt="" />
                <span>
                  Crinkly<small>Waterfall</small>
                </span>
              </Link>
              <ScrollArea className="navScroll">
                <nav aria-label="Championship">
                  {nav.map(([to, title, Icon]) => (
                    <Link
                      to={to}
                      search={
                        to === "/tv" ||
                        ((to === "/bracket" || to === "/schedule") &&
                          role === "player")
                          ? { t: undefined }
                          : undefined
                      }
                      key={to}
                      activeOptions={{ exact: true, includeSearch: false }}
                    >
                      <Icon size={19} />
                      {title}
                    </Link>
                  ))}
                  <Sheet open={open} onOpenChange={setOpen}>
                    <SheetTrigger asChild>
                      <Button className="mobileMore" variant="plain">
                        <Ellipsis />
                        More
                      </Button>
                    </SheetTrigger>
                    <SheetContent
                      side="bottom"
                      aria-describedby={undefined}
                      className="p-6 pb-10 shadow-none"
                    >
                      <SheetTitle>Crinkly Waterfall</SheetTitle>
                      <ScrollArea className="moreActions">
                        <SheetClose asChild>
                          <Link className="footerAction" to="/tournaments">
                            <ListChecks />
                            Tournaments
                          </Link>
                        </SheetClose>
                        <SheetClose asChild>
                          <Link className="footerAction" to="/leaderboard">
                            <Trophy />
                            Leaderboard
                          </Link>
                        </SheetClose>
                        <SheetClose asChild>
                          <Link
                            className="footerAction"
                            to="/tv"
                            search={{ t: undefined }}
                          >
                            <Monitor />
                            TV view
                          </Link>
                        </SheetClose>
                        <AccountLinks
                          role={role}
                          profile={grant?.value}
                          onFollow={() => setOpen(false)}
                        />
                        <div className="mobileUtility">
                          {updateApp && (
                            <Button
                              variant="outline"
                              onClick={() => {
                                setOpen(false);
                                setShowUpdate(true);
                              }}
                            >
                              Update available
                            </Button>
                          )}
                          <SheetClose asChild>
                            <a href="/privacy">Privacy</a>
                          </SheetClose>
                          <SheetClose asChild>
                            <a href="/terms-of-use">Terms of use</a>
                          </SheetClose>
                        </div>
                      </ScrollArea>
                    </SheetContent>
                  </Sheet>
                </nav>
              </ScrollArea>
              <footer className="railEnd">
                <AccountLinks role={role} profile={grant?.value} />
              </footer>
            </aside>
          )}
          <div className="contentColumn">
            {guestView && (
              <nav className="guestNav" aria-label="Public competition">
                <a href="/" aria-label="Crinkly Waterfall">
                  <img width={40} height={40} src={crest} alt="" />
                </a>
                {!ownerTrial && (
                  <>
                    <Link to="/bracket" search={{ t: undefined }}>
                      Bracket
                    </Link>
                    <Link to="/schedule" search={{ t: undefined }}>
                      Schedule
                    </Link>
                  </>
                )}
                <Link to="/rules">Rules</Link>
                <Link to="/account" className="guestSignIn">
                  Sign in
                </Link>
              </nav>
            )}
            {!isTV && !standalone && !guestView && (
              <header className="topLine">
                <Link className="compactBrand shrink-0" to="/">
                  <img src={crest} alt="" width="43" height="43" />
                  Crinkly
                </Link>
                <span className="crumb">
                  <Trophy size={16} />
                  Pool Championship <ChevronRight size={15} />
                  {role && path === "/" + role
                    ? "Settings"
                    : (nav.find(([to]) => path === to)?.[1] ??
                      Object.values(areas)
                        .flat()
                        .find(([url]) => url === path)?.[1] ??
                      (path === "/alerts"
                        ? "Alerts"
                        : path.startsWith("/matches")
                          ? "Match details"
                          : path === "/privacy"
                            ? "Privacy"
                            : path === "/terms"
                              ? "Terms of use"
                              : "Account"))}
                </span>
                <div className="flex items-center gap-4">
                  {uid && <AlertsBell uid={uid} />}
                  <Tour role={role} />
                  {!live && (
                    <Badge
                      variant="outline"
                      className="demoFlag max-[359px]:hidden!"
                    >
                      {hosted ? "Test event" : "Local test"}
                    </Badge>
                  )}
                </div>
              </header>
            )}
            <ScrollArea
              type="auto"
              className="pageScroll"
              viewportProps={{
                id: "page-viewport",
                tabIndex: 0,
              }}
            >
              <main className="scene" tabIndex={-1} id="main-content">
                {(guestView || standalone) && updateApp && (
                  <Button variant="outline" onClick={() => setShowUpdate(true)}>
                    Update available
                  </Button>
                )}
                {standalone && (
                  <a className="authBrand" href="/">
                    <img src={crest} width="72" height="72" alt="" />
                    Crinkly <span>Waterfall</span>
                  </a>
                )}
                {uid &&
                  role === "player" &&
                  (path === "/player" ||
                    (path === "/player/entry" &&
                      data?.value?.phase !== "Registration")) && (
                    <NotifyBanner key={uid} uid={uid} />
                  )}
                {alert && (
                  <div role="alert" className="warn">
                    {alert}{" "}
                    <Button
                      variant="outline"
                      disabled={checking || !connected}
                      onClick={async () => {
                        if (!check) {
                          reconnect((n) => n + 1);
                          return;
                        }
                        setChecking(true);
                        try {
                          await check();
                          setAlert("");
                          setCheck(undefined);
                          reconnect((n) => n + 1);
                        } catch {
                          setAlert(
                            "The saved change still needs verification. Pause play and review the audit log.",
                          );
                        } finally {
                          setChecking(false);
                        }
                      }}
                    >
                      {checking
                        ? "Checking…"
                        : check
                          ? "Check saved records"
                          : "Reconnect queue"}
                    </Button>
                  </div>
                )}
                {(!connected || data?.cached) && (
                  <p className="warn" role="status">
                    Offline · Last known scores
                    {savedAt ? " from " + clockOf(savedAt) + " SAST" : ""}
                  </p>
                )}
                <Suspense fallback={<p role="status">Loading page…</p>}>
                  <Week.Provider
                    value={weekDates(
                      data?.value?.monday,
                      format,
                      data?.value?.matches,
                    )}
                  >
                    <PublicView.Provider value={guestView}>
                      {setupPage ? (
                        <Account setup />
                      ) : authPage ? (
                        <Access />
                      ) : (
                        <Outlet />
                      )}
                    </PublicView.Provider>
                  </Week.Provider>
                </Suspense>
              </main>
              {!isTV &&
                !standalone &&
                !guestView &&
                mobile &&
                installAction && (
                  <footer className="mobileInstallFoot">{installAction}</footer>
                )}
            </ScrollArea>
            {!isTV && (standalone || guestView) && installAction && (
              <footer className="installFoot">{installAction}</footer>
            )}
            {!isTV && !standalone && !guestView && connected && (
              <CommunityAction key={uid} />
            )}
            {!isTV && !standalone && !guestView && (
              <footer className="pageFoot">
                <span>Crinkly Waterfall · All times SAST</span>
                <a href="/privacy">Privacy</a>
                <a href="/terms-of-use">Terms of use</a>
                {!mobile && installAction}
                {updateApp && (
                  <Button variant="outline" onClick={() => setShowUpdate(true)}>
                    Update available
                  </Button>
                )}
              </footer>
            )}
          </div>
        </div>
      </publicBoard.Provider>
    </session.Provider>
  );
}
