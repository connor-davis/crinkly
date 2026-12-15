// Operations: the rules for each desk action (payments, swaps, incidents), applied to the competition state.
import type { State } from "./competition";
import { requireState as ensure } from "./validation";
import { canRecordAdvance, type Action, type Desk } from "./desk";
import type { Role } from "../app/demo";
import { calendar, confirmationDeadline } from "./calendar";

// One entry-fee payment. Its state moves through received, refund or credit choices.
type Payment = {
  receivedAt?: number;
  player: string;
  reference: string;
  seat: number;
  state: "Received" | "Refund due" | "Refunded" | "Choice due" | "Credited";
  credit?: EntryCredit;
  settlement?: "No show" | "Choose" | "Refund" | "Credit";
};

// A credit from an earlier week. It can be used as the entry fee for a seat.
type EntryCredit = { week: string; seat: number; player: string; name: string };

// A request to swap two players' seats. It moves from offer, to approval, to a final outcome.
type Swap = {
  proposal: number;
  first: string;
  second: string;
  left: number;
  right: number;
  state:
    | "Offered"
    | "For approval"
    | "Approved"
    | "Declined"
    | "Rejected"
    | "Expired";
  reason: string;
  decision: string;
  request: string;
  consent: string;
  requestRevision?: number;
  consentRevision?: number;
};

// Everything saved alongside the main state: payments, credits, swaps, incidents and more.
export type Records = {
  playerRevisions?: Record<string, number>;
  declines?: string[];
  payments?: Payment[];
  credits?: EntryCredit[];
  proposals?: Swap[];
  incidents?: (NonNullable<Desk["issues"]>[number] & {
    reporter?: string;
    private?: true;
  })[];
  lagStarted?: number;
};

// The match number for a seat. Two seats share one match.
export const slot = (seat: number) => Math.floor(seat / 2);

// The qualifier name for a seat, such as "Q1".
const fixture = (seat: number) => "Q" + (1 + slot(seat));

// Finds the entry for a player id.
const player = (s: State, uid: string) =>
  s.entries.find((e) => e.player === uid)!;

// Finds the entry for the player sitting in a seat.
const placed = (s: State, seat: number) => player(s, s.seats[seat]);

// True while a swap still waits for a player or an organiser.
const awaiting = (r: Swap) =>
  r.state === "Offered" || r.state === "For approval";

// Puts a player in a seat, and links their paid entry to that seat.
function assign(s: State, pos: number, id: string) {
  s.seats[pos] = id;
  s.fixtures[slot(pos)][pos % 2 ? "b" : "a"] = player(s, id).name;
  const paid = s.payments?.find(
    (p) => p.player === id && p.state === "Received",
  );
  if (paid) paid.seat = pos;
}

// All releases use the same priority-ordered queue and the replacement's own deadline.
// Offers the seat to the first reserve who can play that slot. Returns false if no one fits.
export function offerReserve(s: State, pos: number, at: number) {
  const c = calendar(s.monday);
  const next =
    s.reserves?.findIndex((id) =>
      player(s, id).available.includes(slot(pos)),
    ) ?? -1;
  if (next < 0 || !s.reserves || !s.deadlines) return false;
  const deadline = confirmationDeadline(c, at);
  const [reserve] = s.reserves.splice(next, 1);
  assign(s, pos, reserve);
  s.deadlines[pos] = deadline;
  s.waiting = s.reserves.length;
  return true;
}

// The two matches on a night form one qualifying group. An actual start
// closes that group even when a schedule change or a rehearsal runs early.
// True once the group that holds this seat has started.
function started(s: State, pos: number) {
  const first = Math.floor(pos / 4) * 2;
  return (
    s.current > first ||
    (s.current === first && !!s.clock) ||
    s.fixtures
      .slice(first, first + 2)
      .some(
        (m) =>
          m.status !== "Scheduled" || s.frames.some((f) => f.match === m.id),
      )
  );
}

