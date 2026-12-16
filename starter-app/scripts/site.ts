// Builds the public website pages, search files, images and fonts for the build.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { legalPages } from "./legal-pages.ts";
import type { PublicNotice } from "../src/features/legal/legal-copy.ts";
import type { Plugin } from "vite";

// The default four-round example, from first to last.
const rounds = ["Qualifiers", "Quarter-finals", "Semi-finals", "Final"];

// The round buttons shown on the page, each with its player count and race length.
const steps = rounds
  .map((title, i) => {
    // How many wins are needed to win each round.
    const wins = [2, 3, 3, 4][i];
    return (
      '<button type="button" data-detail="' +
      (16 >> i) +
      " players in the default plan · First to " +
      wins +
      ' frames" aria-pressed="' +
      (i === 0) +
      '">' +
      title +
      "<span>Best of " +
      (wins * 2 - 1) +
      "</span></button>"
    );
  })
  .join("");

// The SVG drawing of the bracket: lines and dots for each round, plus the final badge.
const tree =
  rounds
    .map((_, stage) => {
      // Position and spacing for this round's column.
      const x = 54 + stage * 110;
      const n = 16 >> stage;
      const spacing = 226 / n;
      return (
        '<g data-id="' +
        stage +
        '">' +
        Array.from({ length: n }, (_, i) => {
          const y = 38 + spacing * (i + 0.5);
          return (
            '<path d="M' +
            x +
            " " +
            y +
            "h55v" +
            (i % 2 ? -spacing / 2 : spacing / 2) +
            'h55" stroke="#ffda70" fill="none" stroke-width="2" pathLength="1"/><circle fill="#fff4d8" stroke="#101114" stroke-width="2" cx="' +
            x +
            '" cy="' +
            y +
            '" r="' +
            Math.min(5 + stage * 3, 14) +
            '"/>'
          );
        }).join("") +
        "</g>"
      );
    })
    .join("") +
  '<circle cx="494" cy="151" r="21" fill="#111"/><circle cx="494" cy="151" r="12" fill="white"/><text x="494" y="157" text-anchor="middle" fill="#111" font-size="17" font-weight="bold">8</text>';

// Makes the crest images, the share card and the fonts, and returns them by file name.
async function artwork() {
  // Holds each finished file, keyed by its name.
  const files = new Map<string, Buffer>();

  // Uses a private crest if one exists, otherwise the public ball image.
  const image = existsSync("src/assets/crest.local.png")
    ? "src/assets/crest.local.png"
    : "public/ball-512.png";

  // Crops the crest into a circle at 1024 pixels.
  const crest = await sharp(image)
    .resize(1024, 1024)
    .composite([
      {
        input: Buffer.from(
          '<svg width="1024" height="1024"><circle cx="512" cy="512" r="497"/></svg>',
        ),
        blend: "dest-in",
      },
    ])
    .png()
    .toBuffer();

  // Small crest for the web and the app icons, in several sizes.
  files.set(
    "crest.webp",
    await sharp(crest).resize(120, 120).webp({ quality: 88 }).toBuffer(),
  );
  for (const size of [96, 180, 192, 512])
    files.set(
      "crest-" + size + ".png",
      await sharp(crest).resize(size, size).png().toBuffer(),
    );

  // Icon with padding, so it still looks right on a round or square phone icon.
  files.set(
    "maskable.png",
    await sharp(crest)
      .resize(396)
      .extend({
        top: 58,
        bottom: 58,
        left: 58,
        right: 58,
        background: "#121315",
      })
      .flatten({ background: "#121315" })
      .png()
      .toBuffer(),
  );

  // The text for the share card, as an SVG.
  const copy = Buffer.from(
    '<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg"><g font-family="Arial,sans-serif" font-weight="bold" fill="#ffffff"><text x="500" y="232" font-size="38" letter-spacing="5" fill="#f0c453">CRINKLY WATERFALL</text><text x="492" y="344" font-size="100" font-style="italic">POOL</text><text x="496" y="421" font-size="65" font-style="italic">CHAMPIONSHIP</text></g></svg>',
  );

  // Share card image: dark background, crest on the left, and the text.
  files.set(
    "championship.png",
    await sharp({
      create: { width: 1200, height: 630, channels: 3, background: "#0e1013" },
    })
      .composite([
        {
          input: await sharp(crest).resize(400).png().toBuffer(),
          left: 58,
          top: 115,
        },
        { input: copy },
      ])
      .png()
      .toBuffer(),
  );

  // The two fonts used by the public pages.
  files.set(
    "display.woff2",
    readFileSync(
      "node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-italic.woff2",
    ),
  );
  files.set(
    "text.woff2",
    readFileSync(
      "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
    ),
  );
  return files;
}

