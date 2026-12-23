// The input rules for the desk: what each action must look like, and what the desk screen shows.
import { bannerImage } from "./banner";
import { z } from "zod";
import { newSeries } from "./series";
import { sponsors, prizePool, type Sponsor } from "./sponsors";
import { roles } from "../app/demo";
import { match, type Match } from "../app/model";
import { format, prizes as splitPrizes, roundStart } from "./format";
import { termsVersion } from "./terms";
import { confirmedFinalAbsences, correctWarningAction } from "./noShowWarnings";

// Names a player may not use: labels the board gives an empty place, and words the code itself owns.
export const reservedName = (name: string) =>
  ["vacant", "open place", "bye"].includes(name.toLowerCase()) ||
  name.toLowerCase() === "prototype" ||
  Object.getOwnPropertyNames(Object.prototype).some(
    (word) => word.toLowerCase() === name.toLowerCase(),
  );

// A player's display name. It must be 2 to 28 letters, spaces, dots, apostrophes or hyphens.
// Words like "vacant" are refused, so a real player cannot look like an empty seat.
export const playerName = z
  .string()
  .trim()
  .regex(/^[\p{L} .'-]{2,28}$/u)
  .refine((name) => /\p{L}/u.test(name) && !reservedName(name));

// A tournament name. It must be 2 to 40 characters, with no blanks at either end.
export const tournamentName = z.string().trim().min(2).max(40);

// The actions that belong to the whole club, not to one tournament. Their requests carry no tournament.
export const clubActions = [
  "role",
  "correctWarning",
  "create",
  "settleSeries",
  "forgetRequest",
  "forgetCancel",
  "forget",
] as const;

// A seat number in the draw. A bracket has at most sixty-four seats.
const seatNumber = z.int().min(0).max(63);

// A short reason typed by an organiser. It must be 3 to 240 characters.
const explanation = z.string().trim().min(3).max(240);

// A payment reference, such as a bank reference. It is stored in capitals.
export const receiptReference = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._/-]{2,79}$/);

// The reasons a frame can end in an unusual way. These are the only allowed choices.
export const abnormalReasons = [
  "Concession",
  "Early black",
  "Black-ball foul",
  "Unassigned colours",
  "Official ruling",
] as const;