// True if two seats can be swapped. They must be in different matches, and both
// players must be confirmed, free to move, and have no cash or results on their match yet.
function compatible(s: State, left: number, right: number) {
  return (
    slot(left) !== slot(right) &&
    [left, right].every((pos, i) => {
      const e = placed(s, pos);
      const m = s.fixtures[slot(pos)];
      return (
        e &&
        !started(s, pos) &&
        !s.payments?.some(
          (p) => p.player === e.player && p.reference.startsWith("CASH-"),
        ) &&
        s.acknowledgements.includes(e.player) &&
        e.available.includes(slot(i ? left : right)) &&
        m.status === "Scheduled" &&
        !m.hold &&
        s.attendance[m.a] === undefined &&
        s.attendance[m.b] === undefined &&
        !s.frames.some((f) => f.match === m.id)
      );
    })
  );
}

// Expires any open swap whose matches are no longer open for exchanges.
export function closeChangedExchanges(s: State) {
  for (const r of s.proposals ?? []) {
    if (awaiting(r) && !compatible(s, r.left, r.right)) {
      r.state = "Expired";
      r.decision =
        "The fixture or qualifying group is no longer open for exchanges.";
    }
  }
}

// Checks that a swap is allowed at this time. Swaps must happen before each group starts.
function canExchange(s: State, r: Swap, at: number | undefined) {
  const c = calendar(s.monday);
  // Use the given time, or the lock time while playing, or the release time before.
  const time = at ?? (s.phase === "Playing" ? c.lock : c.release);

  // Both players must still be in their seats and available.
  ensure(
    (s.phase === "Confirmation" || s.phase === "Playing") &&
      s.seats[r.left] === r.first &&
      s.seats[r.right] === r.second &&
      compatible(s, r.left, r.right),
    "Both players must be confirmed and available for the proposed times.",
  );
  // After the swap deadline, a swap needs a written reason.
  ensure(
    time <= c.swapDeadline || r.reason.length >= 3,
    "An emergency swap needs a reason after Sunday 18:00.",
  );

  // Neither qualifying group can have started yet.
  ensure(
    [r.left, r.right].every((pos) => time < c.qualifiers[slot(pos)].groupStart),
    "A qualifying group has already started.",
  );
}

// Records cash paid at check-in. Credit references and players with a credit are refused.
export function recordCash(s: State, seat: number, reference: string) {
  ensure(!reference.startsWith("CREDIT-"), "Use a cash receipt reference.");
  ensure(
    !s.credits?.some((c) => c.player === s.seats[seat]),
    "This player has an entry credit. Apply it at qualifier check-in.",
  );
  recordPayment(s, seat, reference);
}

// The payment reference for a credit, such as "CREDIT-<week>-<seat>".
const creditReference = (credit: EntryCredit) =>
  "CREDIT-" + credit.week + "-" + credit.seat;

// Uses a player's credit as the entry fee for their seat. The credit is then removed.
export function redeemCredit(s: State, seat: number) {
  const credit = s.credits?.find((c) => c.player === s.seats[seat]);
  if (!credit) return;
  recordPayment(s, seat, creditReference(credit), credit);
  s.credits = s.credits!.filter((c) => c !== credit);
}

// Records a payment for a seat. The player must have confirmed, and must not be paid already.
// Each payment adds 100 to the pot.
function recordPayment(
  s: State,
  seat: number,
  reference: string,
  credit?: EntryCredit,
) {
  const who = placed(s, seat);

  // The player must be seated and must have confirmed their place.
  ensure(
    who && s.acknowledgements.includes(who.player),
    "Confirm the place before recording cash.",
  );

  // A reference or player can only be paid once.
  ensure(
    !s.paid.includes(who.name) &&
      !s.payments?.some(
        (p) => p.reference === reference || p.player === who.player,
      ),
    "Payment already recorded. Check the ledger.",
  );
  (s.payments ??= []).push({
    player: who.player,
    seat,
    reference,
    state: "Received",
    ...(credit && { credit }),
  });
  s.paid.push(who.name);
  s.pot += 100;
}

// Takes a payment out of the pot and sets its new state, such as refund due.
function removeFromPot(s: State, payment: Payment, state: Payment["state"]) {
  payment.state = state;
  s.pot -= 100;
  s.paid = s.paid.filter((n) => n !== player(s, payment.player).name);
}

// Marks a player's received payment as due for a refund, if they have one.
function due(s: State, id: string) {
  const payment = s.payments?.find(
    (p) => p.player === id && p.state === "Received",
  );
  if (payment) removeFromPot(s, payment, "Refund due");
}

