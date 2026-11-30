# Testing

Test files and commands describe repeatable checks. A passing result must be observed from execution; this document does not certify that every check has passed on a particular machine or commit.

## Split controls on 2026-11-29

Plan now repeats a selected current split routine as a standalone session with blank actuals, and explicitly resets a current Rolling/Adaptive cycle while preserving history and unrelated progress. Fixed splits link to their existing date-aware calendar replacement flow. Reset requires confirmed server state and no active workout or pending/recovery work, and uses a transaction to invalidate the previous split revision without clearing cursor maps.

All 409 unit/component tests across 22 files passed. Focused coverage includes 12 controls-domain tests, 36 controls-component tests and all 67 workout-provider tests. It verifies metadata-only resets, old-token rejection, preserved Adaptive history influence, selected versus unrelated progress changes, offline cached repeats, stale account/plan/routine confirmations, pending/error/recovery/writer guards, duplicate submissions, transaction retries and keyboard focus recovery. ESLint, TypeScript, changed-file formatting and the production build passed. PWA generation contains 55 entries; the existing Firestore vendor chunk warning remains (approximately 554 kB).

All 81 Firestore rules tests across five files passed, including a real metadata reset that preserves both maps and saved history, rejects a competing stale reset and pre-reset completion token, and accepts a fresh sequence-zero completion. The rules themselves are unchanged.

The full serial browser sweep passed 18 cases with two existing WebKit concurrency skips and no failures in 7.7 minutes: all ten desktop Chromium and all eight runnable iPhone-sized WebKit cases passed. Source and documentation stayed frozen during the run; assertions and timeouts were retained.

A populated local-emulator check confirmed reset through the actual interface and server transaction. Backend comparisons found only the selected split revision metadata changed; plan content, workout state, history and another split were preserved. A repeated routine opened with blank actuals, then saved a completed standalone session with newly entered 22.5 kg × 8 reps. Both progress maps and earlier history remained unchanged, and the active pointer cleared. At a measured 320 px viewport, the reset dialog stayed between x=16 and x=304 with no page or dialog horizontal overflow. This is not a physical-device installation/backgrounding check. Local test servers are stopped and temporary seeding files were removed.

The specialized runtime-validation runner was listed but unavailable as a callable tool, so checks used repository commands and native browser inspection; no generated runner report is claimed.

The split-controls client and compatible rules were successfully released to `mywebapp-cb078` on 2026-11-30. Final HTTPS probes returned 200 for the root, Plan, Splits, service worker, manifest and the current Plan/Splits assets. HTML routes and assets exactly matched the verified build, the Plan bundle contained both controls, and the service worker precached the new assets. Routes and the worker required revalidation; hashed assets retained immutable caching. No production test account or workout data was created. Physical-device save/reload, installation and backgrounding remain unverified.

## Progress dashboard and reliability work on 2026-11-29

The new Progress dashboard derives eight calendar weeks of consistency and external load volume, actual exercise trends and observed records from available saved history. Its 15 domain and eight component tests passed. Five routing regressions cover recovery from a cached onboarding redirect while preserving intentional preference editing. The latest onboarding fix ignores newer retained drafts that match an already completed profile, without deleting checkpoints or suppressing genuinely changed drafts; all 15 focused onboarding tests passed.

The final full unit run passed 330 tests across 20 files, including the onboarding draft regressions. ESLint, TypeScript and the production build pass; the build contains 54 PWA cache entries. All 80 rule tests passed in the preceding verification and the rules are unchanged by this work.

Windows WebKit's direct emulator requests produced upload rewind errors. The test server now uses an explicitly enabled streaming [Vite proxy](https://vite.dev/config/server-options#server-proxy) with fresh backend connections and closed browser responses. This removed the rewind errors in recorded traces. Emulator-only forced long polling uses a five-second request window to release listener connections retained across repeated document navigations. The targeted and complete browser runs passed with these settings. They require both emulator mode and the explicit test proxy flag; the production Firebase transport is unchanged. Playwright refuses to reuse an unknown development server.

Existing browser checks now wait for restored training data and template creation to reach the backend. Their expected counts, sync deadlines and unexpected-error checks are retained. Cancellation filters recognize only the direct and proxied local Firestore endpoints during the existing explicit interruption windows. Today loads with the core workout routes to avoid an extra late module request. Completed, cloud-confirmed profiles can recover from a transient setup redirect, and identical saved onboarding checkpoints no longer resume at the final wizard step during preference editing.

