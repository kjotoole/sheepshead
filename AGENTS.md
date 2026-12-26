This is **The Sheepshead Fold**, a cross-platform Expo/React Native + TypeScript (SDK 58) trick-taking card game targeting Web, iOS, and Android. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Project Map

- `src/app/` — Expo Router screens (`_layout.tsx`, `index.tsx`, `play.tsx`, `profile.tsx`, `auth/callback.tsx`, `settings.tsx`, `training.tsx`, `multiplayer.tsx`, `join.tsx`, `room.tsx`). Keep non-route code outside `src/app/`.
- `src/engine/` — Pure TypeScript game engine (cards, rules, AI, advisor, coach review, bots, table roles, profiles/OAuth security, protocol/transport, and Node unit tests in `__tests__/`). Zero React Native dependencies.
- `src/state/` — Global persisted state (`AppCompatibilityContext.tsx`, `AuthContext.tsx`, profile-scoped `GameSettingsContext.tsx`, and `ActiveMatchContext.tsx` via `AsyncStorage` + optional Auth API sync).
- `server/` — Zero-dependency Node.js 22+ Auth, Profile Sync & Authoritative Multiplayer Room API (`authServer.mjs`, `roomService.mjs`, `engineLoader.mjs`, `firestoreStore.mjs`, `logger.mjs`, `webSecurity.mjs`, `index.mjs`, `__tests__/*.test.mjs`) handling server-side Google OAuth PKCE exchange, JWKS RS256 verification, `__Host-` HttpOnly cookie/bearer sessions, Fetch Metadata isolation, `Clear-Site-Data`, Google Play Games `games_lite` linking, invite-by-link online rooms with strict hidden-information sanitization, structured Cloud Logging JSON ingestion (`POST /api/logs`), and durable persistence via Firestore Native Mode REST API (with atomic file & in-memory adapters).
- `src/components/` — Reusable UI (`avatars/`, `cards/`, `game/`, `ui/`).
- `src/theme/` & `src/utils/` — Theme colors (`colors.ts`), haptics (`haptics.ts`), and `expo-audio` sound playback (`sounds.ts`).
- `assets/sounds/`, `public/`, `deploy/`, `.maestro/`, `security/`, `.github/codeql/`, `scripts/`, `e2e/` & `perf/` — 10 WAV foley assets, web SPA template (`public/index.html`, `manifest.json`, `_headers`, copied icons), Cloud Run declarative Knative service (`deploy/service.yaml`), Cloud Build (`deploy/cloudbuild.yaml`) & nginx/security config (`deploy/`), Maestro Android E2E flows (`.maestro/`), OWASP ZAP Automation Framework plans & OpenAPI 3.0.3 spec (`security/`), CodeQL `security-extended` config (`.github/codeql/codeql-config.yml`), generators/simulators/security/SARIF/DAST/E2E/perf/CI validators (`generate-card-sounds.mjs`, `generate-brand-assets.mjs`, `simulate-game.mjs`, `simulate-online.mjs`, `security-lib.mjs`, `security-check.mjs`, `check-sarif.mjs`, `run-kics.mjs`, `run-dast.mjs`, `serve-e2e.mjs`, `run-e2e.mjs`, `mutate-e2e.mjs`, `run-perf.mjs`, `validate-android.mjs`, `validate-aab.mjs`, `verify-local.mjs`, `verify-live.mjs`, `verify-gh.mjs`, `deploy-cloudrun.mjs`), GitHub Actions workflows (`.github/workflows/ci-cd.yml`, `security.yml`, `performance.yml` — all third-party actions SHA-pinned), standard security/policy configs (`kics.config`, `.lockfile-lintrc.json`, `osv-scanner.toml`, `security-policy.json`), Playwright E2E specs & fault-injection mutants (`e2e/`, configured by `playwright.config.ts`), and the 4-pillar performance testing suite (`perf/`, configured by `playwright.perf.config.ts` and `perf/budgets.json`).

## Reference Docs (Read As Needed)

Keep this file lean; consult these focused docs when working in an area:

