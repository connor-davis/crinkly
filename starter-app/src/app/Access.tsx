// The access page: decides what a visitor sees (sign-in, role settings or tools, or a refusal) and loads the role data.
import { lazy, useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { signInWithEmailAndPassword } from "firebase/auth";
import {
  ChevronRight,
  FlaskConical,
  ShieldCheck,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Disclosure } from "../components/Disclosure";
import { Account } from "../features/account/Account";
import { snapshot } from "../domain/desk";
import { onSnapshot, collection } from "./data";
import { auth, db, hosted, timed, useRecord } from "./firebase";
import { areas, board } from "./model";
import { roles, demoBoard, type Role } from "./demo";
import { eventPath } from "./paths";
import { membersPath } from "./paths";
import { session, publicBoard } from "./sessionContext";
import { WithMatches } from "./MatchWidgets";
import { Tournaments } from "../features/tournament/PlayerTournaments";
import { TournamentPicker } from "../features/tournament/TournamentPicker";

// Keep the settings heading and links visible without downloading the full
// tournament editor, scoring and payment screens.
import { Settings } from "../features/tournament/TournamentSettings";

const Tournament = lazy(() =>
  import("../features/tournament/Tournament").then((m) => ({
    default: m.Tournament,
  })),
);
const Workspace = hosted
  ? () => null
  : lazy(() =>
      import("../features/operations/Workspaces").then((m) => ({
        default: m.Workspace,
      })),
    );

// What the role view document is read with.
const view = snapshot;

// Display names for each role, used on the test account buttons.
const titles = { player: "Player", staff: "Staff", organiser: "Organiser" };

// One-line description for each role, shown under its test account button.
const roleText = {
  player: "Register and see your fixtures",
  staff: "Check arrivals and record frames",
  organiser: "Manage the draw and review results",
};

// The access page. It shows the sign-in screen, the role settings or tools, or a message explaining why access is refused.
export function Access() {
  const {
    cached,
    matches,
    phase,
    planRevision,
    monday,
    paused,
    tournament,
    loaded,
    format,
    series,
  } = useContext(publicBoard);

  const { uid, role, failed, ready, profile, demo, relisten } =
    useContext(session);
  const actual = useLocation({ select: (s) => s.pathname });
  const create = useLocation({ select: (s) => s.search.create === true });
  const creating = actual === "/organiser/tournament" && create;
  const edit = useLocation({
    select: (s) => s.search.edit === true && s.search.t === tournament,
  });
  const editing =
    actual === "/organiser/tournament" && !creating && edit && !!tournament;
  const exercise = actual.startsWith("/practice/");
  const path = exercise ? actual.slice("/practice".length) : actual;

  // The path of the selected tournament's data in the database. There is none until one is created.
  const base = tournament ? eventPath(tournament) : undefined;

  // The tournament list is public. It needs no private entry for the featured event.
  const publicList = role === "player" && path === "/player/tournaments";
  const info = useRecord(
    role && base && !publicList
      ? base + (role === "player" ? "/entries/" + uid : "/views/" + role)
      : undefined,
    view,
    { allowMissing: true },
  );

  // Re-read the role once when its view is refused, so a demoted user sees why.
  const relistened = useRef("");
  useEffect(() => {
    if (!info?.error || relistened.current === info.path) return;
    relistened.current = info.path;
    relisten?.();
  }, [info, relisten]);

  const [directory, setDirectory] = useState<{
    uid: string;
    items: {
      id: string;
      email: string;
      role: Role;
      name?: string;
      picture?: string;
      requested?: boolean;
      erasing?: boolean;
      erased?: boolean;
    }[];
  }>();

  // Only member management renders the directory. A draw or a tournament
  // change must not download club profiles, even for an organiser.
  const showDirectory = role === "organiser" && path === "/organiser/users";
  useEffect(() => {
    if (!uid || !showDirectory) {
      setDirectory(undefined);
      return;
    }
    return onSnapshot(
      collection(db, membersPath),
      (snap) => {
        setDirectory({
          uid,
          items: snap.docs.map((m) => ({
            id: m.id,
            role: m.get("role"),
            name: m.get("name") || "",
            picture: m.get("picture") || "",
            email: m.get("email") ?? m.id,
            requested: m.get("erasureRequested") === true,
            erasing: m.get("erasing") === true,
            erased: m.get("erased") === true,
          })),
        });
      },
      () => setDirectory(undefined),
    );
  }, [showDirectory, uid]);

  // Build the desk: use the saved one, or a blank setup view for a new user.
  let desk = info?.value?.desk;
  if (role === "player" && desk && monday && desk.monday !== monday)
    desk = undefined;
  if (
    !desk &&
    (info || (loaded && !tournament)) &&
    // A new player has no private entry yet. Keep the unsent form mounted
    // when the listener switches to its cached empty snapshot.
    (!info?.cached ||
      (role === "player" && phase === "Registration" && !!monday)) &&
    !info?.error &&
    role &&
    role !== "staff"
  ) {
    desk = {
      phase:
        role === "player" && phase === "Registration"
          ? "Registration"
          : "Setup",
      monday: monday ?? "",
      revision: planRevision ?? 0,
      players: 0,
      waiting: 0,
      confirmed: 0,
      pot: 0,
      format,
      ...(series ? { series } : {}),
      current: 0,
      attendance: {},
      paid: [],
      fixtures: [],
    };
  }

  // Organisers also get the member list, once it has loaded.
  if (showDirectory && desk && directory && directory.uid === uid)
    desk = { ...desk, members: directory.items };

  // Sign-in state for the test-account buttons.
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  // Signs in as a test account for the role (local demo only), then opens its first page.
  async function enter(r: Role) {
    if (hosted || !demo) return;
    setBusy(true);
    setError(false);
    try {
      await signInWithEmailAndPassword(
        auth,
        r + "@example.test",
        "demo-pool-2027",
      );
      if (path === "/account" || path === "/setup")
        await navigate({ to: areas[r][0][0] });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  // Show a note until sign-in has been checked.
  if (!ready) return <p role="status">Checking sign-in…</p>;

  // Signed in with no role, or on the account page: show the account page.
  if (uid && (path === "/account" || (!role && failed)))
    return <Account profile={profile} />;

  // Signed-out visitors see sign-in, with test accounts in local demos.
  if (!uid)
    return (
      <Account>
        {!hosted && demo ? (
          <div className="access">
            <Disclosure
              title={
                <span className="inline-flex items-center gap-2">
                  <FlaskConical size={16} />
                  Test accounts
                </span>
              }
            >
              {roles.map((r, i) => {
                const Icon = [UserRound, UsersRound, ShieldCheck][i];
                return (
                  <Button
                    key={r}
                    variant="outline"
                    disabled={busy}
                    className="roleChoice"
                    aria-label={titles[r]}
                    onClick={() => enter(r)}
                  >
                    <Icon />
                    <span>
                      {titles[r]}
                      <small>{roleText[r]}</small>
                    </span>
                    <ChevronRight />
                  </Button>
                );
              })}
            </Disclosure>
            {error && (
              <p role="alert">
                Sign-in failed. Check the local emulators and demo accounts.
              </p>
            )}
          </div>
        ) : undefined}
      </Account>
    );

  // True when a signed-in user is on a tournament page, not their settings home.
  const connected = !!role && !exercise && path !== "/" + role;

  // True when the user's role is allowed to open this page.
  const allowed = role && areas[role].some(([to]) => to === path);

  return (
    <>
      {role && !connected && (
        <div className="accountTop">
          <h1>{role && path === "/" + role ? "Settings" : "Practice tools"}</h1>
        </div>
      )}
      {role && !allowed ? (
        <p role="alert">This page requires a different role.</p>
      ) : failed ? (
        <p role="alert">Access unavailable</p>
      ) : publicList ? (
        // The tournament list comes from the public boards, so it needs no private record first.
        <Tournaments />
      ) : info?.error ? (
        <p role="alert">Access unavailable</p>
      ) : role && (info || (loaded && !tournament)) ? (
        <>
          {demo && exercise && path !== "/" + role && (
            <nav className="areaNav" aria-label="Settings">
              {areas[role]
                .slice(role === "organiser" ? 3 : 2)
                .filter(
                  ([to]) =>
                    !["/player/receipts", "/player/tournaments"].includes(to),
                )
                .map(([to, label]) => (
                  <Link
                    to="/practice/$role/$tool"
                    params={{ role, tool: to.split("/")[2] }}
                    key={to}
                    activeOptions={{ exact: true, includeSearch: false }}
                  >
                    {label}
                  </Link>
                ))}
            </nav>
          )}
          {!allowed ? (
            <p role="alert">This page requires a different role.</p>
          ) : path === "/" + role ? (
            <Settings role={role} desk={desk} practice={!!demo} />
          ) : connected ? (
            <>
              {!creating &&
                !editing &&
                !["/organiser/users", "/player/receipts"].includes(path) && (
                  <TournamentPicker />
                )}
              <Tournament
                key={
                  uid +
                  path +
                  tournament +
                  (role === "player" ? (planRevision ?? "") : "")
                }
                creating={creating}
                editing={editing}
                uid={uid}
                path={path}
                role={role}
                practice={!timed}
                profileName={profile?.name}
                matches={matches ?? []}
                desk={desk}
                paused={paused}
                offline={!!info?.cached || !!cached}
              />
            </>
          ) : hosted || !demo ? (
            <p>
              Practice tools are available only in the local test environment.
            </p>
          ) : (
            <WithMatches>
              {() => (
                <Workspace
                  key={uid + path}
                  uid={uid}
                  path={path}
                  matches={board.parse(demoBoard).matches}
                />
              )}
            </WithMatches>
          )}
        </>
      ) : (
        <p role="status">Checking access…</p>
      )}
    </>
  );
}
