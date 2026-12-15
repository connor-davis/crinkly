// Fake data for local testing and the owner trial. Real builds get no fake players.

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

// The eight qualifier matches. Each pair of players comes from the list above.
export const qualifiers = Array.from({ length: 8 }, (_, i) => ({
  id: "Q" + (i + 1),
  day: ["Monday", "Tuesday", "Wednesday", "Thursday"][Math.floor(i / 2)],
  time: i % 2 ? "18:30" : "17:00",
  a: people[2 * i],
  b: people[2 * i + 1],
  x: i % 2 ? 1 : 2,
  y: i % 2 ? 2 : 1,
  status: "Approved",
}));

// The Friday knockout matches. Each one takes its players from the qualifiers or an earlier round.
export const friday = [
  ["Q1", "Q4"],
  ["Q5", "Q8"],
  ["Q3", "Q2"],
  ["Q7", "Q6"],
  ["QF1", "QF2"],
  ["QF3", "QF4"],
  ["SF1", "SF2"],
].map(([left, right], i) => {
  const entrant = (ref: string) => {
    const q = qualifiers.find((f) => f.id === ref);
    return q ? (q.x > q.y ? q.a : q.b) : ref + " winner";
  };
  return {
    id: ["QF1", "QF2", "QF3", "QF4", "SF1", "SF2", "Final"][i],
    day: "Friday",
    time: ["17:30", "18:10", "18:50", "19:30", "20:10", "20:55", "21:40"][i],
    a: entrant(left),
    b: entrant(right),
    x: i === 0 ? 2 : 0,
    y: i === 0 ? 1 : 0,
    status: i === 0 ? "Provisional" : "Scheduled",
  };
});

// A demo copy of the public board, with the qualifiers and the Friday matches.
export const demoBoard = {
  published: true,
  id: demoTournament,
  name: "Demo Cup",
  phase: "Playing",
  monday: "2027-02-08",
  matches: [...qualifiers, ...friday],
};

// The three kinds of signed-in user.
export const roles = ["player", "staff", "organiser"] as const;

// The role type: one of the strings in the roles list.
export type Role = (typeof roles)[number];