Final browser verification passed: the four targeted WebKit cases passed in 2.6 minutes, then the complete serial sweep passed 18 cases with two existing WebKit concurrency skips and no failures in 7.6 minutes. All ten Chromium cases and all eight runnable WebKit cases passed after the final draft and polling corrections. Assertions and deadlines were retained. The earlier failures below describe the preceding Adaptive checkpoint, not this final run.

A populated local-emulator dashboard check verified four completed workouts, one ended-early session, five training days, six working sets and 1,095 kg × reps of external volume. Bench press showed the expected 50 kg × 6 record; selecting Plank showed 45 seconds, and its record opened the matching history detail. A 320 px layout measurement showed no page overflow and charts kept their own horizontal scroll regions. The embedded browser overrode screenshot dimensions, so a reliable narrow screenshot and physical-device behavior were not certified. Temporary preview servers, emulators and the local seeding script were removed or stopped afterward.

The advertised TypeScript runtime-validation runner was not callable in this session, so verification uses the repository's existing commands rather than claiming a generated standalone-runner report.

The client and compatible Firestore rules were successfully released to the existing `mywebapp-cb078` project on 2026-11-29 at [MuscleMemory](https://mywebapp-cb078.web.app). The first live probe found that the old entry-only cache rule missed rewritten URLs. A Hosting configuration follow-up corrected the default to `no-cache` before the hashed-asset override. Final HTTPS probes returned 200 for the root, entry page, Today, Progress, a history detail route, service worker, manifest and both Progress assets. All five HTML routes exactly matched the built entry page and required revalidation; the service worker included the new Progress assets; hashed assets retained immutable caching. Opening the protected live Progress URL correctly rendered the sign-in screen. No production test account or workout data was created. Physical-device save/reload, installation and background/resume checks remain outstanding.

## Adaptive scheduling verification on 2026-11-29

Adaptive version 1 adds explained rankings of unfinished split slots, daily time/equipment/soreness/avoidance inputs, optional-only plan adaptation and separate cycle progress. Alternatives preserve unfinished slots. Shortened plans require explicit inclusion even when all retained sets are performed.

Executed checks: 299 unit/component tests across 17 files and all 80 Firestore rules tests across five files passed. ESLint, TypeScript checking, the production build and formatting for changed files passed. The build generated 55 PWA cache entries and retains the existing Firestore SDK chunk-size warning. The repository-wide formatting check still flags two unchanged files: [training helpers](../src/domain/training/helpers.ts) and the [general workout browser test](../tests/e2e/workouts.spec.ts).

The new Adaptive browser workflow passed desktop Chromium (14.4 seconds) and iPhone-sized WebKit (45.4 seconds), including offline completion, exact alternative-slot progress, shortened-plan consent and 320 px overflow checks. Four narrow screenshots were inspected. No browser assertions were relaxed.

The separate existing-flow sweep had 12 passes, four WebKit failures and two existing WebKit concurrency skips. All nine desktop cases passed. The WebKit custom-exercise flow subsequently passed unchanged on a fresh emulator (45.8 seconds), close to the previous committed client/rules comparison (46.5 seconds). Fixed and Rolling still timed out waiting for cloud synchronization in focused reruns. Training's final rerun failed an immediate backend routine-count check after template creation; its earlier sweep timed out on synchronization. Thus the complete browser suite has not passed for this increment.

Failed WebKit traces show repeated upload rewind errors and pending Write requests without response headers; no permission denials appeared. Local input/checkpoints remained present in the failure snapshots. This evidence does not establish that every failure predates Adaptive. Temporary emulator transport experiments did not resolve the failures and were reverted. Further WebKit synchronization investigation and physical iPhone checks remain outstanding. All temporary development servers and emulators were stopped after verification.

- [Adaptive domain tests](../tests/adaptive-scheduling.test.ts) cover deterministic scoring, actual checked sets including ended-early sessions, weighted exposure and recovery windows, insufficient history, priorities, long breaks, hard constraints, time trimming, supersets, local calendar availability, exact slot identity, cycle holes and reset.
- [Adaptive component tests](../tests/adaptive-recommendation.test.tsx) cover daily account/date isolation, malformed or unavailable storage, inputs and restrictions, alternatives, rest confirmation, pending/loading/writer guards, duplicate starts and retry.
- [Provider tests](../tests/workout-provider.test.tsx) cover current plan/preference revalidation, cross-split stale selection, immutable context, optional adaptation and consent, offline start/terminal recovery, deferred plan loading and revision changes. [Editor tests](../tests/workouts.test.tsx) check the initially unchecked shortened-plan choice.
- [Adaptive rules tests](../tests/adaptive-scheduling.rules.test.ts) check owner/approval isolation, frozen requests, atomic progress, unrelated-map preservation, stale sequences, cycle coverage and maximum supported sizes. Counted Adaptive terminal writes add an independent `validationPages/adaptive` proof alongside up to four exercise pages to stay within Firestore's per-write expression limit.
- [Adaptive browser flow](../tests/e2e/adaptive-scheduling.spec.ts) covers Today/Train, rest review, 320 px constraints, explicit alternative completion, offline persistence and shortened-workout inclusion against local emulators.

## Fixed calendar and exercise/weight entry verification on 2026-11-28

This increment added a 28-day Fixed calendar, inline custom exercise creation during routine building, 30 additional built-in movements (69 total), and per-set kg/lb input with canonical kilogram storage. Adaptive scheduling remained planned at that checkpoint.

Executed checks: all 230 unit/component tests across 15 files and all 63 Firestore emulator rules tests passed. ESLint, TypeScript checking, the production build, and formatting checks for changed code passed. PWA generation cached 57 entries.

Browser verification observed all 16 runnable cases passing across the full sweep and focused reruns, with the two existing WebKit adverse-concurrency cases intentionally skipped. The full sweep initially had 14 passes and two failures: a restored-workout readiness race and a loopback WebKit Write-channel transport timeout. The readiness guard and subsequent missing-library-reference issue found during reruns were fixed with regression tests; the transport case passed unchanged in isolation. The final custom-exercise rerun passed Chromium (18.3 seconds) and WebKit (48.0 seconds) after the last reference-lookup fix. The complete 18-case sweep was not repeated after that final fix. Fixed calendar and 320 px custom-exercise/workout screenshots were inspected; overflow checks passed.

- [Fixed domain tests](../tests/fixed-scheduling.test.ts) cover Gregorian/leap dates, timezone and DST boundaries, weekday/rest generation, missed occurrences, move collisions, reciprocal swaps, skip immutability, regeneration, frozen completion tokens, and bounded validation pages.
- [Fixed UI tests](../tests/fixed-calendar.test.tsx) cover calendar creation, week navigation, missed/rest labels, move/swap/skip dialogs, frozen dialog revisions, replacement confirmation, active-workout and synchronization guards, and exact occurrence starts.
- [Fixed rules tests](../tests/fixed-scheduling.rules.test.ts) cover approval/owner isolation, required matching pages, maximum calendars, action-specific deltas, collision protection, immutable completion, stale generation/version rejection, and the atomic calendar/session/pointer batch. Calendar proof pages contain at most five occurrences, up to six pages per full calendar, to respect Firestore expression and access limits.
- [Workout provider tests](../tests/workout-provider.test.tsx) cover Fixed full/partial inclusion, completion before first offline acknowledgment, exact attempted calendar retention, duplicate protection, regeneration/future-start guards, and checking the current plan after queued device work.
- [Training provider regressions](../tests/training-provider.test.tsx) verify immediate routine use after an inline creation's batch acknowledgment, retention of an acknowledged recovery record until the recent-list listener catches up, and exact custom-reference lookup when a restored routine precedes library hydration. Invalid-owner and archived references are rejected. Recovery acknowledgment also clears the obsolete waiting-for-confirmation message.
- [Routine tests](../tests/routines.test.tsx), [exercise tests](../tests/exercises.test.tsx), and [catalogue tests](../tests/data-exercises.test.ts) cover create-and-add, draft recovery without losing routine edits, duplicate names/submissions, acknowledged creation recovery, existing movement identities, and new catalogue metadata.
- [Workout component tests](../tests/workouts.test.tsx) cover pound and kilogram entry independently of account preferences, decimals and zero, invalid load bounds, assistance, persisted entry units, repeated unit switches without changing stored kg, Fixed partial consent, and disabling edits/finish confirmation while saved workouts are still being restored.
- [Fixed browser flow](../tests/e2e/fixed-scheduling.spec.ts) exercises calendar creation/edits and full/partial offline completion against the emulator; [custom exercise browser flow](../tests/e2e/custom-exercise.spec.ts) exercises inline creation, routine recovery, starting the custom movement, unit switching, canonical kg persistence, and reload. Both include 320 px layout assertions.

Calendar windows do not extend automatically. Replacing one is explicit and starts the new generation at the first split slot; saved workout history remains available. Local emulator and simulated WebKit checks do not certify a hosted deployment, physical iPhone behavior, or operating-system storage retention. The production build retains its existing Firestore SDK chunk-size warning.

## Initial Rolling scheduling verification on 2026-11-27

The first Phase 4 increment added Rolling recommendations and qualifying split advancement. Fixed and Adaptive scheduling were planned at that checkpoint; the subsequent Fixed increment is described above.

Executed checks: all 161 unit/component tests across 11 files and all 43 Firestore emulator rules tests passed. TypeScript checking and the production build passed with PWA generation caching 55 entries.

The full Playwright suite passed all 12 runnable cases, with the 2 existing WebKit adverse-concurrency cases intentionally skipped (14 total). It covered seven desktop Chromium cases and five iPhone-sized WebKit cases. Narrow recommendation/rest screenshots were inspected; the active split recommendation was then moved directly below the Today greeting and the focused Rolling flow was rechecked on both browsers.

- [Scheduling domain tests](../tests/rolling-scheduling.test.ts) cover deterministic selection, missed days and long breaks, repeated routine slots, wrapping, split revisions, unavailable routines, local-calendar rest dates across timezones and DST, planned-set coverage, and stale/duplicate/out-of-order sequence tokens.
- [Workout provider tests](../tests/workout-provider.test.tsx) cover atomic cursor/history writes, repeated routine slots, partial inclusion choices, standalone and ended-early sessions, offline completion before the initial active write, and retaining completion intent while training data is loading, pending, or rejected. A reload regression test verifies that a terminal checkpoint waits for its split to hydrate before resolving advancement.
- [Workout UI tests](../tests/workouts.test.tsx) cover recommendation starts, explicit early-rest confirmation, synchronization/read-only guards, partial inclusion defaulting to unchecked, changed splits, and preserving consent while the plan is unresolved.
- [Workout rules tests](../tests/workouts.rules.test.ts) verify that only the expected frozen slot/sequence advances, terminal history and progress change atomically, unrelated cursors remain intact, legacy sessions remain valid, and forged/stale changes fail. The maximum 20-exercise/12-set counted workout and 12-slot rest traversal also pass.
- [Rolling browser flow](../tests/e2e/rolling-scheduling.spec.ts) exercises real checkpoint and backend behavior: full completion offline, reconnecting once, repeated routines after reload, partial no-count and opt-in, rest recommendations, and an explicit early start ended without advancement. It checks 320 px layout overflow and captures recommendation/rest screenshots.

Playwright's spawned development server explicitly uses loopback Firebase emulators regardless of the local environment file. The current configuration refuses to reuse an already-running server, which must be stopped before the suite starts. The Rolling WebKit flow records narrowly matched canceled loopback Auth lookup or Firestore channel diagnostics only during explicit navigation/offline transitions; all other page errors fail. Backend state and persistence assertions remain required.

No production deployment or physical-device installation is implied. The existing approximately 548 kB Firestore SDK chunk warning remains. Production service-worker behavior was not re-certified for this increment.

## Workout logging verification on 2026-11-26

The resumed Phase 3 implementation passed the following executed checks. Earlier Phase 2 results below describe that earlier implementation.

- All 107 unit/component tests across 10 files and all 34 Firestore emulator rules tests passed. A separate isolated foundation-rules rerun also passed its 9 tests.
- ESLint, TypeScript checking, and the production build passed after the recovery-export readiness fix. PWA generation cached 55 entries. The existing approximately 548 kB Firestore SDK chunk warning remains.
- The final full Playwright run passed all 10 executed browser cases, with 2 intentional mobile WebKit adverse-concurrency skips out of 12 total cases. It completed in 3.7 minutes across desktop Chromium and mobile WebKit, covering account setup, training configuration, workout interruption/offline completion, history, and desktop conflict/tab recovery.
- A Chromium smoke check of a production-mode PWA using local Firebase emulators passed: the service worker cached the application shell; offline active-workout reload preserved actuals and the rest timer; the workout finished offline; an offline history reload retained the finished work; reconnecting created exactly one completed backend session and cleared the active pointer. No page errors were observed. This verifies the production asset-cache path against local emulators, not production Firebase connectivity or physical iPhone behavior.

An earlier WebKit foundation run timed out during a stalled emulator Firestore profile-write request. The unchanged isolated rerun and final full suite passed. Existing timeouts and persistence assertions were retained.

- [Workout domain tests](../tests/workout-domain.test.ts) exercise all five tracking types, actual-set validation, snapshot isolation, substitutions, completed-only totals and previous performance, timestamp-based timers, bounded validation pages, and checkpoint/state schemas.
- [Workout component tests](../tests/workouts.test.tsx) cover start/resume, duplicate submissions, input types and pound conversion, explicit set completion, substitutions before performance, set bounds/removal, partial-finish confirmation, ended-early history, rest-deadline recovery, live-snapshot preservation, device-save failure/retry, and read-only secondary tabs.
- [Workout provider tests](../tests/workout-provider.test.tsx) exercise recovery exports from hydrated account records while cloud snapshots are loading, delayed writes across account switches, newer edits arriving around server acknowledgment, preservation of newer cloud snapshots when an older acknowledgment waits behind a device checkpoint, and offline completion before the first cloud acknowledgment without creating a second session identity.
- [Workout rules tests](../tests/workouts.rules.test.ts) cover approval/ownership isolation, bounded history, atomic start/finish and active-pointer consistency, terminal immutability, competing starts, stale revisions, matching validation pages, lifecycle bounds, maximum 20-exercise/12-set sessions, all tracking types, and denied deletion.
- [Workout browser flow](../tests/e2e/workouts.spec.ts) checks real device checkpoints and backend actuals, reload/timer recovery, frozen snapshots after routine edits, offline completion and cloud confirmation, previous performance, ended-early history, and desktop/tablet/mobile/narrow-screen overflow.
- [Workout recovery browser tests](../tests/e2e/workout-recovery.spec.ts) check secondary-tab locking and takeover, plus competing offline browser contexts whose rejected actuals survive reload and recovery download until an explicit cloud-version choice. These adverse concurrency cases run in desktop Chromium; their two mobile WebKit variants are intentionally skipped. The primary workout flow runs on both browser projects.

Cloud acknowledgment is asserted separately from local checkpoint success. Automated browser checks do not certify production Firebase connectivity, physical iPhone behavior, background alerts, or recovery from operating-system storage eviction. The production-mode offline smoke check above covers cached Chromium reloads with local emulators; production hosting and real-device checks remain separate. At that Phase 3 checkpoint, completing a workout did not advance a split; the initial Rolling checks above cover the subsequent increment.

## Training configuration verification on 2026-11-25

- Lint, all 49 unit/component tests, TypeScript checking, and the production build passed. Unit test files run serially to keep DOM-heavy component checks reliable on the development machine.
- All 22 Firestore emulator rules tests passed. Coverage includes ownership/approval, revision conflicts, atomic active-split deactivation, maximum 20-exercise/12-set routines and 12-slot splits, invalid final entries, and rejection of missing or mismatched validation pages.
- All 6 browser tests passed across desktop Chromium and mobile WebKit. The new training flow creates an exercise and routine, recovers a reordered split draft, activates a split, verifies the Plan overview, saves while offline and confirms synchronization, archives/restores a split while preserving its routines, and adds a template.
- Desktop, tablet (834 px), mobile, and 320 px split-editor screenshots were inspected. Horizontal overflow assertions passed, including a 120-character split name. Dialog focus restoration and starting a fresh split after a confirmed creation were checked.
- The existing approximately 548 kB Firestore SDK bundle warning remains; the production build and PWA generation succeed.
- No production deployment or physical-device installation test was performed.

The [training browser test](../tests/e2e/training.spec.ts), [split component tests](../tests/splits.test.tsx), [routine tests](../tests/routines.test.tsx), [exercise tests](../tests/exercises.test.tsx), [domain tests](../tests/training-domain.test.ts), and [training rules tests](../tests/training.rules.test.ts) contain the repeatable checks. Client writes include bounded validation records atomically with each full routine; the rules suite exercises both the valid path and attempts to bypass it.

## Earlier foundation verification on 2026-11-25

- `npm run check`: lint, 21 unit/component tests, TypeScript, and production build passed.
- Firestore emulator rules suite: 9 tests passed, including approval enforcement, cross-user isolation, all supported exercise-name entries, and atomic onboarding saves.
- `npm run test:e2e`: all 4 tests passed across desktop Chromium and iPhone-sized WebKit. This includes registration, approval, five-step onboarding, draft recovery after reload, saved preferences after reload, profile editing, navigation, and sign-out.
- Desktop and mobile onboarding, Today, and profile screenshots were inspected. Narrow-screen registration overflow checks passed.
- `npm audit --omit=dev`: no production dependency advisories. The full audit reports 15 moderate advisories in development-tool dependencies (Firebase CLI/Workbox and their transitive packages), with no high or critical findings. These remain open; no forced downgrades were applied.
- Production preview: SPA route fallback, the missing-configuration guard, manifest, and application icon dimensions/URLs passed.
- Physical iPhone installation, standalone behavior, real-device keyboards/backgrounding, and production Firebase connectivity have not been tested.

The production build emits a warning for the approximately 543 kB Firestore SDK chunk. The build succeeds; further performance refinement remains Phase 6 work.

| Command              | Purpose                                                | Prerequisites                                                                        |
| -------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `npm run lint`       | ESLint checks                                          | Installed dependencies                                                               |
| `npm run test`       | Unit and component tests                               | Installed dependencies                                                               |
| `npm run build`      | TypeScript check and production bundle/PWA generation  | Installed dependencies                                                               |
| `npm run test:rules` | Firestore authorization and schema tests               | Java available; port 8080 free                                                       |
| `npm run test:e2e`   | Browser account, training, workout, and recovery flows | Authentication and Firestore emulators running; Playwright Chromium/WebKit installed |

`npm run check` combines lint, unit tests, and build. Rules and browser tests remain separate because they have emulator requirements.

## Foundation coverage

- [Authentication UI tests](../tests/auth-ui.test.tsx): labeled forms and validation feedback.
- [Onboarding tests](../tests/onboarding.test.tsx): step transitions, editable preferences, and draft-related behavior.
- [Profile schema tests](../tests/profile-schema.test.ts): preference validation and invalid combinations.
- [Firestore rules tests](../tests/firestore.rules.test.ts): approval enforcement, ownership isolation, document validation, and denied client privilege changes.
- [Browser tests](../tests/e2e/foundation.spec.ts): registration, pending approval, administrator approval, onboarding, reload persistence, profile edits, navigation, sign-out, and narrow-screen overflow checks.

Browser tests use desktop Chromium and an iPhone 13 Pro Max WebKit device profile. They create unique test accounts and approve them through the local emulator administrator API, not through client rules. They start or reuse Vite at `127.0.0.1:5173`. Failed tests retain traces and screenshots; reports and results are ignored by Git.

Rules tests start their own Firestore emulator and stop it afterward. Stop a development emulator before running them, then restart both development emulators for browser tests.

WebKit reports cancelled Firestore fetches as errors when leaving a document. The browser test retains these as a JSON attachment only when the exact local Firestore channel signature occurs inside an explicit awaited reload or sign-out navigation. The sign-out window ends after the login URL and heading are confirmed. Every other page error, including the same message during normal use, fails the test. This follows the [Firebase maintainer explanation](https://github.com/firebase/firebase-js-sdk/issues/3708); cloud-confirmed saves and post-reload persistence are still asserted.

The training browser test retains the same exact local-channel diagnostic during its explicit document navigations and intentional offline/reconnect interval. Other page errors still fail. The test confirms that recovery records disappear and the backend receives the edited split after reconnecting. The workout browser flow applies its explicit reload/offline-transition diagnostic window while asserting persisted actuals and final backend status.

## Manual checks before release

Inspect desktop and iPhone-sized authentication, all onboarding steps, Today, Plan, Train, Progress, Profile, Settings, dialogs, and error/approval states. Check touch targets, keyboard focus, labels, contrast, reduced motion, long names, numeric fields, and horizontal overflow.

Use a production build to inspect service-worker updates and cached assets. Use a physical iPhone over HTTPS to check Safari, Add to Home Screen, safe areas, virtual keyboards, reload/background behavior, and storage recovery. Physical-device testing remains outstanding; simulated WebKit is not a substitute.

Workout interruption/recovery, offline completion, rejected/conflicting writes and duplicate-submission behavior have the checks described above. Rolling calendar boundaries, Fixed actions and Adaptive scoring/availability have their own domain, UI, provider, rules and browser coverage. Future overrides and analytics require additional implementation and validation.
