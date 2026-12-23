import { ClubEmpty } from "../../components/ClubEmpty";
// Main tournament screen: sends organiser and staff actions, tracks requests and picks the right panel.
import { useState, useRef, useEffect, useContext } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, Pencil, Plus } from "lucide-react";
import { Button } from "../../components/ui/button";
import { finished, tournamentId } from "../../domain/tournaments";
import { CancelTournament } from "../operations/OpsPayments";
import { CreateTournament } from "./CreateTournament";
import { Card } from "../../components/ui/card";
import { Bout } from "../bracket/Bracket";
import { NoShowWarnings } from "../operations/NoShowWarnings";
import {
  Operations,
  Attendance,
  PlayerSettlement,
} from "../operations/Operations";
import { areas, type Match } from "../../app/model";
import { plainError } from "./tournamentShared";
import { type Role } from "../../app/demo";
import { type Action, type Desk, clubActions } from "../../domain/desk";
import { weekDates } from "../../domain/week";
import { knockoutCheckIns } from "../../domain/week";
import { roundSize } from "../../domain/format";
import { formatOf } from "../operations/OpsShared";
import { call } from "../../app/api";
import { RejectedRequest } from "../../processor/requests";
import { auth, timed, live, useRecord, usesWorker } from "../../app/firebase";
import { z } from "zod";
import { PlayerReceipts } from "./PlayerReceipts";
import { tools } from "./TournamentSettings";
import { Member, Removals } from "./MemberRow";
import { SeriesCard } from "./Series";
import { TournamentDetails } from "./TournamentDetails";
import { SponsorSettings, TournamentEdit } from "./SponsorSettings";
import { DayCheckCard } from "./DayCheckCard";
import { Entry } from "./PlayerEntry";
import { Stage } from "./Stage";
import { TournamentList } from "./TournamentList";
import { publicBoard } from "../../app/sessionContext";
import {
  allow,
  canAsk,
  dismissReminder,
  recentlyDismissed,
} from "../alerts/subscribe";

// Re-exported so other screens can import Settings from this file.
export { Settings } from "./TournamentSettings";

// Keep only the opaque request number across a reload. The decision always
// comes from the signed-in account's server snapshot.
function pendingRequest(key: string, value?: string) {
  try {
    if (value === undefined) return sessionStorage.getItem(key) ?? "";
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // Storage may be disabled. In-tab request tracking still works.
  }
  return value ?? "";
}

// Text shown after a save, with the update number when there is one.
const savedMessage = (revision?: number) =>
  revision ? "Saved · Update #" + revision : "Saved";

// Checks the request record the server writes back for this account.
const requestStatus = z.object({
  id: z.string(),
  pendingAt: z.unknown().optional(),
  action: z
    .object({ kind: z.string(), monday: z.string().optional() })
    .optional(),
  error: z.string().optional(),
  result: z.number().optional(),
});

