# Firebase configuration and deployment

Status: the latest client, including split controls, was deployed to the existing `mywebapp-cb078` project on 2026-11-30 at [MuscleMemory](https://mywebapp-cb078.web.app). Hosting and compatible Firestore rules were released together. Split controls reuse existing revision rules; no schema, rule or index expansion was needed. Counted terminal Adaptive writes include a separate cycle-coverage proof alongside bounded exercise-validation pages. Older installed clients need to refresh for the current scheduling controls, proof writes and Progress dashboard. Physical-device checks remain separate; see [testing](./testing.md).

## Local development

Follow the [README](../README.md) for emulator startup. The default demo project is `demo-muscle-memory`, with loopback Authentication on port 9099, Firestore on 8080, and emulator UI on 4000. The approval helper always targets that local demo environment.

## Production project setup

Use a Firebase project on Spark with Authentication, Firestore, and standard Hosting. No Cloud Functions, paid AI, SMS authentication, or application media-storage service is required.

1. Register a Firebase web app and enable Email/Password authentication.
2. Create a Firestore database and choose its region deliberately before storing production data.
3. Copy [`.env.example`](../.env.example) to a local environment file. Set `VITE_USE_EMULATORS=false` and supply all six documented Firebase web config values.
4. Configure the intended Authentication authorized domains.
5. Review and validate [Firestore rules](../firestore.rules), [indexes](../firestore.indexes.json), and [Hosting configuration](../firebase.json).
6. Run the account, training configuration, workout and scheduling checks, rules tests, and browser tests. Build using the intended production environment and inspect the production bundle. Routine and workout writes include internal validation pages; counted Adaptive finishes include an additional proof page. Publish the compatible client and rules together. See [testing](./testing.md) for checks actually executed and known limitations.
7. Confirm the intended project before publishing rules, indexes, or Hosting assets. A successful local build does not publish anything.

Vite embeds `VITE_` values into the client bundle. Firebase web configuration is public client configuration; never place service-account keys, administrator credentials, or other privileged secrets in those variables or the repository.

## Account approval

Registration creates an authentication identity only. Before the account can read or write its profile, an administrator must create `approvedUsers/{uid}` with `active: true` through Firebase Console or another trusted administrative environment. The UID comes from Firebase Authentication. The application cannot approve itself, list approved users, or modify approval records.

The local `npm run emulators:approve -- you@example.com` command is intentionally unable to change production approval records. Keep production administration out of browser code.

## Hosting and PWA

Hosting serves the generated `dist` directory and rewrites application routes to the entry page. The default header requires revalidation, followed by a specific immutable-cache rule for hashed assets. This covers the entry page, service worker and rewritten routes: [Firebase matches header patterns before rewrites](https://firebase.google.com/docs/hosting/full-config#headers). The PWA manifest includes standard and maskable icons. Production service workers require a secure context, normally HTTPS; localhost is suitable for local preview.

Build and inspect locally before any deployment:

```powershell
npm run build
npm run preview
```

A production build must use the real configuration with emulators disabled. Missing configuration displays a setup screen rather than pretending account data can be saved.

For an initial deployment, sign in to Firebase, select the intended real project, rebuild with its configuration, and publish:

```powershell
npx firebase login
npx firebase use --add
npm run build
npx firebase deploy --only "firestore:rules,firestore:indexes,hosting"
```

`firebase use --add` prompts for a project and an alias. Verify that the selected project matches `VITE_FIREBASE_PROJECT_ID` before continuing.

For an existing deployment, keep its project selection and environment configuration, rebuild, and publish the new client and compatible rules:

```powershell
npm run build
npx firebase deploy --only "firestore:rules,hosting" --project mywebapp-cb078
```

Workout logging uses private `users/{uid}/workoutSessions/{id}` documents, one to four bounded exercise-validation pages per workout revision, and `users/{uid}/workoutState/current`. Adaptive adds optional immutable `adaptiveContext` on its sessions and a separate per-split `adaptiveProgress` map on the current workout state. A counted terminal Adaptive revision also writes `users/{uid}/workoutSessions/{id}/validationPages/adaptive` atomically with its session, exercise pages and state. This internal page carries matching revision/mutation metadata and validates exact cycle coverage independently of exercise validation. Starting, editing, ending early and uncounted completion do not need the extra proof.

The previous rules do not understand these new fields and proof writes. Publishing only the new Hosting assets causes Adaptive saves to be rejected until matching rules are live. Refresh installed clients before opening Adaptive sessions or accounts with Adaptive progress; the previous strict schemas do not accept those records. No backfill of existing routines, splits, profiles or historical sessions is required; missing Adaptive fields retain their legacy meaning.

After publishing, refresh or accept the application's update prompt to load the new client. Verify registration/approval, onboarding/profile persistence, route refreshes, cache/update behavior, and sign-out. For workouts, start a routine, enter actuals and check a set, reload to verify actuals/timer recovery, finish or end early, confirm **Changes synced**, and inspect history. Confirm another tab is read only while one tab owns workout editing. A local checkpoint or recovery download alone does not establish that a save reached the production backend.

For Adaptive, use an active Adaptive split with saved routines. Review today's time, equipment, soreness and avoidance inputs; confirm any planned rest-day override explicitly. Verify that unavailable essential work is explained and optional omissions preserve the saved routine. Start an alternative, reload, perform a set and complete it with the appropriate count choice. After **Changes synced**, check that only the selected slot is consumed and earlier unfinished slots remain. A fully performed shortened plan still needs explicit inclusion. Also verify ending early and completing without inclusion preserve history without advancing the cycle. Repeat a start/finish while offline, then reconnect and confirm a single history identity and one advancement.

Physical iPhone installation, background/resume behavior, keyboards, and installed production service-worker behavior still need device testing over HTTPS. Deployment and automated WebKit checks do not certify those device behaviors.

## Cost and operational limits

The intended personal deployment stays on Spark and has no paid backend requirement. Free quotas are finite and can change; check the project's current Firebase Console quotas before launch. Workout saves write the session plus one to four exercise-validation pages; lifecycle transitions also write the active-workout pointer. A counted Adaptive finish adds one cycle-coverage proof write. Rest timer ticks do not trigger database writes. Current configuration lists and workout history are bounded to 200 recently changed records; Adaptive and Progress use the loaded history and do not have a complete lifetime view. History pagination, recovery analytics and richer repeat/reset overrides remain future work. Review usage as features grow. Quota exhaustion may interrupt service rather than transparently expanding capacity.

Complete account exports and resumable account deletion are planned for Phase 6. Workout recovery downloads contain local checkpoints and are not complete exports or an account-deletion workflow.