// Every action the desk can take. The 'kind' field picks which shape to check.
export const action = z.discriminatedUnion("kind", [
  // Warning corrections, then role changes.
  correctWarningAction,

  // POPIA removal: a player asks, the player may cancel, and an organiser confirms.
  z.strictObject({ kind: z.literal("forgetRequest") }),
  z.strictObject({ kind: z.literal("forgetCancel") }),
  z.strictObject({
    kind: z.literal("forget"),
    target: z.string().regex(/^[\w-]{1,128}$/),
  }),
  z.strictObject({
    kind: z.literal("role"),
    target: z.string().regex(/^[\w-]{1,128}$/),
    role: z.enum(roles),
  }),

  // Vacancies and byes. Both need a written reason.
  z.strictObject({
    kind: z.literal("vacancy"),
    reason: explanation,
    absent: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal("bye"), reason: explanation }),

  // Final review: pick a winner and note any absent player.
  z.strictObject({
    kind: z.literal("finalReview"),
    winner: z.enum(["a", "b"]).nullable(),
    absent: confirmedFinalAbsences.optional(),
    reason: explanation,
  }),

  // Settlement: a player chooses a refund or a credit, and an organiser records it.
  z.strictObject({
    kind: z.literal("settlementChoice"),
    choice: z.enum(["Refund", "Credit"]),
  }),
  z.strictObject({
    kind: z.literal("recordSettlement"),
    reference: receiptReference,
    choice: z.enum(["Refund", "Credit"]),
    reason: explanation,
  }),

  // Re-check a side's arrival.
  z.strictObject({
    kind: z.literal("recheck"),
    side: z.enum(["a", "b"]),
    reason: explanation,
  }),

  // Record a payment made in advance for a seat, and a request to swap seats.
  z.strictObject({
    kind: z.literal("prepay"),
    seat: seatNumber,
    reference: receiptReference,
  }),
  z.strictObject({
    kind: z.literal("swap"),
    seat: seatNumber,
    reason: explanation.optional(),
  }),

  // Seat swaps: a player answers a proposal, then an organiser reviews it.
  z.strictObject({
    kind: z.literal("respond"),
    proposal: z.int().positive(),
    accept: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("reviewSwap"),
    proposal: z.int().positive(),
    approve: z.boolean(),
    reason: explanation,
  }),

  // Incidents and their resolution, plus lag and correction notes during play.
  z.strictObject({ kind: z.literal("incident"), reason: explanation }),
  z.strictObject({
    kind: z.literal("resolve"),
    id: z.int().positive(),
    reason: explanation,
  }),
  z.strictObject({
    kind: z.literal("lag"),
    winner: z.enum(["a", "b", "unresolved"]),
  }),
  z.strictObject({ kind: z.literal("correction"), reason: explanation }),
  z.strictObject({ kind: z.literal("resume"), reason: explanation }),

  // Match-day actions: attendance and the cash taken for a side.
  z.strictObject({
    kind: z.literal("attendance"),
    fixture: z.int().min(0).max(62),
    cashReceived: z.literal(true).optional(),
    side: z.enum(["a", "b"]),
    present: z.boolean(),
  }),

  // Leaving the competition: withdrawing or declining a place.
  z.strictObject({ kind: z.literal("withdraw") }),
  z.strictObject({
    kind: z.literal("decline"),
    qualifier: z
      .string()
      .regex(/^Q(?:\d{1,2}|F[1-4])$/)
      .nullable(),
  }),

  // Refunds and cancellations. A refund a player asked for is approved or declined first.
  z.strictObject({ kind: z.literal("refund"), reference: receiptReference }),
  z.strictObject({
    kind: z.literal("approveRefund"),
    reference: receiptReference,
  }),
  z.strictObject({
    kind: z.literal("declineRefund"),
    reference: receiptReference,
  }),
  z.strictObject({
    kind: z.literal("cantMakeIt"),
    date: z.iso.date().optional(),
  }),
  ...(["attend", "standby", "skipStandby", "dayCheck"] as const).map((kind) =>
    z.strictObject({ kind: z.literal(kind), date: z.iso.date() }),
  ),
  z.strictObject({ kind: z.literal("autoSettle"), fixture: z.string() }),
  z.strictObject({
    kind: z.literal("reserveHere"),
    uid: z.string().min(1).max(128),
    date: z.iso.date(),
  }),
  // "fund" puts the fees of players already knocked out in the prize fund. Without it the venue keeps them.
  z.strictObject({
    kind: z.literal("cancel"),
    reason: explanation,
    fees: z.literal("fund").optional(),
  }),

  // Close entries. "smaller" lets an organiser draw the players there are, when the places did not fill.
  z.strictObject({
    kind: z.literal("draw"),
    smaller: z.literal(true).optional(),
  }),

  // Move the current match to a new start, with the rest of its day or with every match still to play.
  z.strictObject({
    kind: z.literal("retime"),
    startsAt: z.int().positive(),
    all: z.literal(true).optional(),
    reason: explanation,
  }),

  // Take back the last approved result, so a mistake can be put right.
  z.strictObject({ kind: z.literal("reopen"), reason: explanation }),

  z.strictObject({ kind: z.literal("sponsors"), sponsors }),
  z.strictObject({
    kind: z.literal("edit"),
    banner: bannerImage.nullable().optional(),
    name: tournamentName,
    plan: z
      .strictObject({
        monday: z.iso.date(),
        allowOverlap: z.boolean().optional(),
        format,
      })
      .optional(),
    sponsors: sponsors.optional(),
  }),
  z.strictObject({
    kind: z.literal("settleSeries"),
    series: z.string().regex(/^[a-f0-9]{6}$/),
  }),

  // Creating a tournament, and a player joining it with their name and preferred slots.
  z.strictObject({
    kind: z.literal("create"),
    banner: bannerImage.nullable().optional(),
    fundSequence: z.int().positive().optional(),
    name: tournamentName,
    monday: z.iso.date(),
    allowOverlap: z.boolean(),
    // The format is optional. The worker checks it, and falls back to today's week.
    format: z.unknown().optional(),
    series: z
      .string()
      .regex(/^[a-f0-9]{6}$/)
      .optional(),
    newSeries: newSeries.optional(),
  }),
  z.strictObject({
    kind: z.literal("join"),
    name: playerName,
    preferred: z.int().min(0).max(63).optional(),
    // The worker requires availability unless all four quarter-finals are byes.
    slots: z.array(z.int().min(0).max(63)).max(64),
    knockouts: z.literal(true),
    // The player must agree to the current Terms and Rules every time they enter.
    terms: z.literal(termsVersion),
  }),

  // Steps that need only the kind. They have no other fields.
  ...(
    [
      "fill",
      "break",
      "timeout",
      "rebuild",
      "release",
      "confirm",
      "confirmSamples",
      "reoffer",
      "lock",
      "autoLock",
      "approve",
      "finish",
    ] as const
  ).map((kind) => z.strictObject({ kind: z.literal(kind) })),

  // Check a side in or out for the match, and record cash for a side.
  z.strictObject({
    kind: z.literal("check"),
    side: z.enum(["a", "b"]),
    present: z.boolean(),
  }),
  z.strictObject({ kind: z.literal("cash"), side: z.enum(["a", "b"]) }),

  // One frame result: the margin, and why it ended unusually if it did.
  z.strictObject({
    kind: z.literal("frame"),
    side: z.enum(["a", "b"]),
    margin: z.int().min(0).max(7).nullable(),
    reason: z.enum(abnormalReasons).nullable(),
    lastShot: z.literal(true).optional(),
  }),
]);

