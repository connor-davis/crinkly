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
    if (!created) {
      await account(page, "organiser/tournament", "Organiser");
      await page.getByLabel("Tournament name").fill("Worker Cup");
      await page.getByRole("button", { name: "Create tournament" }).click();
      await expect(
        page.getByRole("heading", { name: "0 entries" }),
      ).toBeVisible();
    }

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