- `docs/architecture.md` — Layering, `GamePhase` state machine, `GameAction` reducer, `LocalMatchTransport`, and `play.tsx` timer / Auto-Sim rules.
- `docs/engine-and-rules.md` — `src/engine/` module guide, 32-card & Called-Ace/J♦ invariants, zero-sum scoring, and unit test setup.
- `docs/ui-and-settings.md` — Router screens, `PersistedSettings` schema, components map, SVG decks, audio pool, responsive breakpoints, and mobile-first table/zero-shift guidelines.
- `docs/deployment.md` — Google Cloud Run free-tier deployment (`Dockerfile`, `deploy/nginx.conf.template`, troubleshooting, phone PWA testing).
- `docs/ci-cd.md` — Full GitHub Actions + Cloud Run + Expo EAS Workflows + Maestro E2E + Play Store Internal Track CI/CD pipeline and `/api/v1/*` backward-compatibility versioning guide.
- `docs/security.md` — Free dependency security, supply-chain, KICS IaC, CodeQL SAST & OWASP ZAP DAST scanning (`kics.config`, `.lockfile-lintrc.json`, `osv-scanner`, `security/`, `.github/codeql/`, `security-policy.json`, GitHub Code Scanning SARIF integration).
- `docs/performance.md` — 4-pillar performance testing suite (`tinybench` engine microbenchmarks, Node.js API/long-poll load & RSS soak, Playwright CDP Web Vitals/FPS/heap leak check, gzip-6 bundle auditor, measured baselines, CI gate).
- `docs/auth-and-profiles.md` — Persistable user profiles, Google OAuth 2.0 + PKCE setup, Google Play Games `games_lite` linking, Auth API endpoints, and security checklist.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if `bun.lock` is present. On Windows PowerShell with script execution restricted, invoke `npm.cmd` / `npx.cmd`.

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server (or npm run web)
npm test                    # compile engine via tsconfig.test.json & run node --test
npm run build:server        # compile pure TS engine via tsconfig.server.json to .server-dist/
npm run test:server         # build server engine & run Auth + Multiplayer Room API integration tests
npm run server              # start optional local Auth & Profile Sync API server (server/index.mjs)
npm run typecheck           # tsc --noEmit
npm run lint                # expo lint (if ~/.expo is read-only/EPERM, run: npx eslint .)
npm run build:web           # expo export --platform web (outputs to dist/; set CI=1 EXPO_NO_TELEMETRY=1 if ~/.expo is read-only)
npm run simulate            # headless game simulation via scripts/simulate-game.mjs
npm run simulate:online     # online multiplayer multi-latency + disconnect/reclaim simulation (scripts/simulate-online.mjs)
npm run test:mutation       # StrykerJS mutation testing on online.ts, roomService.mjs, webSecurity.mjs & webA11y.ts (stryker.config.mjs)
npm run test:e2e            # Playwright Chromium E2E tests against dist/ via scripts/serve-e2e.mjs (or E2E_BASE_URL)
npm run test:e2e:build      # build web & server engine, then run Playwright E2E suite
npm run test:e2e:smoke      # run @smoke-tagged Playwright checks (used for live Cloud Run validation)
npm run test:e2e:mutation   # fault-injection E2E mutation runner verifying 100% mutant kill score (scripts/mutate-e2e.mjs)
npm run security:check      # full dependency security scan (lockfile-lint, policy, OSV.dev + MAL-*, npm audit, signatures)
npm run security:check:offline # offline lockfile-lint, supply-chain/IaC policy, and Dockerfile checks
npm run security:lockfile   # standalone lockfile-lint check (reads .lockfile-lintrc.json)
npm run security:iac        # Checkmarx KICS IaC scan via local CLI or digest-pinned Docker (scripts/run-kics.mjs)
npm run security:dast       # OWASP ZAP DAST scan via Docker Automation Framework (scripts/run-dast.mjs)
npm run security:sarif      # Parse, summarize & gate SARIF 2.1.0 reports (scripts/check-sarif.mjs)
npm run test:security       # unit tests for scripts/security-lib.mjs
npm run perf                # full 4-pillar performance suite -> reports/perf/summary.{json,md}
npm run perf:quick          # fast CI performance suite (~24s across all 4 pillars)
npm run perf:bundle         # web bundle & asset gzip-6 budget auditor (perf/bundle.perf.mjs)
npm run perf:engine         # 13 tinybench engine & AI microbenchmarks (perf/engine.perf.mjs)
npm run perf:api            # HTTP burst, 8x5P room/long-poll wakeup & RSS soak (perf/api-load.perf.mjs)
npm run perf:web            # Playwright CDP Web Vitals, 4x CPU mobile FPS & heap leak check
npm run perf:live           # polite read-only live Cloud Run check (requires PERF_BASE_URL)
npm run test:perf           # unit tests for perf/perf-lib.mjs
npm run test:ci-scripts     # unit tests for scripts/validate-android.mjs & validate-aab.mjs
npm run validate:android    # validate package.json, app.json, eas.json & assetlinks.json consistency
npm run validate:aab        # validate signed Android .aab structure, secrets & merged manifest
npm run verify              # run standard local pre-push validation suite
npm run verify:full         # run full local validation (adds E2E, perf:quick, Android JS bundle export)
npm run verify:live         # verify live Cloud Run endpoints, headers, /api/v1/version & auth guards
npm run verify:live:all     # verify live Cloud Run endpoints + live Playwright @smoke E2E
npm run verify:gh           # wait for & verify all GitHub check-runs and commit statuses on HEAD
npm run deploy:cloudrun     # build via deploy/cloudbuild.yaml, roll out Cloud Run & run verify:live:all
npm run build:android:bundle # export Android JS bundle check to .android-export-check/
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run tests, lint, and typecheck before declaring any task done. After changes are ready, follow the full release workflow: **deploy to Cloud Run** (per `docs/deployment.md`), **test and validate live**, **commit (using Conventional Commits) and push to `origin/main`**, and **verify that all GitHub workflows and commit statuses succeed** via `npm run verify:gh` (unless the user explicitly asks not to).