// The type of any desk action, worked out from the schema above.
export type Action = z.infer<typeof action>;

// The data the desk screen receives. Most fields are optional, because they show only at some stages.
export const deskView = z.object({
  // The match clock. It is only set while a clock is running.
  clock: z
    .object({ start: z.int(), end: z.int(), lastShot: z.boolean().optional() })
    .optional(),
  lagStarted: z.int().optional(),
  approvalBlocked: z.boolean().optional(),
  revision: z.int(),
  allowOverlap: z.boolean().optional(),
  auditWeeks: z.array(z.iso.date()).optional(),
  phase: z.enum([
    "Setup",
    "Registration",
    "Draw review",
    "Confirmation",
    "Playing",
    "Reconciliation",
    "Complete",
    "Abandoned",
    "Cancelled",
  ]),
  monday: z.string(),
  players: z.number(),
  waiting: z.number(),
  confirmed: z.number(),
  pot: z.number(),
  series: z
    .string()
    .regex(/^[a-f0-9]{6}$/)
    .optional(),
  // What the bar has kept: the venue cut, and the fees of players who did not turn up. Organisers only.
  bar: z.number().optional(),
  // The fees a stopped event gave to the prize fund. Organisers only.
  fundFees: z.number().optional(),
  // The tournament's format, which holds the fee, the day plan and the prize split.
  format: format.optional(),
  fixtures: z.array(match),
  current: z.number(),
  attendance: z.record(z.string(), z.boolean()),
  paid: z.array(z.string()),
  members: z
    .array(
      z.object({
        id: z.string(),
        email: z.string(),
        role: z.enum(roles),
        name: z.string().optional(),
        picture: z.string().optional(),
        // True when the player has asked to be removed and no organiser has confirmed yet.
        requested: z.boolean().optional(),
        // True while a confirmed removal is running, and once it is done.
        erasing: z.boolean().optional(),
        erased: z.boolean().optional(),
      }),
    )
    .optional(),
  activity: z.array(z.string()).optional(),
  entry: z.string().optional(),
  accepted: z.boolean().optional(),
  confirmBy: z.number().optional(),
  priority: z.boolean().optional(),
  expired: z.boolean().optional(),
  declined: z.boolean().optional(),
  reservePosition: z.int().positive().optional(),
  dayChecks: z
    .array(
      z.object({
        date: z.iso.date(),
        open: z.number(),
        deadline: z.number(),
        reserve: z.boolean(),
        answer: z.enum(["yes", "no", "standby", "skip"]).optional(),
      }),
    )
    .optional(),
  venueReserves: z
    .array(
      z.object({
        uid: z.string(),
        name: z.string(),
        date: z.iso.date(),
        here: z.boolean(),
      }),
    )
    .optional(),
  drawChecks: z
    .object({
      seats: z.int(),
      priority: z.int(),
      admittedPriority: z.int(),
      preferred: z.int(),
      matched: z.int(),
      originalCost: z.number(),
      currentCost: z.number(),
    })
    .optional(),
  myPaid: z.boolean().optional(),
  advanceOptions: z
    .array(z.object({ seat: seatNumber, name: z.string() }))
    .optional(),
  mySettlement: z
    .enum(["Choose", "Refund due", "Refunded", "Credit"])
    .optional(),
  myCredit: z.boolean().optional(),
  // What the player's entry credit is worth in rand.
  myCreditAmount: z.int().optional(),
  creditArrivals: z.array(z.string()).optional(),
  creditBalances: z
    .array(z.object({ name: z.string(), week: z.iso.date(), amount: z.int() }))
    .optional(),
  choices: z
    .array(z.object({ seat: z.number(), label: z.string() }))
    .optional(),
  swaps: z
    .array(
      z.object({
        proposal: z.number(),
        left: seatNumber.optional(),
        right: seatNumber.optional(),
        leftWhen: z.string().optional(),
        rightWhen: z.string().optional(),
        from: z.string(),
        to: z.string(),
        state: z.string(),
        incoming: z.boolean(),
        reason: z.string(),
        decision: z.string(),
      }),
    )
    .optional(),
  issues: z
    .array(
      z.object({
        id: z.number(),
        match: z.string(),
        reason: z.string(),
        decision: z.string(),
      }),
    )
    .optional(),
  ledger: z
    .array(
      z.object({
        name: z.string(),
        qualifier: z.string(),
        amount: z.number(),
        reference: z.string(),
        state: z.string(),
        source: z.literal("Credit").optional(),
      }),
    )
    .optional(),
  roster: z
    .array(
      z.object({
        name: z.string(),
        seat: z.number(),
        confirmed: z.boolean(),
        paid: z.boolean(),
      }),
    )
    .optional(),
  reservesList: z.array(z.string()).optional(),
  scoreSheet: z
    .array(z.object({ winner: z.string(), detail: z.string() }))
    .optional(),
  offers: z
    .array(
      z.object({
        name: z.string(),
        qualifier: z.string(),
        confirmed: z.boolean(),
        deadline: z.number(),
        declined: z.boolean().optional(),
      }),
    )
    .optional(),
  seat: z.string().optional(),
  seatWhen: z.string().optional(),
});

