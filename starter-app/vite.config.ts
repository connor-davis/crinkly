import { existsSync, readFileSync } from "node:fs";
import { publicSite } from "./scripts/site.ts";
import { defineConfig, loadEnv } from "vite";
import { releaseTarget, releaseNotice } from "./src/app/target.ts";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode, command }) => {
  let notice;
  const approvedContact = new URL(
    "../project/audit/notice.json",
    import.meta.url,
  );
  if (
    mode === "owner-trial" ||
    (mode === "development" && existsSync(approvedContact))
  ) {
    notice = releaseNotice.parse(
      JSON.parse(readFileSync(approvedContact, "utf8")),
    );
  }
  if (mode === "owner-trial") {
    const env = loadEnv(mode, process.cwd(), "VITE_");
    if (
      command !== "build" ||
      env.VITE_PROJECT_ID !== "crinkly-pool-competition" ||
      process.env.CRINKLY_PUBLIC_INDEXING
    )
      throw Error("The private trial requires its own unlisted project build.");
    releaseTarget.parse({
      projectId: env.VITE_PROJECT_ID,
      apiKey: env.VITE_WEB_API_KEY,
      appId: env.VITE_APP_ID,
    });
  }
  if (mode === "release") {
    const env = loadEnv(mode, process.cwd(), "VITE_");
    if (command !== "build" || !process.env.CRINKLY_RELEASE_NOTICE)
      throw Error("A release build requires the approved public notice.");
    releaseTarget.parse({
      projectId: env.VITE_PROJECT_ID,
      apiKey: env.VITE_WEB_API_KEY,
      appId: env.VITE_APP_ID,
    });
    notice = releaseNotice.parse(
      JSON.parse(process.env.CRINKLY_RELEASE_NOTICE),
    );
  }
  // Obscure the public contact in static files. Anyone using the mail link can recover it.
  const published = notice
    ? {
        ...notice,
        contact: Buffer.from(notice.contact, "utf8").toString("base64"),
      }
    : null;
  return {
    define: { __PUBLIC_NOTICE__: JSON.stringify(published) },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: "firestore",
                test: /node_modules[\\/]@firebase[\\/]firestore/,
              },
              {
                name: "firebase",
                test: /node_modules[\\/](@firebase|firebase)[\\/]/,
              },
              {
                name: "react",
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              },
            ],
          },
        },
      },
    },
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      // Edits in the local preview must not reload a separate rehearsal mid-match.
      hmr: mode === "e2e" ? false : undefined,
      // The local Java emulator closes reused HTTP/1 streams on WebKit. Do not
      // reuse those connections. Production connects directly to Firestore.
      proxy: {
        "^/(google[.]firestore[.]v1[.]Firestore/|v1/projects/demo-crinkly(-test)?/databases/)":
          {
            target: "http://127.0.0.1:" + (mode === "e2e" ? 18588 : 18587),
            changeOrigin: true,
            headers: { connection: "close" },
            configure(proxy) {
              proxy.on("proxyRes", (response) => {
                response.headers.connection = "close";
              });
            },
          },
      },
      fs: {
        strict: true,
        allow: ["."],
        deny: [
          ".env",
          ".env.*",
          "**/*.{crt,pem,log,err}",
          "**/.git/**",
          "**/scripts/**",
          "**/netlify/**",
          "**/tests/**",
          "**/e2e/**",
        ],
      },
      watch: {
        ignored: [
          "**/*.log",
          "**/*.err",
          "**/test-results/**",
          "**/playwright-report/**",
        ],
      },
    },
    plugins: [
      publicSite(published, mode === "release", mode === "owner-trial"),
      // Builds src/routeTree.gen.ts from the page files in src/routes.
      tanstackRouter({
        target: "react",
        quoteStyle: "double",
        semicolons: true,
      }),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: "prompt",
        scope: "/app",
        manifest: {
          name: "Crinkly Waterfall Pool Championship",
          short_name: "Crinkly",
          background_color: "#121212",
          theme_color: "#121212",
          display: "standalone",
          start_url: "/app",
          scope: "/app",
          icons: [
            ...[192, 512].map((size) => ({
              src: "/crest-" + size + ".png",
              sizes: size + "x" + size,
              type: "image/png",
            })),
            {
              src: "/maskable.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          // The push handlers live in a small file of their own, loaded into the generated worker.
          importScripts: ["push-sw.js"],
          navigateFallback: "app-shell.html",
          navigateFallbackAllowlist: [/^\/app(?:\/|$|[?])/],
          globPatterns: ["app-shell.html", "**/*.{js,css,woff2,svg,png,webp}"],
          globIgnores: [
            "championship.png",
            "crest.webp",
            "display.woff2",
            "text.woff2",
          ],
        },
      }),
    ],
  };
});
