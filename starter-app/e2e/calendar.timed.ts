// Timed browser tests for the calendar: deadlines, clocks and the match desk, on a fake clock.
import { expect, test, type Page } from "@playwright/test";
import assert from "node:assert/strict";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { demoTournament } from "../src/app/demo";
import { autoSettleGrace, calendar } from "../src/domain/calendar";
import { apply, blank, project } from "../src/domain/competition";
import { publicBoard } from "../src/processor/organiser";
import { choose, fits } from "./interactions";
import { answerWindow } from "../src/domain/dayCheck";
import { decide, night } from "../tests/helpers/matchNight";
import { termsVersion } from "../src/domain/terms";
// Stops unless the test Firestore emulator is running.
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18588");

// Admin connection to the test emulator, used to write the board and projections.
const db = getFirestore(initializeApp({ projectId: "demo-crinkly-test" }));

// Removes the seeded demo board, so each test's own tournament is the featured one.
test.beforeEach(async () => {
  await db.doc("publicCompetitions/" + demoTournament).delete();
  await db.doc("publicCompetitions/2027-02-08-aabbcc").delete();
});

// Closes the database connection after all the tests finish.
test.afterAll(async () => {
  await db.terminate();
});

// Phone projections follow the same answer window as the trusted domain decisions.
test("players and reserves can see and change their day-before answer on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  let s = night();
  const uid = "demo-player";
  const date = s.monday;
  const seated = s.seats[0];
  const entry = s.entries.find((e) => e.player === seated)!;
  entry.player = uid;
  s.seats[0] = uid;
  s.acknowledgements = s.acknowledgements.map((id) =>
    id === seated ? uid : id,
  );
  const { open, deadline } = answerWindow(s, date);
  const publish = async () => {
    const batch = db.batch();
    batch.set(db.doc("publicCompetitions/" + s.id), publicBoard(s));
    batch.set(db.doc("events/" + s.id + "/entries/" + uid), {
      summary: "Day-before check",
      desk: project(s, "player", uid),
    });
    await batch.commit();
  };
  await publish();
  await signIn(page, "player", "Player");
  await clock(page, open - 1);
  const yes = page.getByRole("button", { name: "I'll be there", exact: true });
  await expect(yes).toHaveCount(0);
  await clock(page, open);
  await expect(yes).toBeEnabled();
  await expect(page.getByText("Answer by 20:00 tonight.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "I can't make it", exact: true }),
  ).toBeEnabled();
  await fits(page);
  s = decide(s, { kind: "attend", date }, open, uid, "player");
  await publish();
  await expect(yes).toBeDisabled();
  await expect(page.getByText(/You said you'll be there/)).toBeVisible();
  s = decide(s, { kind: "cantMakeIt", date }, open + 1, uid, "player");
  await publish();
  await expect(yes).toBeEnabled();
  await expect(page.getByText(/You said you can't make it/)).toBeVisible();
  await clock(page, deadline + 1);
  await expect(yes).toHaveCount(0);

  // Move the same test account to the reserve projection to inspect both standby choices.
  s = night();
  const reserve = s.reserves![0];
  s.entries.find((e) => e.player === reserve)!.player = uid;
  s.reserves![0] = uid;
  await publish();
  await clock(page, open);
  await expect(
    page.getByRole("button", { name: "I can stand by", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Not this time", exact: true }),
  ).toBeEnabled();
  s = decide(s, { kind: "standby", date }, open, uid, "player");
  await publish();
  await expect(page.getByText(/You can stand by/)).toBeVisible();
  await fits(page);

  // This reserve also ticked Tuesday, but both qualifiers are on Monday.
  await clock(page, open + 24 * 60 * 60 * 1000);
  await expect(
    page.getByRole("button", { name: "I can stand by", exact: true }),
  ).toHaveCount(0);
});

// Moves the fake clock to a set time, then tells the page to re-check its state.
async function clock(page: Page, time: number) {
  await page.clock.setFixedTime(time);
  // Simulate a phone returning to the page after a deadline.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
}

// Signs in as a test account by opening the test accounts menu.
async function signIn(page: Page, path: string, name: string) {
  await page.goto("/app/" + path);
  await page.getByRole("button", { name: "Test accounts" }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".authScene")).toHaveCount(0);
}

test("organiser and player phones follow Johannesburg deadlines across rest week", async ({
  page,
  browser,
  baseURL,
}) => {
  // The tournament dates for the test, and the organiser and player who take part.
  const c = calendar("2027-02-08");
  const owner = "demo-organiser",
    uid = "demo-player";

  // Starts the tournament state, with the organiser opening registration.
  let s = apply(
    blank(),
    owner,
    "organiser",
    {
      kind: "create",
      name: "Calendar Cup",
      monday: c.monday,
      allowOverlap: false,
    },
    c.priorityOpen,
  );
  s.prior = [uid];

  // Feed projections only. The independent request test covers persisted timestamps.
  async function publish() {
    const batch = db.batch();
    batch.set(db.doc("publicCompetitions/" + s.id), publicBoard(s));
    batch.set(db.doc("events/" + s.id + "/views/organiser"), {
      summary: "Calendar",
      desk: project(s, "organiser", owner),
    });
    batch.set(db.doc("events/" + s.id + "/entries/" + uid), {
      summary: "Calendar",
      desk: project(s, "player", uid),
    });
    await batch.commit();
  }
  await publish();

  // Opens a narrow player phone set to New York time, to prove deadlines use Johannesburg time.
  const player = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 720 },
    timezoneId: "America/New_York",
  });
  try {
    // Walks the player through the registration windows, one clock step at a time.
    await signIn(player, "player/register", "Player");
    await clock(player, c.priorityOpen - 1);
    await expect(
      player.getByText(/Returning reserve priority opens/),
    ).toBeVisible();
    await clock(player, c.priorityOpen);
    const entry = player.getByLabel("Public player name");
    await expect(entry).toBeVisible();
    await clock(player, c.priorityClose);
    await expect(entry).toBeVisible();
    await clock(player, c.priorityClose + 1);
    await expect(player.getByText(/Public registration opens/)).toBeVisible();
    await clock(player, c.publicOpen);
    await expect(entry).toBeVisible();
    await clock(player, c.close + 1);
    await expect(player.getByText(/Registration closed on/)).toBeVisible();

    // The player joins, then the organiser fills the places.
    s = apply(
      s,
      uid,
      "player",
      {
        kind: "join",
        name: "Morgan",
        knockouts: true,
        terms: termsVersion,
        slots: [0, 1, 2, 3, 4, 5, 6, 7],
      },
      c.publicOpen,
    );
    s = apply(s, owner, "organiser", { kind: "fill" });
    await publish();

    // Opens the organiser desk, then checks the draw button opens at the right time.
    await signIn(page, "organiser/tournament", "Organiser");
    const draw = page.getByRole("button", {
      name: "Close entries and prepare draw",
    });
    await clock(page, c.close);
    await expect(draw).toBeDisabled();
    await clock(page, c.close + 1);
    await expect(draw).toBeEnabled();
    s = apply(s, owner, "organiser", { kind: "draw" }, c.close + 1);
    await publish();

    // The release button opens at the release time, and closes once the swap deadline is missed.
    const release = page.getByRole("button", {
      name: "Approve and publish draw",
    });
    await clock(page, c.release - 1);
    await expect(release).toBeDisabled();
    await clock(page, c.release);
    await expect(release).toBeEnabled();
    await clock(page, c.swapDeadline);
    await expect(release).toBeDisabled();
    await expect(page.getByText(/Publication deadline missed/)).toBeVisible();
    await fits(page);

    // The draw is released, and the player gets one day to confirm.
    await clock(page, c.release);
    s = apply(s, owner, "organiser", { kind: "release" }, c.release);
    await publish();
    const end = c.release + 86400000;
    const confirm = player.getByRole("button", { name: "Confirm my place" });
    await clock(player, end);
    await expect(confirm).toBeEnabled();
    await clock(player, end + 1);
    await expect(player.getByText(/Offer expired/)).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(
      player.getByRole("link", { name: "View qualifier" }),
    ).toHaveCount(0);
    await fits(player);

    // Once the offer expires, the organiser can reoffer the places until the swap deadline.
    const reoffer = page.getByRole("button", {
      name: "Reoffer expired places",
    });
    await clock(page, end + 1);
    await expect(reoffer).toBeVisible();
    await clock(page, c.swapDeadline);
    await expect(reoffer).toHaveCount(0);
    await clock(page, c.swapDeadline + 1);
    await expect(page.getByText(/offer window has closed/)).toBeVisible();

    // The player confirms, then the organiser confirms the samples.
    s = apply(s, uid, "player", { kind: "confirm" }, end);
    s = apply(s, owner, "organiser", { kind: "confirmSamples" });
    await publish();

    // The final lock opens at a set time, so the lock button waits until then.
    const lock = page.getByRole("button", { name: "Lock draw and begin play" });
    await clock(page, c.lock - 1);
    await expect(page.getByText(/The draw locks by itself at/)).toBeVisible();
    await expect(lock).toBeDisabled();
    await clock(page, c.lock);
    await expect(lock).toBeEnabled();
    s = apply(
      s,
      owner,
      "organiser",
      { kind: "incident", reason: "Inspect the table" },
      c.lock,
    );
    await publish();

    // An incident blocks the lock until it is resolved.
    const review = page.getByRole("link", { name: "Resolve open incidents" });
    await expect(review).toHaveAttribute("href", "/app/organiser/review");
    await expect(lock).toBeDisabled();
    await fits(page);

    // Resolves the incident, which unlocks the lock button again.
    s = apply(
      s,
      owner,
      "organiser",
      {
        kind: "resolve",
        id: s.incidents![0].id,
        reason: "Inspection complete",
      },
      c.lock + 1000,
    );
    await publish();
    await expect(lock).toBeEnabled();
    await expect(review).toHaveCount(0);

    // An existing field can still be renamed or sponsored, but not repriced.
    await page.getByRole("link", { name: "Edit tournament" }).click();
    await expect(page.getByText(/Players have entered/)).toBeVisible();
    await expect(page.getByLabel("Tournament name")).toBeEditable();
    await expect(page.getByText("Sponsors", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Entry fee in rand")).toHaveCount(0);
    await fits(page);
    await page.goBack();
    await expect(lock).toBeEnabled();

    // Records a cash prepayment, then cancels the tournament.
    s = apply(
      s,
      owner,
      "organiser",
      { kind: "prepay", seat: 0, reference: "TEST-01" },
      c.lock + 2000,
    );
    s = apply(
      s,
      owner,
      "organiser",
      { kind: "cancel", reason: "Venue unavailable" },
      c.lock + 3000,
    );
    await publish();

    // Refunds must be recorded before the next tournament can start.
    await page.getByRole("button", { name: "Use club week" }).click();
    const next = page.getByRole("button", {
      name: "Create tournament",
    });
    await expect(
      page.getByRole("link", { name: "Record outstanding refunds" }),
    ).toHaveAttribute("href", "/app/organiser/payments");
    await expect(next).toBeDisabled();
    await fits(page);
    s = apply(
      s,
      owner,
      "organiser",
      { kind: "refund", reference: "TEST-01" },
      c.lock + 4000,
    );
    await publish();
    await page.getByLabel("Tournament name").fill("Next Cup");
    await expect(next).toBeEnabled();
  } finally {
    await player.close();
  }
});

test("match desk follows the first break, lag, overnight hold and Friday arrival boundaries", async ({
  page,
}) => {
  const owner = "demo-organiser";
  const c = calendar("2027-02-08");
  let s = apply(
    blank(),
    owner,
    "organiser",
    {
      kind: "create",
      name: "Calendar Cup",
      monday: c.monday,
      allowOverlap: false,
    },
    c.priorityOpen,
  );
  // Applies one organiser action to the tournament state, at an optional time.
  const act = (a: Parameters<typeof apply>[3], at?: number) => {
    s = apply(s, owner, "organiser", a, at);
  };
  act({ kind: "fill" });
  act({ kind: "draw" }, c.close + 1);
  act({ kind: "release" }, c.release);
  act({ kind: "confirmSamples" });
  act({ kind: "lock" }, c.lock);
  const locked = s;

  // Finds a button by its exact name.
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });

  // Saves the public board and the organiser desk to the emulator.
  async function publish() {
    const batch = db.batch();
    batch.set(db.doc("publicCompetitions/" + s.id), publicBoard(s));
    batch.set(db.doc("events/" + s.id + "/views/organiser"), {
      summary: "Clock",
      desk: project(s, "organiser", owner),
    });
    await batch.commit();
  }
  await publish();

  // Opens the organiser desk on a narrow phone.
  await page.setViewportSize({ width: 320, height: 730 });
  await signIn(page, "organiser/tournament", "Organiser");

  // The cash and absent buttons for the first fixture.
  const cash = button("Record R100 cash").first();
  const absent = button("Absent").first();
  await clock(page, c.start - 1);
  await expect(cash).toBeDisabled();
  await expect(absent).toBeDisabled();

  // Checks the cash and absent buttons open at the right times around arrival.
  const { arrival, at: kickoff } = c.slots[0];
  await clock(page, arrival);
  await expect(cash).toBeEnabled();
  await expect(absent).toBeDisabled();
  await clock(page, arrival + 1);
  await expect(cash).toBeEnabled();
  await expect(absent).toBeEnabled();
  await clock(page, arrival + autoSettleGrace + 1);
  await expect(cash).toBeDisabled();
  await fits(page);

  // Marks both players present and paid before kickoff.
  for (const side of ["a", "b"] as const)
    act(
      {
        kind: "attendance",
        fixture: 0,
        side,
        present: true,
        cashReceived: true,
      },
      kickoff - 1000,
    );
  await publish();

  // The first break button opens at kickoff, and closes once the slot has passed.
  const start = button("Start first break");
  await clock(page, kickoff - 1);
  await expect(start).toBeDisabled();
  await clock(page, kickoff);
  await expect(start).toBeEnabled();
  await clock(page, kickoff + 80 * 60000);
  await expect(start).toBeDisabled();
  await expect(page.getByText("Slot closed")).toBeVisible();
  act({ kind: "break" }, kickoff);
  const running = s;
  const end = s.clock!.end;
  await publish();

  // The start lag button opens when the break clock ends.
  await clock(page, end - 1);
  const lag = button(/Time called .*start lag/);
  await expect(lag).toBeDisabled();
  await clock(page, end);
  await expect(lag).toBeEnabled();
  await clock(page, end + 1);
  await expect(
    page.getByRole("checkbox", { name: /shot in progress/ }),
  ).toBeVisible();
  await clock(page, end + 300001);
  await expect(button(/Time called .*suspend play/)).toBeEnabled();
  await expect(
    page.getByRole("checkbox", { name: /shot in progress/ }),
  ).toHaveCount(0);
  act({ kind: "timeout" }, end + 300001);
  await publish();

  // The resume button needs a reason, and closes at the end of play.
  await page.getByLabel("Reason to resume").fill("Table inspected");
  const resume = button("Resume lag");
  await clock(page, c.playEnd - 300000);
  await expect(resume).toBeEnabled();
  await clock(page, c.playEnd - 299999);
  await expect(resume).toBeDisabled();
  s = running;
  act({ kind: "timeout" }, end);
  await publish();

  // The lag decision button opens for a short window, then closes.
  const decides = button(/wins the lag/).first();
  await clock(page, end + 300000);
  await expect(decides).toBeEnabled();
  await clock(page, end + 300001);
  await expect(decides).toBeDisabled();
  await expect(button(/Unresolved .*suspend play/)).toBeEnabled();
  s = locked;

  // Works through the eight qualifiers: absent players, then a vacancy or an approval.
  for (let i = 0; i < 8; i++) {
    const at = c.slots[i].arrival;
    if (i === 0) act({ kind: "check", side: "a", present: false }, at + 1);
    else
      act(
        {
          kind: "attendance",
          fixture: i,
          side: "a",
          present: true,
          cashReceived: true,
        },
        at,
      );
    act({ kind: "check", side: "b", present: false }, at + 1);
    act(
      i === 0
        ? { kind: "vacancy", reason: "Both absent" }
        : { kind: "approve" },
      at + 2,
    );
  }
  await publish();

  // The Friday check-in buttons switch from present to absent at the Friday boundary.
  const bye = page.locator(".caseReview");
  const present = bye.getByRole("button", { name: /check in /i });
  const missing = bye.getByRole("button", { name: /Mark .* absent/ });
  await clock(page, c.knockouts[0].arrival);
  await expect(present).toBeEnabled();
  await expect(missing).toBeDisabled();
  await expect(button(/check in /i).first()).toBeEnabled();
  await expect(absent).toBeDisabled();
  await clock(page, c.knockouts[0].arrival + 1);
  await expect(present).toBeEnabled();
  await expect(missing).toBeEnabled();
  await expect(button(/check in /i).first()).toBeEnabled();
  await expect(absent).toBeEnabled();
  await clock(page, c.knockouts[0].arrival + autoSettleGrace + 1);
  await expect(present).toBeDisabled();
  await expect(button(/check in /i).first()).toBeDisabled();
  await fits(page);

  // Replay the exceptional branches independently of the previous Friday.
  // Replays the qualifiers and the final, with either one finalist or none present.
  function finalWithEntrants(one: boolean) {
    s = locked;
    const vacancy = {
      kind: "vacancy",
      reason: "Both places verified empty",
    } as const;
    for (let i = 0; i < 8; i++) {
      if (i === 0 && one)
        act({
          kind: "attendance",
          fixture: 0,
          side: "a",
          present: true,
          cashReceived: true,
        });
      else act({ kind: "check", side: "a", present: false });
      act({ kind: "check", side: "b", present: false });
      act(i === 0 && one ? { kind: "approve" } : vacancy);
    }
    if (one) act({ kind: "check", side: "a", present: true });
    for (let i = 8; i < 14; i++)
      act(
        one && (i === 8 || i === 12)
          ? { kind: "bye", reason: "Opponent present" }
          : vacancy,
      );
  }

  // Runs the final with one finalist present, which needs a walkover.
  finalWithEntrants(true);
  await publish();

  // The outcome picker opens at the final time, then a walkover needs a reason and a tick.
  await clock(page, c.knockouts[6].at - 1);
  const outcome = page.getByRole("combobox", {
    name: "Eligible finalists present",
  });
  await expect(outcome).toBeDisabled();
  await clock(page, c.knockouts[6].at);
  await choose(page, "Eligible finalists present", /^Only .* present$/);
  await expect(
    page.getByText("The published prize split still applies.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(button("Approve final walkover")).toBeDisabled();
  await page
    .getByLabel("Final review reason")
    .fill("Only one eligible finalist present");
  await page
    .getByRole("checkbox", { name: /I verified finalist attendance/ })
    .check();
  await expect(button("Approve final walkover")).toBeEnabled();
  await fits(page);

  // Runs the final with no finalists present, which needs an abandonment.
  finalWithEntrants(false);
  await publish();
  await page.reload();
  await expect(outcome).toBeEnabled();
  await choose(
    page,
    "Eligible finalists present",
    /^No eligible finalists present$/,
  );
  await expect(
    page.getByText(/Abandon the competition with no title/),
  ).toBeVisible();
  await expect(button("Abandon competition")).toBeDisabled();
  await page
    .getByLabel("Final review reason")
    .fill("Both finalist places reviewed");
  await page
    .getByRole("checkbox", { name: /I verified finalist attendance/ })
    .check();
  await expect(button("Abandon competition")).toBeEnabled();
  await fits(page);
});

test("an abandoned tournament shows the right refund and credit controls on phones", async ({
  page,
  browser,
  baseURL,
}) => {
  // The organiser, the player under test, the Monday date and the reason text.
  const owner = "demo-organiser";
  const uid = "demo-player";
  const monday = "2027-02-08";
  const reason = "Duty official verified both places";

  // The tournament state, which the steps below build up.
  let s = blank();

  // Applies one action. Uses the player's account if a player id is given.
  function act(a: Parameters<typeof apply>[3], player?: string) {
    s = apply(s, player ?? owner, player ? "player" : "organiser", a);
  }

  // Starts the tournament, then adds 16 entrants.
  act({ kind: "create", name: "Calendar Cup", monday, allowOverlap: false });
  for (let i = 0; i < 16; i++) {
    act(
      {
        kind: "join",
        name: "Entrant " + String.fromCharCode(65 + i),
        slots: [Math.floor(i / 2)],
        knockouts: true,
        terms: termsVersion,
      },
      i ? "entrant-" + i : uid,
    );
  }

  // Draws, releases and locks the tournament, with every seat confirmed.
  act({ kind: "draw" });
  act({ kind: "release" });
  for (const id of s.seats) act({ kind: "confirm" }, id);
  act({ kind: "lock" });

  // Both first-round players pay cash and check in.
  for (const seat of [0, 1]) {
    act({ kind: "prepay", seat, reference: "ADV-" + seat });
    act({ kind: "check", side: seat ? "b" : "a", present: true });
  }

  // Picks the side that wins the frames, which is the side not holding seat one.
  const winner = s.seats[0] === uid ? "b" : "a";

  // Plays the first round: two frames to the winner, then approval.
  act({ kind: "break" });
  for (let i = 0; i < 2; i++)
    act({ kind: "frame", side: winner, margin: 3, reason: null });
  act({ kind: "approve" });

  // Clears the remaining qualifier places with vacancies.
  for (let i = 1; i < 8; i++) {
    for (const side of ["a", "b"] as const)
      act({ kind: "check", side, present: false });
    act({ kind: "vacancy", reason });
  }
  act({ kind: "check", side: "a", present: false });
  for (let i = 8; i < 14; i++) act({ kind: "vacancy", reason });
  act({ kind: "finalReview", winner: null, reason });

  // Saves the public board, the organiser desk and this player's desk to the emulator.
  async function publish() {
    const batch = db.batch();
    batch.set(db.doc("publicCompetitions/" + s.id), publicBoard(s));
    batch.set(db.doc("events/" + s.id + "/views/organiser"), {
      summary: "Settlement",
      desk: project(s, "organiser", owner),
    });
    batch.set(db.doc("events/" + s.id + "/entries/" + uid), {
      summary: "Settlement",
      desk: project(s, "player", uid),
    });
    await batch.commit();
  }
  await publish();

  // Opens the payments page on a narrow phone and checks the refund button is there.
  await page.setViewportSize({ width: 320, height: 730 });
  await signIn(page, "organiser/payments", "Organiser");
  await expect(
    page.getByRole("button", { name: /I returned R100 to / }),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: /Record choice confirmed by Entrant A/ })
    .click();
  await choose(page, "Confirmed settlement choice", /R100 manual refund/);

  // The record button stays disabled until the organiser says how the choice was confirmed.
  const record = page.getByRole("button", { name: "Record confirmed choice" });
  await expect(record).toBeDisabled();
  await page
    .getByLabel("How did the player confirm their choice?")
    .fill("Requested in person");
  await expect(record).toBeEnabled();
  await fits(page);

  // Opens the player phone, where the player picks the credit settlement.
  const phone = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 730 },
  });
  try {
    await signIn(phone, "player/entry", "Player");
    await expect(
      phone.getByRole("button", { name: "Confirm choice" }),
    ).toBeDisabled();
    await choose(phone, "Your settlement choice", /R100 credit and priority/);
    await expect(
      phone.getByRole("button", { name: "Confirm credit" }),
    ).toBeEnabled();
    await fits(phone);
    // As with the clock checks, publish projections only. The transaction tests
    // exercise persistence and reject a second settlement for this payment.
    act({ kind: "settlementChoice", choice: "Credit" }, uid);
    await publish();
    await expect(
      phone.getByText(/You have priority registration/),
    ).toBeVisible();
    await expect(record).toHaveCount(0);
    await expect(page.getByText("R100 · Credited")).toBeVisible();
    await fits(phone);
  } finally {
    await phone.close();
  }
});