// True if the player really took part in the match their payment was for.
// Walkovers count only for the side that advanced. Rulings can also cancel it.
function attendedEvent(s: State, payment: Payment) {
  const m = s.fixtures[slot(payment.seat)];
  const name = player(s, payment.player).name;
  return (
    m?.status === "Approved" &&
    m.outcome !== "Vacancy" &&
    (m.outcome !== "Walkover" ||
      m.advance === (payment.seat % 2 ? "b" : "a")) &&
    s.attendance[name] !== false &&
    !s.rulingAbsences?.some(
      ({ match, side }) =>
        s.fixtures.find((f) => f.id === match)?.[side] === name,
    )
  );
}

// When an event is abandoned, each paid player either chooses a refund or credit (they attended),
// or gets a refund (they did not play).
export function openAbandonmentSettlement(s: State) {
  for (const payment of s.payments ?? []) {
    if (payment.state !== "Received") continue;
    const attended = attendedEvent(s, payment);
    payment.settlement = attended ? "Choose" : "No show";
    removeFromPot(s, payment, attended ? "Choice due" : "Refund due");
  }
}

// True if any payment still needs a refund or a choice from the player.
export const unsettledPayments = (s: State) =>
  s.payments?.some((p) => p.state === "Refund due" || p.state === "Choice due");

// The queue for the next places: reserves first, then credit holders.
// Sample entries are left out.
export function followingPriority(s: State) {
  return [
    ...new Set([
      ...(s.reserves ?? []).filter(
        (id) => !player(s, id)?.sample && player(s, id),
      ),
      ...(s.credits ?? [])
        .filter(
          (credit) =>
            credit.week === s.monday && !player(s, credit.player)?.sample,
        )
        .map((credit) => credit.player),
    ]),
  ];
}

