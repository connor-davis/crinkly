// Checks the built web app works offline and that its install worker updates correctly.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { strict as assert } from "node:assert";
import { chromium } from "@playwright/test";

// The built app folder that the local test server serves.
const dir = resolve("dist");

// The file types the server knows, and the header it sends for each.
const types = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
};

// The worker version. Starts at 1, then switches to 2 to test an update.
let version = 1;

// Counts the bytes sent, to report the download size.
let servedBytes = 0;

// A small local web server that serves the built files.
const server = createServer((req, res) => {
  // Works out which file the request wants.
  const route = new URL(req.url, "http://localhost").pathname;
  const path = resolve(
    dir,
    route === "/"
      ? "index.html"
      : /^\/app(?:\/|$)/.test(route)
        ? "app-shell.html"
        : route.slice(1) +
          (route.startsWith("/guide/") && !route.endsWith(".html")
            ? ".html"
            : ""),
  );

  // Refuses paths outside the build folder, missing files and unknown types.
  if (
    !path.startsWith(dir + sep) ||
    !existsSync(path) ||
    !types[extname(path)]
  ) {
    console.log("missing", route);
    res.writeHead(404);
    res.end();
    return;
  }

  // Sends the file, and counts its bytes.
  const data = readFileSync(path);
  servedBytes += data.byteLength;
  res.setHeader("Content-Type", types[extname(path)]);

  // Images and fonts can be cached for a day.
  if (/\.(woff2|webp|png)$/.test(path))
    res.setHeader("Cache-Control", "public,max-age=86400");

  // After the update step, the service worker file is changed so the browser sees a new version.
  if (route === "/sw.js" && version === 2)
    res.end(
      data
        .toString()
        .replace(
          /app-shell.html",revision:"[^"]+"/,
          'app-shell.html",revision:"two"',
        ) + "\n// updated",
    );
  else res.end(data);
});

// Starts the server on a free port, then remembers its address.
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;

// The browser, which is set inside the try block so it can be closed in finally.
let browser;
try {
  // Opens a browser that only talks to the local server.
  browser = await chromium.launch();
  const ctx = await browser.newContext({ baseURL: base });
  const page = await ctx.newPage();

  // Closes the browser if the whole check takes too long.
  const timer = setTimeout(() => {
    console.log("timeout");
    browser.close();
  }, 25000);
  timer.unref();

  // Blocks any request that goes to another site.
  await ctx.route("**/*", (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );

  // Collects page errors, and sets a shorter wait time for each step.
  const errors = [];
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));

  // Opens the bracket page and waits for the service worker to become active.
  await page.goto("/app/bracket");
  await page.locator(".guestNav").waitFor();
  await page.waitForFunction(
    async () =>
      (await navigator.serviceWorker.getRegistration())?.active?.state ===
      "activated",
  );

  // Checks the service worker controls the /app scope.
  assert.equal(
    await page.evaluate(
      async () => (await navigator.serviceWorker.ready).scope,
    ),
    base + "/app",
  );

  // Counts the files and bytes saved in the offline cache, and rejects any live data in it.
  const cacheStats = await page.evaluate(async () => {
    let bytes = 0,
      files = 0;
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        if (
          url.origin !== location.origin ||
          /\/(?:google\.firestore|identitytoolkit|v1)\//.test(url.pathname)
        ) {
          throw Error("Unexpected entry in the offline cache");
        }
        const response = await cache.match(request);
        bytes += (await response.arrayBuffer()).byteLength;
        files++;
      }
    }
    return { files, bytes };
  });

  // The cache must hold something, then report the sizes.
  assert(cacheStats.files > 0 && cacheStats.bytes > 0);
  console.log(
    "Initial app download on uncompressed loopback server",
    servedBytes,
    "body bytes",
  );
  console.log(
    "Installed cache",
    cacheStats.files,
    "files",
    cacheStats.bytes,
    "bytes",
  );

  // Reloads so the worker takes control of the page.
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.locator(".guestNav").waitFor();
  console.log(
    "worker controlling",
    await page.evaluate(() => navigator.serviceWorker.controller.state),
  );

  // Saves a sample published board, so the offline check has something to show.
  await page.evaluate(() =>
    localStorage.setItem(
      "crinkly.board.demo-crinkly.crinkly-local-setup",
      JSON.stringify({
        published: true,
        phase: "Registration",
        matches: [],
        monday: "2027-02-08",
      }),
    ),
  );

  // Goes offline, then checks the bracket page loads from the cache.
  await ctx.setOffline(true);
  await page.reload();
  await page.locator(".guestNav").waitFor();
  await page.locator(".treeTitle").waitFor();
  assert.equal(await page.locator(".pendingBout").count(), 15);
  await page.getByText("Offline · Last known scores").waitFor();
  console.log("offline bracket loaded and labelled");

  // Checks the schedule page works offline too.
  await page.goto("/app/schedule");
  await page.getByRole("heading", { name: "Playing schedule" }).waitFor();
  await page.getByText("Offline · Last known scores").waitFor();
  assert.equal(await page.locator(".timeRow").count(), 8);
  await page.getByText("17:30 · 18:10 · 18:50 · 19:30").waitFor();

  // Checks the public rulebook opens on page 9 offline.
  await page.goto("/app/rules?page=9");
  await page
    .locator(".bookReader")
    .getByText("Page 9 of 9", { exact: true })
    .waitFor();
  assert.equal(await page.locator(".bookIndex a").count(), 9);

  // Checks the restricted editions are hidden, for both staff and organiser.
  for (const edition of ["staff", "organiser"]) {
    await page.goto("/app/rules?edition=" + edition + "&page=2");
    await page.getByRole("heading", { name: "Player rulebook" }).waitFor();
    await page
      .locator(".bookReader")
      .getByText("Page 1 of 9", { exact: true })
      .waitFor();
    assert.equal(await page.locator(".bookEditions").count(), 0);
    assert.equal(await page.locator(".bookIndex a").count(), 9);
  }
  console.log(
    "offline schedule and public rulebook loaded, restricted editions unavailable",
  );

  // Goes back online, then makes the worker check for and load the new version.
  await ctx.setOffline(false);
  await page.waitForTimeout(2000);
  version = 2;
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.ready).update();
  });
  await page.getByText("Update and reload").click();
  await page.waitForFunction(
    async () => !(await navigator.serviceWorker.ready).waiting,
  );
  await page.locator(".guestNav").waitFor();

  // Fails if any page errors happened during the run.
  assert.deepEqual(errors, []);
  console.log("updated worker loaded");
} finally {
  // Always closes the browser and the server, even when a check fails.
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
