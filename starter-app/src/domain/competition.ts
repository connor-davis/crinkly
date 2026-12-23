// The competition rules: the saved state, every action (join, draw, check-in, play) and the checks behind each one.
import {
  type Action,
  type Desk,
  eventPrizes,
  abnormalReasons,
  canRecordAdvance,
  reservedName,
  canCorrectArrival,
} from "./desk";
import { z } from "zod";
import { termsVersion } from "./terms";
import { people, type Role } from "../app/demo";
import type { Match } from "../app/model";
import {
  calendar,
  arrivalWindow,
  lagDuration,
  canResumeLag,
  dailyStop,
  regulation,
  eligibility,
  confirmationDeadline,
  autoSettleGrace,
} from "./calendar";
import {
  checkFormat,
  dayName,
  defaultFormat,
  feedersOf,
  fieldSize,
  ids,
  nextOf,
  race,
  roundSize,
  knockoutTimes,
  smallestField,
  type Format,
} from "./format";
import { prizePool } from "./sponsors";
import { seriesId } from "./series";
import { allocate, type Entry } from "./draw";
import { blocker, finished, tournamentId } from "./tournaments";

import { DecisionError, requireState } from "./validation";
export { DecisionError, requireState } from "./validation";

// Desk operations: money, swaps and incidents.
import {
  operate,
  closeChangedExchanges,
  offerReserve,
  operationsView,
  recordCash,
  redeemCredit,
  openAbandonmentSettlement,
  forfeitNoShows,
  firstMatch,
  unsettledPayments,
  followingPriority,
  verifyLedger,
  type Records,
  whenOf,
} from "./operations";
import { rateable, rebuild, results } from "./standings";
import { reopen, retime } from "./changes";
import {
  answerDay,
  answerWindow,
  arrivalReserves,
  askedPlayers,
  askedReserves,
  scheduledQualifiers,
  standbyCandidates,
  fixtureDate,
  checkDay,
  checkReserve,
  settleUnconfirmed,
  playDates,
  type DayRecords,
} from "./dayCheck";

// Which side of a match: 'a' is the first player, 'b' is the second.
type Side = "a" | "b";

// The full saved state of one competition week. It adds the entries, draw and frames to the desk data.
export type State = Desk &
  Records & {
    formatVersion?: 2;
    bannerVersion?: number;
    planRevision?: number;
    // The tournament id, its name, and whether other tournaments may share its dates.
    id: string;
    name: string;
    // How many places, what it costs and how it is played.
    format: Format;
    // What the bar has kept: the venue cut and the fees of players who gave no notice.
    bar: number;
    allowOverlap: boolean;
    // The finished tournament this one took its priority places and credits from.
    carriedFrom?: string;
    entries: (Entry & { name: string; sample: boolean; terms?: string })[];
    prior?: string[];
    reserves?: string[];
    deadlines?: number[];
    lapsed?: string[];
    seats: string[];
    acknowledgements: string[];
    frames: {
      match: string;
      winner: Side;
      margin: number | null;
      reason: string | null;
    }[];
    rulingAbsences?: { match: string; side: Side }[];
  } & DayRecords;

// An empty competition state. It is used when a new week starts.
export function blank(): State {
  return {
    formatVersion: 2,
    id: "",
    name: "",
    // A placeholder. The create action replaces it with the real format.
    format: defaultFormat("2027-02-08"),
    bar: 0,
    allowOverlap: false,
    revision: 0,
    monday: "",
    phase: "Setup",
    players: 0,
    waiting: 0,
    confirmed: 0,
    pot: 0,
    fixtures: [],
    current: 0,
    paid: [],
    attendance: {},
    activity: [],
    entries: [],
    seats: [],
    acknowledgements: [],
    frames: [],
  };
}

// The side that won a match: the one that advanced, or else the one with more frames.
export const winner = (m: Match) => m.advance ?? (m.x > m.y ? "a" : "b");

// True when every place in the draw is confirmed, apart from places already known to be empty.
export const allConfirmed = (s: State) =>
  s.confirmed ===
  s.seats.length -
    s.fixtures
      .slice(0, roundSize(s.format, 0))
      .reduce(
        (n, m) => n + (m.slot === undefined ? 0 : (m.empty?.length ?? 0)),
        0,
      );

// True when a match is decided: it has an advancing side, or one side has enough frames.
export function ready(m: Match, f: Format) {
  return Boolean(m.advance) || Math.max(m.x, m.y) === race(f, m.id);
}

// Moves an approved match's winner into the next round. The final ends the competition.
function advance(s: State, m: Match) {
  const next = nextOf(s.format, m.id);
  const first = roundSize(s.format, 0);
  const index = s.fixtures.indexOf(m);

  // A finished match no longer has a clock or a lag.
  delete s.clock;
  delete s.lagStarted;
  m.status = "Approved";

  // A paid first-round player who did not turn up gave no notice, so the fee goes to the bar.
  if (index < first && (m.outcome === "Walkover" || m.outcome === "Vacancy"))
    forfeitNoShows(s, m);

  // With no next round this was the final, so the competition moves on to reconciliation.
  if (!next) {
    s.phase = "Reconciliation";
    return;
  }

  // Find the next-round match that this winner goes into.
  const target = s.fixtures.find((x) => x.id === next.id)!;
  const side = next.side;

  // A vacancy leaves an empty place in the next round, not a player.
  if (m.outcome === "Vacancy") {
    target[side] = "Vacant";
    target.seats[side === "a" ? 0 : 1] = -1;
    (target.empty ??= []).push(side);
  } else {
    target[side] = m[winner(m)];
    target.seats[side === "a" ? 0 : 1] = m.seats[winner(m) === "a" ? 0 : 1];
  }

  // Once both earlier matches are approved, a gap needs a decision or a bye review.
  if (target.empty?.length) {
    const feeders = feedersOf(s.format, target.id);
    if (
      feeders.every(
        (id) => s.fixtures.find((f) => f.id === id)?.status === "Approved",
      )
    )
      target.hold =
        target.id === "Final" || target.empty.length === 2
          ? "Decision required"
          : "Bye review";
  }

  // Move on to the next match. Exchanges that no longer fit are closed.
  s.current++;
  if (index < first) closeChangedExchanges(s);

  // Each new play date needs a fresh roll call, including the first knockout date.
  if (
    s.current === first ||
    fixtureDate(s, index) !== fixtureDate(s, s.current)
  )
    s.attendance = {};
}

