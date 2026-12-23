// Exercise the saved file with network access disabled. Run after build.mjs.
import { chromium, expect, firefox, webkit } from "@playwright/test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const file = new URL(
  "../../../project/explainers/Crinkly-Full-App.html",
  import.meta.url,
);
const dir = process.env.CLUB_SHOTS;
if (dir) mkdirSync(dir, { recursive: true });
const engine = process.argv[2] ?? "chromium";
const selected = { chromium, firefox, webkit }[engine];
assert(selected, "Choose chromium, firefox or webkit");
const browser = await selected.launch();
const problems = [];
async function review(width) {
  const page = await browser.newPage({
    viewport: { width, height: width >= 768 ? 984 : 854 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => problems.push([width, e.message.slice(0, 200)]));
  await page.route(/^https?:/, (route) => {
    problems.push([width, "unexpected network request"]);
    return route.abort();
  });
  await page.goto(file.href);
  await page.waitForFunction(
    () =>
      typeof document.querySelector("iframe")?.contentWindow?.jump ===
      "function",
  );
  const frame = page.frames()[1];
  const pick = async (label) => {
    await page.selectOption("#pages", { label });
    await frame
      .locator("#root > *, .clockDialog,.updatePage")
      .first()
      .waitFor({ state: "attached" });
    await frame
      .waitForFunction((label) => {
        if (label === "Opening screen")
          return !!document.querySelector(".bootScreen");
        if (label === "App update")
          return !!document.querySelector(".updatePage");
        const content = document.querySelector("main")?.innerText.trim();
        return (
          !!content &&
          !/Checking access…|Loading page…|Checking sign-in…|Checking registration…/.test(
            content,
          )
        );
      }, label)
      .catch(() => {
        throw Error("Page did not finish loading: " + label);
      });
    await frame.evaluate(async () => {
      // A role change mounts the shell before the route and in-memory records.
      await document.fonts.ready;
      await new Promise((resolve) => {
        let last = "",
          since = performance.now();
        function settled(now) {
          const text = document.body.innerText;
          if (text !== last) {
            since = now;
            last = text;
          }
          if (now - since >= 120) resolve();
          else requestAnimationFrame(settled);
        }
        requestAnimationFrame(settled);
      });
    });
  };
  const shot = async (name) => {
    if (dir)
      await page.screenshot({ path: join(dir, width + "-" + name + ".png") });
  };
  let total = 0;
  async function check(name) {
    const result = await frame.evaluate(() => {
      const failures = [];
      const all = (sel) =>
        Array.from(document.querySelectorAll(sel)).filter(
          (el) => el.getClientRects().length,
        );
      for (const el of all(
        "html,#page-viewport,main,.settingPanel,.workspace,.dayEditor,.clockDialog,.clubGuide,.createFlow,.publicEvent,.tvHead,.eventActions,.choice,.flowFields,.roundNav",
      ))
        if (el.scrollWidth > el.clientWidth + 2)
          failures.push([
            el.className.slice(0, 25),
            el.scrollWidth - el.clientWidth,
          ]);
      for (const button of all(".roundNav button")) {
        const rect = button.getBoundingClientRect();
        if (
          rect.width < 43.9 ||
          rect.height < 43.9 ||
          button.scrollWidth > button.clientWidth + 1
        )
          failures.push([
            "bracket target",
            button.innerText,
            rect.width,
            rect.height,
          ]);
      }
      for (const el of all(
        "button:not([role=checkbox]),.choice,.navRail a,[data-slot=button],.tournamentPicker [data-slot=select-value]",
      )) {
        if (
          el.textContent.trim() &&
          el.clientWidth &&
          el.scrollWidth > el.clientWidth + 3 &&
          getComputedStyle(el).overflowX !== "auto"
        )
          failures.push([
            "clipped control",
            el.innerText.slice(0, 32),
            el.scrollWidth - el.clientWidth,
          ]);
      }
      const boxes = all('[data-slot="checkbox"]');
      for (const box of boxes) {
        const r = box.getBoundingClientRect(),
          label = box.closest("label")?.getBoundingClientRect();
        if (
          Math.abs(r.width - r.height) > 0.5 ||
          r.width < 19 ||
          !label ||
          label.height < 44 ||
          Math.abs(label.y + label.height / 2 - r.y - r.height / 2) > 1
        )
          failures.push([
            "checkbox",
            r.width,
            r.height,
            label?.height,
            box.parentElement.innerText.slice(0, 32),
          ]);
      }
      for (const el of all(
        ".mp-dates button,.mode button,.roundNav button,.eventCover > .liveBox,.eventCover > .eventCall",
      ))
        if (getComputedStyle(el).borderRadius !== "0px")
          failures.push(["inner corners", el.className.slice(0, 25)]);
      for (const img of all("img.eventArt"))
        if (
          getComputedStyle(img).objectFit !== "contain" ||
          (img.complete && !img.naturalWidth)
        )
          failures.push(["artwork", img.alt]);
      return { failures, count: boxes.length };
    });
    if (result.failures.length) problems.push([width, name, result.failures]);
    total += result.count;
  }
  const labels = await page.locator("#pages optgroup option").allTextContents();
  // Check rendered contrast on a flat patch beneath the app-wide texture.
  // An SVG can load successfully and still be invisible after compositing.
  const patch = await frame.addStyleTag({
    content: `body::before {
      content: ""; position: fixed; inset: 0; z-index: 2147483645;
      background: #121212; pointer-events: none;
    }`,
  });
  try {
    const box = await page.locator("iframe").boundingBox();
    const clip = {
      x: Math.round(box.x) + 20,
      y: Math.round(box.y) + 20,
      width: 160,
      height: 160,
    };
    await expect
      .poll(
        async () => {
          const pixels = await sharp(await page.screenshot({ clip })).stats();
          // Firefox and WebKit also encode an opaque alpha channel.
          return pixels.channels
            .slice(0, 3)
            .every(({ mean, stdev }) => mean < 25 && stdev > 2 && stdev < 6);
        },
        {
          message: "Film grain should be visible and keep the carbon base dark",
        },
      )
      .toBe(true);
  } finally {
    await patch.evaluate((node) => node.remove());
  }
  for (const label of labels) {
    await pick(label);
    if (label === "Entry practice" || label === "Registration")
      await expect(frame.getByRole("checkbox")).toHaveCount(10);
    await check(label);
    if (
      [
        "Overview",
        "Tournaments",
        "My entry",
        "Playing schedule",
        "Registration",
        "Staff home",
        "Manage tournament",
        "TV countdown",
        "Scoring",
        "Live bracket",
        "App update",
        "Match details",
        "Attendance",
        "My fixtures",
        "Organiser home",
        "Edit tournament",
      ].includes(label)
    )
      await shot(label);
  }
  await pick("Two-week entry");
  const selection = frame.getByRole("checkbox").first();
  await selection.click();
  const trigger = frame.getByRole("button", { name: "More info" });
  await trigger.focus();
  await trigger.press("Enter");
  const guide = frame.locator(".clubGuide");
  await guide.waitFor();
  assert.deepEqual(
    await guide
      .locator("time")
      .evaluateAll((elements) => elements.map((el) => el.dateTime)),
    [
      "2027-03-08",
      "2027-03-10",
      "2027-03-12",
      "2027-03-15",
      "2027-03-19",
      "2027-03-19",
    ],
  );
  const copy = await guide.innerText();
  for (const value of [
    "Waterfall Winter Series",
    "Maple cue",
    "18:00",
    "Race to 4",
  ])
    assert(copy.toLowerCase().includes(value.toLowerCase()), value);
  await check("Two-week guide");
  await shot("guide");
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  await expect(trigger).toBeFocused();
  assert(await selection.isChecked());
  await pick("Create tournament");
  const btn = (name, scope = frame) =>
    scope.getByRole("button", { name, exact: true });
  const fill = (name, value, scope = frame) =>
    scope.getByLabel(name, { exact: true }).fill(value);
  for (const [label, value] of [
    ["Tournament name", "Cobalt Cup"],
    ["Places (4 to 64)", "16"],
    ["Entry fee in rand", "100"],
    ["Venue cut (%)", "0"],
  ])
    await fill(label, value);
  await btn("Continue to prizes").click();
  await check("prizes");
  assert.equal(await frame.locator(".prizePlaces input").count(), 1);
  await btn("Add place").click();
  await btn("70 / 30").click();
  await btn("Continue to match days").click();
  assert.equal(await frame.locator(".playCalendar [data-play]").count(), 0);
  await frame.locator(".playCalendar .rdp-nav button").last().click();
  const days = await frame
    .locator(".playCalendar button[data-day]:enabled")
    .evaluateAll((els) => els.map((e) => e.dataset.day));
  for (const [i, count] of [4, 4, 2, 2, 2, 1].entries()) {
    await frame
      .locator('.playCalendar button[data-day="' + days[i + 5] + '"]')
      .click();
    const d = frame.locator(".dayEditor");
    await btn(String(count), d).click();
    if (!i) {
      await btn("Start, choose time").click();
      const clock = frame.locator(".clockDialog");
      await btn(
        "17",
        clock.getByRole("group", { name: "Hour", exact: true }),
      ).click();
      await check("time picker");
      await shot("time");
      await btn(
        "00",
        clock.getByRole("group", { name: "Minute", exact: true }),
      ).click();
      await expect(clock).toBeHidden();
      await expect(btn("Start, 17:00")).toBeFocused();
      for (const [k, v] of [
        ["Minutes (15–180)", "45"],
        ["Tables (1–8)", "2"],
        ["Race to (1–9)", "3"],
      ])
        await fill(k, v, d);
      await check("day settings");
      await shot("day");
    } else await btn("Reuse times and tables").click();
    const save = btn("Save day", d);
    await expect(save)
      .toBeEnabled({ timeout: 2500 })
      .catch(async (e) => {
        console.error(
          width,
          i,
          await d.innerText(),
          await d
            .locator("input")
            .evaluateAll((inputs) => inputs.map((input) => input.value)),
        );
        throw e;
      });
    await save.click();
  }
  await check("match days");
  await btn("Continue to registration").click();
  await btn("Suggest registration dates").click();
  const box = frame.getByRole("checkbox", {
    name: "Allow other tournaments on these dates",
  });
  await box.scrollIntoViewIfNeeded();
  await check("date sharing");
  await shot("dates");
  assert.equal(await box.isChecked(), false);
  await frame
    .getByText("Allow other tournaments on these dates", { exact: true })
    .click();
  assert(await box.isChecked());
  await check("selected date sharing");
  await page.bringToFront();
  await box.focus();
  await expect(box).toBeFocused();
  await box.press("Space");
  await expect(box).not.toBeChecked();
  await btn("Continue to review").click();
  await check("review");
  assert(await btn("Create tournament").isEnabled());
  console.log(
    width,
    labels.length,
    "pages plus wizard,",
    total,
    "checkbox observations",
  );
  await page.close();
}
try {
  // Keep a single foreground page so keyboard actions cannot cross between widths.
  for (const width of [1440, 768, 390, 320]) await review(width);
  console.log(JSON.stringify(problems).slice(0, 2500));
  assert.equal(problems.length, 0);
} finally {
  await browser.close();
}