// The player rulebook pages, read from the rulebook file.
const book = JSON.parse(
  readFileSync("src/features/rules/rulebook.json", "utf8"),
) as {
  title: string;
  lead: string;
  parts: string[][];
  rows: string[][];
}[];

// Makes text safe to put inside HTML, by escaping the special characters.
const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

// The web address of each rulebook page, made from its title.
const guides = book.map(
  (p) => "/guide/" + p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
);

// The side menu of links to every rulebook page.
const nav = book
  .map(
    (p, i) =>
      '<a href="' +
      guides[i] +
      '">' +
      (i + 1) +
      ". " +
      escape(p.title) +
      "</a>",
  )
  .join("");

// Makes every public page for a host, returned as a map from URL path to HTML.
export function pages(
  host: string,
  listed = false,
  token = "",
  shell = readFileSync("index.html", "utf8")
    .replaceAll("@@ORIGIN@@", host)
    .replace("@@SPECTATORS@@", listed ? "yes" : "no"),
) {
  // Checks the host is a valid Firebase web address, or a local address.
  if (
    host &&
    !/^https:\/\/[a-z][a-z0-9-]{4,28}[a-z0-9]\.web\.app$/.test(host) &&
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(host)
  )
    throw Error("Invalid site address");

  // Checks the search verification tag looks right, if one is given.
  if (token && !/^[a-zA-Z0-9_-]{12,160}$/.test(token))
    throw Error("Invalid verification tag");

  // Search indexing is only allowed on a real https host.
  if (listed && !host.startsWith("https://"))
    throw Error("Indexing requires a configured public host");

  // Builds the home page, filling in the host, search settings and bracket.
  const home = readFileSync("site.html", "utf8")
    .replaceAll("@@ORIGIN@@", host)
    .replace("@@ROBOTS@@", listed ? "index, follow" : "noindex, nofollow")
    .replace(
      "@@STYLE@@",
      readFileSync("site.css", "utf8") +
        "\n" +
        readFileSync("src/components/ui/accordion.css", "utf8"),
    )
    .replace("@@STEPS@@", steps)
    .replace("@@TREE@@", tree)
    .replace(
      "</head>",
      (token
        ? '<meta name="google-site-verification" content="' + token + '">'
        : "") + "</head>",
    );

  // Holds every finished file, keyed by its URL path. The home page goes in first.
  const files = new Map<string, string>([["/", home]]);

  // Builds one rulebook page for each entry in the rulebook.
  book.forEach((page, i) => {
    // The page address and title, used in the page and its search data.
    const url = host + guides[i],
      title = page.title + " | Crinkly Waterfall player guide";

    // The main content of the page: heading, lead text, table and sections.
    const body =
      '<main id="content" class="wrap guide"><article><p class="kicker">Player guide · ' +
      (i + 1) +
      " of " +
      book.length +
      "</p><h1>" +
      escape(page.title) +
      '</h1><p class="intro">' +
      escape(page.lead) +
      "</p>" +
      (page.rows.length
        ? "<table><tbody>" +
          page.rows
            .map(
              ([k, v]) =>
                '<tr><th scope="row">' +
                escape(k) +
                "</th><td>" +
                escape(v) +
                "</td></tr>",
            )
            .join("") +
          "</tbody></table>"
        : "") +
      page.parts
        .map(([k, v]) => "<h2>" + escape(k) + "</h2><p>" + escape(v) + "</p>")
        .join("") +
      '<a class="btn" href="' +
      (guides[i + 1] ?? "/app/schedule") +
      '">' +
      (guides[i + 1] ? "Next page →" : "View schedule") +
      "</a></article><aside><strong>Player rulebook</strong>" +
      nav +
      "</aside></main>";
    const schema = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebPage",
      url,
      name: title,
      inLanguage: "en-ZA",
      description: page.lead,
      isPartOf: {
        "@type": "WebSite",
        url: host + "/",
        name: "Crinkly Waterfall Pool Championship",
      },
    }).replaceAll("<", "\\u003c");

    // Copies the home page, then swaps in this page's title, text, links and body.
    const html = home
      .replace(/<meta name="google-site-verification" content="[^"]+">/, "")
      .replace(/<title>.*?<\/title>/, "<title>" + escape(title) + "</title>")
      .replace(
        /(name="description" content=")[^"]+"/,
        "$1" + escape(page.lead) + '"',
      )
      .replace(
        /(property="og:description" content=")[^"]+"/,
        "$1" + escape(page.lead) + '"',
      )
      .replace(
        /(property="og:title" content=")[^"]+"/,
        "$1" + escape(title) + '"',
      )
      .replace(/(<link rel="canonical" href=")[^"]+"/, "$1" + url + '"')
      .replace(/(property="og:url" content=")[^"]+"/, "$1" + url + '"')
      .replace(
        /<script type="application\/ld\+json">.*?<\/script>/,
        '<script type="application/ld+json">' + schema + "</script>",
      )
      .replace(/<main id="content">[\s\S]*?<\/main>/, body)
      .replace(/<script>[\s\S]*?<\/script>/, "")
      .replaceAll('href="#', 'href="/#')
      .replace('href="/#content"', 'href="#content"');
    files.set(guides[i], html);
  });

  // The two public pages for spectators: the bracket and the schedule.
  const spectatorPages = [
    [
      "/app/bracket",
      "Tournament bracket",
      "Follow the published tournament bracket at Crinkly Waterfall. See live scores, byes, sponsors and approved results.",
    ],
    [
      "/app/schedule",
      "Match schedule",
      "Find the organiser's published qualifying and knockout dates and times at Crinkly Waterfall. All times are South African Standard Time.",
    ],
  ];

  // Builds each spectator page from the app shell, with its own title and search data.
  for (const [path, heading, description] of spectatorPages) {
    const url = host + path;
    const title = heading + " | Crinkly Waterfall Pool Championship";
    const schema = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: title,
      url,
      description,
      inLanguage: "en-ZA",
    });
    files.set(
      path,
      shell
        .replace(/<title>.*?<\/title>/, "<title>" + title + "</title>")
        .replace(
          'content="noindex,nofollow"',
          listed ? 'content="index, follow"' : 'content="noindex, nofollow"',
        )
        .replace(/(property="og:title" content=")[^"]+"/, "$1" + title + '"')
        .replace(
          /(property="og:description" content=")[^"]+"/,
          "$1" + description + '"',
        )
        .replace(
          "</head>",
          '<meta name="description" content="' +
            description +
            '"><link rel="canonical" href="' +
            url +
            '"><meta property="og:url" content="' +
            url +
            '"><script type="application/ld+json">' +
            schema +
            "</script></head>",
        )
        .replace(
          '<div id="root"></div>',
          '<div id="root"><main><h1>' +
            heading +
            "</h1><p>" +
            description +
            "</p><noscript>Enable JavaScript to see the live competition.</noscript></main></div>",
        ),
    );
  }

  // A plain text index of the site, for AI tools to read.
  const reading = book.map(
    (p, i) => "- [" + p.title + "](" + host + guides[i] + "): " + p.lead,
  );
  files.set(
    "/llms.txt",
    [
      "# Crinkly Waterfall Pool Championship",
      "",
      "> Singles eight-ball at Crinkly Waterfall in Durban, South Africa. The organiser sets each tournament's places, fee and day plan. Times use SAST (UTC+2).",
      "",
      "## Championship",
      "",
      "- [Entry, format and venue](" +
        host +
        "/): Competition overview and directions.",
      "",
      ...spectatorPages.map(
        ([path, heading]) => "- [" + heading + "](" + host + path + ")",
      ),
      "",
      "## Player rulebook",
      "",
      ...reading,
      "",
    ].join("\n"),
  );

  // The sitemap entries. Only listed when the site is approved for search.
  const urls = listed
    ? ["/", ...guides, ...spectatorPages.map(([path]) => path)]
        .map((path) => "<url><loc>" + host + path + "</loc></url>")
        .join("\n")
    : "";
  files.set(
    "/sitemap.xml",
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      urls +
      "\n</urlset>\n",
  );

  // The robots file. Lets search engines in only when the site is approved.
  files.set(
    "/robots.txt",
    listed
      ? "User-agent: *\nAllow: /\n\nSitemap: " + host + "/sitemap.xml\n"
      : "User-agent: *\nDisallow: /\n",
  );
  return files;
}

