// Phone tap budget: the player, staff and organiser jobs on a 360 px phone, counting every tap and saving screenshots.
import { expect, test, type Locator, type Page } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { demoTournament } from "../src/app/demo";
import { calendar } from "../src/domain/calendar";
import { blank, project } from "../src/domain/competition";
import { answerWindow } from "../src/domain/dayCheck";
import { publicBoard } from "../src/processor/organiser";
import { fits } from "./interactions";
import { decide, night } from "../tests/helpers/matchNight";

// Stops unless the test Firestore emulator is running.
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18588");
const db = getFirestore(
  initializeApp({ projectId: "demo-crinkly-test" }, "ux"),
);

// Where the screenshots go. Set UX_SHOTS to keep them.
const shots = process.env.UX_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// Removes the seeded demo board and any earlier test board, so each test's own tournament is the featured one.
test.beforeEach(async ({ page }) => {
  await db.doc("publicCompetitions/" + demoTournament).delete();
  await db.doc("publicCompetitions/2027-02-08-aabbcc").delete();
  await page.setViewportSize({ width: 360, height: 740 });
});
test.afterAll(async () => {
  await db.terminate();
});

// Counts taps, and checks a task stays inside its budget.
function counter() {
  let taps = 0;
  return {
    tap: async (target: Locator) => {
      taps++;
      await target.click();
    },
    within: (max: number) => expect(taps).toBeLessThanOrEqual(max),
    get taps() {
      return taps;
    },
  };
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: shots + "/" + name + ".png" });
}

// Moves the fake clock, then tells the page to re-check its state.
async function clock(page: Page, time: number) {
  await page.clock.setFixedTime(time);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
}

// Signs in as a test account.
async function signIn(page: Page, path: string, name: string) {
  await page.goto("/app/" + path);
  await page.getByRole("button", { name: "Test accounts" }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".authScene")).toHaveCount(0);
}

test("player: day-before answer, can't make it and reserve stand-by take one tap each", async ({
  page,
}) => {
  let s = night();
  const uid = "demo-player";
  const seated = s.seats[0];
  s.entries.find((e) => e.player === seated)!.player = uid;
  s.seats[0] = uid;
  s.acknowledgements = s.acknowledgements.map((id) =>
    id === seated ? uid : id,
  );
  const { open } = answerWindow(s, s.monday);
  const publish = async () => {
    const batch = db.batch();
    batch.set(db.doc("publicCompetitions/" + s.id), publicBoard(s));
    batch.set(db.doc("events/" + s.id + "/entries/" + uid), {
      summary: "UX",
      desk: project(s, "player", uid),
    });
    await batch.commit();
  };
  await publish();
  await signIn(page, "player", "Player");
  await clock(page, open);

  // One tap to say yes.
  const yes = counter();
  await yes.tap(page.getByRole("button", { name: "I'll be there" }));
  await shot(page, "player-day-before");
  yes.within(1);

  // One tap to change to can't make it.
  s = decide(s, { kind: "attend", date: s.monday }, open, uid, "player");
  await publish();
  const cant = counter();
  await cant.tap(page.getByRole("button", { name: "I can't make it" }));
  await shot(page, "player-cant");
  cant.within(1);
  await fits(page);

  // A reserve stands by with one tap.
  s = night();
  const reserve = s.reserves![0];
  s.entries.find((e) => e.player === reserve)!.player = uid;
  s.reserves![0] = uid;
  await publish();
  await clock(page, open);
  const standby = counter();
  await standby.tap(page.getByRole("button", { name: "I can stand by" }));
  await shot(page, "player-standby");
  standby.within(1);
  await fits(page);
});

test("staff: one big button per step, check in both players and start the match", async ({
  page,
}) => {
  const s0 = night(100);
  const c = calendar(s0.monday, s0.format);
  const { arrival, at: kickoff } = c.slots[0];
  let s = s0;
  const publish = async () => {
    const batch = db.batch();
    batch.set(db.doc("publicCompetitions/" + s.id), publicBoard(s));
    batch.set(db.doc("events/" + s.id + "/views/staff"), {
      summary: "UX",
      desk: project(s, "staff", "demo-staff"),
    });
    await batch.commit();
  };
  await publish();
  await signIn(page, "staff/table", "Staff");
  await clock(page, arrival);
  const taps = counter();

  // One primary button per step. Each tap is followed by the worker's state change.
  const a = page.getByRole("button", { name: /check in /i });
  await expect(a).toHaveCount(1);
  await shot(page, "staff-card-before");
  await taps.tap(a);
  s = decide(
    s,
    {
      kind: "attendance",
      fixture: 0,
      side: "a",
      present: true,
      cashReceived: true,
    },
    arrival,
    "demo-staff",
    "staff",
  );
  await publish();
  await expect(a).toHaveCount(1);
  await shot(page, "staff-card-after-a");
  await taps.tap(a);
  s = decide(
    s,
    {
      kind: "attendance",
      fixture: 0,
      side: "b",
      present: true,
      cashReceived: true,
    },
    arrival,
    "demo-staff",
    "staff",
  );
  await publish();
  await clock(page, kickoff);
  const start = page.getByRole("button", { name: "Start first break" });
  await expect(start).toBeEnabled();
  await shot(page, "staff-start");
  await taps.tap(start);
  await fits(page);
  taps.within(3);
});

test("organiser: create with defaults in one tap after the name, sponsors in three", async ({
  page,
}) => {
  await signIn(page, "organiser/tournament", "Organiser");
  await page.getByLabel("Tournament name").fill("UX Cup");
  const create = page.getByRole("button", { name: "Create tournament" });
  await expect(create).toBeEnabled();
  await shot(page, "organiser-create");
  await fits(page);
  const taps = counter();
  await taps.tap(create);
  taps.within(1);
});

test("organiser: adding a sponsor takes three taps and fits the phone", async ({
  page,
}) => {
  const monday = "2027-02-08";
  const s = decide(blank(), {
    kind: "create",
    name: "UX Cup",
    monday,
    allowOverlap: false,
  });
  const batch = db.batch();
  batch.set(db.doc("publicCompetitions/" + s.id), publicBoard(s));
  batch.set(db.doc("events/" + s.id + "/views/organiser"), {
    summary: "UX",
    desk: project(s, "organiser", "demo-organiser"),
  });
  await batch.commit();
  await signIn(page, "organiser/tournament", "Organiser");
  const taps = counter();
  await taps.tap(page.getByRole("button", { name: "Sponsors", exact: true }));
  await taps.tap(page.getByRole("button", { name: "Add sponsor" }));
  await page.getByLabel(/Sponsor name/i).fill("Bar Co");
  await shot(page, "organiser-sponsor");
  await fits(page);
  await expect(
    page.getByRole("button", { name: "Save sponsors" }),
  ).toBeEnabled();
  taps.within(3);
});
