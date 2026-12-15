// Checks the public site files: search rules, the sitemap and the page links.
import { expect, it } from "vitest";
import { pages } from "../scripts/site";
import { releaseNotice, releaseTarget } from "../src/app/target";

it("separates release configuration from rehearsal accounts and requires a complete public notice", () => {
  const valid = {
    projectId: "crinkly-fixture",
    apiKey: "AIza" + "x".repeat(35),
    appId: "1:123456:web:abc123",
  };

  // A complete release setup is accepted.
  expect(releaseTarget.safeParse(valid).success).toBe(true);

  // Demo, test, local and empty project ids must be refused.
  for (const projectId of [
    "demo-crinkly",
    "crinkly-test-fake",
    "http://localhost",
    "",
  ])
    expect(releaseTarget.safeParse({ ...valid, projectId }).success).toBe(
      false,
    );

  // The public notice needs every field filled in.
  const notice = {
    operator: "Synthetic operator",
    address: "Synthetic address",
    contact: "fixture@example.test",
    eligibility: "Synthetic policy",
    retention: "Synthetic retention",
    effective: "2026-12-14",
  };

  // A full notice is accepted.
  expect(releaseNotice.safeParse(notice).success).toBe(true);

  // Each field must be non-empty on its own.
  for (const field of Object.keys(notice))
    expect(releaseNotice.safeParse({ ...notice, [field]: "" }).success).toBe(
      false,
    );

  // Extra private fields must not be allowed into the notice.
  expect(
    releaseNotice.safeParse({ ...notice, privateKey: "never public" }).success,
  ).toBe(false);
});

it("keeps test sites out of search and rejects invalid public origins and tags", () => {
  const preview = pages("http://localhost:5173");
  expect(preview.get("/robots.txt")).toContain("Disallow: /");
  expect(preview.get("/")).toContain(
    'name="robots" content="noindex, nofollow"',
  );

  // Bad public origins must throw.
  expect(() => pages("http://localhost:5173", true)).toThrow();
  expect(() => pages("", true)).toThrow();
  expect(() => pages("https://example.test", true)).toThrow();
  expect(() =>
    pages("https://crinkly-fixture.web.app", true, '"><script>'),
  ).toThrow();
});

it("lists the ten public documents and only the two spectator app routes", () => {
  const host = "https://crinkly-fixture.web.app";
  const site = pages(host, true, "synthetic_tag_for_local_check");

  // Collect every URL listed in the sitemap.
  const urls = Array.from(
    site.get("/sitemap.xml")!.matchAll(/<loc>([^<]+)<\/loc>/g),
    (m) => m[1],
  );
  expect(urls).toHaveLength(12);
  expect(new Set(urls).size).toBe(12);
  expect(site.get("/robots.txt")).toContain(
    "Sitemap: " + host + "/sitemap.xml",
  );
  expect(site.get("/")).toContain(
    'name="google-site-verification" content="synthetic_tag_for_local_check"',
  );

  // Check each listed page on its own.
  for (const url of urls) {
    const path = new URL(url).pathname;
    expect(url).toBe(host + path);
    expect(
      ["/", "/app/bracket", "/app/schedule"].includes(path) ||
        path.startsWith("/guide/"),
    ).toBe(true);

    // Each page carries its own tags and a single top heading.
    const html = site.get(path)!;
    expect(html.includes('name="google-site-verification"')).toBe(path === "/");
    expect(html).toContain('rel="canonical" href="' + url + '"');
    expect(html).toContain('property="og:url" content="' + url + '"');
    expect(html).toContain('name="robots" content="index, follow"');
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).not.toMatch(/@@|localhost|demo-crinkly/);
    const schema = JSON.parse(
      html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1],
    );
    expect(schema.url).toBe(url);
    expect(site.get("/llms.txt")).toContain("(" + url + ")");
  }
});