// Main tournament screen. It shows the right panel for the role and sends actions to the server.
export function Tournament({
  creating,
  editing,
  paused,
  role,
  uid,
  path,
  desk,
  offline: deskOffline,
  practice,
  profileName,
  matches,
}: {
  creating: boolean;
  editing: boolean;
  matches: Match[];
  practice: boolean;
  profileName?: string;
  role: Role;
  uid: string;
  path: string;
  desk?: Desk;
  paused?: boolean;
  offline: boolean;
}) {
  // Local state: is a request running, and the last message to show.
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [failed, setFailed] = useState(false);
  const [reminder, setReminder] = useState("");
  const navigate = useNavigate();
  const manage = role === "organiser" && path === "/organiser/tournament";
  const { tournament, tournaments, format, series } = useContext(publicBoard);

  // Key for remembering this tab's pending request across reloads.
  const trackingKey = "crinkly.pending." + uid;
  const [waiting, setWaiting] = useState(() => pendingRequest(trackingKey));

  // Live copy of this account's latest request from the server.
  const request = useRecord("requests/" + uid, requestStatus, {
    allowMissing: true,
  });

  // Flags built from the request, used to decide what the screen allows.
  const latest = request?.value;
  const offline = deskOffline || !!request?.cached;
  const queued = !!latest?.pendingAt;

  // The incident id this tab saved, so its draft can be cleared.
  const [savedIncident, setSavedIncident] = useState<string>();

  // When the server confirms this tab's request, stop tracking it.
  useEffect(() => {
    if (!request || request.cached || request.error) return;
    // The queue slot belongs to the account. Only the tab that submitted
    // the request may clear its draft or claim a successful submission.
    if (latest && !latest.pendingAt && latest.id === waiting) {
      if (latest.action?.kind === "incident" && latest.result && !latest.error)
        setSavedIncident(latest.id);
      // A later event won't become the featured one. Follow this tab's verified creation.
      if (
        manage &&
        (tournament || creating) &&
        latest.action?.kind === "create" &&
        latest.action.monday &&
        latest.result &&
        !latest.error
      ) {
        const id = tournamentId(latest.action.monday, latest.id);
        if (
          tournament !== id ||
          (creating && pendingRequest(trackingKey) === waiting)
        ) {
          setWaiting("");
          void navigate({
            to: "/organiser/tournament",
            search: { t: id },
            replace: true,
          });
        }
      }
      if (
        editing &&
        latest.action?.kind === "edit" &&
        latest.result &&
        !latest.error
      ) {
        setWaiting("");
        setNotice("Tournament updated");
        void navigate({
          to: "/organiser/tournament",
          search: { t: tournament },
          replace: true,
        });
      }
      pendingRequest(trackingKey, "");
    }
  }, [
    latest,
    request,
    trackingKey,
    waiting,
    manage,
    tournament,
    navigate,
    creating,
    editing,
  ]);

  // Pick the one status line to show under the title.
  const status = request?.error
    ? "Could not load the last request. Reconnect before continuing."
    : queued
      ? latest?.id !== waiting
        ? "A request from another session is pending on this account."
        : usesWorker
          ? "Submitted · Waiting for verification."
          : "Submitted · Waiting for an organiser to connect."
      : waiting && latest?.id === waiting && !request?.cached
        ? (latest.error ??
          (latest.result
            ? savedMessage(latest.result)
            : "Awaiting a decision."))
        : notice;
  const isError =
    !!status &&
    (!!request?.error ||
      status === latest?.error ||
      (failed && status === notice));

  // After an action, bring the result into view and move focus to it.
  const line = useRef<HTMLParagraphElement>(null);
  const acted = useRef(false);
  useEffect(() => {
    if (!status || !acted.current) return;
    line.current?.focus({ preventScroll: true });
    line.current?.scrollIntoView({ block: "nearest" });
  }, [status]);
  // The shared desk state, and the tournament it belongs to.
  const d = desk;

  // The last request sent, so a retry can reuse the same request id.
  const pending = useRef<{ key: string; id: string } | null>(null);

  // Sends one action to the server. It checks the state first, then waits for the server reply.
  async function send(action: Action) {
    if (
      !d ||
      paused ||
      offline ||
      !navigator.onLine ||
      busy ||
      queued ||
      !request ||
      request.error ||
      auth.currentUser?.uid !== uid
    )
      return;

    // Lock the buttons while the request is on its way.
    setBusy(true);
    setWaiting("");
    setNotice("");
    setFailed(false);
    acted.current = true;
    // Ask from the submit gesture. Never wait for permission before sending the entry.
    if (action.kind === "join" && canAsk() && !recentlyDismissed()) {
      void allow(uid)
        .then((message) => {
          if (Notification.permission === "default") dismissReminder();
          setReminder(message);
        })
        .catch(() =>
          setReminder("Could not turn on notifications. Try again in Alerts."),
        );
    }
    try {
      // Reuse the same id for an identical action, so a retry cannot double-submit.
      const club = (clubActions as readonly string[]).includes(action.kind);
      const key = JSON.stringify(
        club ? [action] : [d.revision, action, tournament],
      );
      if (pending.current?.key !== key)
        pending.current = { key, id: crypto.randomUUID() };
      pendingRequest(trackingKey, pending.current.id);
      setWaiting(pending.current.id);
      // Keep the cancelled event and its refund link in view if another event becomes featured.
      if (action.kind === "cancel" && tournament)
        await navigate({ to: path, search: { t: tournament }, replace: true });
      // Club-wide actions belong to no tournament, so they carry no tournament, week or revision.
      const result = await call("act", {
        week: club ? "" : d.monday,
        id: pending.current.id,
        revision: club ? 0 : d.revision,
        ...(club ? {} : { tournament }),
        action,
      });
      pending.current = null;
      setNotice(result.pending ? "" : savedMessage(result.revision));
    } catch (e) {
      if (e instanceof RejectedRequest) pending.current = null;
      setFailed(true);
      setNotice(plainError(e));
    } finally {
      setBusy(false);
    }
  }

  // Work out which panel to show from the path and the role.
  const users = path === "/organiser/users";
  const title = areas[role].find(([to]) => to === path)?.[1];
  const secondary = !!tools[path];

  // Separate pages open their own operations panel instead of the default layout.
  const separate =
    secondary &&
    !["/organiser/draw", "/staff/scoring", "/player/register"].includes(path);

  // True where the form can still be filled in while offline, as a draft.
  const drafting =
    (role === "player" &&
      d?.phase === "Registration" &&
      !d.entry &&
      !separate) ||
    ((path === "/staff/incidents" || path === "/organiser/review") &&
      !!d?.monday &&
      !["Complete", "Abandoned"].includes(d.phase));

  // Page layout: title, status message, then the panel for this role and path.
  return (
    <div className="settings workspace">
      <h1>
        {editing
          ? "Edit tournament"
          : creating
            ? "New tournament"
            : secondary
              ? title
              : users
                ? "Users and roles"
                : role === "staff"
                  ? "Match desk"
                  : role === "player"
                    ? "My entry"
                    : d?.monday
                      ? "Tournament"
                      : "New tournament"}
      </h1>
      <p>
        {editing
          ? tournaments?.find((t) => t.id === tournament)?.name
          : creating
            ? "Choose dates and registration times for a separate tournament."
            : users
              ? "Change access for other accounts. Your own role stays protected."
              : d?.monday
                ? weekDates(d.monday, d.format).range + " · " + d.phase
                : role === "organiser"
                  ? "Set the dates for the next Crinkly Waterfall championship."
                  : "Crinkly Waterfall · Pool Championship"}
      </p>
      {manage && (
        <div className="mb-5 flex flex-wrap gap-3">
          {!editing && !creating && (
            <Button asChild variant="outline">
              <Link to="/tournaments">
                <ArrowLeft /> Tournaments
              </Link>
            </Button>
          )}
          {!editing &&
            !creating &&
            d &&
            ["Registration", "Draw review", "Confirmation"].includes(
              d.phase,
            ) && (
              <Button asChild variant="outline">
                <Link
                  to="/organiser/tournament"
                  search={{ t: tournament, edit: true }}
                >
                  <Pencil /> Edit tournament
                </Link>
              </Button>
            )}
          {d &&
            (editing ||
              creating ||
              (d.phase !== "Setup" && !finished(d.phase))) && (
              <Button
                asChild
                variant={creating || editing ? "outline" : "default"}
              >
                {creating && !tournament ? (
                  <Link to="/tournaments">
                    <ArrowLeft /> Back to tournaments
                  </Link>
                ) : creating || editing ? (
                  <Link to="/organiser/tournament" search={{ t: tournament }}>
                    <ArrowLeft /> Back to tournament
                  </Link>
                ) : (
                  <Link
                    to="/organiser/tournament"
                    search={{ t: tournament, create: true }}
                  >
                    <Plus /> New tournament
                  </Link>
                )}
              </Button>
            )}
        </div>
      )}
      {status && !paused && (
        <p
          ref={line}
          tabIndex={-1}
          role={isError ? "alert" : "status"}
          className={
            "scroll-mt-20 " +
            (isError
              ? "mb-4 rounded-md border border-red-400 bg-red-950/50 p-3 text-red-100"
              : "gold")
          }
        >
          {status}
        </p>
      )}
      {reminder && <p role="status">{reminder}</p>}
      {offline && (
        <p role="alert">
          {drafting ? "Offline · Draft only" : "Offline · Changes are disabled"}
        </p>
      )}
      {role === "player" &&
        ["/player/entry", "/player/fixtures"].includes(path) && (
          <NoShowWarnings key={"player/" + uid} uid={uid} />
        )}
      {role === "player" && path === "/player/receipts" ? (
        <PlayerReceipts key={uid} uid={uid} credit={!!d?.myCredit} />
      ) : role === "player" && !tournament ? (
        <ClubEmpty />
      ) : !request ? (
        <p role="status">Checking your latest request…</p>
      ) : !d ? (
        <Card className="settingPanel">
          <h2>Waiting for the next event</h2>
          <p>
            {role === "staff"
              ? "The match desk opens when the organiser starts the next competition."
              : "Choose your qualifier times here once registration opens. " +
                knockoutCheckIns(format)
                  .map((c) => c.label + " check-in is at " + c.start)
                  .join(". ") +
                "."}
          </p>
          <Link className="textLink" to="/schedule">
            Playing schedule <ChevronRight size={16} />
          </Link>
        </Card>
      ) : creating || editing ? (
        <fieldset
          className="min-w-0"
          disabled={paused || busy || queued || request.error || offline}
        >
          <Card className="settingPanel tournamentEditor">
            {editing ? (
              <TournamentEdit key={tournament} d={d} send={send} />
            ) : (
              <CreateTournament
                send={send}
                d={finished(d.phase) ? d : undefined}
              />
            )}
          </Card>
        </fieldset>
      ) : (
        <fieldset
          disabled={
            paused || busy || queued || request.error || (offline && !drafting)
          }
          className={users ? "min-w-0" : "settingsGrid operationsGrid"}
        >
          {role === "player" &&
            ["/player/entry", "/player/register"].includes(path) && (
              <TournamentDetails format={format} series={series ?? d.series} />
            )}
          {separate ? (
            <>
              {role === "organiser" && path === "/organiser/review" && (
                <NoShowWarnings
                  key={"organiser/" + uid}
                  uid={uid}
                  correct={send}
                />
              )}
              <Operations
                key={path + d.monday}
                offline={offline}
                savedIncident={savedIncident}
                d={d}
                path={path}
                matches={matches}
                send={send}
              />
            </>
          ) : users ? (
            <div className="settingsStack">
              <Removals
                members={d.members ?? []}
                send={send}
                busy={busy || queued}
              />
              <Card className="settingPanel">
                {d.members?.map((item) => (
                  <Member
                    key={item.id + item.role}
                    item={item}
                    own={uid === item.id}
                    send={send}
                  />
                ))}
              </Card>
            </div>
          ) : (
            <>
              {role === "player" && (
                <DayCheckCard
                  d={d}
                  send={send}
                  disabled={offline || busy || queued}
                />
              )}
              <Card
                className={
                  role === "organiser" &&
                  ["Setup", "Complete", "Abandoned", "Cancelled"].includes(
                    d.phase,
                  )
                    ? "settingPanel tournamentEditor"
                    : "settingPanel"
                }
              >
                {path === "/organiser/draw" &&
                ["Playing", "Reconciliation", "Complete", "Abandoned"].includes(
                  d.phase,
                ) ? (
                  <>
                    <h2>Published qualifiers</h2>
                    {d.fixtures.slice(0, roundSize(formatOf(d), 0)).map((m) => (
                      <Bout key={m.id} m={m} />
                    ))}
                  </>
                ) : role === "player" ? (
                  <Entry
                    key={[d.monday, d.phase, d.seat, d.accepted].join("/")}
                    d={d}
                    offline={offline}
                    send={send}
                    profileName={profileName}
                    abandoned={matches.some(
                      (m) => m.id === "Final" && m.outcome === "Vacancy",
                    )}
                  />
                ) : (
                  <Stage
                    uid={uid}
                    key={d.phase}
                    practice={practice}
                    d={d}
                    send={send}
                    admin={role === "organiser"}
                  />
                )}
                {manage && <CancelTournament d={d} send={send} />}
              </Card>
              {!["Setup", "Cancelled"].includes(d.phase) && (
                <Card className="settingPanel">
                  <h2>Field overview</h2>
                  {role === "organiser" && (
                    <>
                      <Link to="/organiser/payments" className="textLink">
                        Cash and refunds <ChevronRight size={16} />
                      </Link>
                      <Link to="/organiser/review" className="textLink">
                        Review decisions <ChevronRight size={16} />
                      </Link>
                      {!!d.reservesList?.length && (
                        <p>Reserves · {d.reservesList.join(" · ")}</p>
                      )}
                    </>
                  )}
                  {role === "staff" && (
                    <Link to="/staff/attendance" className="textLink">
                      Advance cash and arrivals <ChevronRight size={16} />
                    </Link>
                  )}
                  <p>
                    {d.players} {d.players === 1 ? "entry" : "entries"} ·{" "}
                    {d.confirmed} confirmed · {d.waiting}{" "}
                    {d.waiting === 1 ? "reserve" : "reserves"}
                  </p>
                  {role !== "player" && <p>Cash kept by the bar · R{d.pot}</p>}
                  <Link to="/bracket" className="textLink">
                    View bracket <ChevronRight size={16} />
                  </Link>
                  {d.activity?.length ? (
                    <>
                      <h2>Recent activity</h2>
                      {d.activity.slice(0, 6).map((line) => (
                        <small key={line}>{line}</small>
                      ))}
                    </>
                  ) : null}
                </Card>
              )}
              {role === "player" && (
                <PlayerSettlement key={d.monday} d={d} send={send} />
              )}
            </>
          )}
          {role === "organiser" &&
            path === "/organiser/tournament" &&
            d.phase === "Playing" &&
            d.current >= roundSize(formatOf(d), 0) && (
              <Attendance d={d} send={send} />
            )}
          {role === "organiser" &&
            path === "/organiser/tournament" &&
            d.series && <SeriesCard id={d.series} send={send} />}
          {role === "organiser" &&
            path === "/organiser/tournament" &&
            ["Registration", "Draw review", "Confirmation"].includes(
              d.phase,
            ) && <SponsorSettings key={d.revision} d={d} send={send} />}
          {role === "organiser" && path === "/organiser/tournament" && (
            <TournamentList
              tournaments={tournaments ?? []}
              selected={tournament}
            />
          )}
        </fieldset>
      )}
      {!users && !live && (
        <p className="testNote">
          {timed
            ? "Test event · Entry deadlines use server time."
            : "Test event · Stages advance manually."}{" "}
          Cash entries are for rehearsal only.
        </p>
      )}
    </div>
  );
}