// Credits left behind by finished tournaments. A credit is spare only if no tournament holds it now
// and no payment has ever used it, so it can never be spent twice.
function spareCredits(
  monday: string,
  archives: State[],
  others: State[],
  carry?: State,
) {
  type Credit = NonNullable<State["credits"]>[number];
  const id = (credit: Credit) =>
    [credit.week, credit.player, credit.seat].join("|");
  const taken = new Set([
    ...[...archives, ...others].flatMap((t) =>
      (t.payments ?? []).flatMap((p) => (p.credit ? [id(p.credit)] : [])),
    ),
    ...others
      .filter((t) => !finished(t.phase))
      .flatMap((t) => (t.credits ?? []).map(id)),
  ]);
  const holders = new Set((carry?.credits ?? []).map((c) => c.player));
  return [...archives]
    .sort((x, y) => x.monday.localeCompare(y.monday))
    .flatMap((t) => t.credits ?? [])
    .filter((credit) => {
      if (
        credit.week >= monday ||
        taken.has(id(credit)) ||
        holders.has(credit.player)
      )
        return false;
      holders.add(credit.player);
      return true;
    });
}

// True when two stored matches hold the same values. Key order does not matter, because the database may reorder keys.
const sameMatch = (a: Match, b: Match) =>
  JSON.stringify(a, Object.keys(a).sort()) ===
  JSON.stringify(b, Object.keys(b).sort());

