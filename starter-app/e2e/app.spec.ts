// Browser tests for the whole app: sign-in, routes, live scores, staff and organiser tools, offline drafts and rulebooks.
import { memberPath, communityPath, inboxPath } from "../src/app/paths";
import { choose, fits, googleAccount } from "./interactions";
import { test, expect, type Page } from "@playwright/test";
import { initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore } from "firebase-admin/firestore";
import { demoBoard, demoTournament, roles } from "../src/app/demo";
import { areas } from "../src/app/model";
import { weekDates } from "../src/domain/week";
import assert from "node:assert/strict";

// Stops unless the test Firestore emulator is running.
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18588");

// Admin connection to the test emulator, used to change and reset the demo data.
const db = getFirestore(initializeApp({ projectId: "demo-crinkly-test" }));

// The public competition board document that the tests change.
const ref = db.doc("publicCompetitions/" + demoTournament);

// Closes the database connection after all tests finish.
test.afterAll(async () => {
  await db.terminate();
});

// A board a test took away so the organiser sees the create form; it is put back after the test.
let heldBoard: FirebaseFirestore.DocumentData | undefined;
test.afterEach(async () => {
  if (heldBoard) await ref.set(heldBoard);
  heldBoard = undefined;
});

// Gives every test a longer wait time for page elements.
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(15000);
});

// Signs in as a demo account from the test accounts menu.
async function quickSignIn(page: Page, name: string | RegExp) {
  await page.getByRole("button", { name: "Test accounts" }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".authScene")).toHaveCount(0);
}

// Each path must keep a signed-out visitor on the sign-in screen, with no app flash.
for (const path of [
  "/",
  "/tv",
  "/leaderboard",
  "/matches/Q1",
  "/organiser/tournament",
  "/unknown-page",
]) {
  test(
    "signed out direct visit to " + path + " stays on authentication",
    async ({ page }) => {
      await page.addInitScript(() => {
        new MutationObserver((records) => {
          for (const mutation of records)
            for (const node of mutation.addedNodes)
              if (
                node instanceof Element &&
                (node.matches(".appFrame,.cinema") ||
                  node.querySelector(".appFrame,.cinema"))
              )
                document.documentElement.dataset.shellFlash = "true";
        }).observe(document, { childList: true, subtree: true });
      });

      await page.goto("/app" + path);
      await expect(
        page.getByRole("button", { name: "Test accounts" }),
      ).toBeVisible();
      await expect(
        page.locator(".appFrame,.guestFrame,.cinema,.roleChoice,[role=dialog]"),
      ).toHaveCount(0);

      await expect(page.locator("html")).not.toHaveAttribute(
        "data-shell-flash",
        "true",
      );
    },
  );
}

test("public legal pages open without an account and link to each other", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 660 });
  for (const [path, title, other] of [
    ["privacy", "Privacy notice", "Terms of use"],
    ["terms", "Terms of use", "Privacy notice"],
  ]) {
    await page.goto("/app/" + path);
    await expect(page.locator(".guestFrame h1")).toHaveText(title);
    await expect(
      page.locator(".authScene,.appFrame,[role=dialog]"),
    ).toHaveCount(0);
    await fits(page);
    await page.getByRole("link", { name: other, exact: true }).click();
    await expect(page.locator("main h1")).toHaveText(other);
    await expect(page).toHaveURL(
      path === "privacy" ? /\/terms-of-use$/ : /\/privacy$/,
    );
    await expect(page.locator(".appFrame,.guestFrame,.authScene")).toHaveCount(
      0,
    );
    await fits(page);
  }
});