## Navigation & Routing

- Use **Expo Router** for all navigation (`Link`, `router`, `useLocalSearchParams` from `expo-router`).
- Routes live in `src/app/`; `_layout.tsx` wraps the `Stack` in `SafeAreaProvider`, `AppCompatibilityProvider`, `AuthProvider`, `GameSettingsProvider`, and `ActiveMatchProvider`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
- Use Conventional Commits format for commit messages (e.g., `feat: ...`, `fix: ...`, `docs: ...`, `refactor: ...`, `test: ...`, `chore: ...`, with optional scope like `feat(play): ...`).
- Keep UI changes mobile-first while preserving desktop (`>= 820px`): follow the mobile chrome, Jumbo default, dynamic card sizing, zero-shift layout, and viewport verification rules in `docs/ui-and-settings.md`.
- For Google Cloud Run redeploys, always follow `docs/deployment.md`: use `npm run deploy:cloudrun` (which builds via `deploy/cloudbuild.yaml`, validates/applies `deploy/service.yaml` via `gcloud run services replace`, and runs `verify:live:all`) rather than bare `gcloud run deploy --source .`. Run `npm.cmd run deploy:cloudrun`, `npm.cmd run verify:live:all`, `npm.cmd run verify:gh`, `git add`, `git commit`, and `git push` as separate unchained commands so prefix approvals work cleanly.

## Keeping `AGENTS.md` & `docs/` Up to Date

Whenever code changes impact project structure, workflows, or invariants, update `AGENTS.md` and/or the matching `docs/*.md` file in the same change:

- **Update `AGENTS.md`** if you add/remove top-level folders, routes (`src/app/`), `package.json` scripts, build/test tooling, or upgrade the `expo` major version. Keep `AGENTS.md` concise—link out to `docs/` instead of duplicating details here.
- **Update `docs/architecture.md`** if you change `GamePhase` transitions, `GameAction` types, `MatchTransport` capabilities, or `play.tsx` turn/timer/Auto-Sim behavior.
- **Update `docs/engine-and-rules.md`** if you add/rename `src/engine/` modules, house rules, scoring logic, or test/simulation setup.
- **Update `docs/ui-and-settings.md`** if you change routes/query params, `PersistedSettings` fields, shared components, deck styles, or sound/theme assets.
