# Crinkly Waterfall

A mobile-first pool tournament PWA with a public scoreboard, connected single-elimination bracket, schedule, TV display, and role-specific settings. React, TypeScript, TanStack Router, shadcn/ui, Tailwind and the Firebase Emulator Suite.

## Run locally

Use a recent Node.js release (22.13 or later), Java 21 and the Firebase CLI. Run these commands from the repository root.

```sh
cd starter-app
npm ci
npm run local
```

Open [Crinkly](http://localhost:5173/). Use **Sign in** in the footer or **More** on mobile. The demo buttons use synthetic accounts. Use the localhost hostname for the optional WebAuthn passkey test.

- **Organiser** → **Settings** → **Tournament** opens registration. Choose a Monday, fill with sample players, prepare and approve the draw, confirm sample seats and lock the field.
- **Player** → **Settings** → **Tournament** lets a signed-in player apply and confirm their own seat. Register before filling the sample field.
- **Staff** → **Settings** → **Match desk** records R100 cash once, attendance and individual frames. An organiser can also operate this desk and must approve each result. Open the bracket or TV page in another window to see updates.
- **Organiser** → **Settings** → **Users** assigns roles. Changes take effect in the affected session. The account page edits the signed-in user's private name and picture.

## Try first-run setup

Stop the demo and run `npm run fresh` with empty emulators. The terminal prints a single-use setup code. Create a test account, open the verification link printed by the Auth emulator, then complete setup using the code. The Auth emulator also prints password recovery links. Email is never delivered to real inboxes.

Use test information only. Emulator state is temporary. The local checker runs inside Vite and all Firebase clients point to loopback. There are no production credentials, cloud functions, live transactions or payment integrations. Do not expose the emulators or development server to a network.

## Checks

From the application directory, use the isolated test project and ports.

```sh
npx playwright install chromium firefox webkit
npm run check
npm run build
```

The browser tests exercise emulator-only accounts, access boundaries, bracket updates and operator actions. The root-level original deny-all rule can be tested separately with the main demo stopped.

```sh
firebase emulators:exec --project demo-crinkly-audit --only "firestore,auth" "node tests/deny-all.mjs"
```

## Scope

This is a rehearsal. Stages advance manually, so a tournament can be tested without waiting for real dates. The seeding script uses fictional accounts. Practice worksheets and calculators are independent of the match desk. Full enforcement of real deadlines, historical ratings and priority, reserve replacement, verified swaps, exceptions, cash reconciliation and publication approvals still need production controls. A static build alone cannot host the trusted checker. No live deployment is configured.
