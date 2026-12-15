# Crinkly Waterfall

A mobile-first pool tournament PWA with a public single-elimination bracket, schedule and [nine-page player rulebook](http://localhost:5173/app/rules). Members can open match details, the TV display, the Top 10 and role-specific settings. React, TypeScript, TanStack Router, shadcn/ui, Tailwind and the Firebase Emulator Suite.

## Run locally

Use a recent Node.js release (22.13 or later), Java 21 and the Firebase CLI. Run these commands from the repository root.

```sh
cd starter-app
npm ci
npm run local
```

Open the [championship site](http://localhost:5173/) or the [tournament app](http://localhost:5173/app). The development server uses local emulators only. For an empty installation, start a separate clean emulator session with `npm run fresh` instead of the seeded session. Never run these scripts against a live project.

- Staff can also open their four-page handbook in Rules. Organisers can open both official editions, including their eleven-page handbook. The private texts are supplied separately through restricted Firestore documents. A clean test checkout uses synthetic chapters.
- Projected prizes follow the current tournament’s retained cash total, including zero. Between tournaments the example uses sixteen R100 entries. The signed-in overview receives only the total and week for the prize chart.
- The all-time leaderboard counts tournament titles. The champion earns one title when the organiser reconciles and finishes the tournament. Equal totals share a rank and alphabetical order determines which tied names fit the ten rows. Organiser ratings are private.
- In a seeded session, **Sign in → Test accounts** opens fictional player, staff and organiser accounts. Use Continue with Google and Add new account in the Auth emulator to rehearse setup or player enrolment. Choose a fictional address. Google handles account recovery. Settings includes the account, tournament, users and roles. An organiser can add an optional WhatsApp group invite in Settings. Only signed-in members can see the link. To revoke a shared link, reset it in WhatsApp as well.
- An organiser chooses a Monday, assigns the duty rota, opens registration, checks the draw and approves publication. Choose Whole week for one official or By night for individual assignments. Each staff account sees its match desk after assignment. Local test tools can fill sample places and confirm them. Players can enter availability, accept or decline an offer, or leave the reserve list. A declined offer goes to the next compatible reserve. An unfilled place prevents lock. Keep an organiser connected to process requests.
- After locking the field, record R100 cash once per entrant, check attendance and start the clock at the first break. Staff can open **Arrival list** during the first match to check in the next pair. Use **Cash and check-in** only after receiving the fee. For a prepaid entrant, use **Check in**. Use Next shot on one device. Read back the provisional score after each frame. Only organisers approve results, vacancies, byes and closing balances. A second window on the bracket or TV shows live changes. Reconcile before archiving. Payouts remain manual.
- Competition stages advance manually in local testing. Practice calculators use separate routes. The calendar uses SAST. Qualifiers are best of three, quarter-finals and semi-finals best of five, and the final best of seven.

## Verification

Install the Playwright Chromium, Firefox and WebKit browsers. Run `npm run check` for the full suite in local emulators. To repeat individual checks, use the following commands from `starter-app`.

- `npm run check:routes` runs the unit, Firestore and browser tests with a fictional event.
- `npm run check:calendar` checks player and organiser deadlines in Chromium, Firefox and WebKit. It uses synthetic tournament projections and controlled phone clocks. The separate Firestore test in `check:routes` checks saved request times with ordinary calendar enforcement.
- `npm run check:worker` runs the independent Node queue and competing organiser rehearsals in disposable emulator projects. The prototype uses an independent emulator identity with a revocable processing grant. The second test keeps the ordinary organiser model. It has no hosted target or credentials. The default suite also runs these files and keeps separate emulator projects sequential while the competing clients run concurrently.
- `npm run check:worker:browser` uses a separate emulator run with the browser queue disabled. A staff phone submits an incident after the organiser closes the app. The worker records it, and an organiser signs in to resolve it. Chromium, Firefox and WebKit check the live update.
- `npm run check:journeys` starts fresh emulators for each browser. Each rehearsal claims an empty installation with the local Google sign-in simulator, enrols users, assigns staff, runs a competition and checks that the archive survives a second draw and exchange.
- `npm run journey:chromium`, `npm run journey:firefox` and `npm run journey:webkit` repeat one rehearsal. Run them one at a time because they share test ports.

Run `npm run build` for type checks and the static PWA. Run `node scripts/check-pwa.mjs` after the build for a loopback-only offline and update check. The build uses a generic ball fallback unless the private, authorised crest is supplied locally.

## Hosting boundaries

Firebase Auth, Firestore and static Hosting are the intended services. Firestore rules restrict roles and atomic writes. The organiser’s browser processes timestamped requests and verifies the result. Organisers are trusted with competition decisions. This design cannot protect against a deliberately dishonest organiser. While all organisers are offline, submissions wait for review.

The default build uses emulators and disables indexing. The restricted rehearsal mode requires a dedicated test Firebase project and its matching web.app origin. It is for synthetic data only. Release mode requires separate public Firebase web configuration and a validated organiser notice at build time. No live project is configured. Only the generated static output belongs in Hosting. An approved indexed release lists the public homepage, nine guide pages, bracket and schedule. All other app pages use noindex. Never publish the checkout, emulator backups or local settings.

The restricted owner trial has its own build mode, database path and generated rules. It permits only the nominated Google account to read tournament data. It uses fictional entries and manual stage changes. The release rules do not expose trial records. Never deploy the ordinary rules over an active trial.

The sign-in button uses the [Google sign-in icon](https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg). The optional group button uses the owner-supplied WhatsApp SVG from [SVG Repo](https://www.svgrepo.com/).