// Applies one action to the competition and returns the new state.
// It throws a DecisionError when a rule stops the action.
export function apply(
  state: State,
  uid: string,
  role: Role,
  a: Action,
  at?: number,
  key = "local-" + (state.revision + 1),
  archives: State[] = [],
  submittedAt = at,
  others: State[] = [],
  trusted = false,
) {
  // Work on a copy, so a refused action leaves the original untouched.
  let s = structuredClone(state);

  // Older saves (before format 2) get a legacy best-of-five flag on their early matches.
  if (!s.formatVersion) {
    for (const m of s.fixtures.slice(0, roundSize(s.format, 0))) {
      if (m.status === "Approved" && Math.max(m.x, m.y) === 3)
        m.legacyBestOf = 5;
    }
    s.formatVersion = 2;
  }

  const admin = role === "organiser";

  // A player asks to be removed, or takes the request back. Nothing in the tournament changes.
  if (a.kind === "forgetRequest" || a.kind === "forgetCancel") {
    requireState(
      role === "player",
      "Only a player can ask for their own details to be removed.",
    );
    return s;
  }

  // An organiser confirms a removal. They can never confirm their own.
  if (a.kind === "forget") {
    requireState(
      admin && uid !== a.target,
      "Another organiser must confirm this removal.",
    );
    return s;
  }

  // Correcting a warning only needs the organiser role. The state itself does not change here.
  if (a.kind === "correctWarning") {
    requireState(admin, "Only organisers can correct a warning.");
    return s;
  }

  // Changing a role: only another organiser can do it. A player who is entered in
  // any tournament that has not finished must finish first.
  if (a.kind === "role") {
    requireState(
      admin && uid !== a.target,
      "Only another organiser may change a role.",
    );
    requireState(
      !others.some(
        (t) =>
          !finished(t.phase) && t.entries.some((e) => e.player === a.target),
      ),
      "A registered player must finish the tournament first.",
    );
    return s;
  }

  if (a.kind === "settleSeries") {
    requireState(admin, "Only organisers can settle a series.");
    return s;
  }

  // Creating a tournament. The new one starts in registration.
  if (a.kind === "create") {
    requireState(admin, "Only organisers can create a tournament.");

    // The format is optional. Without one the tournament runs today's week. A bad one is refused with the reason.
    let format: Format;
    try {
      format = a.format
        ? checkFormat(a.format, a.monday)
        : defaultFormat(a.monday);
    } catch (e) {
      throw new DecisionError(
        e instanceof z.ZodError
          ? "The format is not valid: " +
              e.issues.map((i) => i.path.join(".") + " " + i.message).join("; ")
          : (e as Error).message,
      );
    }
    requireState(
      !(a.series && a.newSeries),
      "Choose an existing series or create one.",
    );
    const c = calendar(a.monday, format);

    // The new week must start before its registration window opens.
    requireState(
      at === undefined || at <= c.priorityOpen,
      "Choose dates with a full registration window. Priority registration must not have started.",
    );

    // Refuse dates that clash with a tournament that has not finished,
    // unless both organisers agreed to share.
    const clash = blocker(
      { monday: a.monday, allowOverlap: a.allowOverlap, format },
      others.filter((t) => !finished(t.phase)),
    );
    requireState(!clash, "Those dates clash with " + clash?.name + ".");

    // Priority places and entry credits come from the most recently finished tournament.
    const last = [...archives].sort((x, y) =>
      y.monday.localeCompare(x.monday),
    )[0];
    requireState(
      !last ||
        (!unsettledPayments(last) && !last.incidents?.some((i) => !i.decision)),
      "Settle the last tournament first.",
    );
    // Only one tournament takes them. If a tournament that is still running already
    // took them, this one starts without, so an entry credit can never be used twice.
    const carry =
      last && !others.some((t) => t.carriedFrom === last.id) ? last : undefined;

    // Tournaments may overlap, so an older one can finish with credits that no later one took.
    const spare = spareCredits(a.monday, archives, others, carry);
    const credits = [...(carry?.credits ?? []), ...spare];
    return {
      ...blank(),
      id: tournamentId(a.monday, key),
      name: a.name,
      ...(a.series || a.newSeries ? { series: a.series ?? seriesId(key) } : {}),
      format,
      allowOverlap: a.allowOverlap,
      monday: a.monday,
      phase: "Registration" as const,
      prior: [
        ...new Set([
          ...(carry ? followingPriority(carry) : []),
          ...spare.map((credit) => credit.player),
        ]),
      ],
      ...(carry ? { carriedFrom: carry.id } : {}),
      ...(credits.length ? { credits } : {}),
    };
  }

  // Every other action needs a week that already exists.
  requireState(s.monday);
  if (a.kind === "edit") {
    requireState(
      admin &&
        ["Registration", "Draw review", "Confirmation"].includes(s.phase),
      "Only organisers can edit a tournament before play.",
    );
    if (a.plan) {
      requireState(
        s.phase === "Registration" &&
          !s.entries.length &&
          !s.players &&
          !a.sponsors,
        "The first entry locks the dates, places, fees and prize split.",
      );
      const { monday, allowOverlap = s.allowOverlap } = a.plan;
      let format: Format;
      try {
        format = checkFormat(a.plan.format, monday);
      } catch (e) {
        throw new DecisionError((e as Error).message);
      }
      requireState(
        format.carryIn === s.format.carryIn,
        "Prize fund allocations cannot be changed.",
      );
      requireState(
        !s.series || format.fee === s.format.fee,
        "Keep the series entry fee.",
      );
      const old = calendar(s.monday, s.format);
      const next = calendar(monday, format);
      requireState(
        at === undefined ||
          at <= next.priorityOpen ||
          (at <= next.close &&
            old.priorityOpen === next.priorityOpen &&
            old.priorityClose === next.priorityClose &&
            old.publicOpen === next.publicOpen &&
            old.close === next.close),
        "Choose future registration dates or keep the current open window.",
      );
      const clash = blocker(
        { monday, format, allowOverlap },
        others.filter((t) => t.id !== s.id && !finished(t.phase)),
      );
      requireState(!clash, "Those dates clash with " + clash?.name + ".");
      if (s.monday !== monday)
        s.auditWeeks = [
          ...new Set([...(s.auditWeeks ?? []), s.monday, monday]),
        ];
      s.monday = monday;
      s.format = format;
      s.allowOverlap = allowOverlap;
      s.planRevision = s.revision + 1;
    } else if (a.sponsors) {
      s.format = checkFormat({ ...s.format, sponsors: a.sponsors }, s.monday);
    }
    s.name = a.name;
    return s;
  }
  if (a.kind === "sponsors") {
    requireState(
      admin &&
        ["Registration", "Draw review", "Confirmation"].includes(s.phase),
      "Sponsors can only change before play starts.",
    );
    s.format = checkFormat({ ...s.format, sponsors: a.sponsors }, s.monday);
    return s;
  }
  const c = calendar(s.monday, s.format);

  // Only loopback rehearsals omit the server transaction time.
  const prior = new Set(s.prior ?? []);

  // Automated operations are reserved for the assigned processor, using its server receipt time.
  if (a.kind === "dayCheck" || a.kind === "autoSettle") {
    requireState(
      trusted && at !== undefined,
      "Only the trusted processor runs deadlines.",
    );
    if (a.kind === "dayCheck") checkDay(s, a.date, at);
    else if (a.kind === "autoSettle") {
      if (
        s.cutoffs?.includes(a.fixture) ||
        s.fixtures.find((m) => m.id === a.fixture)?.status === "Approved"
      )
        return s;
      const pos = s.current;
      const m = s.fixtures[pos];
      requireState(
        s.phase === "Playing" &&
          m?.id === a.fixture &&
          at > arrivalWindow(c, pos, m).cutoff + autoSettleGrace,
        "Wait for this match's arrival cutoff.",
      );
      requireState(
        !s.clock &&
          !m.x &&
          !m.y &&
          (!m.hold ||
            ["Vacant", "Bye review", "Decision required"].includes(m.hold)) &&
          !s.incidents?.some((i) => !i.decision),
        "Resolve the match in progress before settling absences.",
      );
      // An earlier absence mark may already have made a provisional walkover.
      // A venue reserve makes that match playable again before any approval.
      if (m.outcome === "Walkover" && m.status === "Provisional") {
        m.status = "Scheduled";
        delete m.outcome;
        delete m.advance;
      }
      arrivalReserves(s, pos);
      const present = (["a", "b"] as const).filter(
        (side) => !m.empty?.includes(side) && s.attendance[m[side]] === true,
      );
      if (present.length < 2) {
        const side = present[0];
        // Presence alone never records money. Staff can take the reserve's fee after seating.
        if (side && s.format.fee > 0 && !s.paid.includes(m[side])) return s;
        for (const absent of ["a", "b"] as const)
          if (!m.empty?.includes(absent) && !present.includes(absent)) {
            s.attendance[m[absent]] = false;
            if (m.id === "Final")
              (s.rulingAbsences ??= []).push({ match: m.id, side: absent });
          }
        if (side) {
          m.advance = side;
          m.outcome =
            m.empty?.length && pos >= roundSize(s.format, 0) && m.id !== "Final"
              ? "Bye"
              : "Walkover";
        } else {
          delete m.advance;
          m.outcome = "Vacancy";
          if (m.id === "Final") openAbandonmentSettlement(s);
        }
        delete m.hold;
        advance(s, m);
      }
      (s.cutoffs ??= []).push(a.fixture);
    }
    return s;
  }

  // Putting a night right: a new start for the matches, or the last result taken back.
  if (a.kind === "retime" || a.kind === "reopen") {
    requireState(admin, "Only organisers can change a time or a result.");
    if (a.kind === "reopen") {
      reopen(s, at);
      return s;
    }
    retime(s, a.startsAt, !!a.all, at);

    // The new dates must not be play dates of a tournament that keeps its dates to itself.
    const dates = s.fixtures.flatMap((m, i) =>
      i >= s.current && m.startsAt !== undefined ? [fixtureDate(s, i)!] : [],
    );
    const taken = others.find(
      (t) =>
        t.id !== s.id &&
        !finished(t.phase) &&
        !(s.allowOverlap && t.allowOverlap) &&
        playDates(t).some((date) => dates.includes(date)),
    );
    requireState(
      !taken,
      taken?.name + " plays on one of those dates. Choose another day.",
    );
    return s;
  }

  // Day-before answers are always for the acting player; reserve arrivals belong to the desk.
  if (answerDay(s, uid, role, a, at)) return s;
  if (a.kind === "reserveHere") {
    checkReserve(s, a.uid, a.date, role, at);
    return s;
  }

  // With a real server time, check the registration and publishing windows.
  if (at !== undefined) {
    // Players can only join inside their registration window.
    if (a.kind === "join") {
      try {
        eligibility(c, at, prior.has(uid));
      } catch {
        throw new DecisionError(
          "Registration is closed for this account. Check the entry times.",
        );
      }
    }

    // The draw can only be made after registration closes, and before the swap deadline.
    if (a.kind === "draw")
      requireState(
        at > c.close && at < c.swapDeadline,
        at <= c.close
          ? "Wait until registration closes at 20:00 on the published closing date."
          : "The publication deadline has passed. Keep the draw on hold.",
      );

    // The draw can be released from Friday noon until the swap deadline on Sunday.
    if (a.kind === "release")
      requireState(
        at >= c.release && at < c.swapDeadline,
        "Release the draw from noon after registration closes until 18:00 the day before play.",
      );

    // The final lock happens at Sunday 20:00.
    if (a.kind === "lock" || a.kind === "autoLock") {
      requireState(at >= c.lock, "Final lock is at 20:00 the day before play.");

      // A late lock must not cost the first players their match.
      const m = s.fixtures[s.current];
      requireState(
        !m || at <= arrivalWindow(c, s.current, m).cutoff,
        "The arrival time for " +
          m?.id +
          " has passed. Move the match to a new time before locking the draw.",
      );
    }
  }

  // Desk actions (payments, swaps, incidents) are handled in operations.ts first.
  if (operate(s, a, uid, role, at, key)) {
    // The real time, also in a rehearsal, so the players of a cancelled event are told.
    if (a.kind === "cancel" && submittedAt !== undefined)
      s.cancelledAt = submittedAt;
    return s;
  }

  // Joining the list, or filling it with sample players for a rehearsal.
  if (a.kind === "join" || a.kind === "fill") {
    requireState(s.phase === "Registration");

    // Adds one entrant after checking the name, the slots and for duplicates.
    function add(
      player: string,
      name: string,
      available: number[],
      sample: boolean,
    ) {
      requireState(!reservedName(name), "Choose another public name.");
      requireState(new Set(available).size === available.length);
      requireState(
        available.length > 0 ||
          (s.format.balanced === true &&
            s.format.places === 4 &&
            c.slots.length === 0),
        "Choose every time you can play.",
      );
      requireState(
        available.every((i) => i < c.slots.length),
        "Choose times from the list.",
      );
      requireState(
        !s.entries.some(
          (e) =>
            e.player === player || e.name.toLowerCase() === name.toLowerCase(),
        ),
        "Duplicate entry or display name.",
      );
      requireState(
        a.kind !== "join" ||
          a.preferred === undefined ||
          available.includes(a.preferred),
        "Your preferred time must be available.",
      );
      s.entries.push({
        ...(a.kind === "join" && a.preferred !== undefined
          ? { preferred: a.preferred }
          : {}),
        id: a.kind === "join" && !key.startsWith("local-") ? key : player,
        player,
        name,
        available,
        receivedAt:
          at ??
          (prior.has(player) ? c.priorityOpen : c.publicOpen) +
            s.entries.length,
        knockouts: true,
        sample,
        // The Terms version the player agreed to when they entered.
        ...(a.kind === "join" ? { terms: a.terms } : {}),
      });
      s.players++;
    }
    // A player joins for themselves, up to 64 entries in total.
    if (a.kind === "join") {
      requireState(
        a.terms === termsVersion,
        "Agree to the current Terms and Rules to enter.",
      );
      requireState(role === "player" && s.players < 64);
      add(uid, a.name, a.slots, false);
    } else {
      // Sample fill: only an organiser, and only a few more than the places. For rehearsals.
      const limit = s.format.places + 4;
      requireState(admin && people.length > 0 && s.players < limit);
      for (const [i, n] of [
        ...people,
        "Rosa B.",
        "Max P.",
        "Finn V.",
        "Tina R.",
        "Jude K.",
      ].entries()) {
        if (s.players >= limit) break;
        if (!s.entries.some((e) => e.name.toLowerCase() === n.toLowerCase()))
          add(
            "sample-" + i,
            n,
            c.slots.map((_, slot) => slot),
            true,
          );
      }
    }
  } else if (a.kind === "draw" || a.kind === "release") {
    // Draw makes the pairings for review. Release publishes them after the review.
    requireState(
      admin &&
        (a.kind === "draw"
          ? s.phase === "Registration" && !s.fixtures.length
          : s.phase === "Draw review"),
    );

    // Past completed events give the ratings and the earlier meetings to avoid.
    const { ratings, meetings } = rebuild(
      archives.filter((event) => event.monday < s.monday && rateable(event)),
    );

    // Make the draw from the entries. A release repeats the size that was reviewed.
    const entries = s.entries.map(({ name, sample, terms, ...e }) => e);
    const least = smallestField(s.format);
    let places = fieldSize(s.format, s.fixtures);
    const draw = () => allocate(c, entries, prior, ratings, meetings, places);
    let allocation = draw();

    // The organiser may ask for a smaller field. Take the most players who all fit, and add byes for the rest.
    if (a.kind === "draw" && a.smaller)
      while (!allocation.complete && places > least) {
        places--;
        allocation = draw();
      }

    // A draw needs every bye and every real match filled.
    requireState(
      allocation.complete,
      a.kind === "draw" && a.smaller
        ? "This bracket needs at least " +
            least +
            " players whose times fit together. Cancel this tournament and plan a smaller one."
        : "A complete draw requires " + places + " compatible entries.",
    );

    // The players in draw order: the byes first, then each real match in the order it is played.
    const byes = allocation.byes.length;
    const seated = [
      ...allocation.byes,
      ...allocation.matches.flatMap((m) => [m.a, m.b]),
    ];
    const seats = seated.map((e) => e.player);

    // Entries that qualified for priority registration.
    const priorityEntries = s.entries.filter(
      (e) => eligibility(c, e.receivedAt, prior.has(e.player)) === "priority",
    );

    // Numbers that show how fair the draw is. They are saved, then checked again on release.
    const checks = {
      seats: new Set(seats).size,
      priority: priorityEntries.length,
      admittedPriority: priorityEntries.filter((e) => seats.includes(e.player))
        .length,
      preferred: seated.filter((e) => e.preferred !== undefined).length,
      matched: allocation.matches.reduce(
        (n, m) =>
          n +
          Number(m.a.preferred === m.slot) +
          Number(m.b.preferred === m.slot),
        0,
      ),
      originalCost: allocation.originalCost,
      currentCost: allocation.currentCost,
    };

    // The draw must seat every place, keep each player in an allowed slot,
    // and not be worse after balancing.
    requireState(
      checks.seats === places &&
        checks.currentCost <= checks.originalCost &&
        allocation.matches.every(
          (m) =>
            m.a.available.includes(m.slot) && m.b.available.includes(m.slot),
        ),
      "Review the draw constraints.",
    );

    // On release, the checks must match what the organiser reviewed.
    if (a.kind === "release" && s.drawChecks)
      requireState(
        (Object.keys(checks) as (keyof typeof checks)[]).every(
          (k) => s.drawChecks![k] === checks[k],
        ),
        "The draw checks changed. Keep the draw private for review.",
      );

    // On release, the seats and reserves must match the draw that was reviewed.
    if (a.kind === "release")
      requireState(
        seats.every((id, i) => s.seats[i] === id) &&
          s.seats.length === places &&
          s.reserves?.length === allocation.waiting.length &&
          allocation.waiting.every((e, i) => e.player === s.reserves![i]),
        "The draw changed. Review the allocation before publishing.",
      );

    // Save the new seats and the reserve list.
    s.seats = seats;
    s.reserves = allocation.waiting.map((e) => e.player);
    s.waiting = s.reserves.length;

    // Shows a seat's player name.
    const label = (i: number) =>
      s.entries.find((e) => e.player === s.seats[i])!.name;

    // Build the match board. First-round matches use player names, later ones use "winner" labels.
    // A bye is a match already won by the player who has it.
    const all = ids(s.format);
    const first = roundSize(s.format, 0);
    const later = knockoutTimes(s.format);
    const draft: Match[] = all.map((id, i) => {
      if (i < first) {
        if (i < byes)
          return {
            id,
            day: dayName(s.format.rounds[0].date),
            time: "Bye",
            a: label(i),
            b: "Bye",
            x: 0,
            y: 0,
            seats: [i, -1],
            empty: ["b"],
            outcome: "Bye",
            advance: "a",
            status: "Approved",
          };
        const j = i - byes;
        const slot = allocation.matches[j].slot;
        return {
          id,
          day: dayName(c.slots[slot].date),
          time: c.slots[slot].time,
          a: label(byes + 2 * j),
          b: label(byes + 2 * j + 1),
          x: 0,
          y: 0,
          seats: [byes + 2 * j, byes + 2 * j + 1],
          slot,
          status: "Scheduled",
        };
      }

      // A later match takes the winner of each earlier match. A bye has already won.
      const sides = feedersOf(s.format, id).map((feeder) => {
        const at = all.indexOf(feeder);
        return at < byes
          ? { name: label(at), seat: at }
          : { name: feeder + " winner", seat: -1 };
      });
      const when = later[i - first];
      return {
        id,
        day: dayName(when.date),
        time: when.time,
        a: sides[0].name,
        b: sides[1].name,
        x: 0,
        y: 0,
        seats: [sides[0].seat, sides[1].seat],
        status: "Scheduled",
      };
    });

    // A draw stops at review. Nothing is published yet.
    if (a.kind === "draw") {
      s.drawChecks = checks;
      s.phase = "Draw review";
      s.fixtures = draft;
      // The byes are already won, so play starts at the first real match.
      s.current = byes;
      return s;
    }

    // On release, the stored board must match the reviewed draw exactly.
    requireState(
      s.current === byes &&
        draft.length === s.fixtures.length &&
        draft.every((m, i) => sameMatch(m, s.fixtures[i])),
      "The stored pairings differ from the reviewed draw.",
    );

    // Release moves the event into confirmation. Each player gets a deadline to confirm.
    delete s.drawChecks;
    s.phase = "Confirmation";
    s.deadlines = s.seats.map(() => confirmationDeadline(c, at ?? c.release));

    // Reoffer: a player who missed their deadline is replaced by the next reserve.
  } else if (a.kind === "reoffer") {
    requireState(
      admin &&
        s.phase === "Confirmation" &&
        at !== undefined &&
        at < c.swapDeadline &&
        s.deadlines &&
        s.reserves,
      "Expired offers require organiser review.",
    );
    // Find the offers past their deadline that were not confirmed or declined.
    const expired = s.seats
      .map((player, i) => ({ player, i }))
      .filter(
        ({ player, i }) =>
          !s.acknowledgements.includes(player) &&
          !s.declines?.includes(player) &&
          s.deadlines![i] < at,
      );
    requireState(expired.length > 0, "There are no expired offers.");
    // Replace each expired offer with the next reserve who fits.
    let replaced = 0;
    for (const { player, i } of expired) {
      if (!offerReserve(s, i, at)) continue;
      s.lapsed = [...(s.lapsed ?? []), player];
      replaced++;
    }
    requireState(
      replaced > 0,
      "No compatible reserves remain. Keep the draw on hold for review.",
    );
    s.waiting = s.reserves.length;

    // Confirm: a player accepts their place. Sample players are confirmed in one go by an organiser.
  } else if (a.kind === "confirm" || a.kind === "confirmSamples") {
    requireState(s.phase === "Confirmation");
    if (a.kind === "confirm") {
      requireState(
        role === "player" &&
          s.seats.includes(uid) &&
          !s.declines?.includes(uid) &&
          !s.acknowledgements.includes(uid),
      );
      requireState(
        at === undefined ||
          (s.deadlines && at <= s.deadlines[s.seats.indexOf(uid)]),
        "This offer expired. Contact the organiser.",
      );
      s.acknowledgements.push(uid);
    } else {
      requireState(admin);
      for (const e of s.entries)
        if (
          e.sample &&
          !s.declines?.includes(e.player) &&
          s.seats.includes(e.player) &&
          !s.acknowledgements.includes(e.player)
        )
          s.acknowledgements.push(e.player);
    }
    s.confirmed = s.acknowledgements.length;

    // Lock: open swap offers expire and play begins. The processor locks a draw by itself only when every
    // place is confirmed. An organiser may lock without the players who never confirmed, who lose their place.
  } else if (a.kind === "lock" || a.kind === "autoLock") {
    requireState(a.kind === "lock" ? admin : trusted && at !== undefined);
    requireState(s.phase === "Confirmation", "This draw is already locked.");
    if (a.kind === "lock" && at !== undefined) settleUnconfirmed(s, at);
    else requireState(allConfirmed(s), "Some players have not confirmed yet.");

    // No incident may still be open at lock time.
    requireState(
      !s.incidents?.some((i) => !i.decision),
      "Resolve outstanding incidents before lock.",
    );
    for (const r of s.proposals ?? [])
      if (r.state === "For approval" || r.state === "Offered")
        r.state = "Expired";
    s.phase = "Playing";

    // Finish: closes the event. It is abandoned if the final ended as a vacancy.
  } else if (a.kind === "finish") {
    requireState(
      admin &&
        s.phase === "Reconciliation" &&
        !unsettledPayments(s) &&
        !s.incidents?.some((i) => !i.decision) &&
        s.fixtures.every((m) => m.status === "Approved"),
    );
    s.phase =
      s.fixtures.at(-1)?.outcome === "Vacancy" ? "Abandoned" : "Complete";

    // Everything else happens during play: check-ins, matches, frames, clocks and decisions.
  } else {
    requireState((admin || role === "staff") && s.phase === "Playing");

    // The match being acted on. Attendance can name any match, other actions use the current one.
    const pos = a.kind === "attendance" ? a.fixture : s.current;
    const m = s.fixtures[pos];

    // Every round can have a roll call, including a later date or the final.
    const first = roundSize(s.format, 0);
    const qualifier = pos < first;
    const rollCall = !!m;

    // These three actions need a written reason.
    if (a.kind === "finalReview" || a.kind === "vacancy" || a.kind === "bye")
      requireState(
        a.reason.trim().length >= 3 && a.reason.trim().length <= 240,
        "Record a review reason.",
      );

    // Final review: an organiser decides the final. Any finalist who cannot play must be named.
    if (a.kind === "finalReview") {
      requireState(
        admin &&
          m.id === "Final" &&
          m.status === "Scheduled" &&
          (!m.hold || m.hold === "Decision required") &&
          !m.x &&
          !m.y &&
          !s.clock &&
          !s.incidents?.some((i) => !i.decision),
        "Resolve outstanding issues before deciding the final.",
      );
      requireState(
        m.empty?.length === 2 ||
          at === undefined ||
          at >= regulation(c, pos, at, m).kickoff,
        "Review any finalist absence at the scheduled final time.",
      );

      // Work out which finalists are absent: every real finalist who is not the winner.
      const absent = (["a", "b"] as const).filter(
        (side) => !m.empty?.includes(side) && side !== a.winner,
      );
      requireState(
        (a.absent?.length ?? 0) === absent.length &&
          absent.every((side) => a.absent?.includes(side)),
        "Confirm the absence of every known finalist who cannot play.",
      );

      // Save each confirmed absence, so the standings check can use it later.
      for (const side of absent)
        (s.rulingAbsences ??= []).push({ match: m.id, side });

      // With a winner, the sole finalist must be present and paid, and wins by walkover.
      if (a.winner) {
        requireState(
          !m.empty?.includes(a.winner) &&
            s.attendance[m[a.winner]] === true &&
            (s.format.fee === 0 || s.paid.includes(m[a.winner])),
          "The sole finalist must be present and paid.",
        );
        m.advance = a.winner;
        m.outcome = "Walkover";
      } else {
        // With no winner, the final is a vacancy and the payments are settled.
        m.outcome = "Vacancy";
        openAbandonmentSettlement(s);
      }
      delete m.hold;
      advance(s, m);

      // A vacancy or a bye: one place is given away without a match being played.
    } else if (a.kind === "vacancy" || a.kind === "bye") {
      requireState(
        admin &&
          m.id !== "Final" &&
          m.status === "Scheduled" &&
          !m.x &&
          !m.y &&
          !s.incidents?.some((i) => !i.decision),
        "This fixture must remain on hold for a separate decision.",
      );
      // A vacancy needs proof that neither place has a present player, or a confirmed absence.
      if (a.kind === "vacancy") {
        const remaining =
          m.empty?.length === 1 ? (m.empty[0] === "a" ? "b" : "a") : undefined;
        requireState(
          (m.hold === "Vacant" &&
            !m.empty &&
            s.attendance[m.a] === false &&
            s.attendance[m.b] === false) ||
            (m.hold === "Decision required" && m.empty?.length === 2) ||
            (remaining &&
              (m.hold === "Decision required" || m.hold === "Bye review") &&
              (s.attendance[m[remaining]] === false ||
                (a.absent &&
                  pos >= first &&
                  (at === undefined ||
                    at >= regulation(c, pos, at, m).kickoff)))),
          "Verify that neither place has a present player before confirming the vacancy.",
        );
        if (remaining && a.absent)
          (s.rulingAbsences ??= []).push({ match: m.id, side: remaining });
        m.outcome = "Vacancy";
      } else {
        // A bye: the one remaining player must be present and paid before it is approved.
        requireState(m.hold === "Bye review" && m.empty?.length === 1);
        const side = m.empty[0] === "a" ? "b" : "a";
        requireState(
          s.attendance[m[side]] === true &&
            (s.format.fee === 0 || s.paid.includes(m[side])),
          "Check in the remaining player before approving the bye.",
        );
        m.advance = side;
        m.outcome = qualifier ? "Walkover" : "Bye";
      }
      delete m.hold;
      advance(s, m);

      // Recheck: an organiser puts a player back in, once their arrival is verified.
    } else if (a.kind === "recheck") {
      requireState(
        admin && canCorrectArrival(s, a.side),
        "Only a paid entrant with a verified arrival may be reinstated.",
      );
      s.attendance[m[a.side]] = true;
      delete m.hold;

      // Work out the match's new state, based on whether the other side is absent.
      if (m.empty?.length) {
        m.hold = "Bye review";
      } else if (s.attendance[m[a.side === "a" ? "b" : "a"]] === false) {
        m.advance = a.side;
        m.outcome = "Walkover";
        m.status = "Provisional";
      } else {
        delete m.advance;
        delete m.outcome;
        m.status = "Scheduled";
      }
      if (qualifier) closeChangedExchanges(s);

      // Check-in: records arrival, cash and attendance for one player.
    } else if (
      a.kind === "check" ||
      a.kind === "attendance" ||
      a.kind === "cash"
    ) {
      requireState(
        rollCall &&
          (qualifier
            ? s.current < first && pos >= s.current
            : s.current >= first && pos >= s.current),
      );
      const name = m[a.side];
      const reserveDue =
        a.kind === "cash" &&
        s.attendance[name] === true &&
        !s.paid.includes(name) &&
        s.callups?.some(
          (r) => r.venue && r.uid === s.seats[m.seats[a.side === "a" ? 0 : 1]],
        );

      // Before the first break an organiser can take back a wrong check-in. Staff can do so for a
      // called-up reserve who left without paying, so that match is never stuck.
      const leaving =
        a.kind !== "cash" &&
        !a.present &&
        s.attendance[name] === true &&
        !(s.clock && pos === s.current) &&
        !m.x &&
        !m.y &&
        (admin || (s.format.fee > 0 && !s.paid.includes(name)));
      requireState(
        m.status === "Scheduled" &&
          (!m.hold ||
            m.hold === "Bye review" ||
            (m.hold === "Decision required" && m.empty?.length === 1)) &&
          !m.empty?.includes(a.side) &&
          (s.attendance[name] === undefined || reserveDue || leaving),
        "Attendance has already been recorded.",
      );

      // Cash is taken at check-in. The arrival must fall inside the window for this match.
      const takingCash =
        a.kind === "cash" || (a.kind === "attendance" && a.cashReceived);
      const { open, cutoff } = arrivalWindow(c, pos, m);
      if (at !== undefined) {
        const arriving = a.kind === "cash" || a.present;
        requireState(
          arriving
            ? (at >= open && at <= cutoff + autoSettleGrace) || reserveDue
            : at > cutoff,
          "Check the arrival deadline before recording attendance.",
        );
      }

      // Only a present player can pay cash. A player who has paid already cannot pay twice.
      // The receipt reference is made from the match and side.
      if (takingCash) {
        requireState(
          a.kind === "cash" || a.present,
          "Only a present player can pay at check-in.",
        );
        recordCash(
          s,
          m.seats[a.side === "b" ? 1 : 0],
          "CASH-" + s.monday + "-" + pos + "-" + a.side.toUpperCase(),
        );
      }

      // For check-in or attendance, record the player as present or absent.
      if (a.kind !== "cash") {
        // A present qualifier with an entry credit uses it instead of paying cash.
        if (a.present && !s.paid.includes(name))
          redeemCredit(s, m.seats[a.side === "b" ? 1 : 0]);
        requireState(
          !a.present || s.format.fee === 0 || s.paid.includes(name),
          "Record the R" + s.format.fee + " cash fee before play.",
        );
        s.attendance[name] = a.present;
        if (m.empty?.length && !a.present) m.hold = "Decision required";

        // Once both players are recorded: one present is a walkover, and both absent is a vacancy hold.
        const first = s.attendance[m.a],
          second = s.attendance[m.b];
        if (first !== undefined && second !== undefined) {
          if (first !== second) {
            m.advance = first ? "a" : "b";
            m.outcome = "Walkover";
            m.status = "Provisional";
          } else if (!first) m.hold = "Vacant";
        }
      }
      if (qualifier) closeChangedExchanges(s);

      // Correction: undo the last frame, but only while the match is not approved.
    } else if (a.kind === "correction") {
      requireState(
        admin &&
          m.status === "Provisional" &&
          !m.hold &&
          !m.advance &&
          s.frames.at(-1)?.match === m.id,
        "Only the last unapproved frame can be corrected.",
      );
      const last = s.frames.pop()!;
      m[last.winner === "a" ? "x" : "y"]--;
      if (s.clock) delete s.clock.lastShot;
      if (!m.x && !m.y && !s.clock) m.status = "Scheduled";

      // Approve: a decided match is approved and its winner moves on.
    } else if (a.kind === "approve") {
      // Staff can approve a normal result. An organiser must review absences and vacancies.
      requireState(
        admin ||
          (role === "staff" && m.outcome !== "Walkover" && !m.empty?.length),
        "An organiser must review an absence or vacant place.",
      );
      requireState(
        m.status === "Provisional" &&
          ready(m, s.format) &&
          !m.hold &&
          !s.incidents?.some((i) => !i.decision),
        "Resolve any outstanding issues before approval.",
      );
      advance(s, m);

      // Play actions: the clock, breaks, lags, resumes and frames.
    } else {
      // Both players must be checked in and paid before play starts.
      requireState(
        !ready(m, s.format) &&
          s.attendance[m.a] &&
          s.attendance[m.b] &&
          (s.format.fee === 0 ||
            (s.paid.includes(m.a) && s.paid.includes(m.b))),
        "Both players must check in and pay.",
      );

      // The time the action was sent, and the match's scheduled timing.
      const start = submittedAt ?? 0;
      const timing = regulation(c, pos, start, m);
      if (at !== undefined)
        requireState(
          at >= timing.kickoff,
          "The scheduled match has not started.",
        );

      // A break starts the clock for this match.
      if (a.kind === "break") {
        requireState(
          !m.hold && !s.clock,
          "The clock is already running or play is on hold.",
        );
        requireState(
          at === undefined || at < timing.deadline,
          "The remaining slot is too short. Report an interruption for review.",
        );
        s.clock = {
          start,
          end:
            at === undefined ? start + timing.minutes * 60000 : timing.deadline,
        };
        m.status = "Provisional";
        closeChangedExchanges(s);
        return s;
      }

      // Frames and timeouts can only happen once the clock has started.
      if (a.kind === "frame" || a.kind === "timeout") {
        requireState(
          s.clock && start >= s.clock.start,
          "Start the clock at the first break.",
        );
      }
      const end = s.clock?.end ?? 0;

      // A timeout: a tied match goes into lag, or is suspended if it is very late.
      // A match with a leader is decided on time.
      if (a.kind === "timeout") {
        requireState(
          !m.hold && (at === undefined || at >= end),
          "Check the match deadline.",
        );
        if (m.x === m.y) {
          if (at !== undefined && at > end + lagDuration) m.hold = "Suspended";
          else {
            m.hold = "Lag in progress";
            s.lagStarted = at === undefined ? start : end;
          }
        } else {
          m.advance = m.x > m.y ? "a" : "b";
          m.outcome = "Time";
        }
        // Lag: a tied match is settled by the chosen winner, or suspended if the timing is wrong.
      } else if (a.kind === "lag") {
        requireState(
          m.hold === "Lag in progress" && s.lagStarted !== undefined,
        );
        if (
          a.winner === "unresolved" ||
          (at !== undefined &&
            (at < s.lagStarted ||
              at > s.lagStarted + lagDuration ||
              (at + 7200000) % 86400000 > dailyStop(c, m)))
        )
          m.hold = "Suspended";
        else {
          m.advance = a.winner;
          m.outcome = "Lag";
          delete m.hold;
        }
        delete s.lagStarted;
        // Resume: an organiser restarts a suspended match, if there is time before the daily stop.
      } else if (a.kind === "resume") {
        requireState(
          admin &&
            m.hold === "Suspended" &&
            (at === undefined || canResumeLag(c, at, m)),
        );
        m.hold = "Lag in progress";
        s.lagStarted = start;

        // Frame: one frame result. It needs a margin or a reason, and must still be in time.
      } else if (a.kind === "frame") {
        requireState(
          !m.hold &&
            !s.clock?.lastShot &&
            (at === undefined ||
              at <= end ||
              (a.lastShot && at <= end + 300000)),
          "The match is on hold or out of time.",
        );
        requireState(
          (a.margin === null) === (a.reason !== null) &&
            (!a.reason || abnormalReasons.includes(a.reason)),
          "Record either a margin or an abnormal reason.",
        );
        // A shot that was in progress at time can still count. It is recorded as the last shot.
        if (a.lastShot) {
          requireState(
            at !== undefined && at > end && s.clock,
            "Only the shot in progress at time can count.",
          );
          s.clock.lastShot = true;
        }

        // Add the frame to the list, and add one to that side's score.
        s.frames.push({
          match: m.id,
          winner: a.side,
          margin: a.margin,
          reason: a.reason,
        });
        m[a.side === "a" ? "x" : "y"]++;

        // Any other action is refused.
      } else requireState(false);

      // Every play action leaves the match provisional, until it is approved.
      m.status = "Provisional";
    }
  }
  return s;
}

