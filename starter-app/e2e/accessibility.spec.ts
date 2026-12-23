// Checks every page for accessibility problems and for sideways scrolling on narrow screens.
import { test, expect, type Page } from "@playwright/test";
import axe from "axe-core";
import { areas } from "../src/app/model";
import { roles } from "../src/app/demo";

test("route accessibility and narrow-screen layout", async ({
  browser,
}, info) => {
  test.setTimeout(150000);

  // Every problem found is collected here, then checked at the end.
  const findings: string[] = [];

  // Opens one page, waits for it to load, then checks it at three widths.
  async function check(page: Page, path: string) {
    // Waits until the main content has loaded and any loading text is gone.
    await page.goto(path);
    await page.locator("main").first().waitFor();
    await page.waitForFunction(
      () =>
        !document
          .querySelector("main")
          ?.innerText.match(
            /Opening Crinkly|Checking access|Loading page|Checking sign-in/,
          ),
    );
    await page
      .locator("main h1,main h2,main [role=alert]")
      .first()
      .waitFor({ timeout: 5000 });
    // The settings heading can appear while the role's desk is still loading.
    // Check the actual settings cards, including their heading hierarchy.
    if (/^\/app\/(player|staff|organiser)$/.test(path))
      await page.locator("main .ws-brief").waitFor();
    // WebKit sometimes never reports its fonts as ready, so wait three seconds at most.
    await page.evaluate(() =>
      Promise.race([
        document.fonts.ready.then(() => {}),
        new Promise<void>((done) => setTimeout(done, 3000)),
      ]),
    );

    // Loads the axe accessibility checker into the page.
    await page.addScriptTag({ content: axe.source });

    // Checks the page at phone, tablet and desktop widths.
    for (const width of [320, 640, 1280]) {
      await page.setViewportSize({ width, height: width === 640 ? 360 : 760 });

      // Waits two frames so the new layout has been drawn.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );

      // Records any part that is wider than its box, which means sideways scrolling.
      const bad = await page.evaluate(() =>
        ["html", "#page-viewport", "main"].filter((s) => {
          const el = document.querySelector(s);
          return el && el.scrollWidth > el.clientWidth + 2;
        }),
      );
      if (bad.length)
        findings.push(path + " " + width + " overflow " + bad.join(","));

      // The middle width only checks layout, so skip the axe scan there.
      if (width === 640) continue;

      // Runs axe against the page and returns each violation as a short line.
      const errors = await page.evaluate(async () => {
        const scanner = (window as Window & { axe?: typeof axe }).axe;
        if (!scanner) throw new Error("Accessibility scanner did not load");
        const res = await scanner.run(document, {
          runOnly: {
            type: "tag",
            values: [
              "wcag2a",
              "wcag2aa",
              "wcag21a",
              "wcag21aa",
              "wcag22aa",
              "best-practice",
            ],
          },
          resultTypes: ["violations"],
        });
        return res.violations.map((v) =>
          [
            v.id,
            v.nodes[0].target.join(" "),
            v.nodes[0].failureSummary?.slice(0, 155),
          ].join(" "),
        );
      });
      findings.push(...errors.map((msg) => path + " " + width + " " + msg));
    }
  }

  // Checks each role in turn, starting with a guest who is not signed in.
  for (const role of ["guest", ...roles] as const) {
    // A fresh page with reduced motion, so animations do not affect the checks.
    const page = await browser.newPage({
      baseURL: "http://127.0.0.1:5183",
      reducedMotion: "reduce",
    });
    try {
      // Guests only see the public pages.
      if (role === "guest") {
        for (const path of [
          "/",
          "/guide/the-championship",
          "/app/account",
          "/app/bracket",
          "/app/schedule",
          "/app/rules",
          "/privacy",
          "/terms-of-use",
          "/app/privacy",
          "/app/terms",
        ])
          await check(page, path);
        continue;
      }

      // Signs in as this role using the test accounts menu.
      await page.goto("/app/account");
      await page.getByRole("button", { name: "Test accounts" }).click();
      await page
        .getByRole("button", { name: new RegExp("^" + role + "$", "i") })
        .click();
      await expect(page.locator(".ws-brief")).toBeVisible();

      // Pages every role can open. Players get a longer list.
      const common =
        role === "player"
          ? [
              "/",
              "/account",
              "/leaderboard",
              "/privacy",
              "/terms",
              "/schedule",
              "/matches/Q1",
              "/rules",
              "/bracket",
              "/tv",
            ]
          : ["/rules?edition=" + role];
      // Checks the common pages, then the pages for this role's own areas.
      for (const path of [...common, ...areas[role].map(([path]) => path)])
        await check(page, "/app" + path);
    } finally {
      await page.close();
    }
  }

  // Saves every finding to the test report, so it can be read later.
  await info.attach("issues.json", {
    body: JSON.stringify(findings),
    contentType: "application/json",
  });
  expect(findings).toEqual([]);
});