// The main entry point for desk actions. It checks the rules for each action kind,
// then changes the state. It returns false for an action it does not know.
export function operate(
  s: State,
  a: Action,
  uid: string,
  role: Role,
  at: number | undefined,
  key: string,
) {
  // Organisers are admins. Staff are "official", so they can do most desk work.
  const admin = role === "organiser",
    official = admin || role === "staff";

  // Every change gets a new revision number.
  const revision = s.revision + 1;
  const c = calendar(s.monday);
  switch (a.kind) {
    // An advance payment for a confirmed player. Cash receipts are refused here.
    case "prepay":
      ensure(
        official &&
          canRecordAdvance(s, a.seat) &&
          !a.reference.startsWith("CASH-") &&
          (at === undefined || at <= c.qualifiers[slot(a.seat)].arrival),
        "Use a separate advance receipt for a confirmed player before their arrival deadline.",
      );
      recordCash(s, a.seat, a.reference);
      break;

    // Cancelling is only allowed before any match is played. Every payment is then due back.
    case "cancel":
      ensure(
        admin &&
          ["Registration", "Draw review", "Confirmation", "Playing"].includes(
            s.phase,
          ) &&
          s.current === 0 &&
          !s.frames.length &&
          s.fixtures.every((m) => m.status === "Scheduled" && !m.hold),
        "Only an event cancelled before play qualifies.",
      );
      for (const id of s.seats) due(s, id);
      for (const r of s.proposals ?? []) if (awaiting(r)) r.state = "Expired";
      s.phase = "Cancelled";
      break;

    // An organiser marks a refund as paid back to the payer.
    case "refund": {
      const p = s.payments?.find((p) => p.reference === a.reference);
      ensure(
        admin && p?.state === "Refund due",
        "Only outstanding refunds can be marked returned.",
      );
      p.state = "Refunded";
      break;
    }

    // After an abandoned event, the player (or an organiser) picks a refund or a credit.
    case "settlementChoice":
    case "recordSettlement": {
      const byPlayer = a.kind === "settlementChoice";
      const payment = s.payments?.find((p) =>
        byPlayer ? p.player === uid : p.reference === a.reference,
      );

      // Only the right person can choose, and only during reconciliation.
      ensure(
        (byPlayer ? role === "player" : admin) &&
          s.phase === "Reconciliation" &&
          s.fixtures.at(-1)?.outcome === "Vacancy" &&
          payment?.state === "Choice due" &&
          payment.settlement === "Choose",
        "There is no open settlement choice for this account.",
      );

      // An organiser must write down how the payer confirmed their choice.
      if (!byPlayer)
        ensure(
          a.reason.trim().length >= 3 && a.reason.trim().length <= 240,
          "Record how the payer confirmed their choice.",
        );
      payment.settlement = a.choice;
      payment.state = a.choice === "Refund" ? "Refund due" : "Credited";

      // A credit choice adds a credit for the player, to use in a later week.
      if (a.choice === "Credit") {
        ensure(!s.credits?.some((c) => c.player === payment.player));
        (s.credits ??= []).push({
          week: s.monday,
          player: payment.player,
          seat: payment.seat,
          name: player(s, payment.player).name,
        });
      }
      break;
    }

    // A player declines their offer, or leaves the reserve list.
    case "decline": {
      ensure(
        role === "player" &&
          s.phase === "Confirmation" &&
          !s.acknowledgements.includes(uid) &&
          !s.declines?.includes(uid) &&
          (at === undefined || at < c.swapDeadline),
        "This offer is no longer available to decline.",
      );
      const pos = s.seats.indexOf(uid);

      // A reserve who declines simply leaves the list.
      if (a.qualifier === null) {
        ensure(
          pos < 0 && s.reserves?.includes(uid),
          "Check your latest offer before leaving the reserve list.",
        );
        s.reserves = s.reserves!.filter((id) => id !== uid);
        s.waiting = s.reserves.length;
      } else {
        ensure(
          pos >= 0 &&
            fixture(pos) === a.qualifier &&
            s.deadlines &&
            (at === undefined || at <= s.deadlines[pos]),
          "Check the latest offer and deadline.",
        );
        // Without an eligible reserve the private slot stays on hold. It cannot
        // be confirmed or locked and the public board shows an open place.
        offerReserve(s, pos, at ?? c.release);
      }
      s.declines = [...(s.declines ?? []), uid];
      break;
    }

    // A confirmed player withdraws. Their seat goes to the next reserve who fits.
    case "withdraw": {
      ensure(
        role === "player" &&
          s.phase === "Confirmation" &&
          s.acknowledgements.includes(uid) &&
          (at === undefined || at < c.swapDeadline),
        "Contact the organiser to review this withdrawal.",
      );
      const pos = s.seats.indexOf(uid);
      ensure(
        !s.proposals?.some(
          (r) => awaiting(r) && [r.first, r.second].includes(uid),
        ),
        "Close your open swap before withdrawing.",
      );
      ensure(
        pos >= 0 && offerReserve(s, pos, at ?? c.release),
        "No compatible reserve. Request organiser review before withdrawing.",
      );
      due(s, uid);
      s.acknowledgements = s.acknowledgements.filter((id) => id !== uid);
      s.confirmed--;
      s.lapsed = [...(s.lapsed ?? []), uid];
      break;
    }

    // A player offers to swap seats with another player. The other player must then answer.
    case "swap": {
      const left = s.seats.indexOf(uid);
      const second = s.seats[a.seat];
      ensure(role === "player" && left >= 0 && second && second !== uid);
      const proposal: Swap = {
        proposal: revision,
        left,
        right: a.seat,
        first: uid,
        second,
        state: "Offered",
        reason: a.reason ?? "",
        decision: "",
        request: key,
        consent: "",
      };
      canExchange(s, proposal, at);
      ensure(
        !s.proposals?.some(
          (r) =>
            awaiting(r) &&
            [r.first, r.second].some((p) => p === uid || p === second),
        ),
        "One player already has a pending swap.",
      );
      (s.proposals ??= []).push(proposal);
      break;
    }

    // The other player answers a swap offer. Accepting sends it on for organiser approval.
    case "respond": {
      const r = s.proposals?.find((r) => r.proposal === a.proposal);
      ensure(
        role === "player" &&
          r &&
          awaiting(r) &&
          (r.second === uid || r.first === uid),
      );
      if (!a.accept) {
        r.state = "Declined";
        break;
      }
      ensure(
        r.state === "Offered" &&
          r.second === uid &&
          r.first !== uid &&
          r.request !== key,
      );
      canExchange(s, r, at);
      r.consent = key;
      r.state = "For approval";
      break;
    }

    // An organiser approves or rejects a swap. Approval needs both consents and a clean ledger.
    case "reviewSwap": {
      const r = s.proposals?.find((r) => r.proposal === a.proposal);
      ensure(admin && r && awaiting(r) && ![r.first, r.second].includes(uid));
      if (a.approve) {
        ensure(
          r.state === "For approval" &&
            r.request &&
            r.consent &&
            r.request !== r.consent,
          "Both authenticated consents are required.",
        );

        // Check the ledger before any seat moves.
        verifyLedger(s);
        canExchange(s, r, at);
        assign(s, r.left, r.second);
        assign(s, r.right, r.first);
      }
      r.decision = a.reason;
      r.state = a.approve ? "Approved" : "Rejected";
      break;
    }

    // Any official can log an incident while the event is running.
    case "incident":
      ensure(official && !["Complete", "Abandoned"].includes(s.phase));
      (s.incidents ??= []).push({
        id: revision,
        reporter: uid,
        match: s.phase === "Playing" ? s.fixtures[s.current].id : "Event",
        reason: a.reason,
        decision: "",
        // Organiser notes can hold private evidence. Staff never see them.
        ...(admin ? { private: true as const } : {}),
      });
      break;

    // Only an organiser can close an incident, and only once.
    case "resolve": {
      const issue = s.incidents?.find((i) => i.id === a.id);
      ensure(admin && issue && !issue.decision);
      issue.decision = a.reason;
      break;
    }

    // Only an organiser can rebuild the standings.
    case "rebuild":
      ensure(admin);
      break;

    // An action with no rule here is refused.
    default:
      return false;
  }
  return true;
}