test("signed out visitors can browse the spectator pages and read notices", async ({
  page,
}) => {
  const targets = new Set<string>();
  page.on("request", (request) => {
    if (!request.url().includes("/Listen/channel")) return;
    for (const body of new URLSearchParams(request.postData() ?? "").values()) {
      for (const m of body.matchAll(/publicCompetitions\/[\w-]+/g))
        targets.add(m[0]);
    }
  });

  // A guest can read the bracket and schedule, but cannot see match pages.
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto("/app/bracket");
  await expect(page.locator(".guestNav")).toBeVisible();
  await expect(page.locator(".bout").first()).toBeVisible();
  await expect(page.locator('a[href*="/matches/"]')).toHaveCount(0);
  await fits(page);
  await page.locator(".guestNav").getByText("Schedule").click();
  await expect(page.locator(".mp-fixture").first()).toBeVisible();
  // Guests only listen to the public board collection, never to private records.
  expect(
    [...targets].every((t) => t === "publicCompetitions/" + demoTournament),
  ).toBe(true);
  await expect(page.locator('a[href*="/matches/"]')).toHaveCount(0);
  await fits(page);

  // Opens the privacy notice from the account page, then checks its contents.
  await page.locator(".guestNav").getByText("Sign in").click();
  await expect(page.locator(".authScene")).toBeVisible();
  await page.goto("/app/account?notice=privacy");
  await expect(
    page.getByRole("dialog", { name: "Privacy notice" }),
  ).toBeVisible();
  const policy = page.getByRole("dialog");
  await expect(policy.getByText(/You can play under a nickname/)).toBeVisible();
  await expect(
    policy.getByText(/private ratings stay off the public pages/),
  ).toBeVisible();
  await expect(
    policy.getByRole("link", { name: "Lodge a POPIA complaint" }),
  ).toHaveAttribute(
    "href",
    "https://eservices.inforegulator.org.za/services.aspx",
  );
  await policy.getByRole("button", { name: "Your rights" }).click();
  await expect(policy.getByText(/You may object/)).toBeVisible();
  await fits(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("repeated document loads release Firestore streams and Back restores live scores", async ({
  page,
}) => {
  for (const path of [
    "/",
    "/tv",
    "/staff/table",
    "/organiser",
    "/account",
    "/player",
    "/leaderboard",
  ]) {
    await page.goto("/app" + path);
    await expect(
      page.getByRole("button", { name: "Test accounts" }),
    ).toBeVisible();
  }
  await page.goto("/app/schedule");
  const score = page
    .locator(".mp-fixture")
    .filter({ hasText: "QF1" })
    .locator("strong")
    .last();
  await expect(score).toHaveText("1");
  await page.goto("/");
  await page.goBack();
  await expect(score).toHaveText("1");

  // Pushes a new score into the database, then checks the page updates live.
  try {
    await ref.set({
      ...demoBoard,
      matches: demoBoard.matches.map((m) =>
        m.id === "QF1" ? { ...m, y: 2 } : m,
      ),
    });
    await expect(score).toHaveText("2");
  } finally {
    await ref.set(demoBoard);
  }
});

test("unpublished event shows only the format and open places", async ({
  page,
}) => {
  try {
    await ref.set({ published: true, matches: [] });
    await page.goto("/app/");
    await quickSignIn(page, "Player");
    await expect(page.getByText("Road to the final")).toBeVisible();
    await expect(page.locator(".liveScore")).toHaveCount(0);
    await fits(page);
    await page.goto("/app/bracket");
    await expect(page.locator(".pendingBout")).toHaveCount(15);
    const date = await page.locator(".pageOverline").boundingBox();
    expect(
      (await page.locator(".treeTitle").boundingBox())!.y,
    ).toBeGreaterThanOrEqual(date!.y + date!.height - 0.5);
    await expect(page.locator("a.bout")).toHaveCount(0);
    await fits(page);
    await page.goto("/app/schedule");
    await expect(page.getByText(/Dates to be announced/)).toBeVisible();
    await fits(page);
  } finally {
    await ref.set(demoBoard);
  }
});

test("submits a single practice entry online", async ({ page }) => {
  const application = db.doc("events/practice/applications/demo-player");
  await application.delete();
  await db
    .doc("registrationWindows/practice")
    .update({ publicOpen: new Date(0), close: new Date("2099-01-01") });
  await page.goto("/app/practice/player/register");
  await quickSignIn(page, /^player$/i);
  await page.getByRole("checkbox", { name: /Q2/ }).check();
  await page.getByRole("checkbox", { name: /Friday/ }).check();
  await page.getByRole("button", { name: "Submit practice entry" }).click();
  await expect(page.getByText("Application received")).toBeVisible();
  expect((await application.get()).data()?.available).toEqual(["Q2"]);
});

test("public routes and filters", async ({ page }, info) => {
  // Visits each main page and takes a screenshot of it in Chromium.
  for (const path of ["/", "/bracket", "/rules", "/matches/Q1", "/schedule"]) {
    await page.goto("/app" + path);
    if (path === "/") await quickSignIn(page, "Player");
    await expect(page.locator("main h1, main h2").first()).toBeVisible();
    await fits(page);
    if (info.project.name === "chromium")
      await page.screenshot({
        path: info.outputPath((path.replaceAll("/", "-") || "home") + ".png"),
      });
  }

  // Filters the schedule by day, then opens a match and its bracket.
  await page.getByRole("button", { name: /Monday 8/ }).click();
  await expect(page.locator(".mp-fixture")).toHaveCount(2);
  await page.locator(".mp-fixture").first().click();
  await expect(page.getByRole("heading", { name: "Match Q1" })).toBeVisible();
  await page.getByRole("link", { name: /View bracket/ }).click();
  await expect(page.locator(".bout")).toHaveCount(15);
  await page.getByRole("button", { name: "Friday", exact: true }).click();
  await expect(page.locator(".bout")).toHaveCount(7);
  await page.getByRole("button", { name: "Final", exact: true }).click();
  await expect(page.locator(".bout").last()).toBeInViewport();
});

// One test per role: each area must open, and the role must be blocked from other areas.
for (const role of roles)
  test(role + " workspace routes and isolation", async ({ page }, info) => {
    await page.goto("/app/account");
    await quickSignIn(page, new RegExp("^" + role + "$", "i"));
    await expect(page.locator(".ws-brief")).toBeVisible();
    for (const [index, [path]] of areas[role].entries()) {
      if (index) {
        if (index > 1) {
          await page.getByRole("button", { name: "More", exact: true }).click();
          await page
            .getByRole("dialog")
            .getByRole("link", { name: "Settings", exact: true })
            .click();
          await expect(page.locator(".ws-brief")).toBeVisible();
        }
        await page
          .locator('main a[href="/app' + path + '"]')
          .first()
          .click();
      }
      await expect(page).toHaveURL(new RegExp(path + "$"));
      await expect(page.locator(".workspace")).toBeVisible();
      await fits(page);
      if (info.project.name === "chromium")
        await page.screenshot({
          path: info.outputPath(path.replaceAll("/", "-") + ".png"),
        });
    }
    await page.goto(role === "staff" ? "/app/organiser" : "/app/staff");
    await expect(page.getByRole("alert")).toContainText("different role");
    await expect(page.locator(".workspace")).toHaveCount(0);
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });

// Two more published boards beside the demo one: one in registration soon, one further away.
const spring = {
  published: true,
  id: "2027-03-08-aaaaaa",
  name: "Spring Cup",
  monday: "2027-03-08",
  phase: "Registration",
  matches: [],
};
const summer = {
  ...spring,
  id: "2027-06-07-bbbbbb",
  name: "Summer Cup",
  monday: "2027-06-07",
};

test("the player Tournaments page lists tournaments, and the picker switches them", async ({
  page,
  browser,
}) => {
  const extras = [spring, summer].map((b) =>
    db.doc("publicCompetitions/" + b.id),
  );
  const desk = await browser.newPage();
  try {
    await Promise.all(extras.map((d, i) => d.set([spring, summer][i])));

    // The player sees both with their dates, the entry fee and the registration times, before entering.
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/app/account");
    await quickSignIn(page, "Player");
    await page.goto("/app/player/tournaments");
    for (const t of [spring, summer]) {
      const card = page.getByRole("group", { name: t.name });
      // The browser and Node write the date range with different dashes and spaces.
      const range = weekDates(t.monday).range.split(/[^\p{L}\p{N}]+/u);
      await expect(card).toContainText(new RegExp(range.join(".{1,6}")));
      await expect(card).toContainText("R100 cash");
      await expect(card).toContainText("Priority:");
      await expect(card).toContainText("16 places");
      await expect(card).toContainText(/Entries (are )?(open|closed)/);
    }
    await fits(page);

    // The finished or running demo tournament is the only one that can be looked at in the past section.
    await expect(page.getByText("Past tournaments")).toHaveCount(0);

    // Picking one opens its entry page with its id in the address.
    await page.getByRole("link", { name: /View and enter Summer Cup/ }).click();
    await expect(page).toHaveURL(new RegExp("/player/entry\\?t=" + summer.id));
    await expect(
      page.getByRole("combobox", { name: "Tournament", exact: true }),
    ).toContainText("Summer Cup");

    // The staff desk has the same picker, and it switches tournaments.
    await desk.setViewportSize({ width: 1024, height: 800 });
    await desk.goto("http://127.0.0.1:5183/app/staff/table");
    await quickSignIn(desk, "Staff");
    const picker = desk.getByRole("combobox", {
      name: "Tournament",
      exact: true,
    });
    await expect(picker).toContainText("Demo Cup");
    await choose(desk, "Tournament", /Spring Cup/);
    await expect(desk).toHaveURL(new RegExp("t=" + spring.id));
    await expect(picker).toContainText("Spring Cup");
    await expect(
      desk.getByText("organiser starts the next competition", { exact: false }),
    ).toBeVisible();
    await choose(desk, "Tournament", /Demo Cup/);
    await expect(picker).toContainText("Demo Cup");

    // Links keep the picked tournament.
    await choose(desk, "Tournament", /Summer Cup/);
    await desk
      .getByRole("link", { name: "Schedule", exact: true })
      .first()
      .click();
    await expect(desk).toHaveURL(new RegExp("/schedule\\?t=" + summer.id));

    // With only one tournament left, the picker goes away.
    await Promise.all(extras.map((d) => d.delete()));
    await expect(picker).toHaveCount(0);
    await expect(desk.locator("main h1, main h2").first()).toBeVisible();
  } finally {
    await desk.close();
    await Promise.all(extras.map((d) => d.delete()));
  }
});

test("two real-time sessions see provisional and approved updates", async ({
  page,
  browser,
}, info) => {
  const tv = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto("/app/");
    await quickSignIn(page, "Player");
    await tv.goto("http://127.0.0.1:5183/app/tv");
    await quickSignIn(tv, "Player");
    for (const p of [page, tv])
      await expect(p.locator(".liveScore b").last()).toHaveText("1");
    if (info.project.name === "chromium") {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.screenshot({
        path: info.outputPath("home.png"),
        fullPage: true,
      });
      await tv.screenshot({ path: info.outputPath("tv.png"), fullPage: true });
    }
    await ref.set({
      ...demoBoard,
      matches: demoBoard.matches.map((m) =>
        m.id === "QF1" ? { ...m, y: 2 } : m,
      ),
    });
    for (const p of [page, tv])
      await expect(p.locator(".liveScore b").last()).toHaveText("2");
    await ref.set({
      ...demoBoard,
      matches: demoBoard.matches.map((m) =>
        m.id === "QF1" ? { ...m, x: 3, status: "Approved" } : m,
      ),
    });
    for (const p of [page, tv]) {
      await expect(p.locator(".liveScore")).toHaveCount(0);
      await expect(p.locator(".bout").first()).toContainText("FT");
    }
  } finally {
    await ref.set(demoBoard);
    await tv.close();
  }
});

test("staff records a draft and handles attendance and incidents", async ({
  page,
}) => {
  await page.goto("/app/staff");
  await quickSignIn(page, "Staff");
  await page.getByRole("button", { name: "Practice tools" }).click();
  await page.locator('main a[href="/app/practice/staff/scoring"]').click();
  await choose(page, "Fixture", /^QF2 /);
  await choose(page, "Frame winner", /Jamie/);
  await choose(page, "Frame type", /Abnormal/);
  await expect(page.getByText("Add draft frame")).toBeDisabled();
  await choose(page, "Reason", /Concession/);
  await page.getByText("Add draft frame").click();
  await expect(page.getByText("Undo last frame")).toBeVisible();
  await fits(page);
  await page.getByText("Undo last frame").click();
  await page
    .locator('.areaNav a[href="/app/practice/staff/attendance"]')
    .click();
  await choose(page, "Fixture", /^QF2 /);
  await choose(page, "Jamie L.", /Present/);
  await choose(page, "Zoe C.", /Absent/);
  await expect(page.getByText("Jamie L. advances 0–0")).toBeVisible();
  await page
    .locator('.areaNav a[href="/app/practice/staff/incidents"]')
    .click();
  await choose(page, "Fixture", /^QF2 /);
  await choose(page, "Incident type", /Tied clocks/);
  await choose(page, "Lag outcome", /Still unresolved/);
  await expect(page.getByText("Suspend for organiser review")).toBeVisible();
});

test("organiser works through a practice draw, payment and review", async ({
  page,
}) => {
  await page.goto("/app/practice/organiser/draw");
  await quickSignIn(page, "Organiser");

  // Runs a sample draw, then checks the payment, review, audit and ratings desks.
  await page.getByRole("button", { name: "Run sample allocation" }).click();
  await expect(
    page.getByText("Complete sample draw", { exact: true }),
  ).toBeVisible();
  await choose(page, "Example offer time", /Sunday/);
  await fits(page);
  await page
    .locator('.areaNav a[href="/app/practice/organiser/payments"]')
    .click();
  await choose(page, "Fee scenario", /disputed/);
  await expect(
    page.getByText("Manual review required", { exact: true }),
  ).toBeVisible();
  await page
    .locator('.areaNav a[href="/app/practice/organiser/review"]')
    .click();
  await choose(page, "Decision type", /Double absence/);
  await page.getByRole("checkbox").first().check();
  await expect(page.getByText("1 of 3 checks marked")).toBeVisible();
  await page
    .locator('.areaNav a[href="/app/practice/organiser/audit"]')
    .click();
  await choose(page, "Independent read", /Discrepancy/);
  await fits(page);
  await page
    .locator('.areaNav a[href="/app/practice/organiser/ratings"]')
    .click();
  await choose(page, "Balls remaining", /Abnormal frame/);
  await page.getByRole("button", { name: "Replay sample frame" }).click();
  await expect(page.getByText("Abnormal · 0.00 movement")).toBeVisible();
  await fits(page);
});

test("bracket fits four connected rounds or pages through one at a time", async ({
  page,
}) => {
  await page.goto("/app/bracket");
  await expect(page.locator(".bout")).toHaveCount(15);
  for (const width of [320, 700, 780, 990, 1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator("#page-viewport").evaluate((el) => el.scrollTo(0, 0));
    const date = page.locator(".pageOverline");
    await expect(date).toBeInViewport({ ratio: 1 });
    const dateBox = (await date.boundingBox())!;
    expect(
      (await page.locator(".treeTitle").boundingBox())!.y,
    ).toBeGreaterThanOrEqual(dateBox.y + dateBox.height - 0.5);
    const tree = page.locator(".treeScroll [data-slot=scroll-area-viewport]");
    const final = page.getByRole("button", { name: "Final", exact: true });
    if (await final.isVisible()) {
      await final.click();
      await expect(
        page.getByRole("button", { name: "Next round" }),
      ).toBeDisabled();
      await expect(page.locator(".bout:visible")).toHaveCount(1);
    } else {
      await expect(page.locator(".bout:visible")).toHaveCount(15);
      expect(
        await tree.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBeTruthy();
    }
    await expect(page.locator(".bout").last()).toBeInViewport();
    await fits(page);
  }
});

test("Install app stays in the footer with one-use prompts and instructions", async ({
  page,
}, info) => {
  await page.goto("/app/account");
  const button = page.getByRole("button", { name: "Install app", exact: true });
  async function checkFooter() {
    await expect(button).toHaveCount(1);
    await expect(
      page.locator("footer").getByRole("button", { name: "Install app" }),
    ).toBeVisible();
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
    await fits(page);
  }
  await checkFooter();
  await button.click();
  await expect(page.getByRole("dialog")).toContainText(/Chrome|Safari/);
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(button).toBeFocused();
  await page.goto("/app/bracket");
  await checkFooter();
  await page.goto("/app/");
  await quickSignIn(page, "Player");
  await checkFooter();
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(page.locator(".mobileInstallFoot")).toBeVisible();
  await checkFooter();
  if (info.project.name === "chromium")
    await page.screenshot({
      path: info.outputPath("mobile-install.png"),
      animations: "disabled",
    });

  // Fakes the browser install prompt, then checks the app uses it only once.
  await page.evaluate(() => {
    const prompt = Object.assign(
      new Event("beforeinstallprompt", { cancelable: true }),
      {
        prompt: async () => {
          document.body.dataset.prompted = "yes";
          return { outcome: "dismissed" };
        },
      },
    );
    window.dispatchEvent(prompt);
  });
  await button.click();
  await expect(page.locator("body")).toHaveAttribute("data-prompted", "yes");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await expect(button).toHaveCount(0);
});

test("sticky header and isolated scroll regions across viewport sizes", async ({
  page,
}) => {
  await page.goto("/app/");
  await quickSignIn(page, "Player");
  await expect(page.locator(".liveScore")).toBeVisible();
  for (const width of [
    320, 390, 600, 768, 820, 900, 1024, 1152, 1280, 1600, 1920,
  ]) {
    // On wide screens the header and footer line up. On narrow screens the footer is hidden.
    await page.setViewportSize({ width, height: 700 });
    if (width > 820) {
      const brand = await page.locator(".brand").boundingBox();
      const header = await page.locator(".topLine").boundingBox();
      expect(brand!.height).toBe(header!.height);
      expect(brand!.x).toBe(0);
      expect(brand!.width).toBe(header!.x - 1);
    }
    await fits(page);
    const viewport = page.locator("#page-viewport");
    await viewport.evaluate((el) => el.scrollTo(0, 500));
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBe(700);
    const footer = await page.locator(".pageFoot").boundingBox();
    if (width <= 820) {
      expect(footer).toBeNull();
      const area = await viewport.boundingBox();
      expect(area!.y + area!.height).toBeCloseTo(634, 0);
    } else expect(footer!.y + footer!.height).toBeCloseTo(700, 0);
    expect((await page.locator(".topLine").boundingBox())?.y).toBe(0);
    await viewport.evaluate((el) => el.scrollTo(0, 0));
  }
  await page.goto("/app/schedule");
  await choose(page, "Filter matches by round", /^Quarter-final$/);
  await expect(page.locator(".mp-fixture")).toHaveCount(4);
});

test("a failed page download offers recovery without exposing internal errors", async ({
  page,
}) => {
  // Blocks one page script, then checks the recovery screen shows with no error details.
  const chunk = /\/src\/features\/matches\/MatchPages\.tsx(\?|$)/;
  await page.route(chunk, (route) => route.abort("failed"));
  await page.goto("/app/rules");
  await expect(
    page.getByRole("heading", { name: "This page couldn’t open" }),
  ).toBeVisible();
  await expect(page.locator("code,pre")).toHaveCount(0);
  await page.unroute(chunk);
  await page.getByRole("button", { name: "Reload page" }).click();
  await expect(
    page.getByRole("heading", { name: "Player rulebook" }),
  ).toBeVisible();
  await expect(page.locator(".guestNav")).toBeVisible();
});

test("offline registration keeps a new player draft without submitting or storing the name", async ({
  page,
  context,
}) => {
  const entry = db.doc("events/" + demoTournament + "/entries/demo-player");
  const requests = db.doc("requests/demo-player");
  const original = (await entry.get()).data();
  const previous = (await requests.get()).data();
  try {
    // Clears the demo entry and opens registration, so the player can enter.
    await entry.delete();
    await ref.set({ ...demoBoard, phase: "Registration", matches: [] });
    await page.goto("/app/player/register");
    await quickSignIn(page, "Player");
    const name = page.getByLabel("Public player name");
    const submit = page.getByRole("button", { name: "Submit entry" });
    await name.fill("Draft player");
    await context.setOffline(true);
    await expect(page.getByText("Offline · Draft only")).toBeVisible();
    await page.getByRole("checkbox", { name: /Mon 17:00/ }).check();
    await page
      .getByRole("checkbox", { name: /I can check in on Friday/ })
      .check();
    await name.fill("Unsent player");
    await expect(submit).toBeDisabled();
    await fits(page);
    await context.setOffline(false);
    await expect(submit).toBeEnabled();
    await expect(name).toHaveValue("Unsent player");
    expect((await requests.get()).data()).toEqual(previous);
    expect((await entry.get()).exists).toBe(false);
    expect(
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
    ).not.toContain("Unsent player");
    await page.reload();
    await expect(name).not.toHaveValue("Unsent player");
  } finally {
    await context.setOffline(false);
    if (original) await entry.set(original);
    await ref.set(demoBoard);
  }
});

// Builds a Friday staff view for the given revision, with the QF1 fixture on the desk.
const fridayDuty = (current: number) => ({
  summary: "Friday",
  desk: {
    revision: current,
    phase: "Playing",
    monday: demoBoard.monday,
    players: 16,
    waiting: 0,
    confirmed: 16,
    pot: 0,
    current,
    paid: [],
    attendance: {},
    nights: [4],
    fixtures: demoBoard.matches,
  },
});

test("another device cannot clear an unsent incident or claim it was saved", async ({
  page,
  browser,
}) => {
  const duty = db.doc("events/" + demoTournament + "/views/staff");
  const requests = db.doc("requests/demo-staff");
  const original = (await duty.get()).data();
  const previous = (await requests.get()).data();
  const season = db.doc("tournaments/" + demoTournament);
  const oldSeason = (await season.get()).data();
  // A second phone, signed in as the same staff account, to test the other device's draft.
  const phone = await browser.newPage();
  try {
    await season.set({
      phase: "Playing",
      current: 8,
    });
    await duty.set(fridayDuty(8));
    for (const device of [page, phone]) {
      await device.goto("http://127.0.0.1:5183/app/staff/incidents");
      await quickSignIn(device, "Staff");
      await expect(device.getByText(/Reporting QF1/)).toBeVisible();
    }
    const note = page.getByLabel("Incident details");
    await note.fill("First device draft");
    await phone.getByLabel("Incident details").fill("Report from the phone");
    await phone.getByRole("button", { name: "Submit incident" }).click();
    const submit = page.getByRole("button", { name: "Submit incident" });
    await expect(submit).toBeDisabled();
    const other = page.getByText(
      "A request from another session is pending on this account.",
    );
    await expect(other).toBeVisible();
    await expect(phone.getByText(/Submitted · Waiting/)).toBeVisible();
    const pending = (await requests.get()).data()!;
    expect(pending.action.reason).toBe("Report from the phone");
    // Simulate the other session's receipt in this isolated view fixture.
    const { pendingAt, ...settled } = pending;
    expect(pendingAt).toBeTruthy();
    await requests.set({ ...settled, result: 9 });
    await expect(phone.getByText(/Saved · Update #9/)).toBeVisible();
    await expect(phone.getByLabel("Incident details")).toHaveValue("");
    await expect(other).toHaveCount(0);
    await expect(note).toHaveValue("First device draft");
    await expect(submit).toBeEnabled();
    await expect(page.getByText(/Saved · Update/)).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        sessionStorage.getItem("crinkly.pending.demo-staff"),
      ),
    ).toBeNull();
  } finally {
    await phone.close();
    if (oldSeason) await season.set(oldSeason);
    else await season.delete();
    if (previous) await requests.set(previous);
    else await requests.delete();
    if (original) await duty.set(original);
    else await duty.delete();
  }
});

test("offline staff notes require review after the current fixture changes", async ({
  page,
  context,
}) => {
  const duty = db.doc("events/" + demoTournament + "/views/staff");
  const requests = db.doc("requests/demo-staff");
  const original = (await duty.get()).data();
  const previous = (await requests.get()).data();
  try {
    // Moves the fixture on while offline, then checks the old draft needs review.
    await duty.set(fridayDuty(8));
    await page.goto("/app/staff/incidents");
    await quickSignIn(page, "Staff");
    const note = page.getByLabel("Incident details");
    const submit = page.getByRole("button", { name: "Submit incident" });
    await expect(page.getByText(/Reporting QF1/)).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByText("Offline · Draft only")).toBeVisible();
    await note.fill("Private unsent note");
    await expect(submit).toBeDisabled();
    await expect(page.getByText(/Unsent draft/)).toBeVisible();
    await duty.set(fridayDuty(9));
    await context.setOffline(false);
    await expect(page.getByText(/This draft was for QF1/)).toBeVisible();
    await expect(note).toHaveValue("Private unsent note");
    await expect(submit).toBeDisabled();
    await fits(page);
    await page.getByRole("button", { name: "Use draft for QF2" }).click();
    await expect(submit).toBeEnabled();
    expect((await requests.get()).data()).toEqual(previous);
    expect(
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
    ).not.toContain("Private unsent note");
    await page.reload();
    await expect(note).toHaveValue("");
  } finally {
    await context.setOffline(false);
    if (original) await duty.set(original);
    else await duty.delete();
  }
});

test("offline tournament controls cannot queue a commit", async ({
  page,
  context,
}) => {
  // With no tournament on the board the organiser gets the create form.
  heldBoard = (await ref.get()).data();
  await ref.delete();
  await page.goto("/app/organiser/tournament");
  await quickSignIn(page, "Organiser");
  // Opens the Monday picker and checks only Mondays can be chosen.
  const picker = page.getByRole("button", { name: /Competition Monday,/ });
  await picker.click();
  const calendar = page.getByRole("dialog", {
    name: "Choose a competition Monday",
  });
  await expect(calendar).toBeVisible();
  await expect(calendar.locator("input,select")).toHaveCount(0);
  await expect(
    calendar.locator("button[data-day]:disabled").first(),
  ).toBeVisible();
  const initial = await picker.getAttribute("aria-label");
  await calendar.locator(".rdp-button_next").click();
  const available = calendar.locator("button[data-day]:enabled");
  for (const day of await available.evaluateAll((nodes) =>
    nodes.map((el) => el.getAttribute("data-day")),
  ))
    expect(new Date(day + "T00:00:00Z").getUTCDay()).toBe(1);
  await available.last().click();
  await expect(picker).not.toHaveAttribute("aria-label", initial!);
  await expect(calendar).toBeHidden();
  await expect(page.locator("select,input[type=date]")).toHaveCount(0);
  await page.getByLabel("Tournament name").fill("Offline Cup");
  const start = page.getByRole("button", { name: "Create tournament" });
  await expect(start).toBeEnabled();
  const created = db.collection("tournaments");
  const before = (await created.get()).size;
  try {
    await context.setOffline(true);
    await expect(start).toBeDisabled();
    await expect(
      page.getByText("Offline · Changes are disabled"),
    ).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await expect(start).toBeEnabled();
  expect((await created.get()).size).toEqual(before);
});

test("organiser shares an optional member-only WhatsApp invite and removes it", async ({
  page,
  browser,
}, info) => {
  // The organiser adds an invite, and a bad link is rejected.
  await page.goto("/app/organiser");
  await quickSignIn(page, "Organiser");
  await page.getByRole("button", { name: "Add invite" }).click();
  const input = page.getByLabel("WhatsApp invite link");
  await input.fill(
    "https://chat.whatsapp.com.invalid.example/abcdefghijklmnopqrstuv",
  );
  await page.getByRole("button", { name: "Save invite" }).click();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  const invite = "https://chat.whatsapp.com/abcdefghijklmnopqrstuv";
  // A member on a second phone checks the WhatsApp button and its layout.
  const supporter = await browser.newPage();
  try {
    await supporter.goto("http://127.0.0.1:5183/app/player");
    await quickSignIn(supporter, "Player");
    await input.fill(invite + "?tracking=x");
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 820 });
      const editor = page.locator(".communityPanel");
      await editor.scrollIntoViewIfNeeded();
      const box = await editor.boundingBox(),
        field = await input.boundingBox();
      expect(field!.x - box!.x).toBeGreaterThanOrEqual(16);
      expect(
        box!.x + box!.width - field!.x - field!.width,
      ).toBeGreaterThanOrEqual(16);
      await fits(page);
      if (info.project.name === "chromium")
        await editor.screenshot({
          path: info.outputPath("invite-" + width + ".png"),
        });
    }
    await page.getByRole("button", { name: "Save invite" }).click();
    await expect(page.getByText("Invite saved.")).toBeVisible();
    const fab = supporter.getByRole("button", { name: "WhatsApp group" });
    await expect(fab).toBeVisible();
    await expect(fab).toHaveCSS("padding-top", "10px");
    await expect(fab).toHaveCSS("background-color", "rgb(231, 190, 85)");
    const desktop = await fab.boundingBox();
    const area = await supporter.locator(".pageScroll").boundingBox();
    expect(area!.x + area!.width - desktop!.x - desktop!.width).toBeCloseTo(5);
    expect(area!.y + area!.height - desktop!.y - desktop!.height).toBeCloseTo(
      5,
    );
    if (info.project.name === "chromium")
      await fab.screenshot({ path: info.outputPath("gold-fab.png") });
    await supporter.setViewportSize({ width: 320, height: 680 });
    await expect(fab).toBeVisible();
    await fits(supporter);
    const bounds = await fab.boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThan(614);
    expect(320 - bounds!.x - bounds!.width).toBeCloseTo(5);
    await expect(fab.locator("img")).toHaveAttribute("src", "/whatsapp.svg");
    expect(bounds!.width).toBe(bounds!.height);
    expect(614 - bounds!.y - bounds!.height).toBeCloseTo(5);
    await expect(fab).toHaveText("");
    await expect(fab).toHaveCSS("border-radius", "50%");
    await supporter.goto("http://127.0.0.1:5183/app/tv");
    await expect(supporter.locator(".cinema .screenTree")).toBeVisible();
    await expect(fab).toHaveCount(0);
    await supporter.goto("http://127.0.0.1:5183/app/player");
    await expect(fab).toBeVisible();
    await expect(supporter.locator("main h1").first()).toBeVisible();
    if (info.project.name === "chromium")
      await supporter.screenshot({
        path: info.outputPath("member-fab.png"),
        animations: "disabled",
      });
    await fab.click();
    await expect(supporter.getByRole("dialog")).toContainText(
      "Joining is optional",
    );
    const join = supporter.getByRole("link", { name: "Open WhatsApp" });
    await expect(join).toHaveAttribute("href", invite);
    await fits(supporter);
    if (info.project.name === "chromium")
      await supporter.screenshot({
        path: info.outputPath("group-sheet.png"),
        animations: "disabled",
      });
    await supporter.keyboard.press("Escape");
    await expect(fab).toBeFocused();
    await fab.click();
    await expect(join).toHaveAttribute("rel", "noopener noreferrer");
    await expect(
      supporter.getByRole("button", { name: "Edit invite" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Edit invite" }).click();
    await input.fill("");
    await page.getByRole("button", { name: "Remove invite" }).click();
    await expect(join).toHaveCount(0);
    await expect(fab).toHaveCount(0);
    await expect(page.getByText(/Invite removed/)).toBeVisible();
  } finally {
    await supporter.close();
    await db.doc(communityPath).delete();
  }
});

test("account verification, profile and role management", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90000);
  const email = "new-" + info.project.name + "@example.test";
  await page.goto("/app/account");
  await expect(page.locator(".authBrand")).toBeVisible();
  await expect(page.locator(".navRail,.topLine,.pageFoot")).toHaveCount(0);
  await googleAccount(page, email);
  await expect(
    page.getByRole("button", { name: "Join championship" }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: "I confirm I am 18 or older" })
    .click();
  await page.getByRole("button", { name: "Join championship" }).click();
  const guide = page.getByRole("dialog");
  await expect(guide.getByText("Welcome to Crinkly")).toBeVisible();
  await expect(guide.getByText("Step 1 of 13")).toBeVisible();
  await guide.getByText("Skip tour").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Display name").fill("Test User");
  await expect(page.locator("input[type=file]")).toBeHidden();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add photo" }).click();
  await (
    await chooser
  ).setFiles({
    name: "crest.png",
    mimeType: "image/png",
    buffer: await (await page.request.get("/crest-192.png")).body(),
  });
  await expect(
    page.getByRole("button", { name: "Change photo" }).locator("img"),
  ).toBeVisible();
  await fits(page);
  await page.getByText("Save profile").click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue("Test User");
  await expect(
    page.getByRole("button", { name: "Change photo" }).locator("img"),
  ).toBeVisible();
  await expect(page.locator(".areaNav")).toHaveCount(0);
  // An organiser checks the new user's name and photo, then changes their role.
  const op = await browser.newPage();
  try {
    await op.goto("http://127.0.0.1:5183/app/organiser/users");
    await quickSignIn(op, "Organiser");
    const row = op.locator(".memberRow").filter({ hasText: email });
    await expect(row.getByText("Test User")).toBeVisible();
    await expect(row.locator("[data-slot=avatar-image]")).toBeVisible();
    await page.getByRole("button", { name: "Remove photo" }).click();
    await expect(page.getByRole("button", { name: "Add photo" })).toBeVisible();
    await page.getByText("Save profile").click();
    await expect(page.getByText("Profile saved.")).toBeVisible();
    await expect(row.locator("[data-slot=avatar-fallback]")).toHaveText("TU");
    await expect(row.locator("[data-slot=avatar]")).toBeVisible();
    await choose(op, "Role for " + email, /Staff/);
    await row.getByText("Save role").click();
    await expect(op.getByText(/Saved · Update #\d+/)).toBeVisible();
    await page.goto("/app/staff/table");
    await expect(
      page.getByText("organiser starts the next competition", { exact: false }),
    ).toBeVisible();
    await choose(op, "Role for " + email, /Player/);
    await row.getByText("Save role").click();
    await expect(
      page.getByText("This page requires a different role."),
    ).toBeVisible();
    await expect(page.getByText("Record R100 cash")).toHaveCount(0);
  } finally {
    await op.close();
  }
});

test("a player asks to remove their details, an organiser confirms, and the player sees the removed screen", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120000);
  const email = "leaver-" + info.project.name + "@example.test";

  // The organiser is already connected, so their app can process the request.
  const op = await browser.newPage();
  try {
    await op.goto("http://127.0.0.1:5183/app/organiser/users");
    await quickSignIn(op, "Organiser");

    // A new player joins from the account page.
    await page.goto("/app/account");
    await googleAccount(page, email);
    await page
      .getByRole("checkbox", { name: "I confirm I am 18 or older" })
      .click();
    await page.getByRole("button", { name: "Join championship" }).click();
    await page.getByRole("dialog").getByText("Skip tour").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // The panel says what goes and what stays, and asks twice before sending.
    await expect(
      page.getByText("your name, email address, photo and phone number"),
    ).toBeVisible();
    await expect(page.getByText("Former player").first()).toBeVisible();
    await expect(page.getByText("can’t be undone").first()).toBeVisible();
    await fits(page);
    await page.getByRole("button", { name: "Remove my details" }).click();
    await expect(page.getByText("Are you sure?")).toBeVisible();
    await page.getByRole("button", { name: "Keep my details" }).click();
    await expect(page.getByText("Are you sure?")).toHaveCount(0);
    await page.getByRole("button", { name: "Remove my details" }).click();
    await page
      .getByRole("button", { name: "Yes, ask to remove my details" })
      .click();
    await expect(
      page.getByText("Removal requested. Waiting for an organiser"),
    ).toBeVisible();

    // The request can be cancelled, then asked again.
    await page.getByRole("button", { name: "Cancel my request" }).click();
    await expect(
      page.getByRole("button", { name: "Remove my details" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Remove my details" }).click();
    await page
      .getByRole("button", { name: "Yes, ask to remove my details" })
      .click();
    await expect(
      page.getByText("Removal requested. Waiting for an organiser"),
    ).toBeVisible();

    // The organiser sees the request and confirms it.
    const row = op.locator(".removalRow").filter({ hasText: email });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Confirm removal" }).click();

    // The player's page switches to the removed screen, without a reload.
    await expect(
      page.getByRole("heading", { name: "Your details have been removed" }),
    ).toBeVisible();
    await expect(page.locator(".navRail,.topLine")).toHaveCount(0);

    // The organiser sees a former player, and how to finish if needed.
    await expect(
      op.getByText("Former player · sign-in account may still exist").first(),
    ).toBeVisible();
    await expect(
      op.getByText("delete the account in the Firebase console").first(),
    ).toBeVisible();
    await expect(
      op.locator(".memberRow").filter({ hasText: email }),
    ).toHaveCount(0);

    // The player deletes their sign-in account and lands on the sign-in page.
    await page
      .getByRole("button", { name: "Delete my sign-in account" })
      .click();
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
  } finally {
    await op.close();
  }
});

test("marketing and rulebook agree on the format, entry and timing", async ({
  page,
  request,
}) => {
  // Checks the public pages, sitemap and robots file agree with the rulebook.
  const home = await request.get("/");
  const map = await request.get("/sitemap.xml");
  expect(await map.text()).not.toContain("<loc>");
  const reading = await request.get("/llms.txt");
  const guide = await reading.text();
  const urls = Array.from(
    guide.matchAll(/\]\((https?:\/\/[^)]+)\)/g),
    (m) => m[1],
  ).filter((url) => !url.includes("/app/"));
  expect(new Set(urls).size).toBe(10);
  expect(await (await request.get("/robots.txt")).text()).toContain(
    "Disallow: /",
  );
  for (const url of urls) {
    const response = await request.get(url);
    expect(response.ok()).toBe(true);
    expect(url).not.toContain("/app");
    const text = await response.text();
    expect(text).toContain('rel="canonical" href="' + url + '"');
    expect(text).toContain('property="og:url" content="' + url + '"');
    expect(text).toContain('name="robots" content="noindex, nofollow"');
    expect(text).not.toContain("@@");
    if (url !== urls[0]) {
      await page.goto(url);
      await expect(page.locator("main h1")).toHaveCount(1);
      await fits(page);
    }
  }
  expect(reading.headers()["content-type"]).toContain("text/plain");
  for (const path of ["/app/bracket", "/app/schedule"]) {
    expect(guide).toContain(path);
    expect(await (await request.get(path)).text()).toContain(
      "noindex,nofollow",
    );
  }
  expect(guide.startsWith("# Crinkly Waterfall")).toBe(true);
  for (const url of urls) expect(guide).toContain("(" + url + ")");
  expect((await request.get("/.well-known/ai-catalog.json")).status()).toBe(
    404,
  );
  const html = await home.text();
  expect(html).toContain("application/ld+json");
  expect(html).toContain("default 16 places and races");
  expect(html).toContain(
    "The organiser sets each tournament's places, dates, fee and prizes.",
  );
  expect(html).not.toContain("@" + "@ORIGIN");
  await page.goto("/");
  await fits(page);
  await expect(page.locator("h1")).toContainText("Pool Championship");
  expect(await page.locator("link[rel=canonical]").getAttribute("href")).toBe(
    page.url(),
  );
  const image = await page
    .locator('meta[property="og:image"]')
    .getAttribute("content");
  expect((await request.get(image!)).headers()["content-type"]).toContain(
    "image/png",
  );
  const json = JSON.parse(
    await page.locator('script[type="application/ld+json"]').innerText(),
  );
  expect(json.url).toBe(page.url());
  for (const [index, size] of [3, 5, 5, 7].entries()) {
    const button = page.locator(".rounds button").nth(index);
    await expect(button).toContainText("Best of " + size);
    await button.click();
    await expect(page.locator("figcaption")).toContainText(
      "First to " + (size + 1) / 2,
    );
  }

  // The questions open and close with the keyboard.
  const questions = page.locator("#questions [data-slot=accordion-trigger]");
  await expect(questions).toHaveCount(6);
  await questions.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(questions.nth(1)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(questions.nth(1)).toHaveAttribute("aria-expanded", "true");
  await expect(questions.first()).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Enter");
  await expect(questions.nth(1)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("body")).toContainText("R100");
  await expect(page.locator("body")).toContainText("18:30");
  await page.getByRole("link", { name: "Open app" }).click();
  await expect(page).toHaveURL(/\/app\/?$/);
  await quickSignIn(page, "Player");
  await expect(page.locator("main")).toBeVisible();
  await page.goto("/rules?page=5");
  await expect(page.locator(".bookReader h2")).toHaveText("Knockout rounds");
  await expect(page).toHaveURL(/\/app\/rules/);
});

test("account notices keep space between cards and beside the scrollbar", async ({
  page,
}) => {
  // Finds the Google account recovery links, which must not appear on these notices.
  const links = page.locator(
    'a[href*="signin/recovery"],a[href*="accounts.google.com/recovery"]',
  );
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    for (const notice of ["privacy", "terms"]) {
      await page.goto("/app/account?notice=" + notice);
      const sheet = page.getByRole("dialog");
      await expect(sheet.locator('[data-slot="sheet-title"]')).toBeFocused();
      const viewport = sheet.locator('[data-slot="scroll-area-viewport"]');
      await expect(viewport.locator(".settingPanel").first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await sheet.evaluate(async (el) => {
        await Promise.allSettled(
          el
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished),
        );
      });
      const layout = await viewport.evaluate((el) => {
        const outer = el.getBoundingClientRect();
        const cards = [...el.querySelectorAll(".settingPanel")].map((card) =>
          card.getBoundingClientRect(),
        );
        return {
          gap: Math.min(
            ...cards.slice(1).map((card, i) => card.top - cards[i].bottom),
          ),
          gutter: Math.min(
            ...cards.map((card) =>
              Math.min(card.left - outer.left, outer.right - card.right),
            ),
          ),
          overflow: el.scrollWidth - el.clientWidth,
          top: el.scrollTop,
        };
      });
      expect(layout.top).toBe(0);
      expect(layout.gap).toBeGreaterThanOrEqual(15);
      expect(layout.gutter).toBeGreaterThanOrEqual(15);
      expect(layout.overflow).toBeLessThanOrEqual(1);
      await viewport.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await expect(
        sheet.getByRole("link", { name: "Information Regulator complaints" }),
      ).toBeInViewport();
      await expect(
        sheet.getByRole("button", { name: "Close" }),
      ).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(links).toHaveCount(0);
    }
  }
  await page.goto("/app/account");
  await quickSignIn(page, "Player");
  await page.goto("/app/account");
  await expect(
    page.getByRole("button", { name: "Sign out of this device" }),
  ).toBeVisible();
  await expect(links).toHaveCount(0);
});

// Clicks every fixture link, the legal footer links, and unknown paths.
test("all fixture links, legal routes and unknown paths", async ({ page }) => {
  await page.goto("/app/account");
  await quickSignIn(page, "Player");
  await page.locator('.navRail a[href="/app/schedule"]').click();
  for (const match of demoBoard.matches) {
    await page
      .locator('.mp-fixture[href="/app/matches/' + match.id + '"]')
      .click();
    await expect(page.locator(".mp-duel")).toBeVisible();
    await fits(page);
    await page.locator(".mp-back").click();
  }
  await page.setViewportSize({ width: 1100, height: 765 });
  for (const [path, title] of [
    ["privacy", "Privacy notice"],
    ["terms-of-use", "Terms of use"],
  ]) {
    await page.goto("/app/schedule");
    await page.locator('.pageFoot a[href="/' + path + '"]').click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await fits(page);
  }
  await page.goto("/app/matches/invalid");
  await expect(page.getByText("Match unavailable")).toBeVisible();
  await page.goto("/app/unknown-page");
  await expect(page.getByText("Page unavailable")).toBeVisible();
});

// Checks a rulebook edition: one article per page, each with its own heading and, in Chromium, one PDF page per sheet.
async function checkEdition(page: Page, pages: number) {
  const print = page.locator(".bookPrint article");
  await expect(print).toHaveCount(pages);
  const labels = await page.locator(".bookPage").evaluateAll((articles) =>
    articles.map((article) => {
      const heading = article.querySelector("h2");
      return heading && article.getAttribute("aria-labelledby") === heading.id
        ? heading.id
        : "";
    }),
  );
  expect(labels).toHaveLength(pages + 1);
  expect(labels.every(Boolean)).toBeTruthy();
  expect(new Set(labels).size).toBe(labels.length);
  if (test.info().project.name === "chromium") {
    await page.evaluate(() => document.fonts.ready);
    // Count the actual page objects, catching a chapter that spills onto a new sheet.
    const pdf = await page.pdf({ format: "A4" });
    expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(
      pages,
    );
  }
}

test("role rulebooks respect direct links, print access and live revocation", async ({
  page,
}) => {
  // A guest opens the rules from the account page, then a staff member checks edition access.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/app/account");
  await page.locator(".guestLinks").getByText("Rules").click();
  await expect(page.locator(".bookReader h2")).toHaveText("The championship");
  await fits(page);
  await page.goto("/app/rules?edition=organiser&page=11");
  await expect(page.locator(".bookReader .bookMeta")).toContainText(
    "Page 1 of 9",
  );
  await checkEdition(page, 9);
  await page.locator(".guestNav").getByText("Sign in").click();
  await quickSignIn(page, "Staff");
  await page.goto("/app/rules?edition=organiser&page=10");
  const editions = page.locator(".bookEditions");
  const reader = page.locator(".bookReader");
  await expect(editions.getByText("Organiser")).toHaveCount(0);
  await expect(reader.locator(".bookMeta")).toContainText("Page 1 of 9");
  await editions.getByText("Staff").click();
  await expect(reader.locator(".bookMeta")).toContainText("Page 1 of 4");
  await checkEdition(page, 4);
  await reader.getByText("Next page").click();
  await expect(reader.locator(".bookMeta")).toContainText("Page 2 of 4");
  await expect(page).toHaveURL(/edition=staff/);
  await fits(page);
  // Removes the staff role, then checks the staff edition disappears straight away.
  const grant = db.doc(memberPath("demo-staff"));
  try {
    await grant.update({ role: "player" });
    await expect(editions).toHaveCount(0);
    await expect(reader.locator(".bookMeta")).toContainText("Page 1 of 9");
    await checkEdition(page, 9);
  } finally {
    await grant.update({ role: "staff" });
  }
});

test("organiser rulebooks include the full staff and organiser editions", async ({
  page,
}) => {
  await page.goto("/app/account");
  await quickSignIn(page, "Organiser");
  await page.goto("/app/rules?edition=organiser&page=11");
  const reader = page.locator(".bookReader");
  await expect(reader.locator(".bookMeta")).toContainText("Page 11 of 11");
  await checkEdition(page, 11);
  await page.setViewportSize({ width: 320, height: 700 });
  await fits(page);
  await reader.getByText("First page").click();
  await expect(reader.locator(".bookMeta")).toContainText("Page 1 of 11");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".bookEditions").getByText("Staff").click();
  await expect(reader.locator(".bookMeta")).toContainText("Page 1 of 4");
  await page.locator(".bookEditions").getByText("Player").click();
  await expect(reader.locator(".bookMeta")).toContainText("Page 1 of 9");
});

test("nine rulebook pages, one scrolling region and fixed page chrome", async ({
  page,
}) => {
  await page.goto("/app/rules?page=999");
  await expect(page.locator(".guestNav")).toBeVisible();
  await expect(page.locator(".bookEditions,.appFrame,.authScene")).toHaveCount(
    0,
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  const reader = page.locator(".bookReader");
  const viewport = page.locator("#page-viewport");
  await expect(page.locator(".bookIndex a")).toHaveCount(9);
  for (let n = 1; n <= 9; n++) {
    await expect(reader.locator(".bookMeta span")).toHaveText(
      "Page " + n + " of 9",
    );
    await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0);
    await fits(page);
    await viewport.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const y = (await page.locator(".mp-heading").boundingBox())!.y;
    expect(y).toBeCloseTo((await viewport.boundingBox())!.y, 0);
    await reader
      .getByRole("link", { name: n === 9 ? "First page" : "Next page" })
      .click();
  }
  await expect(reader.locator("h2")).toHaveText("The championship");
  await page.goBack();
  await expect(reader.locator("h2")).toHaveText("Punctuality & attendance");
  await choose(page, "Rulebook page", /House playing rules/);
  await expect(reader.locator("h2")).toHaveText("House playing rules");
  await page.setViewportSize({ width: 1440, height: 840 });
  await page.locator(".bookIndex a").nth(4).click();
  await expect(reader.locator("h2")).toHaveText("Knockout rounds");
  await expect(reader).toContainText("21:40");
});

test("TV shows all 15 matches in four connected rounds without vertical clipping", async ({
  page,
}) => {
  await page.goto("/app/tv");
  await quickSignIn(page, "Player");
  await expect(page.locator(".screenTree .bout")).toHaveCount(15);
  await expect(page.locator(".screenTree .branch")).toHaveCount(7);
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [1920, 1080],
    [2560, 1320],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(".screenTree .round h2").first()).toBeVisible();
    await expect
      .poll(() =>
        page.locator(".screenTree .bout").evaluateAll((nodes) =>
          nodes.every((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.height > 42 &&
              r.top >= 0 &&
              r.bottom <= innerHeight &&
              r.right <= innerWidth
            );
          }),
        ),
      )
      .toBe(true);
    const end = await page
      .locator(".round")
      .first()
      .locator(".bout")
      .last()
      .boundingBox();
    expect(end!.y + end!.height).toBeGreaterThan(height * 0.94);
    expect(
      await page
        .locator("#page-viewport")
        .evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(1);
  }
});