// Checks the whole state for consistency. Money, seats, confirmations and results must all agree.
// It throws if anything is off, so a broken state is never shown.
export function verify(s: State) {
  // The prizes must add up exactly to the pot, or to nothing when the final is vacant.
  const prize = eventPrizes(
    s.pot,
    s.format.split,
    s.fixtures.at(-1),
    s.format.sponsors,
    s.format.fee,
    s.format.carryIn,
  );
  const total =
    prize.champion +
    prize.runnerUp +
    prize.semi * 2 +
    prize.quarter * 4 +
    prize.carry;
  requireState(
    new Set(s.paid).size === s.paid.length &&
      (total === prizePool(s.pot, s.format.sponsors, s.format.carryIn) ||
        (total === 0 && s.fixtures.at(-1)?.outcome === "Vacancy")),
  );

  // Seats and confirmations must line up with each other.
  requireState(
    s.seats.length === new Set(s.seats).size &&
      s.confirmed === new Set(s.acknowledgements).size,
  );

  // Confirmed players must have seats, and reserves must not.
  requireState(
    s.acknowledgements.every((id) => s.seats.includes(id)) &&
      (s.reserves ?? []).every((id) => !s.seats.includes(id)),
  );

  // A player who declined cannot also be a reserve or confirmed.
  requireState(
    (s.declines ?? []).every(
      (id) =>
        !s.reserves?.includes(id) &&
        !s.acknowledgements.includes(id) &&
        (!s.seats.includes(id) ||
          ["Confirmation", "Cancelled"].includes(s.phase) ||
          // Their place was freed at the lock, or it is a bye nobody could take over.
          !!s.freed?.some((f) => f.uid === id) ||
          s.fixtures[firstMatch(s, s.seats.indexOf(id))]?.slot === undefined),
    ),
  );

  // Every confirmation deadline must be a whole number, and not after the swap deadline.
  if (s.deadlines)
    requireState(
      s.deadlines.length === s.seats.length &&
        s.deadlines.every(
          (t) =>
            Number.isSafeInteger(t) &&
            t <= calendar(s.monday, s.format).swapDeadline,
        ),
    );

  // Check the ledger and the bracket results too.
  verifyLedger(s);
  results(s);

  // A full draw must seat every place, and each player in a real match must be in a slot they offered.
  if (s.seats.length) {
    const c = calendar(s.monday, s.format);
    requireState(
      s.seats.length === fieldSize(s.format, s.fixtures) &&
        s.seats.every((id, i) => {
          const slot = s.fixtures[firstMatch(s, i)]?.slot;
          const venue = s.callups?.find(
            (c) => c.uid === id && c.seat === i && c.venue,
          );
          return s.entries.some(
            (e) =>
              e.player === id &&
              (slot === undefined ||
                e.available.includes(slot) ||
                (venue &&
                  e.available.some(
                    (n) =>
                      [c.slots[slot].date, venue.date].includes(
                        c.slots[n].date,
                      ) ||
                      // Their time was moved, so its first date no longer says when they were free.
                      s.fixtures.some(
                        (m) => m.slot === n && m.startsAt !== undefined,
                      ),
                  ))),
          );
        }),
    );
  }
}

