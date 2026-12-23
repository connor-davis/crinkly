// Build from starter-app with node scripts/showcase/build.mjs. Output is outside dist.
import fs from "node:fs";
import { resolve } from "node:path";
import { build, normalizePath } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import sharp from "sharp";
const mock = normalizePath(resolve("scripts/showcase/mock.js"));
const data = (kind, bytes) =>
  "data:image/" + kind + ";base64," + bytes.toString("base64");
const crest = data(
  "png",
  await sharp(
    fs.existsSync("src/assets/crest.local.png")
      ? "src/assets/crest.local.png"
      : "public/ball-192.png",
  )
    .resize(192)
    .png()
    .toBuffer(),
);
const art = data("svg+xml", fs.readFileSync("public/club-break.svg"));
const response = await build({
  configFile: false,
  envFile: false,
  mode: "showcase",
  publicDir: false,
  logLevel: "error",
  define: { __PUBLIC_NOTICE__: "null" },
  resolve: {
    alias: {
      "@": resolve("src"),
      "firebase/app": mock,
      "firebase/auth": mock,
      "firebase/firestore": mock,
      "virtual:pwa-register": mock,
    },
  },
  plugins: [
    {
      name: "offline",
      enforce: "pre",
      resolveId(src, from) {
        if (from && /\/(app\/)?api$/.test(src)) return mock;
        if (src === "../processor/organiser" && from?.endsWith("Shell.tsx"))
          return mock;
      },
      transform(code, id) {
        if (!id.includes("/src/") || id.includes("node_modules")) return;
        if (id.endsWith("/router.tsx"))
          return (
            'import {createMemoryHistory} from "@tanstack/react-router";\n' +
            code.replace(
              'basepath: "/app",',
              'history:createMemoryHistory({initialEntries:["/app/"]}),basepath:"/app",',
            )
          );
        if (id.endsWith("/firebase.ts"))
          return code
            .replace(
              /export const usesWorker =[\s\S]*?;/,
              "export const usesWorker = true;",
            )
            .replace(
              'export const live = import.meta.env.MODE === "release";',
              "export const live = false;",
            );
        if (id.endsWith("Shell.tsx"))
          return code
            .replace("import.meta.env.PROD &&", "false &&")
            .replace('"Local test"', '"Preview"')
            .replace(
              "!hosted && install?.value?.demo",
              'path.startsWith("/practice/")',
            );
        if (id.endsWith("Banner.tsx"))
          return code.replace(
            'import.meta.env.BASE_URL + "club-break.svg"',
            JSON.stringify(art),
          );
        if (id.endsWith(".css") && code.includes("/table.webp"))
          return code.replaceAll(
            "/table.webp",
            data("webp", fs.readFileSync("public/table.webp")),
          );
        if (id.endsWith("/Account.tsx"))
          return code.replace(
            "Local rehearsal. Choose a fictional account in the Google sign-in simulator.",
            "Preview sign-in opens a fictional player profile.",
          );
        if (id.endsWith("/Tournament.tsx"))
          return code.replace("!users && !live &&", "false &&");
      },
    },
    react(),
    tailwind(),
  ],
  build: {
    write: false,
    assetsInlineLimit: 1e7,
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: {
      input: resolve("scripts/showcase/main.jsx"),
      output: { format: "iife", codeSplitting: false },
    },
  },
});
const out = response.output,
  css = out.find((o) => o.fileName.endsWith(".css")).source;
let js = out
  .find((o) => o.type === "chunk")
  .code.replaceAll("/crest-192.png", crest);
for (const logo of ["google.svg", "whatsapp.svg"])
  js = js.replaceAll("/" + logo, data("svg+xml", fs.readFileSync("public/" + logo)));
if (
  out.filter((o) => o.type === "chunk").length !== 1 ||
  js.includes("firestore.googleapis.com")
)
  throw Error("Expected a single offline bundle.");
const page =
  '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
  css +
  '</style><div id="root"></div><script>' +
  js.replace(/<\/script/gi, "<\\/script") +
  "</script>";
const file = "../project/explainers/Crinkly-Full-App.html";
fs.mkdirSync("../project/explainers", { recursive: true });
fs.writeFileSync(
  file,
  fs
    .readFileSync("scripts/showcase/index.html", "utf8")
    .replace("EMBEDDED_APP", () => Buffer.from(page).toString("base64")),
);
console.log(file, fs.statSync(file).size);