// Builds the desk data this user is allowed to see. Each role gets a different slice.
export function operationsView(
  s: State,
  role: Role,
  uid: string,
): Partial<Desk> {
  const admin = role === "organiser";
  const result: Partial<Desk> = {};

  // Staff and organisers see the incident list and the score sheet.
  if (role !== "player") {
    // Staff share one desk, so every staff member sees all staff reports without the reporter.
    result.issues = (s.incidents ?? [])
      .filter((issue) => admin || !issue.private)
      .map(({ id, match, reason, decision }) => ({
        id,
        match,
        reason,
        decision,
      }));
    const current = s.fixtures[s.current];
    result.scoreSheet = current
      ? s.frames
          .filter((f) => f.match === current.id)
          .map((f) => ({
            winner: current[f.winner],
            detail: f.reason ?? String(f.margin) + " remaining",
          }))
      : [];
  }

  // Organisers see the full roster, the reserves, the ledger and the credit balances.
  if (admin) {
    result.roster = s.seats.map((id, seat) => ({
      seat,
      name: player(s, id).name,
      confirmed: s.acknowledgements.includes(id),
      paid: s.paid.includes(player(s, id).name),
    }));
    result.reservesList = (s.reserves ?? []).map((id) => player(s, id).name);
    result.ledger = (s.payments ?? []).map((p) => ({
      name: player(s, p.player).name,
      qualifier: fixture(p.seat),
      reference: p.reference,
      amount: 100,
      state: p.state,
      ...(p.credit && { source: "Credit" as const }),
    }));
    result.creditBalances = (s.credits ?? []).map(({ name, week }) => ({
      name,
      week,
    }));
  }

  // Credit holders who are arriving. Staff only see this during the first eight matches.
  if (
    role !== "player" &&
    (admin || (s.phase === "Playing" && s.current < 8))
  ) {
    const creditHolders = new Set(
      (s.credits ?? []).map((credit) => credit.player),
    );
    result.creditArrivals = s.seats.flatMap((id, seat) =>
      creditHolders.has(id) ? [player(s, id).name] : [],
    );
  }

  // Player-only fields: their own payment, credit and settlement.
  if (role === "player") {
    const left = s.seats.indexOf(uid);
    result.myPaid = s.paid.includes(player(s, uid)?.name);
    if (s.credits?.some((credit) => credit.player === uid))
      result.myCredit = true;
    const settlement = s.payments?.find(
      (payment) => payment.player === uid && payment.settlement,
    );
    if (settlement)
      result.mySettlement =
        settlement.state === "Choice due"
          ? "Choose"
          : settlement.state === "Credited"
            ? "Credit"
            : settlement.state === "Refunded"
              ? "Refunded"
              : "Refund due";

    // Seats this player could swap with: both players must be free and the matches compatible.
    if (left >= 0 && ["Confirmation", "Playing"].includes(s.phase)) {
      const busy = new Set(
        s.proposals?.filter(awaiting).flatMap((r) => [r.first, r.second]),
      );
      result.choices = s.seats.flatMap((other, i) =>
        !busy.has(uid) && !busy.has(other) && compatible(s, left, i)
          ? [
              {
                seat: i,
                label:
                  fixture(i) +
                  " · " +
                  placed(s, i).name +
                  " · " +
                  s.fixtures[slot(i)].day +
                  " " +
                  s.fixtures[slot(i)].time,
              },
            ]
          : [],
      );
    }
  }

  // Swap proposals this user can see. Staff do not see them.
  if (role !== "staff")
    result.swaps = (s.proposals ?? [])
      .filter((r) => admin || [r.first, r.second].includes(uid))
      .map((r) => ({
        proposal: r.proposal,
        left: r.left,
        right: r.right,
        from: player(s, r.first).name + " · " + fixture(r.left),
        to: player(s, r.second).name + " · " + fixture(r.right),
        incoming: r.second === uid,
        state: r.state,
        reason: r.reason,
        decision: r.decision,
      }));
  return result;
}