test("prize projections follow the current pot and distinguish a full field example", async ({
  page,
}) => {
  // Changes the pot and the Monday in the prize summary, then checks the panel follows.
  const summary = db.doc("events/" + demoTournament + "/views/prizes");
  const original = await summary.get();
  const event = await ref.get();
  try {
    await ref.set(demoBoard);
    await summary.set({ monday: demoBoard.monday, pot: 0 });
    await page.goto("/app/");
    await quickSignIn(page, "Player");
    const panel = page.locator(".prize");
    await expect(panel.getByRole("heading")).toHaveText("Projected prizes");
    await expect(panel.locator("b")).toHaveText(["R0", "R0"]);
    await summary.update({ pot: 1400 });
    await expect(panel.locator("figcaption")).toContainText("R1,400");
    await expect(panel.locator("b")).toHaveText(["R980", "R420"]);
    await summary.update({ pot: 1300 });
    await expect(panel.locator("b")).toHaveText(["R910", "R390"]);
    await summary.update({ monday: "2027-02-22" });
    await expect(panel.locator("figure")).toHaveCount(0);
    await ref.set({ published: true, matches: [] });
    await expect(panel.getByRole("heading")).toHaveText("Potential prizes");
    await expect(panel.locator("b")).toHaveText(["R1,120", "R480"]);
    await expect(panel.locator("figcaption")).toContainText("R1,600");
  } finally {
    await ref.set(event.data()!);
    if (original.exists) await summary.set(original.data()!);
    else await summary.delete();
  }
});