// The Vite plugin that adds the public site to the build and to the local dev server.
export function publicSite(
  notice: PublicNotice | null = null,
  live = false,
  trial = false,
): Plugin {
  // Builds the legal pages up front.
  const notices = legalPages(notice, live, trial);

  // Holds the artwork promise, and the build and search settings.
  let assets: ReturnType<typeof artwork>;
  let building = false;
  let origin = "",
    verification = "",
    listed = false;
  return {
    name: "crinkly-site",

    // Reads the build settings once Vite is ready, and starts making the artwork.
    configResolved(config) {
      building = config.command === "build";
      const project = config.env.VITE_PROJECT_ID;
      if (project) origin = "https://" + project + ".web.app";
      verification = process.env.CRINKLY_SEARCH_VERIFICATION ?? "";
      listed =
        process.env.CRINKLY_PUBLIC_INDEXING === "approved" &&
        config.mode === "release" &&
        config.command === "build" &&
        !/^(demo-|crinkly-test-)/.test(project ?? "");
      assets = artwork();
    },

    // During a build, adds the FAQ page as an extra entry point.
    buildStart() {
      if (building)
        this.emitFile({
          type: "chunk",
          id: join(process.cwd(), "src/features/rules/faq.tsx"),
          name: "faq",
        });
    },

    // Fills in the search settings and the address in the main HTML page.
    transformIndexHtml(html, ctx) {
      const host = ctx.server?.config.server.port;
      return html
        .replace("@@SPECTATORS@@", listed ? "yes" : "no")
        .replaceAll("@@ORIGIN@@", host ? "http://localhost:" + host : origin);
    },

    // In the local dev server, serves the public pages, images and fonts directly.
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split("?")[0] ?? "";
        const host = req.headers.host ?? "";

        // Only handles requests from the local machine.
        if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host)) return next();

        // Serves the legal pages.
        if (notices.has(path)) {
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end(notices.get(path));
          return;
        }

        // Blocks unknown guide pages and well-known paths with a plain 404.
        if (
          path.startsWith("/.well-known/") ||
          (path.startsWith("/guide/") && !guides.includes(path))
        ) {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }

        // Serves the home page, rulebook pages, and the text and XML index files.
        if (
          path === "/" ||
          guides.includes(path) ||
          path === "/llms.txt" ||
          path === "/robots.txt" ||
          path === "/sitemap.xml"
        ) {
          res.setHeader(
            "content-type",
            path.endsWith(".xml")
              ? "application/xml"
              : path.endsWith(".txt")
                ? "text/plain; charset=utf-8"
                : "text/html; charset=utf-8",
          );
          const contents = pages("http://" + host).get(path)!;
          res.end(
            path === "/"
              ? await server.transformIndexHtml("/", contents)
              : contents,
          );
          return;
        }

        // Serves the images and fonts from the artwork files.
        if (!/\.(png|webp|woff2)$/.test(path)) return next();
        const file = (await assets).get(path.slice(1));
        if (!file) return next();

        // Lets the browser keep the file for an hour.
        res.setHeader("cache-control", "public, max-age=3600");
        res.setHeader(
          "content-type",
          path.endsWith(".webp")
            ? "image/webp"
            : path.endsWith(".png")
              ? "image/png"
              : "font/woff2",
        );
        res.end(file);
      });
    },

    // After the build, writes every public page, legal page and asset into the output folder.
    async writeBundle(options, bundle) {
      // Finds the FAQ entry, which must be in the build.
      const faq = Object.values(bundle).find(
        (file) => file.type === "chunk" && file.name === "faq",
      );
      if (!faq) throw Error("FAQ entry is missing");

      // The output folder, which defaults to dist.
      const out = options.dir ?? "dist";

      // Copies the main page to the app shell, which the app pages use.
      writeFileSync(
        join(out, "app-shell.html"),
        readFileSync(join(out, "index.html")),
      );

      // Makes the guide and app folders.
      mkdirSync(join(out, "guide"), { recursive: true });
      mkdirSync(join(out, "app"), { recursive: true });

      // Writes each public page, pointing the FAQ script at its built file name.
      for (const [route, contents] of pages(
        origin,
        listed,
        verification,
        readFileSync(join(out, "app-shell.html"), "utf8"),
      )) {
        const name =
          route === "/"
            ? "index.html"
            : route.slice(1) +
              (route.startsWith("/guide/") || route.startsWith("/app/")
                ? ".html"
                : "");
        writeFileSync(
          join(out, name),
          contents.replace("/src/features/rules/faq.tsx", "/" + faq.fileName),
        );
      }

      // Writes the legal pages.
      for (const [route, html] of notices)
        writeFileSync(join(out, route.slice(1) + ".html"), html);

      // Writes the images and fonts.
      for (const [path, file] of await assets)
        writeFileSync(join(out, path), file);
    },
  };
}
