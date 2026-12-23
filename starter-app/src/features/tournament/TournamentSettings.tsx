// Settings screen with role-based links to tournament areas, account and rules.
import { Link } from "@tanstack/react-router";
import { useContext } from "react";
import { publicBoard } from "../../app/sessionContext";
import { ChevronRight, CircleUserRound, Trophy, LayoutGrid } from "lucide-react";
import { Card } from "../../components/ui/card";
import { Disclosure } from "../../components/Disclosure";
import { Community } from "./Community";
import { OverviewDayCheck } from "./DayCheckCard";
import { timed } from "../../app/firebase";
import { type Role } from "../../app/demo";
import { areas } from "../../app/model";
import { type Desk } from "../../domain/desk";
import { weekDates } from "../../domain/week";

// Short description shown under each tool link, keyed by the link's route.
export const tools: Record<string, string> = {
  "/player/tournaments": "Dates, fee and entry times for every tournament.",
  "/player/register": "Choose available nights and a preferred time.",
  "/player/fixtures": "Your confirmed fixtures, scores and fee status.",
  "/player/swaps": "Request an exchange or respond to an offer.",
  "/staff/attendance": "Record advance cash, arrivals and knockout check-in.",
  "/player/receipts": "View your entry fees, refunds, credits and prizes.",
  "/staff/scoring": "Opens the match desk to record frames and time decisions.",
  "/staff/incidents": "Report an issue for the organiser.",
  "/organiser/draw": "Review the field, reserves and confirmations.",
  "/organiser/payments": "Reconcile cash, advances and refunds.",
  "/organiser/review": "Decide swaps and resolve incidents.",
  "/organiser/ratings": "Verify the private history of approved frames.",
  "/organiser/audit": "Trace committed actions by operator and time.",
};

// One-line summary of what each role does, shown on the first card.
const descriptions = {
  organiser: "Create an event, approve the draw and record results.",
  staff: "Check arrivals, record cash and score frames.",
  player: "Your entry, your place and what to do next.",
};

// Settings page: shows the links a signed-in user can open, based on their role.
export function Settings({
  role,
  desk,
  practice,
}: {
  role: Role;
  desk?: Desk;
  practice: boolean;
}) {
  // How many of the role's links go in the first card. The rest go in the operations card.
  const primary = role === "organiser" ? 3 : 2;
  const { name } = useContext(publicBoard);

  return (
    <div className="settings workspace">
      <p className="ws-brief">
        {role[0].toUpperCase() + role.slice(1)} · Crinkly Waterfall
      </p>
      {role === "player" && <OverviewDayCheck />}
      <div className="settingsGrid">
        <Card className="settingPanel settingsSection">
          <h2 className="wrap-anywhere">
            <Trophy aria-hidden />
            {name ?? "Championship"}
          </h2>
          <p>
            {desk?.monday
              ? weekDates(desk.monday, desk.format).range + " · " + desk.phase
              : "No tournament scheduled"}
          </p>
          {role !== "player" && (
            <Link className="settingRow" to="/tournaments">
              <span>
                Tournaments<small>Browse dates, entries and prize pots.</small>
              </span>
              <ChevronRight size={17} />
            </Link>
          )}
          {areas[role].slice(1, primary).map(([to, title], i) => (
            <Link className="settingRow" key={to} to={to}>
              <span>
                {i === 1
                  ? "Users and roles"
                  : role === "player"
                    ? "My entry"
                    : role === "organiser"
                      ? "Manage tournament"
                      : title}
                <small>
                  {i === 1
                    ? "Manage player, staff and organiser access."
                    : descriptions[role]}
                </small>
              </span>
              <ChevronRight size={17} />
            </Link>
          ))}
          <Link to="/rules" className="settingRow">
            <span>
              Playing rules<small>Entry deadlines, format and scoring.</small>
            </span>
            <ChevronRight size={17} />
          </Link>
        </Card>
        <Card className="settingPanel settingsSection">
          <h2>
            <CircleUserRound aria-hidden />
            Account
          </h2>
          <p>Profile and security</p>
          <Link to="/alerts" className="settingRow">
            <span>
              Alerts<small>Messages, and notifications on this device.</small>
            </span>
            <ChevronRight size={17} />
          </Link>
          <Link to="/account" className="settingRow">
            <span>
              My account
              <small>Display name, picture and Google account.</small>
            </span>
            <ChevronRight size={17} />
          </Link>
          <a href="/privacy" className="settingRow">
            <span>
              Privacy notice<small>How your details are used and shared.</small>
            </span>
            <ChevronRight size={17} />
          </a>
          <a href="/terms-of-use" className="settingRow">
            <span>
              Terms of use
              <small>Account and competition responsibilities.</small>
            </span>
            <ChevronRight size={17} />
          </a>
        </Card>
        <Card className="settingPanel settingsSection">
          <h2>
            <LayoutGrid aria-hidden />
            {role === "organiser"
              ? "Tournament operations"
              : role === "player"
                ? "My competition"
                : "At the table"}
          </h2>
          <p>{desk?.phase ?? "Waiting for an event"}</p>
          {areas[role].slice(primary).map(([to, title]) => (
            <Link key={to} to={to} className="settingRow">
              <span>
                {title}
                <small>{tools[to]}</small>
              </span>
              <ChevronRight size={17} />
            </Link>
          ))}
        </Card>
        {role === "organiser" && <Community />}
        {!timed && practice && (
          <Disclosure title="Practice tools">
            <Card className="settingPanel settingsSection">
              <p>Local exercises use a separate set of example results.</p>
              {areas[role]
                .slice(primary)
                .filter(
                  ([to]) =>
                    !["/player/receipts", "/player/tournaments"].includes(to),
                )
                .map(([to, title]) => (
                  <Link
                    className="settingRow"
                    key={to}
                    to="/practice/$role/$tool"
                    params={{ role, tool: to.split("/")[2] }}
                  >
                    {title}
                    <ChevronRight size={17} />
                  </Link>
                ))}
            </Card>
          </Disclosure>
        )}
      </div>
    </div>
  );
}