// Builds the view one user is allowed to see. Each role gets a different subset of the data.
export function project(s: State, role: Role, uid: string): Desk {
  const {
    entries,
    seats,
    acknowledgements,
    activity,
    prior,
    deadlines,
    lapsed,
  } = s;
  // Explicit projection prevents new private records falling through to less privileged views.
  const d: Desk = {
    revision: s.revision,
    phase: s.phase,
    monday: s.monday,
    players: s.players,
    waiting: s.waiting,
    confirmed: s.confirmed,
    pot: role === "player" ? 0 : s.pot,
    ...(role === "organiser" ? { bar: s.bar } : {}),
    ...(role === "organiser" && s.fundFees ? { fundFees: s.fundFees } : {}),
    format: s.format,
    ...(s.series ? { series: s.series } : {}),
    current: s.current,
    attendance: s.attendance,
    paid: s.paid,
    fixtures: s.fixtures,
    ...(role !== "player" && s.clock ? { clock: s.clock } : {}),
    ...(role !== "player" && s.lagStarted !== undefined
      ? { lagStarted: s.lagStarted }
      : {}),
    ...operationsView(s, role, uid),
  };
  // The desk sees only reserve names and dates needed for venue check-in.
  if (
    role !== "player" &&
    s.phase === "Playing" &&
    s.current < roundSize(s.format, 0)
  )
    d.venueReserves = playDates(s).flatMap((date) =>
      askedReserves(s, date).map((id) => ({
        uid: id,
        name: entries.find((e) => e.player === id)!.name,
        date,
        here: s.reserveHere?.[date]?.includes(id) ?? false,
      })),
    );
  if (role === "player")
    d.dayChecks = playDates(s).flatMap((date) => {
      const reserve =
        !!s.reserves?.includes(uid) &&
        standbyCandidates(s, scheduledQualifiers(s, date)).includes(uid);
      return reserve || askedPlayers(s, date).includes(uid)
        ? [
            {
              date,
              ...answerWindow(s, date),
              reserve,
              ...(s.answers?.[date]?.[uid]
                ? { answer: s.answers[date][uid] }
                : {}),
            },
          ]
        : [];
    });
  // Organisers see the draw checks, and the offers during confirmation.
  if (role === "organiser") {
    d.allowOverlap = s.allowOverlap;
    if (s.auditWeeks) d.auditWeeks = s.auditWeeks;
    if (s.phase === "Draw review" && s.drawChecks) d.drawChecks = s.drawChecks;
    if (s.phase === "Confirmation" && deadlines)
      return {
        ...d,
        activity,
        offers: seats.map((player, i) => ({
          name: entries.find((e) => e.player === player)!.name,
          qualifier: s.fixtures[firstMatch(s, i)].id,
          confirmed: acknowledgements.includes(player),
          deadline: deadlines[i],
          declined: s.declines?.includes(player) ?? false,
        })),
      };
    return { ...d, activity };
  }
  if (role === "staff") {
    // Knockout check-in is a new roll call. Qualifier staff must not receive
    // a returning player's knockout attendance, even if they covered that qualifier.
    const first = roundSize(s.format, 0);
    const friday = s.current >= first;
    const arrivals = new Set(
      s.phase === "Playing"
        ? s.fixtures.flatMap((m, i) =>
            (friday ? i >= first : i < first) ? [m.a, m.b] : [],
          )
        : [],
    );
    // Outside play, staff see no clock and no score sheet.
    if (s.phase !== "Playing") {
      delete d.clock;
      delete d.lagStarted;
      d.scoreSheet = [];
    }
    return {
      ...d,
      ...(["Confirmation", "Playing"].includes(s.phase) && !friday
        ? {
            // Only eligible names. No receipt references.
            advanceOptions: s.seats.flatMap((id, seat) => {
              const entry = entries.find((e) => e.player === id);
              return entry &&
                acknowledgements.includes(id) &&
                !s.paid.includes(entry.name) &&
                !s.credits?.some((c) => c.player === id) &&
                canRecordAdvance(s, seat)
                ? [{ seat, name: entry.name }]
                : [];
            }),
          }
        : {}),
      ...(s.incidents?.some((i) => !i.decision)
        ? { approvalBlocked: true }
        : {}),
      paid: s.paid.filter((name) => arrivals.has(name)),
      attendance: Object.fromEntries(
        Object.entries(s.attendance).filter(([name]) => arrivals.has(name)),
      ),
      fixtures: ["Playing", "Reconciliation", "Complete", "Abandoned"].includes(
        s.phase,
      )
        ? d.fixtures
        : [],
    };
  }

  // A player sees only their own seat, and only after the draw is out of registration.
  // A player sees no money or attendance for the whole event, only their own entry details.
  const index = seats.indexOf(uid);
  const seat =
    index >= 0 &&
    !s.freed?.some((f) => f.uid === uid && f.seat === index) &&
    !s.declines?.includes(uid) &&
    !["Registration", "Draw review", "Cancelled"].includes(s.phase)
      ? s.fixtures[firstMatch(s, index)].id
      : "";
  return {
    ...d,
    paid: [],
    attendance: {},
    fixtures: [],
    entry: entries.find((e) => e.player === uid)?.name ?? "",
    seat,
    ...(seat ? { seatWhen: whenOf(s, index) } : {}),
    priority: prior?.includes(uid) ?? false,
    expired: lapsed?.includes(uid) ?? false,
    declined:
      (s.declines?.includes(uid) || s.cantMakeIt?.includes(uid)) ?? false,
    ...(s.phase === "Confirmation" && s.reserves?.includes(uid)
      ? { reservePosition: s.reserves.indexOf(uid) + 1 }
      : {}),
    ...(seat && deadlines && s.phase === "Confirmation"
      ? { confirmBy: deadlines[index] }
      : {}),
    accepted: acknowledgements.includes(uid),
  };
}
