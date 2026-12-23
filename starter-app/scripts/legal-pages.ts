// Builds the public privacy and terms pages as plain HTML files.
import { termsVersion } from "../src/domain/terms.ts";
import {
  legalCopy,
  overview,
  regulator,
  regulatorContact,
  type PublicNotice,
} from "../src/features/legal/legal-copy.ts";

// Escapes special characters so text is safe to put inside HTML.
const safe = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

// Public documents are independent of the app's sign-in, router and cached shell.
// Makes the privacy page and the terms page, returned as a map from URL path to HTML.
export function legalPages(
  notice: PublicNotice | null,
  live: boolean,
  trial: boolean,
) {
  // Gets the wording for both pages.
  const { privacy, terms } = legalCopy(notice, live, trial);

  // Holds the finished pages, keyed by their URL path.
  const files = new Map<string, string>();

  // Builds the privacy page first (true), then the terms page (false).
  for (const policy of [true, false]) {
    // The page title, the link to the other page, and the date line.
    const title = policy ? "Privacy notice" : "Terms of use";
    const other = policy
      ? '<a href="/terms-of-use">Terms of use</a>'
      : '<a href="/privacy">Privacy notice</a>';
    const date = !policy
      ? "Terms version " + termsVersion
      : live && notice
        ? "Effective " + safe(notice.effective)
        : "Test edition";
    const sections = policy ? privacy : terms;

    // Builds the organiser contact block, only for the privacy page with a notice.
    const contact =
      policy && notice
        ? `<section class="contact"><h2>Who is responsible</h2>
      <p>${safe(notice.operator)} decides how Crinkly Pool Competition uses personal information.</p>
      <address>${safe(notice.address)}</address>
      <button type="button" hidden data-mail="${safe(notice.contact)}">Email organiser</button>
      <script>const mail=document.querySelector('[data-mail]');mail.hidden=false;mail.addEventListener('click',()=>{location.href='mailto:'+atob(mail.dataset.mail)})</script>
      <p>${safe(notice.eligibility)}</p></section>`
        : "";

    // Saves the finished page under its URL path.
    files.set(
      policy ? "/privacy" : "/terms-of-use",
      `<!doctype html>
<html lang="en-ZA"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#121315">
<link rel="icon" href="/crest-96.png"><title>${title} | Crinkly Waterfall Pool Championship</title>
<style>
@font-face{font-family:Inter;src:url('/text.woff2') format('woff2');font-display:swap}
@font-face{font-family:Display;src:url('/display.woff2') format('woff2');font-display:swap}
*{box-sizing:border-box}body{background:#121315;color:#d5d6db;margin:0;font:1rem/1.65 Inter,system-ui,sans-serif;overflow-wrap:anywhere}
header,footer{background:#191a1c;border-block:1px solid #000}nav,main{max-width:900px;padding:0 clamp(18px,5vw,48px);margin:auto}
nav,.brand{display:flex;align-items:center;gap:12px 24px}nav{padding-block:16px;flex-wrap:wrap}a{color:#edc662;text-underline-offset:4px}
a,button{font-weight:650}nav a{font-size:.91rem;text-decoration:none}a:hover{text-decoration:underline}
.brand{margin-right:auto;gap:10px;color:#faf8f1;font:800 1.5rem/1 Display,sans-serif;text-transform:uppercase}
main{padding-block:clamp(30px,5vw,70px)}h1,h2{color:#faf8f1;line-height:1.15;margin:0}
h1{font:800 clamp(2.5rem,6vw,4.25rem)/1 Display,sans-serif;text-transform:uppercase}
h2{font-size:1.18rem}p,address{margin:12px 0 0;font-style:normal}section{padding:24px 0;border-bottom:1px solid #000}
.date{font-size:.875rem;color:#c4c5ca;margin-bottom:22px}.contact{background:#1c1d20;border:1px solid #000;padding:clamp(18px,3vw,30px);margin-top:24px;border-radius:14px}
button{background:#edc662;color:#141414;border:1px solid #000;padding:12px 20px;font:650 .94rem Inter,sans-serif;border-radius:8px;cursor:pointer;margin-top:18px}
:focus-visible{outline:3px solid #edc662;outline-offset:4px}footer nav{justify-content:space-between}
@media(max-width:500px){.brand{width:100%}nav{column-gap:16px}body{font-size:.96rem}}
</style></head><body>
<header><nav aria-label="Championship"><a class="brand" href="/"><img width="46" height="46" alt="" src="/crest-96.png">Crinkly Waterfall</a><a href="/guide/the-championship">Rulebook</a><a href="/app">Open app</a></nav></header>
<main><h1>${title}</h1><p class="date">${date}</p>
${policy ? "<p>" + safe(trial ? "Restricted rehearsal. Use fictional details." : overview) + "</p>" + contact : ""}
${sections.map(([label, body]) => "<section><h2>" + safe(label) + "</h2><p>" + safe(body) + "</p></section>").join("\n")}
<section><h2>${policy ? "Privacy questions and complaints" : "Further information"}</h2>
${policy ? '<p>You can <a href="' + regulator + '">lodge a POPIA complaint</a> with the <a href="' + regulatorContact + '">Information Regulator of South Africa</a>.</p><p><a href="https://firebase.google.com/support/privacy">Firebase privacy and retention</a></p>' : '<p>Read the <a href="/guide/the-championship">player rulebook</a> for the competition format, check-in deadlines and playing rules.</p>'}
<p>${other}</p></section></main>
<footer><nav aria-label="More at Crinkly"><a href="/">Home</a><a href="/app/bracket">Bracket</a><a href="/app/schedule">Schedule</a></nav></footer>
</body></html>`,
    );
  }
  return files;
}
