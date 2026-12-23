// Browser test for the queue worker: a staff report is reviewed by an organiser and recorded.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { expect, test, type Page } from "@playwright/test";
import { demoTournament } from "../src/app/demo";
import { workerRules } from "../scripts/worker-rules";
import { fits } from "./interactions";

// Stops unless the test emulators are the ones running.
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18588");
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:19098");

// Signs in as a test account by opening the test accounts menu.
async function account(page: Page, path: string, name: string) {
  await page.goto("/app/" + path);
  await page.getByRole("button", { name: "Test accounts" }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".authScene")).toHaveCount(0);
}

test("a staff report is verified while every organiser browser is closed", async ({
  page,
  browser,
  baseURL,
  browserName,
}) => {
  test.setTimeout(90000);
  // Starts a test database with the worker rules applied.
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-test",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });

  // Reads one document, ignoring security rules, for checking results.
  const read = async (path: string) => {
    let value: Record<string, unknown> | undefined;
    await env.withSecurityRulesDisabled(async (ctx) => {
      value = (await ctx.firestore().doc(path).get()).data();
    });
    return value;
  };

  // Marks the queue worker as the enabled processor.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx
      .firestore()
      .doc("internal/processor")
      .set({ uid: "queue-worker", enabled: true });
  });

  // Starts the queue worker as a separate process, with a small memory limit.
  const agent = fork("scripts/queue-worker.ts", ["--browser"], {
    execArgv: ["--import", "tsx", "--max-old-space-size=128"],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const exited = once(agent, "exit");
  try {
    // Removes the seeded demo board, so the organiser sees the create form.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx
        .firestore()
        .doc("publicCompetitions/" + demoTournament)
        .delete();
    });

    // Creates a tournament as the organiser, through the queue worker, if an earlier browser has not.
    let created = false;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const found = await ctx
        .firestore()
        .collection("tournaments")
        .limit(1)
        .get();
      created = !found.empty;
    });
    await account(
      page,
      created ? "organiser/tournament" : "tournaments",
      "Organiser",
    );
    if (!created) {
      await expect(page.locator(".clubDates .ballWave")).toBeVisible();
      await page.getByRole("link", { name: "New tournament" }).click();
      await page.getByLabel("Tournament name").fill("Worker Cup");
      await page.getByRole("button", { name: "Use club week" }).click();
      await page.getByRole("button", { name: "Create tournament" }).click();
      await expect(
        page.getByRole("heading", { name: "0 entries" }),
      ).toBeVisible();

      // The first tournament stays in registration while another is created.
      await expect(
        page.getByText("Worker Cup", { exact: true }).first(),
      ).toBeVisible();
    }
    const second = "Next Cup " + browserName;
    await page.setViewportSize({ width: 320, height: 720 });
    const start = page.getByRole("link", { name: "New tournament" });
    await start.click();
    await page.getByRole("link", { name: "Back to tournament" }).click();
    await expect(
      page.getByRole("heading", { name: "0 entries" }),
    ).toBeVisible();
    await start.click();
    await page.getByLabel("Tournament name").fill(second);
    await page.getByRole("button", { name: "Use club week" }).click();
    const upload = page.getByLabel("Tournament banner", { exact: true });
    await upload.setInputFiles({
      name: "invalid.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("not a picture"),
    });
    await expect(page.getByText(/could not be opened/)).toBeVisible();
    // The WebKit test browser on Windows loses about half of picked files, even on an empty page, so pick again.
    await expect(async () => {
      await upload.setInputFiles("tests/banner.jpg");
      await expect(
        page.locator(".artPreview img[src^='data:image/jpeg']"),
      ).toHaveCount(2, { timeout: 2000 });
    }).toPass({ timeout: 30000 });
    await fits(page);
    await page.getByRole("button", { name: "Create tournament" }).click();
    const picker = page.getByRole("combobox", {
      name: "Tournament",
      exact: true,
    });
    await expect(picker).toContainText(second);
    const next = new URL(page.url()).searchParams.get("t");
    expect(next).toBeTruthy();
    await page.goto("/app/tournaments");
    const card = page.getByRole("group", { name: second, exact: true });
    await expect(card.locator(".eventArt")).toHaveAttribute(
      "src",
      /^data:image\/jpeg/,
    );
    await expect(card).toContainText(/full capacity.*R1[,\s]?600/i);
    await fits(page);
    await card.getByRole("link", { name: "Edit " + second }).click();
    await expect(page.getByLabel("Tournament name")).toHaveValue(second);
    const before = await read("events/" + next + "/views/banner");
    await expect(page.getByText("Replace banner")).toBeVisible();
    // A replacement with print at all four corners must keep the entire image.
    const replacement = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 400;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#181818";
      ctx.fillRect(0, 0, 1200, 400);
      ctx.font = "bold 36px sans-serif";
      ctx.fillStyle = "#efc66f";
      for (const x of [3, 1110])
        for (const y of [34, 390]) ctx.fillText("GOLD", x, y, 86);
      return canvas.toDataURL().split(",")[1];
    });
    await expect(async () => {
      await upload.setInputFiles({
        name: "replacement.png",
        mimeType: "image/png",
        buffer: Buffer.from(replacement, "base64"),
      });
      await expect(page.locator(".artPreview img").first()).toHaveJSProperty(
        "naturalWidth",
        1200,
        { timeout: 2000 },
      );
    }).toPass({ timeout: 30000 });
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(picker).toContainText(second);
    const after = await read("events/" + next + "/views/banner");
    expect(after?.version).toBeGreaterThan(Number(before?.version));
    expect(after?.image !== before?.image).toBe(true);
    await page.goto("/app/bracket?t=" + next);
    const poster = page.locator(".publicEvent img.eventArt");
    await expect(poster).toHaveJSProperty("naturalWidth", 1200);
    await expect(poster).toHaveCSS("object-fit", "contain");
    expect(
      await poster.evaluate((img) =>
        Math.abs(img.clientWidth - 3 * img.clientHeight),
      ),
    ).toBeLessThan(3);
    await page.goto("/app/tournaments");
    await card.getByRole("link", { name: "Edit " + second }).click();
    await expect(page.getByLabel("Tournament name")).toHaveValue(second);
    const renamed = "Updated " + browserName;
    await page.getByLabel("Tournament name").fill(renamed);
    await page.getByRole("button", { name: "Use Crinkly branding" }).click();
    await page.getByRole("button", { name: "More options" }).click();
    await page.getByLabel("Entry fee in rand", { exact: true }).fill("150");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(picker).toContainText(renamed);
    expect(new URL(page.url()).searchParams.get("t")).toBe(next);
    expect(await read("events/" + next + "/views/banner")).toMatchObject({
      image: null,
    });
    expect(await read("publicCompetitions/" + next)).toMatchObject({
      name: renamed,
      format: { fee: 150 },
    });
    await expect(
      page.getByRole("link", { name: /Worker Cup.*Registration/ }),
    ).toBeVisible();
    await fits(page);

    // Cancelling the selected tournament closes its registration and preserves the audit history.
    await page.getByRole("button", { name: "Cancel tournament" }).click();
    const confirm = page.getByRole("button", { name: "Confirm cancellation" });
    await expect(confirm).toBeDisabled();
    await page.getByLabel("Cancellation reason").fill("Venue closed");
    await confirm.click();
    await expect(
      page.getByRole("heading", { name: "Tournament cancelled" }),
    ).toBeVisible();
    expect(await read("registrationWindows/" + next)).toMatchObject({
      open: false,
    });
    expect(await read("history/" + next)).toMatchObject({
      name: renamed,
      phase: "Cancelled",
    });
    await page.getByRole("link", { name: /Worker Cup.*Registration/ }).click();
    await expect(picker).toContainText("Worker Cup");
    await expect(start).toBeVisible();
    await page.goto("/app/schedule?t=" + next);
    await expect(
      page.getByRole("heading", { name: "Tournament cancelled" }),
    ).toBeVisible();
    await expect(page.getByText("Qualifying nights")).toHaveCount(0);
    await page.goto("/app/");
    await expect(
      page.getByRole("heading", { name: "Worker Cup", exact: true }),
    ).toBeVisible();
    await fits(page);
    // Closes the organiser browser, so only the staff phone is open.
    await page.close();

    // Opens a small touch phone as the staff member and submits an incident.
    const phone = await browser.newPage({
      baseURL,
      viewport: { width: 320, height: 720 },
      hasTouch: true,
    });
    await account(phone, "staff/incidents", "Staff");
    const note = "Inspect table " + browserName;
    await phone.getByLabel("Incident details").fill(note);
    await phone.getByRole("button", { name: "Submit incident" }).tap();

    // Checks the report is pending and the phone layout fits the screen.
    const report = phone.locator(".recordLine").filter({ hasText: note });
    await expect(report.getByText("Pending review")).toBeVisible();
    await fits(phone);

    // Checks the worker saved the request and logged an operation for it.
    const saved = await read("requests/demo-staff");
    expect(saved?.result).toBeGreaterThan(0);
    const operation = await read("operations/" + saved!.id);
    expect(operation).toMatchObject({
      operator: "queue-worker",
      uid: "demo-staff",
      role: "staff",
    });

    // Opens the review page as the organiser and records a resolution.
    const reviewer = await browser.newPage({ baseURL });
    await account(reviewer, "organiser/review", "Organiser");
    const issue = reviewer.locator(".recordLine").filter({ hasText: note });
    await issue.getByLabel("Resolution").fill("Inspection complete");
    await issue.getByRole("button", { name: "Record resolution" }).click();

    // Checks the staff report now shows as reviewed, and no reconnect button is shown.
    await expect(
      report.getByText("Reviewed · Inspection complete"),
    ).toBeVisible();
    await expect(
      reviewer.getByRole("button", { name: "Reconnect queue" }),
    ).toHaveCount(0);

    // Checks the worker logged the organiser decision as a resolve action.
    const decision = await read("requests/demo-organiser");
    expect(await read("operations/" + decision!.id)).toMatchObject({
      operator: "queue-worker",
      uid: "demo-organiser",
      action: { kind: "resolve" },
    });

    // Closes both browsers.
    await reviewer.close();
    await phone.close();
  } finally {
    // Always stops the worker, cleans up the test database, and checks the worker exited cleanly.
    if (agent.connected) agent.disconnect();
    const [code] = await exited;
    await env.cleanup();
    expect(code).toBe(0);
  }
});