test("the alerts page lists messages, and tapping one marks it read and opens it", async ({
  page,
}) => {
  const folder = db.collection(inboxPath("demo-player"));
  const mine = folder.doc("e2e-alert");
  try {
    await mine.set({
      title: "Will you be there?",
      body: "Playing on 2027-02-08. Answer by 20:00 tonight.",
      link: "/app/player/entry",
      at: Timestamp.now(),
      read: false,
    });
    await page.goto("/app/");
    await quickSignIn(page, "Player");

    // The bell counts the unread message, and opens the page.
    await page.getByRole("link", { name: "Alerts, 1 unread" }).click();
    await expect(page.locator("main h1")).toHaveText("Alerts");
    const row = page.getByRole("button", { name: /Will you be there\?/ });
    await expect(row).toHaveAttribute("data-unread", "true");
    await expect(row).toHaveCSS("font-weight", "800");
    await expect(
      page.getByRole("button", { name: "Allow notifications" }),
    ).toBeVisible();
    await fits(page);

    // Tapping marks it read and opens its link inside the app.
    await row.click();
    await expect(page).toHaveURL(/\/app\/player\/entry/);
    await expect(
      page.getByRole("link", { name: "Alerts", exact: true }),
    ).toBeVisible();
    await expect.poll(async () => (await mine.get()).get("read")).toBe(true);
  } finally {
    await mine.delete();
  }
});

