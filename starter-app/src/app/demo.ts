// Fake data for local testing and the owner trial. Real builds get no fake players.
import {
  dayName,
  defaultFormat,
  feedersOf,
  knockoutTimes,
  roundSize,
  slots,
} from "../domain/format";

// The id of the demo tournament: its Monday, then six hex digits.
export const demoTournament = "2027-02-08-5eed01";

// True for real hosted builds. These builds must never show fake players.
const hostedBuild =
  import.meta.env?.MODE === "release" || import.meta.env?.MODE === "rehearsal";

// Fake player names. The owner trial uses generic names, and hosted builds start with none.
export const people: string[] =
  import.meta.env?.MODE === "owner-trial"
    ? Array.from(
        { length: 16 },
        (_, i) => "Player " + String.fromCharCode(65 + i),
      )
    : hostedBuild
      ? []
      : [
          "Thabo M.",
          "Alex W.",
          "Lerato N.",
          "Ethan K.",
          "Priya S.",
          "Sipho J.",
          "Mia D.",
          "Kyle B.",
          "Jamie L.",
          "Aisha P.",
          "Neo T.",
          "Sam R.",
          "Nandi Z.",
          "Chris V.",
          "Luke F.",
          "Zoe C.",
        ];

// The format of the demo tournament: today's week.
export const demoFormat = defaultFormat("2027-02-08");

// The qualifier matches. Each pair of players comes from the list above.
export const qualifiers = Array.from(
  { length: roundSize(demoFormat, 0) },
  (_, i) => ({
    id: "Q" + (i + 1),
    day: dayName(slots(demoFormat)[i].date),
    time: slots(demoFormat)[i].time,
    a: people[2 * i],
    b: people[2 * i + 1],
    x: i % 2 ? 1 : 2,
    y: i % 2 ? 2 : 1,
    seats: [2 * i, 2 * i + 1] as [number, number],
    slot: i,
    status: "Approved",
  }),
);

// The knockout matches. Each one takes its players from the qualifiers or an earlier round.
// The first of them has been played and awaits its approval.
const earlier = (ref: string) => {
  const q = qualifiers.find((f) => f.id === ref);
  return q
    ? { name: q.x > q.y ? q.a : q.b, seat: q.seats[q.x > q.y ? 0 : 1] }
    : { name: ref + " winner", seat: -1 };
};
export const friday = knockoutTimes(demoFormat).map((k, i) => {
  const [left, right] = feedersOf(demoFormat, k.id).map(earlier);
  return {
    id: k.id,
    day: dayName(k.date),
    time: k.time,
    a: left.name,
    b: right.name,
    x: i === 0 ? 2 : 0,
    y: i === 0 ? 1 : 0,
    seats: [left.seat, right.seat] as [number, number],
    status: i === 0 ? "Provisional" : "Scheduled",
  };
});

// A demo copy of the public board, with the qualifiers and the knockout matches.
export const demoBoard = {
  published: true,
  id: demoTournament,
  name: "Demo Cup",
  phase: "Playing",
  monday: "2027-02-08",
  format: demoFormat,
  matches: [...qualifiers, ...friday],
};

// The three kinds of signed-in user.
export const roles = ["player", "staff", "organiser"] as const;

// The role type: one of the strings in the roles list.
export type Role = (typeof roles)[number];
