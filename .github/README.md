# Crinkly

Crinkly is a mobile-first pool tournament project. The first public milestone is a local Firebase security baseline. The web app is still in development.

## Run the baseline

Use Node.js 22 or later, Java 21 and the Firebase CLI. Run from the repository root.

```sh
firebase emulators:exec --project demo-crinkly-audit --only "firestore,auth" "node tests/deny-all.mjs"
```

The first run may download the Firestore emulator. Both emulators bind to the loopback interface. The test checks the demo project ID and ports before creating a temporary signed-in user. It expects **40 permission denials** across five paths, two authentication states and four operations.

The initial rules deny all client access. This test establishes a baseline for future role-specific rules. The repository contains no live project configuration or deployment workflow.