// Checks that the payments, seats, credits and settlements all agree.
// Any mismatch stops the action, so bad money data is never saved.
export function verifyLedger(s: State) {
  const rows = s.payments ?? [];

  // Each reference and each player can only appear once.
  ensure(
    rows.length === new Set(rows.map((p) => p.reference)).size &&
      rows.length === new Set(rows.map((p) => p.player)).size,
  );

  // The money held must match the paid list and the seats.
  const retained = rows.filter((p) => p.state === "Received");
  ensure(
    retained.length === s.paid.length &&
      retained.every(
        (p) =>
          s.seats[p.seat] === p.player &&
          s.paid.includes(player(s, p.player).name) &&
          s.acknowledgements.includes(p.player),
      ),
  );

  // Each player can hold at most one credit, and the credit must make sense for its week.
  const credits = s.credits ?? [];
  const abandoned = s.fixtures.at(-1)?.outcome === "Vacancy";
  ensure(new Set(credits.map((c) => c.player)).size === credits.length);
  for (const credit of credits) {
    ensure(
      credit.week <= s.monday &&
        Number.isInteger(credit.seat) &&
        credit.seat >= 0 &&
        credit.seat < 16,
    );
    if (credit.week === s.monday)
      ensure(
        rows.some(
          (p) =>
            p.player === credit.player &&
            p.seat === credit.seat &&
            p.state === "Credited" &&
            player(s, p.player)?.name === credit.name,
        ),
      );
  }

  // Each payment must agree with its credit and its settlement.
  for (const p of rows) {
    if (p.credit)
      ensure(
        p.credit.player === p.player &&
          p.credit.week < s.monday &&
          p.reference === creditReference(p.credit) &&
          !credits.some((c) => creditReference(c) === p.reference),
      );
    if (p.settlement) {
      ensure(abandoned && s.seats[p.seat] === p.player);
      ensure(attendedEvent(s, p) === (p.settlement !== "No show"));
      if (p.settlement === "Credit")
        ensure(
          p.state === "Credited" &&
            credits.some(
              (c) =>
                c.player === p.player &&
                c.week === s.monday &&
                c.seat === p.seat,
            ),
        );
      else if (p.settlement === "Choose") ensure(p.state === "Choice due");
      else ensure(p.state === "Refund due" || p.state === "Refunded");
    } else ensure(p.state !== "Credited" && p.state !== "Choice due");
  }

  // An abandoned event must have no money still held, and all settlements done at the end.
  if (abandoned) {
    ensure(!retained.length);
    if (s.phase === "Abandoned") ensure(!unsettledPayments(s));
  }
}