// The type of the desk data, worked out from deskView.
export type Desk = z.infer<typeof deskView>;

// Checks whether an advance payment can be recorded for a seat.
// The match must be scheduled and not on hold, and attendance must not be set yet.
export function canRecordAdvance(d: Desk, seat: number) {
  // The next match that seat plays, and which side of it the seat is on.
  const m = d.fixtures.find(
    (f) => f.status !== "Approved" && f.seats.includes(seat),
  );
  const side = m?.seats[0] === seat ? "a" : "b";
  return (
    (d.phase === "Confirmation" || d.phase === "Playing") &&
    m?.status === "Scheduled" &&
    (!m.hold || (m.hold === "Bye review" && !m.empty?.includes(side))) &&
    !d.creditArrivals?.includes(m[side]) &&
    (d.attendance[m[side]] === undefined ||
      (d.attendance[m[side]] === true && !d.paid.includes(m[side])))
  );
}

// Checks whether an organiser can correct a player's arrival for the current match.
// Only allowed while playing, for a player marked absent who has already paid.
export function canCorrectArrival(d: Desk, side: "a" | "b") {
  const m = d.fixtures[d.current];
  return (
    d.phase === "Playing" &&
    !!d.format &&
    d.current < roundStart(d.format, 2) &&
    m?.id !== "Final" &&
    !!m &&
    !d.clock &&
    !m.x &&
    !m.y &&
    !m.empty?.includes(side) &&
    ((m.status === "Scheduled" &&
      !m.outcome &&
      (!m.hold ||
        m.hold === "Vacant" ||
        (m.hold === "Decision required" && m.empty?.length === 1))) ||
      (m.status === "Provisional" && m.outcome === "Walkover" && !m.hold)) &&
    d.attendance[m[side]] === false &&
    (d.format.fee === 0 || d.paid.includes(m[side]))
  );
}

// A saved snapshot: a short summary, plus the desk data when it is included.
export const snapshot = z.object({
  summary: z.string(),
  desk: deskView.optional(),
});

// Whether the app is set up ready, and whether it is running in demo mode.
export const installation = z.object({ ready: z.boolean(), demo: z.boolean() });

// A rating report for one week: how many players were rated and how many frames were played.
export const ratingReport = z.object({
  week: z.string(),
  revision: z.number(),
  // The action that saved this table. Every running tournament writes to the same one.
  operation: z.string().optional(),
  rated: z.int(),
  played: z.int(),
  players: z.array(
    z.object({ name: z.string(), value: z.number(), frames: z.int() }),
  ),
});

// The prize money for each place, from the pool and the split. See format.ts for the rounding.
export const prizes = splitPrizes;

// Works out the prizes for the event. A vacant final pays nothing.
// A walkover final still pays the split.
export function eventPrizes(
  pot: number,
  split: readonly number[],
  final?: Match,
  sponsors?: readonly Sponsor[],
  fee = 100,
  carryIn = 0,
) {
  if (
    final?.id === "Final" &&
    final.status === "Approved" &&
    final.outcome === "Vacancy"
  )
    return { champion: 0, runnerUp: 0, semi: 0, quarter: 0, carry: 0 };
  return prizes(prizePool(pot, sponsors, carryIn), split, fee);
}
