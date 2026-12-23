// Fictional, in-memory fixtures for the offline review. Never imported by the PWA.
import { demoBoard, people, roles } from "../../src/app/demo";
import { blank, apply, project } from "../../src/domain/competition";
import { checkFormat, defaultFormat } from "../../src/domain/format";
import { snapshot } from "../../src/domain/desk";
import { board } from "../../src/app/model";

export const liveId = demoBoard.id,
  openId = "2027-02-15-6abcde",
  drawId = "2027-02-22-55cc11",
  confirmId = "2027-03-01-a1bcde";
export const records = {},
  states = {};
const ids = people.map((_, i) => (i ? "entrant-" + i : "demo-player"));
const sponsors = [
  {
    name: "Break Room Billiards",
    cash: 0,
    multiplier: 1,
    items: [
      { place: 1, what: "Maple cue", count: 1 },
      { place: 2, what: "Chalk set", count: 2 },
    ],
  },
];
const entries = people.map((name, i) => ({
  player: ids[i],
  name,
  id: "entry-" + i,
  available: [0, 1, 2, 3, 4, 5, 6, 7],
  receivedAt: Date.now() - 900000 + i,
  knockouts: true,
  sample: false,
}));
const desk = (s, role) => {
  const check = snapshot.safeParse({
    summary: s.name,
    desk: project(s, role, "demo-" + role),
  });
  if (!check.success)
    throw Error(role + " " + JSON.stringify(check.error.issues.slice(0, 2)));
  return check.data;
};
export function publish(s, banner) {
  const { id, name, monday, phase, format, pot, series, revision } = s;
  const base = "events/" + id;
  if (banner !== undefined) {
    s.bannerVersion = banner ? revision : undefined;
    records[base + "/views/banner"] = { version: revision, image: banner };
  }
  states[id] = s;
  records["publicCompetitions/" + id] = board.parse({
    id,
    name,
    format,
    phase,
    pot,
    monday,
    published: true,
    ...(series ? { series } : {}),
    ...(s.bannerVersion ? { bannerVersion: s.bannerVersion } : {}),
    matches: ["Registration", "Draw review", "Cancelled"].includes(phase)
      ? []
      : s.fixtures,
  });
  records[base + "/views/prizes"] = { monday, pot };
  for (const role of roles)
    records[
      base + (role === "player" ? "/entries/demo-player" : "/views/" + role)
    ] = desk(s, role);
}
function seed(id, name, phase, extra = {}) {
  const monday = id.slice(0, 10),
    format = { ...defaultFormat(monday), sponsors };
  const signups = phase === "Registration",
    playing = phase === "Playing";
  const s = {
    ...blank(),
    id,
    monday,
    name,
    format,
    phase,
    revision: 18,
    entries: signups ? [] : entries,
    seats: signups ? [] : ids,
    fixtures: signups
      ? []
      : demoBoard.matches.map((m) =>
          playing
            ? m
            : {
                ...m,
                x: 0,
                y: 0,
                status: "Scheduled",
                ...(m.id.startsWith("QF")
                  ? {
                      a: "Qualifier winner",
                      b: "Qualifier winner",
                      seats: [-1, -1],
                    }
                  : {}),
              },
        ),
    players: signups ? 0 : 16,
    confirmed: playing ? 16 : 0,
    acknowledgements: playing ? ids : [],
    ...extra,
  };
  publish(s);
}
export function seedClub() {
  records["publicCompetitions/installation"] = { ready: true, demo: false };
  [...people, "Sasha K.", "Jordan V."].forEach((name, i) => {
    const id = ids[i] ?? (i === 16 ? "demo-staff" : "demo-organiser");
    records["members/" + id] = {
      name,
      role: i === 16 ? "staff" : i === 17 ? "organiser" : "player",
      email: id + "@example.test",
    };
  });
  records["club/topTen"] = {
    players: people
      .slice(0, 10)
      .map((name, i) => ({ name, rank: i + 1, titles: 10 - i })),
  };
  records["club/ratings"] = {
    week: "2027-02-08",
    revision: 18,
    played: 8,
    rated: 24,
    players: people.map((name, i) => ({
      name,
      value: 1540 - 9 * i,
      frames: 3,
    })),
  };
  for (const role of ["staff", "organiser"]) {
    const topics = [
      "Getting started",
      "Match desk",
      "Attendance",
      "Results",
      "Tournament setup",
      "Entries",
      "The draw",
      "Table assignments",
      "Payments",
      "Review",
      "Closing the event",
    ];
    records["handbooks/" + role] = {
      edition: role,
      pages: JSON.stringify(
        topics.slice(0, role === "staff" ? 4 : 11).map((title) => ({
          title,
          lead: "Sample " + role + " handbook",
          rows: [],
          parts: [
            [
              "Review the event",
              "Check the tournament name and date before recording a change.",
            ],
            ["Match night", "The match desk shows the next table and players."],
          ],
        })),
      ),
    };
  }
  seed(liveId, "Waterfall Open", "Playing", {
    current: 8,
    paid: people,
    pot: 1600,
    attendance: { "Thabo M.": true, "Kyle B.": true },
    frames: ["a", "b", "a"].map((winner) => ({
      match: "QF1",
      winner,
      margin: 2,
      reason: null,
    })),
    payments: ids.map((player, seat) => ({
      player,
      seat,
      reference: "CLUB-" + (100 + seat),
      amount: 100,
      state: "Received",
    })),
    incidents: [
      {
        id: 1,
        match: "Q2",
        reason: "Table 2 light flickered between frames.",
        decision: "Light checked before the next match.",
      },
    ],
  });
  seed(openId, "Midnight Masters", "Registration");
  // Four byes and split quarter-finals, with a different check-in on the second night.
  const cup = defaultFormat("2027-03-08");
  cup.places = 12;
  cup.balanced = true;
  cup.sponsors = sponsors;
  cup.rounds[0].days = ["2027-03-08", "2027-03-10"];
  const quarters = cup.rounds[1];
  quarters.days = ["2027-03-12", "2027-03-15"];
  quarters.settings = quarters.days.map((date, i) => ({
    date,
    matches: 2,
    minutes: 40,
    tables: 1,
    start: i ? "18:00" : quarters.start,
    finish: i ? "19:20" : quarters.finish,
  }));
  cup.rounds[2].date = cup.rounds[3].date = "2027-03-19";
  seed("2027-03-08-98ab12", "Copper Cup", "Registration", {
    format: checkFormat(cup, "2027-03-08"),
    series: "ab11cd",
  });
  seed(drawId, "Breakers Cup", "Draw review", { series: "ab11cd" });
  seed(confirmId, "Sunday Invitational", "Confirmation", {
    deadlines: ids.map(() => Date.now() + 86400000),
  });
  records["publicSeries/ab11cd"] = {
    id: "ab11cd",
    name: "Waterfall Winter Series",
    tournaments: [drawId, "2027-03-08-98ab12"],
    phase: "Open",
    pot: 1200,
    prizeFee: 100,
    split: demoBoard.format.split,
    standings: people
      .slice(0, 8)
      .map((name, i) => ({ name, wins: 8 - i, frames: 18 - i, lost: 2 + i })),
  };
  records["statements/demo-player"] = {
    [liveId]: {
      revision: 18,
      fee: {
        amount: 100,
        reference: "CLUB-100",
        channel: "Advance cash",
        state: "Received",
        receivedAt: Date.now() - 86400000,
      },
    },
    "2027-01-18-ab1122": {
      revision: 24,
      award: { place: "Runner-up", amount: 500 },
    },
  };
  records["inbox/demo-player/messages/1"] = {
    title: "Your quarter-final is live",
    body: "Waterfall Open · Table 1 against Kyle B.",
    link: "/app/matches/QF1?t=" + liveId,
    read: false,
  };
  records["inbox/demo-player/messages/2"] = {
    title: "Registration opens soon",
    body: "See the dates and prizes for Midnight Masters.",
    link: "/app/player/entry?t=" + openId,
    read: true,
  };
  ["Quarter-final started", "Qualifiers approved", "Draw published"].forEach(
    (description, i) => {
      records["events/" + liveId + "/weeks/2027-02-08/audit/" + i] = {
        description,
        revision: 18 - i,
        actor: "Jordan V.",
        role: "organiser",
      };
    },
  );
}
export function act(user, body) {
  const { action, id, tournament } = body,
    role = records["members/" + user].role;
  const old = states[tournament] ?? blank();
  if (action.kind === "role")
    records["members/" + action.target].role = action.role;
  const s = apply(old, user, role, action, undefined, id, [], Date.now());
  s.revision = old.revision + 1;
  if (s.id) publish(s, action.banner);
  records["requests/" + user] = { id, action, result: s.revision };
  return { revision: s.revision };
}