// Players can read the promises and series standings before signing in or entering.
test("public tournament shows sponsor prizes and links to the live series standings", async ({
  page,
}) => {
  const original = await ref.get();
  const series = db.doc("publicSeries/aabbcc");
  const entry = db.doc("events/" + demoTournament + "/entries/demo-player");
  const originalEntry = await entry.get();
  try {
    const offer = {
      name: "Waterfall Shop",
      logo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
      cash: 200,
      multiplier: 2,
      items: [{ what: "Meal voucher", count: 2, place: 1 }],
    };
    await ref.set({
      ...demoBoard,
      series: "aabbcc",
      pot: 1000,
      phase: "Registration",
      matches: [],
      format: { ...demoBoard.format, fee: 175, places: 12, sponsors: [offer] },
    });
    await series.set({
      id: "aabbcc",
      name: "Winter Cup",
      tournaments: [demoTournament],
      split: [70, 30],
      phase: "Open",
      pot: 2200,
      standings: [{ name: "Series Leader", wins: 4, frames: 8, lost: 2 }],
    });
    await page.goto("/app/bracket");
    await expect(
      page.getByRole("heading", { name: "Before you enter" }),
    ).toBeVisible();
    await expect(
      page.getByText("12 places · R175 entry fee", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Waterfall Shop logo" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Prize table", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("table").filter({ hasText: "Meal voucher × 2" }),
    ).toBeVisible();
    await fits(page);
    await page
      .getByRole("link", { name: "View series standings and prizes" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Winter Cup" }),
    ).toBeVisible();
    await expect(
      page.getByText("1. Series Leader", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("4 wins · 6 frames", { exact: true }),
    ).toBeVisible();
    await series.update({
      standings: [{ name: "Series Leader", wins: 5, frames: 10, lost: 2 }],
    });
    await expect(
      page.getByText("5 wins · 8 frames", { exact: true }),
    ).toBeVisible();
    await fits(page);
    await entry.delete();
    await page.goto("/app/account");
    await quickSignIn(page, "Player");
    await page.goto("/app/player/entry");
    await expect(
      page.getByRole("heading", { name: "Before you enter" }),
    ).toBeVisible();
    await expect(
      page.getByText("12 places · R175 entry fee", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Waterfall Shop logo" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Submit entry" }),
    ).toBeVisible();
    await fits(page);
  } finally {
    await ref.set(original.data()!);
    await series.delete();
    if (originalEntry.exists) await entry.set(originalEntry.data()!);
    else await entry.delete();
  }
});
