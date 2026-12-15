// The competition rules: the saved state, every action (join, draw, check-in, play) and the checks behind each one.
import { winsRequired } from "../app/model";
import {
  type Action,
  type Desk,
  eventPrizes,
  abnormalReasons,
  canRecordAdvance,
  canCorrectArrival,
} from "./desk";
import { demoBoard, people, type Role } from "../app/demo";
import { stages, type Match } from "../app/model";
import {
  calendar,
  arrivalWindow,
  lagDuration,
  canResumeLag,
  regulation,
  eligibility,
  confirmationDeadline,
} from "./calendar";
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
  unsettledPayments,
  followingPriority,
  verifyLedger,
  type Records,
} from "./operations";
import { rebuild, results } from "./standings";

// Which side of a match: 'a' is the first player, 'b' is the second.
type Side = "a" | "b";

// The full saved state of one competition week. It adds the entries, draw and frames to the desk data.
export type State = Desk &
  Records & {
    formatVersion?: 2;
    // The tournament id, its name, and whether other tournaments may share its dates.
    id: string;
    name: string;
    allowOverlap: boolean;
    // The finished tournament this one took its priority places and credits from.
    carriedFrom?: string;
    entries: (Entry & { name: string; sample: boolean })[];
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
  };

// An empty competition state. It is used when a new week starts.
export function blank(): State {
  return {
    formatVersion: 2,
    id: "",
    name: "",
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

// True when a match is decided: it has an advancing side, or one side has enough frames.
export function ready(m: Match) {
  return Boolean(m.advance) || Math.max(m.x, m.y) === winsRequired(m.id);
}

// Moves an approved match's winner into the next round. The final ends the competition.
function advance(s: State, m: Match) {
  const stage = stages.findIndex((r) => r.ids.includes(m.id));
  const position = stages[stage].ids.indexOf(m.id);

  // A finished match no longer has a clock or a lag.
  delete s.clock;
  delete s.lagStarted;
  m.status = "Approved";

  // Stage 3 is the final round, so the competition moves on to reconciliation.
  if (stage === 3) {
    s.phase = "Reconciliation";
    return;
  }

  // Find the next-round match that this winner goes into.
  const target = s.fixtures.find(
    (x) => x.id === stages[stage + 1].ids[Math.floor(position / 2)],
  )!;
  const side = position % 2 ? "b" : "a";

  // A vacancy leaves an empty place in the next round, not a player.
  if (m.outcome === "Vacancy") {
    target[side] = "Vacant";
    (target.empty ??= []).push(side);
  } else target[side] = m[winner(m)];

  // Once both earlier matches are approved, a gap needs a decision or a bye review.
  if (target.empty?.length) {
    const parent = stages[stage + 1].ids.indexOf(target.id) * 2;
    const feeders = stages[stage].ids.slice(parent, parent + 2);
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
  if (stage === 0) closeChangedExchanges(s);

  // The qualifiers are over, so the attendance list starts again for the later matches.
  if (s.current === 8) s.attendance = {};
}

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
) {
  // Work on a copy, so a refused action leaves the original untouched.
  let s = structuredClone(state);

  // Older saves (before format 2) get a legacy best-of-five flag on their early matches.
  if (!s.formatVersion) {
    for (const m of s.fixtures.slice(0, 8)) {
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

  // Creating a tournament. The new one starts in registration.
  if (a.kind === "create") {
    requireState(admin, "Only organisers can create a tournament.");

    // The start date must be a Monday.
    requireState(
      new Date(a.monday + "T00:00Z").getUTCDay() === 1,
      "Choose a Monday to begin the competition week.",
    );
    const c = calendar(a.monday);

    // The new week must start before its registration window opens.
    requireState(
      at === undefined || at <= c.priorityOpen,
      "Choose a week with a full registration window.",
    );

    // Refuse dates that clash with a tournament that has not finished,
    // unless both organisers agreed to share.
    const clash = blocker(
      { monday: a.monday, allowOverlap: a.allowOverlap },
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
    // took them, this one starts without, so a R100 credit can never be used twice.
    const carry =
      last && !others.some((t) => t.carriedFrom === last.id) ? last : undefined;
    return {
      ...blank(),
      id: tournamentId(a.monday, key),
      name: a.name,
      allowOverlap: a.allowOverlap,
      monday: a.monday,
      phase: "Registration" as const,
      prior: carry ? followingPriority(carry) : [],
      ...(carry ? { carriedFrom: carry.id } : {}),
      ...(carry?.credits?.length ? { credits: carry.credits } : {}),
    };
  }

  // Every other action needs a week that already exists.
  requireState(s.monday);
  const c = calendar(s.monday);

  // Only loopback rehearsals omit the server transaction time.
  const prior = new Set(s.prior ?? []);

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
          ? "Wait until registration closes on Thursday at 20:00."
          : "The publication deadline has passed. Keep the draw on hold.",
      );

    // The draw can be released from Friday noon until the swap deadline on Sunday.
    if (a.kind === "release")
      requireState(
        at >= c.release && at < c.swapDeadline,
        "Release the draw from Friday noon until Sunday at 18:00.",
      );

    // The final lock happens at Sunday 20:00.
    if (a.kind === "lock")
      requireState(at >= c.lock, "Final lock is Sunday at 20:00.");
  }

  // Desk actions (payments, swaps, incidents) are handled in operations.ts first.
  if (operate(s, a, uid, role, at, key)) return s;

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
      requireState(
        !["vacant", "open place", "constructor", "prototype"].includes(
          name.toLowerCase(),
        ),
        "Choose another public name.",
      );
      requireState(new Set(available).size === available.length);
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
        friday: true,
        sample,
      });
      s.players++;
    }
    // A player joins for themselves, up to 64 entries in total.
    if (a.kind === "join") {
      requireState(role === "player" && s.players < 64);
      add(uid, a.name, a.slots, false);
    } else {
      // Sample fill: only an organiser, and only up to 20 players. For rehearsals.
      requireState(admin && people.length > 0 && s.players < 20);
      for (const [i, n] of [
        ...people,
        "Rosa B.",
        "Max P.",
        "Finn V.",
        "Tina R.",
        "Jude K.",
      ].entries()) {
        if (s.players >= 20) break;
        if (!s.entries.some((e) => e.name.toLowerCase() === n.toLowerCase()))
          add("sample-" + i, n, [0, 1, 2, 3, 4, 5, 6, 7], true);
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
      archives.filter(
        (event) =>
          event.monday < s.monday &&
          ["Complete", "Abandoned"].includes(event.phase),
      ),
    );

    // Make the draw from the entries.
    const allocation = allocate(
      c,
      s.entries.map(({ name, sample, ...e }) => e),
      prior,
      ratings,
      meetings,
    );

    // A draw needs all sixteen seats filled.
    requireState(
      allocation.complete,
      "A complete draw requires 16 compatible entries.",
    );
    const seats = allocation.seats.map((e) => e!.player);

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
      preferred: allocation.seats.filter((e) => e?.preferred !== undefined)
        .length,
      matched: allocation.seats.filter(
        (e, i) => e?.preferred === Math.floor(i / 2),
      ).length,
      originalCost: allocation.originalCost,
      currentCost: allocation.currentCost,
    };

    // The draw must fill sixteen seats, keep each player in an allowed slot,
    // and not be worse after balancing.
    requireState(
      checks.seats === 16 &&
        checks.currentCost <= checks.originalCost &&
        allocation.seats.every((e, i) =>
          e?.available.includes(Math.floor(i / 2)),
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
          s.seats.length === 16 &&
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

    // Build the match board. Early matches use player names, later ones use "winner" labels.
    const draft: Match[] = demoBoard.matches.map(({ id, day, time }, i) => {
      const stage = stages.findIndex((r) => r.ids.includes(id));
      const index = stages[stage].ids.indexOf(id) * 2;
      const slot = (k: number) =>
        stage ? stages[stage - 1].ids[index + k] + " winner" : label(i * 2 + k);
      return {
        id,
        day,
        time,
        a: slot(0),
        b: slot(1),
        x: 0,
        y: 0,
        status: "Scheduled",
      };
    });

    // A draw stops at review. Nothing is published yet.
    if (a.kind === "draw") {
      s.drawChecks = checks;
      s.phase = "Draw review";
      s.fixtures = draft;
      return s;
    }

    // On release, the stored board must match the reviewed draw exactly.
    requireState(
      draft.length === s.fixtures.length &&
        draft.every(
          (m, i) =>
            Object.entries(m).every(
              ([k, v]) => s.fixtures[i]?.[k as keyof Match] === v,
            ) && Object.keys(m).length === Object.keys(s.fixtures[i]).length,
        ),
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

    // Lock: all sixteen players must be confirmed. Open swap offers expire and play begins.
  } else if (a.kind === "lock") {
    requireState(admin && s.phase === "Confirmation" && s.confirmed === 16);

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

    // The first eight matches are the qualifiers.
    const qualifier = pos < 8;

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
          at >= regulation(c, pos, at).kickoff,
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
            s.paid.includes(m[a.winner]),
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
                  pos >= 8 &&
                  (at === undefined || at >= regulation(c, pos, at).kickoff)))),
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
          s.attendance[m[side]] === true && s.paid.includes(m[side]),
          "Check in the remaining player before approving the bye.",
        );
        m.advance = side;
        m.outcome = "Bye";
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
        pos < 12 &&
          (qualifier
            ? s.current < 8 && pos >= s.current
            : s.current >= 8 && pos >= s.current),
      );
      const name = m[a.side];
      requireState(
        m.status === "Scheduled" &&
          (!m.hold || m.hold === "Bye review") &&
          !m.empty?.includes(a.side) &&
          s.attendance[name] === undefined,
        "Attendance has already been recorded.",
      );

      // Cash is taken at check-in. The arrival must fall inside the window for this match.
      const takingCash =
        a.kind === "cash" || (a.kind === "attendance" && a.cashReceived);
      const { open, cutoff } = arrivalWindow(c, pos);
      if (at !== undefined) {
        const arriving = a.kind === "cash" || a.present;
        requireState(
          arriving ? at >= open && at <= cutoff : at > cutoff,
          "Check the arrival deadline before recording attendance.",
        );
      }

      // Only a present qualifier can pay cash. The receipt reference is made from the match and side.
      if (takingCash) {
        requireState(
          qualifier && (a.kind === "cash" || a.present),
          "Only a present qualifier can pay at check-in.",
        );
        recordCash(
          s,
          pos * 2 + (a.side === "b" ? 1 : 0),
          "CASH-" + s.monday + "-" + pos + "-" + a.side.toUpperCase(),
        );
      }

      // For check-in or attendance, record the player as present or absent.
      if (a.kind !== "cash") {
        // A present qualifier with an entry credit uses it instead of paying cash.
        if (qualifier && a.present && !s.paid.includes(name))
          redeemCredit(s, pos * 2 + (a.side === "b" ? 1 : 0));
        requireState(
          !a.present || s.paid.includes(name),
          "Record the R100 cash fee before play.",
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
          ready(m) &&
          !m.hold &&
          !s.incidents?.some((i) => !i.decision),
        "Resolve any outstanding issues before approval.",
      );
      advance(s, m);

      // Play actions: the clock, breaks, lags, resumes and frames.
    } else {
      // Both players must be checked in and paid before play starts.
      requireState(
        !ready(m) &&
          s.attendance[m.a] &&
          s.attendance[m.b] &&
          s.paid.includes(m.a) &&
          s.paid.includes(m.b),
        "Both players must check in and pay.",
      );

      // The time the action was sent, and the match's scheduled timing.
      const start = submittedAt ?? 0;
      const timing = regulation(c, pos, start);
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
              (at + 7200000) % 86400000 > 1360 * 60000))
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
            (at === undefined || canResumeLag(at)),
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
  // The prizes must add up exactly to the pot.
  const { champion, runnerUp } = eventPrizes(s.pot, s.fixtures.at(-1));
  requireState(
    new Set(s.paid).size === s.paid.length &&
      s.paid.length * 100 === s.pot &&
      champion + runnerUp === s.pot,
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
          ["Confirmation", "Cancelled"].includes(s.phase)),
    ),
  );

  // Every confirmation deadline must be a whole number, and not after the swap deadline.
  if (s.deadlines)
    requireState(
      s.deadlines.length === s.seats.length &&
        s.deadlines.every(
          (t) =>
            Number.isSafeInteger(t) && t <= calendar(s.monday).swapDeadline,
        ),
    );

  // Check the ledger and the bracket results too.
  verifyLedger(s);
  results(s);

  // A full draw must have sixteen seats, each in a slot the player offered.
  if (s.seats.length)
    requireState(
      s.seats.length === 16 &&
        s.seats.every((id, i) =>
          s.entries.some(
            (e) => e.player === id && e.available.includes(Math.floor(i / 2)),
          ),
        ),
    );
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
  // Organisers see the draw checks, and the offers during confirmation.
  if (role === "organiser") {
    if (s.phase === "Draw review" && s.drawChecks) d.drawChecks = s.drawChecks;
    if (s.phase === "Confirmation" && deadlines)
      return {
        ...d,
        activity,
        offers: seats.map((player, i) => ({
          name: entries.find((e) => e.player === player)!.name,
          qualifier: "Q" + (1 + Math.floor(i / 2)),
          confirmed: acknowledgements.includes(player),
          deadline: deadlines[i],
          declined: s.declines?.includes(player) ?? false,
        })),
      };
    return { ...d, activity };
  }
  if (role === "staff") {
    // Friday check-in is a new roll call. Qualifier staff must not receive
    // a returning player's Friday attendance, even if they covered that qualifier.
    const friday = s.current >= 8;
    const arrivals = new Set(
      s.phase === "Playing"
        ? s.fixtures.flatMap((m, i) =>
            (friday ? i >= 8 && i < 12 : i < 8) ? [m.a, m.b] : [],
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
    !s.declines?.includes(uid) &&
    !["Registration", "Draw review", "Cancelled"].includes(s.phase)
      ? "Q" + (1 + Math.floor(index / 2))
      : "";
  return {
    ...d,
    paid: [],
    attendance: {},
    fixtures: [],
    entry: entries.find((e) => e.player === uid)?.name ?? "",
    seat,
    priority: prior?.includes(uid) ?? false,
    expired: lapsed?.includes(uid) ?? false,
    declined: s.declines?.includes(uid) ?? false,
    ...(s.phase === "Confirmation" && s.reserves?.includes(uid)
      ? { reservePosition: s.reserves.indexOf(uid) + 1 }
      : {}),
    ...(seat && deadlines && s.phase === "Confirmation"
      ? { confirmBy: deadlines[index] }
      : {}),
    accepted: acknowledgements.includes(uid),
  };
}
