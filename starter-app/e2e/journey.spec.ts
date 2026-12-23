// Journey tests: walk the whole app from first setup, through a tournament, to a new draw.
import { membersPath } from "../src/app/paths";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import assert from "node:assert/strict";
import { finishedPhases } from "../src/domain/tournaments";
import { seedHandbooks } from "../scripts/handbooks";
import { existsSync } from "node:fs";
import { choose, fits, googleAccount } from "./interactions";

assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18588");
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:19098");

// Admin connection to the test emulator, used to check the saved data.
const db = getFirestore(initializeApp({ projectId: "demo-crinkly-test" }));

// Closes the database connection after the journey finishes.
test.afterAll(async () => {
  await db.terminate();
});

// Test email accounts for the owner, the staff member, and the entrant.
const owner = "new-owner@example.test",
  official = "staff@example.test",
  entrantEmail = "player@example.test";

// Signs in with a Google account that already exists in the emulator.
async function returning(page: Page, email: string) {
  const popup = page.waitForEvent("popup");
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  const enter = page.getByRole("button", { name: "Continue with Google" });
  if (touch) await enter.tap();
  else await enter.click();
  const provider = await popup;
  await expect(provider).toHaveURL(/^http:\/\/127\.0\.0\.1:19098\//);
  const account = provider
    .locator(".js-reuse-account")
    .filter({ has: provider.getByText(email, { exact: true }) });
  // The emulator can miss a tap made the moment its list appears, so tap again if it stays open.
  await expect(async () => {
    if (!provider.isClosed())
      await (touch
        ? account.tap({ timeout: 3000 })
        : account.click({ timeout: 3000 }));
    await expect
      .poll(() => provider.isClosed(), {
        message: "The emulator account picker must close",
        timeout: 3000,
      })
      .toBe(true);
  }).toPass({ timeout: 20000 });
  await expect(page.locator(".authScene")).toHaveCount(0);
}

// Opens the account page, signs in with Google, and joins the championship.
async function join(page: Page, email: string) {
  await page.goto("http://127.0.0.1:5183/app/account");
  await googleAccount(page, email);
  await page
    .getByRole("checkbox", { name: "I confirm I am 18 or older" })
    .click();
  await page.getByRole("button", { name: "Join championship" }).click();
  await page.getByText("Skip tour").click();
}

// The document of the tournament that is still running, so the tests can read its private state.
async function liveTournament() {
  const found = await db
    .collection("tournaments")
    .where("phase", "not-in", finishedPhases)
    .get();
  expect(found.size).toBe(1);
  return found.docs[0].ref;
}

// Types a name into the create form, then creates the tournament on the default Monday.
async function createTournament(page: Page, name: string) {
  await page.getByLabel("Tournament name").fill(name);
  await page.getByRole("button", { name: "Use club week" }).click();
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("button", { name: "Add place", exact: true }).click();
  await page.getByRole("button", { name: "70 / 30" }).click();
  await page.getByRole("button", { name: "Create tournament" }).click();
}

// Runs first-time setup: claim the owner, create the competition and assign staff.
async function setup(page: Page, browser: Browser) {
  // Checks the database is empty before setup starts.
  const secret = db.doc("internal/setup");
  expect((await db.collection(membersPath).limit(1).get()).empty).toBe(true);
  expect((await db.collection("tournaments").limit(1).get()).empty).toBe(true);
  expect((await db.collection("history").limit(1).get()).empty).toBe(true);

  // Only provision installation records. Users, grants and events go through the UI.
  const batch = db.batch();
  batch.create(secret, { ownerEmail: owner });
  batch.create(db.doc("publicCompetitions/installation"), {
    ready: false,
    published: true,
    demo: false,
  });
  await batch.commit();
  await seedHandbooks(db);

  // Marks the page if the app shell appears too early, during setup.
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector(".appFrame"))
        document.documentElement.dataset.sawShell = "yes";
    }).observe(document, { subtree: true, childList: true });
  });
  await page.goto("/app/setup");
  await expect(page.getByText("Set up Crinkly")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-saw-shell",
    "yes",
  );

  // Signs in as the owner and completes setup.
  await googleAccount(page, owner);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-saw-shell",
    "yes",
  );
  await expect(page.getByLabel("Setup code")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Complete setup", exact: true })
    .click();
  await expect(page).toHaveURL(/organiser\/tournament/);
  expect((await secret.get()).exists).toBe(false);
  await expect(
    page.getByText("Set up the competition", { exact: true }),
  ).toBeVisible();
  await page.getByText("Skip tour").click();
  await expect(
    page.getByRole("heading", { name: "Tournament details", level: 2 }),
  ).toBeVisible();
  // Checks the ratings guide opens, but only when the private guide file exists.
  if (existsSync("../project/revised/Crinkly-Ratings.html")) {
    await page.goto("/app/organiser/ratings");
    await page.getByRole("button", { name: "How ratings work" }).click();
    const guide = page.frameLocator(
      'iframe[title="Interactive ratings guide"]',
    );
    await expect(guide.locator("#historyTitle")).toHaveText(
      "Historical ratings",
    );
    await guide.getByRole("button", { name: "Loss", exact: true }).click();
    await expect(guide.locator("#returnRating")).toHaveText("1467.65");
    await page.getByRole("button", { name: "Close", exact: true }).click();
  }

  // Joins the staff member and the entrant, then gives the staff member the staff role.
  await page.goto("/app/organiser/users");
  for (const email of [official, entrantEmail]) {
    const person = await browser.newPage({
      viewport: { width: 320, height: 720 },
    });
    try {
      await join(person, email);
      const row = page.locator(".memberRow").filter({ hasText: email });
      await expect(row).toBeVisible();
      if (email === official) {
        await choose(page, "Role for " + email, /Staff/);
        await row.getByText("Save role").click();
        await expect(page.getByText(/Saved · Update #\d+/)).toBeVisible();
        await person.goto("http://127.0.0.1:5183/app/staff/table");
        await expect(
          person.getByText(/organiser starts the next competition/),
        ).toBeVisible();
      }
    } finally {
      await person.close();
    }
  }
}

// Runs one whole competition: registration, draw, scoring, reconciliation and archive.
async function tournament(page: Page, browser: Browser) {
  await page.goto("/app/organiser/tournament");

  // Clicks through the tournament steps in order, from registration to lock.
  for (const label of [
    "Create tournament",
    "Fill with sample players",
    "Close entries and prepare draw",
    "Approve and publish draw",
    "Confirm sample players",
    "Lock draw and begin play",
  ]) {
    if (label.includes("sample players"))
      await page.getByRole("button", { name: "Test tools" }).click();
    if (label === "Create tournament") {
      await page.getByLabel("Tournament name").fill("Journey Cup");
      await page.getByRole("button", { name: "Use club week" }).click();
      await page.getByRole("button", { name: "More options" }).click();
      await page
        .getByRole("button", { name: "Add place", exact: true })
        .click();
      await page.getByRole("button", { name: "70 / 30" }).click();
    }
    await page.getByRole("button", { name: label }).click();
    if (label === "Create tournament") {
      await expect(page.getByText(/Saved · Update #\d+/)).toBeVisible();
      await page.getByRole("link", { name: "Review decisions" }).click();
      // A staff member on a phone submits an incident while the organiser is offline.
      const duty = await browser.newPage();
      try {
        await duty.goto("http://127.0.0.1:5183/app/schedule");
        await expect(
          duty.getByRole("heading", { name: "Playing schedule" }),
        ).toBeVisible();
        await duty.goto("http://127.0.0.1:5183/app/staff/incidents");
        await returning(duty, official);
        await expect(duty.getByLabel("Incident details")).toBeEnabled();
        // Leave the organiser offline until the submitted request survives a reload.
        await page.goto("about:blank");
        await duty.context().setOffline(true);
        await expect(duty.getByText("Offline · Draft only")).toBeVisible();
        await duty.getByLabel("Incident details").fill("Check table condition");
        await expect(
          duty.getByRole("button", { name: "Submit incident" }),
        ).toBeDisabled();
        await duty.context().setOffline(false);
        await expect(duty.getByLabel("Incident details")).toHaveValue(
          "Check table condition",
        );
        await duty.getByRole("button", { name: "Submit incident" }).click();
        await expect(duty.getByText(/Submitted · Waiting/)).toBeVisible();
        await duty.reload();
        await expect(duty.getByText(/Submitted · Waiting/)).toBeVisible();
        await expect(
          duty.getByRole("button", { name: "Submit incident" }),
        ).toBeDisabled();
        await page.goto("/app/organiser/review");
        await expect(duty.getByText(/Saved · Update #\d+/)).toBeVisible();
        await expect(
          duty.getByText("Check table condition", { exact: true }),
        ).toHaveCount(1);
      } finally {
        await duty.close();
      }
      await expect(
        page.getByText("Check table condition", { exact: true }),
      ).toBeVisible();
      // Counts the incidents saved in the season record.
      const incidentCount = async () =>
        (await (await liveTournament()).get()).get("incidents").length;
      expect(await incidentCount()).toBe(1);
      await page.getByLabel("Resolution").fill("Checked by duty official");
      await page.context().setOffline(true);
      await expect(page.getByText("Offline · Draft only")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Record resolution" }),
      ).toBeDisabled();
      await page
        .getByLabel("Incident details")
        .fill("Separate equipment issue");
      await expect(
        page.getByRole("button", { name: "Submit incident" }),
      ).toBeDisabled();
      await page.context().setOffline(false);
      await expect(
        page.getByRole("button", { name: "Submit incident" }),
      ).toBeEnabled();
      expect(await incidentCount()).toBe(1);
      await page.getByRole("button", { name: "Submit incident" }).click();
      await expect(page.getByLabel("Incident details")).toHaveValue("");
      await expect(
        page.getByText("Separate equipment issue", { exact: true }),
      ).toHaveCount(1);
      expect(await incidentCount()).toBe(2);
      const issue = page
        .locator(".recordLine")
        .filter({ hasText: "Separate equipment issue" });
      await issue.getByLabel("Resolution").fill("Equipment checked");
      await issue.getByRole("button", { name: "Record resolution" }).click();
      await expect(
        issue.getByText("Reviewed · Equipment checked"),
      ).toBeVisible();
      await expect(page.getByLabel("Resolution")).toHaveValue(
        "Checked by duty official",
      );
      await page.getByRole("button", { name: "Record resolution" }).click();
      await expect(
        page.getByText(/Reviewed · Checked by duty official/),
      ).toBeVisible();
      await page.goto("/app/organiser/tournament");
      // The entrant registers for a Q1 place on a narrow phone.
      const entrant = await browser.newPage({
        viewport: { width: 320, height: 720 },
      });
      try {
        await entrant.goto("http://127.0.0.1:5183/app/player/register");
        await returning(entrant, entrantEmail);
        const name = entrant.getByLabel("Public player name");
        await expect(name).toHaveAccessibleDescription(
          /nickname.*match times and scores/,
        );
        await name.fill("Open place");
        await expect(entrant.getByText(/Choose a name of/)).toBeVisible();
        await name.fill("Morgan");
        await entrant.getByRole("checkbox", { name: /Mon 17:00/ }).click();
        await entrant
          .getByRole("checkbox", { name: /I can check in on Friday/ })
          .click();
        await entrant
          .getByRole("checkbox", { name: /I agree to the Terms/ })
          .click();
        await fits(entrant);
        await entrant.getByRole("button", { name: "Submit entry" }).click();
        await expect(
          entrant.getByText(/Entry received. Waiting/),
        ).toBeVisible();
      } finally {
        await entrant.close();
      }
    }

    // Checks the 16 players are allocated before the draw can be published.
    if (label === "Close entries and prepare draw") {
      await page.getByRole("button", { name: "Allocation checks" }).click();
      await expect(page.getByText(/16 unique players/)).toBeVisible();
      await fits(page);
    }

    // A qualifier declines the place, and the reserve count moves up.
    if (label === "Approve and publish draw") {
      await expect(page.getByText(/0 of 16 confirmed/)).toBeVisible();
      const entrant = await browser.newPage({
        viewport: { width: 320, height: 720 },
      });
      try {
        await entrant.goto("http://127.0.0.1:5183/app/player/entry");
        await returning(entrant, entrantEmail);
        await expect(entrant.getByText("Your qualifier · Q1")).toBeVisible();
        await entrant.getByRole("button", { name: "Decline offer" }).click();
        await entrant.getByRole("button", { name: "Confirm decline" }).click();
        await expect(entrant.getByText(/You left the draw/)).toBeVisible();
        await expect(
          page.getByText(/\b0 confirmed · 3 reserves/),
        ).toBeVisible();
      } finally {
        await entrant.close();
      }
    }
  }

  // Records cash and absences for the first two matches.
  for (let i = 0; i < 2; i++) {
    await page.getByText("Record R100 cash").first().click();
    await page
      .getByRole("button", { name: "Absent", exact: true })
      .first()
      .click();
  }

  // Corrects the two absences, using the arrival evidence and a verification tick.
  for (let i = 0; i < 2; i++) {
    const correction = page.getByRole("button", { name: "Correct an absence" });
    if ((await correction.getAttribute("aria-expanded")) !== "true")
      await correction.click();
    await page
      .getByLabel("Arrival evidence")
      .fill("Signed attendance sheet at 17:00");
    const correct = page
      .getByRole("button", { name: /^Correct arrival for / })
      .first();
    await expect(correct).toBeDisabled();
    await page.getByRole("checkbox", { name: /I verified arrival/ }).check();
    await correct.click();
    if (!i) await expect(page.getByText(/advances by walkover/)).toBeVisible();
  }

  // Starts the first break, then scores a frame that ends on an abnormal finish.
  await page.getByRole("button", { name: "Start first break" }).click();
  await expect(page.getByRole("timer", { name: "Regulation" })).toBeVisible();
  await page.getByRole("button", { name: "Next shot" }).click();
  await page.reload();
  await expect(page.getByRole("timer", { name: "Regulation" })).toBeVisible();
  await choose(page, "Balls remaining", /^Abnormal finish$/);
  await choose(page, "Reason", /^Early black$/);
  await page
    .getByRole("button", { name: / wins$/ })
    .last()
    .click();
  await expect(page.getByRole("heading", { name: "Frame 2" })).toBeVisible();
  const note = page.getByLabel("Correction reason");
  await expect(note).toBeEnabled();
  await note.fill("Official recorded the wrong finish");
  await expect(note).toHaveValue("Official recorded the wrong finish");
  await page.getByRole("button", { name: "Remove last frame" }).click();
  await expect(
    page.getByRole("heading", { name: "Frame record" }),
  ).toBeHidden();
  for (let i = 0; i < 2; i++) {
    await expect(
      page.getByRole("heading", { name: "Frame " + (i + 1) }),
    ).toBeVisible();
    await choose(page, "Balls remaining", /^2$/);
    await page
      .getByRole("button", { name: / wins$/ })
      .first()
      .click();
  }

  // Lose the verification response after the approval commit. Keep the actual
  // request, receipt and result in the isolated emulator.
  let approvals = 0,
    interruptions = 0;
  const commits = /documents:commit/;
  await page.route(commits, async (route) => {
    const body = route.request().postDataJSON();
    if (
      body?.writes?.some(
        (w: any) =>
          w.update?.fields?.action?.mapValue?.fields?.kind?.stringValue ===
            "approve" && w.update?.name.includes("/operations/"),
      )
    )
      approvals++;
    if (
      approvals &&
      interruptions < 2 &&
      body?.writes?.some((w: any) => w.verify?.includes("/operations/"))
    ) {
      interruptions++;
      return route.fulfill({
        status: 403,
        json: {
          error: {
            code: 403,
            status: "PERMISSION_DENIED",
            message: "Rehearsal read interrupted",
          },
        },
      });
    }
    return route.continue();
  });

  // Approves the result, even though the first replies fail, and checks nothing is repeated.
  await page.getByText("Approve result").click();
  await page.getByText("Confirm approval").click();
  await expect(page.getByText("Q2 · Monday 18:30")).toBeVisible();
  await expect(page.getByText(/Do not repeat the action/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Absent", exact: true }).first(),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Check saved records" }).click();
  await expect(page.getByText(/Do not repeat the action/)).toBeHidden();
  expect(interruptions).toBe(2);
  expect(approvals).toBe(1);
  await page.unroute(commits);

  // Checks the absent player is removed from payments, then confirms a vacancy for them.
  const absent = page.getByRole("button", { name: "Absent", exact: true });
  const absentName = await page
    .locator(".checkLine strong")
    .first()
    .innerText();
  await absent.first().click();
  await expect(absent).toHaveCount(1);
  await page.goto("/app/organiser/payments");
  await page.getByRole("combobox", { name: "Confirmed player" }).click();
  const options = page.getByRole("option");
  await expect(options.filter({ hasText: " · Q2" })).toHaveCount(1);
  await expect(options.filter({ hasText: absentName + " · Q2" })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  await page.goto("/app/organiser/tournament");
  await absent.click();
  await expect(
    page.getByRole("heading", { name: /Review vacancy/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Confirm vacancy" }),
  ).toBeDisabled();
  await page.getByLabel("Review reason").fill("Both missing at the deadline");
  await page
    .getByRole("checkbox", { name: "I verified who is present for this match" })
    .check();
  await page.getByRole("button", { name: "Confirm vacancy" }).click();
  await expect(page.getByText("Q3 · Tuesday 17:00")).toBeVisible();

  // Checks the audit log and the Q1 match page.
  await page.goto("/app/organiser/audit");
  await expect(page.getByText(/Vacancy confirmed/)).toBeVisible();
  await fits(page);
  await page.goto("/app/matches/Q1");
  await expect(page.getByText("Best of 3")).toBeVisible();
  await expect(
    page.getByText("Approved", { exact: true }).first(),
  ).toBeVisible();

  // Opens the full tournament desk on a wide screen, then works through every round.
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.getByRole("link", { name: "Run tournament" }).click();

  // Finds a button inside the desk panel.
  const desk = page.locator(".settingPanel").first();
  const button = (name: string | RegExp) =>
    desk.getByRole("button", { name, exact: typeof name === "string" }).first();

  // Each round in order, from the qualifiers to the final.
  for (const [index, id] of [
    "Q3",
    "Q4",
    "Q5",
    "Q6",
    "Q7",
    "Q8",
    "QF1",
    "QF2",
    "QF3",
    "QF4",
    "SF1",
    "SF2",
    "Final",
  ].entries()) {
    await expect(desk.locator("h2").first()).toContainText(id + " ·");

    // QF3 has a bye, so the opponent is marked absent and the bye is approved.
    if (id === "QF3") {
      await button(/^Check in /).click();
      await page
        .getByLabel("Review reason")
        .fill("Opponent absent in the qualifying round");
      await page
        .getByRole("checkbox", {
          name: "I verified who is present for this match",
        })
        .check();
      await button("Approve bye").click();
      continue;
    }

    // Checks in each pair of players before the break starts.
    if (index < 10 && id !== "Q4")
      for (let i = 0; i < 2; i++) {
        if (index < 6) await button("Record R100 cash").click();
        await button(/^Check in /).click();
      }

    // Starts the first break for this match.
    await button("Start first break").click();
    if (id === "Q3") {
      // The next pair can arrive while Q3 is on the table. One pays the
      // organiser and the other pays a staff member on a phone.
      const phone = await browser.newPage({
        viewport: { width: 320, height: 720 },
        hasTouch: true,
      });
      try {
        await phone.goto("http://127.0.0.1:5183/app/staff/attendance");
        await returning(phone, official);
        const rows = phone.getByRole("group", { name: / · Q4$/ });
        await expect(rows).toHaveCount(2);
        // Every staff member sees later nights too.
        await expect(phone.getByRole("group", { name: / · Q5$/ })).toHaveCount(
          2,
        );
        const first = rows.first(),
          second = rows.last();
        const takeCash = (row: typeof first) =>
          row.getByRole("button", { name: "Cash and check-in" }).tap();
        const confirm = phone.getByRole("button", {
          name: "Confirm R100 and check in",
        });
        await takeCash(first);
        await expect(confirm).toBeVisible();
        await fits(phone);
        const firstName = await first.locator("strong").innerText();
        await page.goto("/app/organiser/payments");
        await choose(
          page,
          "Confirmed player",
          new RegExp(firstName + " · Q4$"),
        );
        await page.getByLabel("Receipt reference").fill("TUE-004");
        await page
          .getByRole("checkbox", { name: /I received R100 cash for/ })
          .click();
        await page
          .getByRole("button", { name: "Record advance payment" })
          .click();
        await expect(first.getByText("R100 paid")).toBeVisible();
        await expect(confirm).toHaveCount(0);
        await first
          .getByRole("button", { name: "Check in", exact: true })
          .tap();
        await expect(first.getByText("Present")).toBeVisible();
        await takeCash(second);
        await second.getByRole("button", { name: "Cancel" }).tap();
        await expect(second.getByText("R100 due")).toBeVisible();
        await takeCash(second);
        await phone.context().setOffline(true);
        await expect(
          phone.getByText(/Offline · Changes are disabled/),
        ).toBeVisible();
        await expect(confirm).toHaveCount(0);
        await phone.context().setOffline(false);
        await expect(page.locator(".deskNumber")).toContainText("R500");
        const secondName = await second.locator("strong").innerText();
        await choose(
          phone,
          "Confirmed player",
          new RegExp(secondName + " · Q4$"),
        );
        await phone.getByLabel("Receipt reference").fill("TUE-005");
        await phone
          .getByRole("checkbox", { name: /I received R100 cash for/ })
          .check();
        await phone
          .getByRole("button", { name: "Record advance payment" })
          .tap();
        await expect(second.getByText("R100 paid")).toBeVisible();
        await expect(second.getByText("Present")).toHaveCount(0);
        await second
          .getByRole("button", { name: "Check in", exact: true })
          .tap();
        await expect(second.getByText("Present")).toBeVisible();
        await expect(second.getByText("R100 paid")).toBeVisible();
        await expect(page.locator(".deskNumber")).toContainText("R600");
        await page.goto("/app/organiser/audit");
        await expect(page.getByText(/Advance cash received · Q4/)).toHaveCount(
          2,
        );
        await expect(page.getByText(/Arrival recorded · Q4/)).toHaveCount(2);
        await expect(
          page.getByText(/R100 received and arrival recorded · Q4/),
        ).toHaveCount(0);
        await page.goto("/app/organiser/tournament");
        await phone.goto("http://127.0.0.1:5183/app/staff/scoring");
        await expect(phone.getByText("Q3 · Tuesday 17:00")).toBeVisible();
        for (let i = 1; i <= 2; i++) {
          await expect(
            phone.getByRole("heading", { name: "Frame " + i, exact: true }),
          ).toBeVisible();
          await choose(phone, "Balls remaining", /^2$/);
          await phone
            .getByRole("button", { name: / wins$/ })
            .first()
            .tap();
        }
        await expect(
          phone.getByText(/Read the score back to both players/),
        ).toBeVisible();
        await phone.getByRole("button", { name: "Approve result" }).tap();
        await phone.getByRole("button", { name: "Confirm approval" }).tap();
        await expect(phone.getByText("Q4 · Tuesday 18:30")).toBeVisible();
        await expect(phone.getByText("Ready to play")).toBeVisible();
        await fits(phone);
      } finally {
        await phone.close();
      }
      continue;
    }

    // Records each frame for this round, then approves the round result.
    for (let i = 1; i <= (index < 6 ? 2 : id === "Final" ? 4 : 3); i++) {
      await expect(
        desk.getByRole("heading", { name: "Frame " + i, exact: true }),
      ).toBeVisible();
      await choose(page, "Balls remaining", /^2$/);
      await button(/ wins$/).click();
    }
    await button("Approve result").click();
    await button("Confirm approval").click();
  }

  // Checks the champion and the private rating check, then reviews the verified balances.
  // Fourteen whole R100 fees at 70/30 give ten to the champion and four to the runner-up.
  await expect(desk.getByText(/Champion R1000 · Runner-up R400/)).toBeVisible();
  await expect(page.getByText("Private rating check")).toBeVisible();
  await expect(button("Confirm reconciliation and finish")).toBeDisabled();
  await page.getByText("Review verified balances").click();
  const ratings = page.getByRole("table", { name: /Verified player ratings/ });
  const values = (await ratings.locator(".ratingNumber").allTextContents()).map(
    Number,
  );
  expect(values).toHaveLength(16);
  expect(values).toEqual([...values].sort((a, b) => b - a));

  // Checks the ratings table fits at phone and desktop widths.
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await fits(page);
    expect(
      await ratings.evaluate(
        (el) => el.scrollWidth <= el.parentElement!.clientWidth + 1,
      ),
    ).toBe(true);
  }
  await page.getByText("Review verified balances").click();
  await page
    .getByRole("checkbox", { name: /I approve the ratings and confirm R1400/ })
    .check();

  // A supporter on a phone checks the leaderboard, then sees the finished standings.
  const supporter = await browser.newPage({
    viewport: { width: 375, height: 690 },
  });
  try {
    await supporter.goto("http://127.0.0.1:5183/app/");
    await returning(supporter, entrantEmail);
    await supporter.getByRole("button", { name: "More", exact: true }).click();
    await supporter
      .getByRole("dialog")
      .getByRole("link", { name: "Leaderboard" })
      .click();
    await expect(
      supporter.getByText(
        "Standings appear when the first tournament is complete.",
      ),
    ).toBeVisible();
    await button("Confirm reconciliation and finish").click();
    const row = supporter
      .getByRole("table", { name: "Top ten players" })
      .locator("tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row.locator("td").nth(2)).toHaveText("1");
    await expect(row.locator("td")).toHaveCount(3);
    await fits(supporter);
  } finally {
    await supporter.close();
  }

  // Archives the tournament, then checks the next one starts with no retained fees.
  await createTournament(page, "Second Cup");
  await expect(button("Close entries and prepare draw")).toBeVisible();
  await expect(page.getByText("Cash kept by the bar · R0")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Championship" })
    .getByRole("link", { name: "Leaderboard" })
    .click();
  const leaders = page.getByRole("table", { name: "Top ten players" });
  await expect(leaders).toBeVisible();
  expect(await leaders.locator("tbody tr").count()).toBeLessThanOrEqual(10);
  await page.setViewportSize({ width: 320, height: 680 });
  await fits(page);
}

// Runs a second competition where two players swap places and a receipt is recorded.
async function exchange(page: Page, browser: Browser) {
  await page.goto("/app/organiser/tournament");

  // Finds a button by its exact name.
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });

  // The second tournament was created at the end of the first run, so registration is open.
  const draw = button("Close entries and prepare draw");
  await expect(draw).toBeVisible();

  // The players in the swap, and a cash window for the organiser's payments desk.
  const players: { name: string; tab: Page; slot: string }[] = [];
  const cash = await browser.newPage({ viewport: { width: 375, height: 812 } });
  cash.setDefaultTimeout(15000);
  try {
    // Three entrants available for only two qualifiers guarantee distinct times.
    for (const name of ["Avery", "Bryn", "Caro"]) {
      const tab = await browser.newPage({
        viewport: { width: 320, height: 720 },
      });
      tab.setDefaultTimeout(15000);
      players.push({ tab, name, slot: "" });
      if (name === "Avery") {
        await tab.goto("http://127.0.0.1:5183/app/player/register");
        await returning(tab, entrantEmail);
      } else {
        await join(tab, name.toLowerCase() + "@example.test");
        await tab.goto("http://127.0.0.1:5183/app/player/register");
      }
      await tab.getByLabel("Public player name").fill(name);
      for (const slot of [
        /Mon 17:00/,
        /Tue 17:00/,
        /I can check in on Friday/,
        /I agree to the Terms/,
      ])
        await tab.getByRole("checkbox", { name: slot }).click();
      await tab.getByRole("button", { name: "Submit entry" }).click();
      await expect(tab.getByText(/Entry received. Waiting/)).toBeVisible();
    }

    // The organiser fills the sample players, then publishes the draw.
    await button("Test tools").click();
    await button("Fill with sample players").click();
    await draw.click();
    await button("Approve and publish draw").click();

    // Each entrant confirms their place and opens the exchange page.
    for (const p of players) {
      const tab = p.tab;
      const offer = tab.getByText(/Your qualifier · Q[13]/);
      await expect(offer).toBeVisible();
      p.slot = (await offer.innerText()).match(/Q[13]/)![0];
      await tab.getByRole("button", { name: "Confirm my place" }).click();
      await expect(tab.getByText("Seat confirmed")).toBeVisible();
      await tab.getByRole("link", { name: "Exchange qualifier times" }).click();
    }

    // Picks two players in different slots to swap, plus a partner who is not part of the swap.
    const first = players[0],
      second = players.find((p) => p.slot !== first.slot)!;
    const partner = players.find((p) => p !== first && p !== second)!;
    const observerTarget = partner.slot === first.slot ? second : first;
    await choose(partner.tab, "Exchange with", new RegExp(observerTarget.name));

    // The organiser records advance cash for the first player on the payments desk.
    await cash.goto("http://127.0.0.1:5183/app/organiser/payments");
    await returning(cash, owner);
    const payer = cash.getByRole("combobox", { name: "Confirmed player" });
    const pay = cash.getByRole("button", { name: "Record advance payment" });
    await choose(cash, "Confirmed player", /Avery/);
    await cash.getByLabel("Receipt reference").fill("SC-123");
    await cash
      .getByRole("checkbox", { name: /I received R100 cash for Avery/ })
      .click();
    await expect(pay).toBeEnabled();

    // The first player asks to swap, and the partner cannot swap with anyone.
    await choose(first.tab, "Exchange with", new RegExp(second.name));
    await first.tab
      .getByRole("button", { name: "Agree and request swap" })
      .click();
    await expect(
      partner.tab.getByText("No compatible exchanges are available."),
    ).toBeVisible();
    await expect(
      partner.tab.getByRole("combobox", { name: "Exchange with" }),
    ).toHaveCount(0);

    // The organiser reviews and approves the swap, once both players agree.
    await page.goto("/app/organiser/review");
    await page.getByLabel("Decision reason").fill("Both players consented");
    await expect(button("Approve swap")).toBeDisabled();
    await expect(second.tab.getByText(/17:00 ↔ .*17:00 · SAST/)).toBeVisible();
    await fits(second.tab);
    await second.tab
      .getByRole("button", { name: "I agree to exchange places" })
      .click();
    await button("Approve swap").click();
    await expect(
      first.tab.getByText(new RegExp("Current place · " + second.slot)),
    ).toBeVisible();
    await expect(
      second.tab.getByText(new RegExp("Current place · " + first.slot)),
    ).toBeVisible();
    await expect(
      partner.tab.getByRole("button", { name: "Agree and request swap" }),
    ).toBeDisabled();
    await expect(payer).toHaveText("Choose a player");
    await expect(pay).toBeDisabled();
    await expect(cash.getByLabel("Receipt reference")).toHaveValue("");

    // Records the second receipt against Avery's new slot, and checks the old one is gone.
    await choose(
      cash,
      "Confirmed player",
      new RegExp("Avery · " + second.slot),
    );
    await cash.getByLabel("Receipt reference").fill("SC-124");
    await cash
      .getByRole("checkbox", { name: /I received R100 cash for Avery/ })
      .click();
    await pay.click();
    await expect(cash.getByText("SC-124", { exact: true })).toBeVisible();
    await expect(cash.getByText("SC-123", { exact: true })).toHaveCount(0);

    // Checks the first player sees the receipt, and the second player still owes cash.
    await first.tab.goto("http://127.0.0.1:5183/app/player/entry");
    await expect(first.tab.getByText("Entry fee received")).toBeVisible();
    await first.tab
      .getByRole("link", { name: "Receipts and winnings" })
      .first()
      .click();
    await expect(first.tab.getByText("SC-124", { exact: true })).toBeVisible();
    await expect(
      first.tab.getByText("Advance cash", { exact: true }),
    ).toBeVisible();
    await fits(first.tab);
    await second.tab.goto("http://127.0.0.1:5183/app/player/entry");
    await expect(
      second.tab.getByText("R100 cash due before check-in"),
    ).toBeVisible();

    // Both sessions watched the same requests. A single healthy queue could
    // hide that the other stopped during a simultaneous publication.
    const paused = (tab: Page) =>
      tab.getByRole("button", { name: /Reconnect queue|Check saved records/ });
    const season = await liveTournament();
    const before = await season.get();
    expect(before.get("pot")).toBe(100);
    await expect(paused(page)).toHaveCount(0);
    await expect(paused(cash)).toHaveCount(0);

    // The phone must still process a receipt while the review desk is offline.
    const details = page.getByLabel("Incident details");
    await details.fill("Venue network interrupted");
    await page.context().setOffline(true);
    try {
      await expect(page.getByText("Offline · Draft only")).toBeVisible();
      await choose(
        cash,
        "Confirmed player",
        new RegExp(partner.name + " · " + partner.slot),
      );
      await cash.getByLabel("Receipt reference").fill("SC-125");
      await cash
        .getByRole("checkbox", {
          name: new RegExp("I received R100 cash for " + partner.name),
        })
        .click();
      await pay.click();
      await expect(cash.getByText("SC-125", { exact: true })).toBeVisible();
      await expect(first.tab.getByText("SC-125", { exact: true })).toHaveCount(
        0,
      );
      await expect(paused(cash)).toHaveCount(0);
      const received = await season.get();
      expect(received.get("revision")).toBe(before.get("revision") + 1);
      expect(received.get("pot")).toBe(200);
      expect(
        received.get("payments").map((p: { reference: string }) => p.reference),
      ).toEqual(["SC-124", "SC-125"]);
    } finally {
      await page.context().setOffline(false);
    }

    // No reload and no other organiser. The draft must survive reconnect,
    // stay unsent and be processed once by this desk after explicit approval.
    await cash.close();
    await expect(button("Submit incident")).toBeEnabled();
    await expect(details).toHaveValue("Venue network interrupted");
    await expect(paused(page)).toHaveCount(0);
    const report = page
      .getByText("Venue network interrupted", { exact: true })
      .and(page.locator(".recordLine *"));
    await expect(report).toHaveCount(0);
    await button("Submit incident").click();
    await expect(report).toHaveCount(1);
    await page
      .getByLabel("Resolution")
      .fill("Reconnected and checked both receipts");
    await button("Record resolution").click();
    await expect(
      page.getByText("Reviewed · Reconnected and checked both receipts"),
    ).toBeVisible();
    await expect(paused(page)).toHaveCount(0);
    const after = await season.get();
    expect(after.get("revision")).toBe(before.get("revision") + 3);
    expect(after.get("pot")).toBe(200);
    expect(after.get("incidents")).toHaveLength(1);
  } finally {
    await Promise.all(
      [...players.map((p) => p.tab), cash].map((p) => p.close()),
    );
  }
}

test(
  "empty installation through staff assignment, play, archive and a new draw",
  { tag: "@journey" },
  async ({ page, browser }) => {
    test.setTimeout(450000);
    page.setDefaultTimeout(15000);
    await test.step("Claim the nomination, enrol players and assign staff", () =>
      setup(page, browser));
    await test.step("Run one competition through reconciliation and rollover", () =>
      tournament(page, browser));
    const history = await db.collection("history").get();
    expect(history.size).toBe(1);
    const archived = history.docs[0];
    expect(archived.get("phase")).toBe("Complete");
    expect(archived.get("pot")).toBe(1400);
    expect(archived.get("fixtures")).toHaveLength(15);
    await test.step("Exchange two places and record a receipt in the next competition", () =>
      exchange(page, browser));
    expect((await archived.ref.get()).data()).toEqual(archived.data());
  },
);
