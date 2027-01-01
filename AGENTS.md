This is **The Sheepshead Fold**, a cross-platform Expo/React Native + TypeScript (SDK 58) trick-taking card game targeting Web, iOS, and Android. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Project Map

- `src/app/` — Expo Router screens (`_layout.tsx`, `+not-found.tsx`, `index.tsx`, `new-game.tsx`, `play.tsx`, `history.tsx`, `profile.tsx`, `auth/callback.tsx`, `settings.tsx`, `training.tsx`, `multiplayer.tsx`, `join.tsx`, `room.tsx`). Keep non-route code outside `src/app/`.
- `src/engine/` — Pure TypeScript game engine (cards, rules, AI, DD/PIMC/CFR+ `botSearch.ts` + `cfrTables.ts`, advisor, coach review, bots, table roles, profiles/OAuth security, protocol/transport, and Node unit tests in `__tests__/`). Zero React Native dependencies.
- `src/state/` — Global persisted state (`AppCompatibilityContext.tsx`, `AuthContext.tsx`, profile-scoped `GameSettingsContext.tsx`, and `ActiveMatchContext.tsx` via `AsyncStorage` + optional Auth API sync).
- `server/` — Express 4 + Auth.js (`@auth/express`, `@auth/core`, `@auth/firebase-adapter`) Auth, Profile Sync & Authoritative Multiplayer Room API (`authServer.mjs`, `authConfig.mjs`, `authAdapter.mjs`, `oauthValidation.mjs`, `roomService.mjs`, `engineLoader.mjs`, `firestoreStore.mjs`, `logger.mjs`, `webSecurity.mjs`, `index.mjs`, `__tests__/*.test.mjs`) supporting Google, Apple, and opt-in E2E Keycloak database sessions, `cookie` v2 parsing/serialization, `lru-cache` bounded caches & TTL session memoization, Fetch Metadata isolation, `Clear-Site-Data`, Google Play Games `games_lite` linking, invite-by-link online rooms with strict hidden-information sanitization, structured Cloud Logging JSON ingestion (`POST /api/logs`), and durable persistence via Firestore (with `mtimeMs`-cached atomic file & in-memory adapters).
- `src/components/` — Reusable UI (`avatars/`, `cards/`, `game/`, `ui/`).
- `src/theme/` & `src/utils/` — Unified 2026 design tokens (`colors.ts`, `typography.ts`), haptics (`haptics.ts`), and `expo-audio` sound playback (`sounds.ts`).
- `assets/fonts/` & `public/fonts/` — Self-hosted `Inter` and `Plus Jakarta Sans` font assets (static TTFs embedded natively via `expo-font` config plugin; Latin variable WOFF2s served strictly from `'self'` on web).
- `assets/sounds/`, `public/`, `deploy/`, `.maestro/` — Bundled `expo-audio` SFX, PWA manifest/icons/HTML shell, Cloud Run `cloudbuild.yaml`/`service.yaml`/`nginx.conf.template`, and Maestro native E2E flows.
- `scripts/`, `knip.json`, `e2e/wcag.spec.ts`, & `.github/workflows/wcag.yml` — Verification, unused code/dependency checking (`knip`), security, deploy, Monte Carlo tuning (`monte-carlo-tune.mjs`), HTML/CSS validation (`validate-markup.mjs`, `e2e/markup.spec.ts`), and 2-layer WCAG 2.2 AA pipeline (`wcag-lib.mjs`, `validate-wcag-tokens.mjs`, `run-wcag.mjs`, `wcag-reporter.mjs`).

## Reference Docs (Read As Needed)

Keep this file lean; consult these focused docs when working in an area:

- `docs/architecture.md` — Layering, `GamePhase` state machine, `GameAction` reducer, `LocalMatchTransport`, and `play.tsx` timer / Auto-Sim rules.
- `docs/engine-and-rules.md` — `src/engine/` module guide, 32-card & Called-Ace/J♦ invariants, zero-sum scoring, and unit test setup.
- `docs/ui-and-settings.md` — Router screens, `PersistedSettings` schema, components map, SVG decks, audio pool, responsive breakpoints, and mobile-first table/zero-shift guidelines.
- `docs/deployment.md` — Google Cloud Run free-tier deployment (`Dockerfile`, `deploy/nginx.conf.template`, troubleshooting, phone PWA testing).
- `docs/ci-cd.md` — Full GitHub Actions + Cloud Run + Expo EAS Workflows + Maestro E2E + Play Store Internal Track CI/CD pipeline and `/api/v1/*` backward-compatibility versioning guide.
- `docs/security.md` — Free dependency security, supply-chain, KICS IaC, CodeQL SAST & OWASP ZAP DAST scanning (`kics.config`, `.lockfile-lintrc.json`, `osv-scanner`, `security/`, `.github/codeql/`, `security-policy.json`, GitHub Code Scanning SARIF integration).
- `docs/performance.md` — 4-pillar performance testing suite (`tinybench` engine microbenchmarks, Node.js API/long-poll load & RSS soak, Playwright CDP Web Vitals/FPS/heap leak check, gzip-6 bundle auditor, measured baselines, CI gate).
- `docs/mutation-testing-report.md` — StrykerJS & E2E mutation testing architecture, hang-prevention runner (`scripts/run-mutation-tests.mjs`), Windows sandbox `taskkill` rule, and measured coverage/mutation baselines.
- `docs/auth-and-profiles.md` — Persistable user profiles, Google OAuth 2.0 + PKCE setup, Google Play Games `games_lite` linking, Auth API endpoints, and security checklist.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if `bun.lock` is present. Local, Docker, and CI builds target **Node.js 26 LTS** + **npm 12 (`12.2.3`)** with `.npmrc` explicit-trust defaults (`strict-allow-scripts=true`, `allow-git=none`, `allow-remote=none`). On Windows PowerShell with script execution restricted, invoke `npm.cmd` / `npx.cmd`.

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server (or npm run web)
npm test                    # compile engine via tsconfig.test.json & run node --test
npm run test:coverage       # compile engine & run unit tests with line/branch/func coverage
npm run build:server        # compile pure TS engine via tsconfig.server.json to .server-dist/
npm run test:server         # build server engine & run Auth + Multiplayer Room API integration tests
npm run test:server:coverage # build server engine & run server tests with line/branch/func coverage
npm run server              # start optional local Auth & Profile Sync API server (server/index.mjs)
npm run typecheck           # tsc --noEmit
npm run lint                # expo lint (if ~/.expo is read-only/EPERM, run: npx eslint .)
npm run check:unused        # knip static unused files, dependencies, exports & types gate
npm run build:web           # expo export --platform web (outputs to dist/; set CI=1 EXPO_NO_TELEMETRY=1 if ~/.expo is read-only)
npm run simulate            # headless game simulation via scripts/simulate-game.mjs
npm run simulate:mc         # paired Monte Carlo A/B AI optimization, 7-bot tournament & tables (scripts/monte-carlo-tune.mjs)
npm run simulate:online     # online multiplayer multi-latency + disconnect/reclaim simulation (scripts/simulate-online.mjs)
npm run train:cfr           # offline CFR+ self-play trainer regenerating src/engine/cfrTables.ts (scripts/train-cfr.mjs)
npm run build:mutation      # compile tsconfig.test.json & tsconfig.server.json once for StrykerJS sandbox
npm run test:mutation       # StrykerJS mutation testing via scripts/run-mutation-tests.mjs (on Windows, run outside restricted sandboxes; see docs/mutation-testing-report.md)
npm run test:e2e            # Playwright Chromium + Firefox (Gecko) E2E tests against dist/ via scripts/serve-e2e.mjs (or E2E_BASE_URL)
npm run test:e2e:firefox    # Playwright Firefox (Gecko) E2E project only (includes e2e/gecko-mobile.spec.ts)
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
npm run test:wcag:unit      # unit tests for scripts/wcag-lib.mjs
npm run test:wcag:tokens    # WCAG 2.2 AA design-token contrast, color drift & font asset check
npm run test:wcag:web       # axe-core WCAG 2.2 AA browser audit (e2e/wcag.spec.ts)
npm run test:wcag           # full 2-layer WCAG 2.2 AA validation -> reports/wcag/summary.{json,md}
npm run validate:html       # validate HTML files with html-validate
npm run validate:css        # validate CSS & inline <style> blocks with stylelint
npm run validate:markup     # validate source & built HTML/CSS (html-validate + stylelint)
npm run validate:markup:web # Playwright runtime DOM HTML & injected <style> CSS audit (e2e/markup.spec.ts)
npm run test:markup         # unit tests for scripts/validate-markup.mjs
npm run release:bump        # atomically bump package.json, package-lock.json & app.json (>= minor SemVer)
npm run validate:android    # validate package.json, package-lock.json, app.json, eas.json & assetlinks.json consistency
npm run validate:maestro    # validate cross-platform .maestro/*.yml flows (secret APP_ID, no Android-only - back)
npm run test:maestro:android # build & run Maestro E2E locally on Android emulator (requires JDK/SDK/Maestro)
npm run test:maestro:ios    # build & run Maestro E2E locally on iPhone Simulator (macOS only; deferred to CI otherwise)
npm run validate:aab        # validate signed Android .aab structure, secrets & merged manifest
npm run verify              # run standard local pre-push validation suite
npm run verify:full         # run full local validation (adds E2E, perf:quick, Android & iOS JS bundle exports)
npm run verify:live         # verify live Cloud Run endpoints, headers, /api/v1/version & auth guards
npm run verify:live:all     # verify live Cloud Run endpoints + live Playwright @smoke E2E
npm run verify:gh           # wait for & verify all GitHub check-runs and commit statuses on HEAD
npm run gcp:domain          # check/create Cloud Run custom domain mappings (env/flag driven) & print Cloudflare DNS
npm run deploy:cloudrun     # build via deploy/cloudbuild.yaml, roll out Cloud Run & run verify:live:all
npm run build:android:bundle # export Android JS bundle check to .android-export-check/
npm run build:ios:bundle    # export iOS JS bundle check to .ios-export-check/
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run tests, coverage checks, lint, and typecheck before declaring any task done. Every new or modified module in `src/engine/`, `src/utils/`, or `server/` should include unit tests verified with `npm run test:coverage` and `npm run test:server:coverage`, and any change touching critical game/online/security/a11y/E2E logic must run mutation tests (`npm run test:mutation` or targeted `npx stryker run stryker.config.mjs -m <file>`, plus `npm run test:e2e:mutation` for E2E/layout/web changes) to confirm assertions catch regressions and remediate meaningful survivors. After changes are ready, follow the full release workflow: **commit (using Conventional Commits) and push to `origin/main`**, **wait for and verify that all GitHub workflows and commit statuses succeed** via `npm run verify:gh` (which includes CI's gated blue/green Cloud Run rollout: candidate deployed at 0% traffic, deep `/api/ready` + live validation against the candidate URL, traffic switched only after validation passes, then post-promotion verification with rollback safety), and **validate live** via `npm run verify:live:all` (unless the user explicitly asks not to). Never deploy to Google Cloud Run prior to all GitHub checks passing. If a manual redeploy is ever needed after checks are green, `npm run deploy:cloudrun` enforces a clean worktree and passing GitHub checks for `HEAD` before running the same 0%-traffic candidate → validate → promote flow.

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
- Never use standard Unicode emojis or pictographic/icon Unicode characters (e.g., `🔊`, `🃏`, `⚙️`, `★`, `↺`, `▶`, `⏸`, `⚠️`, `✓`) to represent UI icons, controls, status indicators, move badges, or reactions. Always reuse or create custom `react-native-svg` vector icons in `src/components/ui/SheepsheadIcon.tsx` (with typed registry/metadata in `src/utils/sheepsheadIcons.ts` and unit tests in `src/utils/__tests__/sheepsheadIcons.test.ts`), or `SuitIcon` / `RoleIcon` / `MoveBadge` where appropriate. Follow the app's design and WCAG guidelines: card- and Sheepshead-oriented visual language (with subtle, natural German *Schafkopf* and Wisconsin card-club accents only where fitting—never forced), zero hardcoded color literals (derive colors strictly from `THEME` tokens via `useTheme()`), proper SVG accessibility (`aria-hidden` + `accessible={false}` + `focusable={false}` when decorative; `role="img"` + `aria-label`/`accessibilityLabel` when standalone), and verified WCAG 2.2 AA contrast across both light and dark themes (enforced by `npm run test:wcag:tokens` and `e2e/web-best-practices.spec.ts`).
- Always add unit tests for new or changed code and verify line/branch coverage with `npm run test:coverage` and `npm run test:server:coverage`. Validate assertion quality with mutation testing (`npm run test:mutation` for targeted engine/server/utils modules, or `npx stryker run stryker.config.mjs -m <file>` when iterating, and `npm run test:e2e:mutation` for E2E/layout/web changes) and kill meaningful surviving mutants rather than leaving weak or assertion-free tests. On Windows, run `npm run test:mutation` / `npx stryker run` outside restricted sandbox tokens (`BypassSandbox: true` in agent sessions) so Stryker's `ChildProcessProxy.dispose()` `taskkill` call does not hang; see `docs/mutation-testing-report.md`.
- For Google Cloud Run redeploys, always follow `docs/deployment.md`: deploy **only after** changes are committed, pushed to `origin/main`, and all GitHub checks pass (`npm run verify:gh`). CI (`ci-cd.yml`) deploys automatically after all parallel checks pass using zero-downtime blue/green candidate rollout (0% traffic → deep `/api/ready` & live validation → promote 100%). For manual post-check redeploys, use `npm run deploy:cloudrun` (enforces clean tree + passing GH checks, builds via `deploy/cloudbuild.yaml`, validates candidate at 0% traffic before switching traffic, and runs `verify:live:all`) rather than bare `gcloud run deploy --source .`. Run `git add`, `git commit`, `git push`, `npm.cmd run verify:gh`, and `npm.cmd run verify:live:all` (or `npm.cmd run deploy:cloudrun`) as separate unchained commands so prefix approvals work cleanly.
- On Windows PowerShell, invoke spaceless executable paths (such as `C:\Users\kevin\.gemini\config\plugins\github\skills\github\scripts\gh.cmd`) directly **without** the `& "..."` call operator or unnecessary quoting so prefix-based "Always allow" approvals generalize across changing run/job IDs and arguments.

## Keeping `AGENTS.md` & `docs/` Up to Date

Whenever code changes impact project structure, workflows, or invariants, update `AGENTS.md` and/or the matching `docs/*.md` file in the same change:

- **Update `AGENTS.md`** if you add/remove top-level folders, routes (`src/app/`), `package.json` scripts, build/test tooling, or upgrade the `expo` major version. Keep `AGENTS.md` concise—link out to `docs/` instead of duplicating details here.
- **Update `docs/architecture.md`** if you change `GamePhase` transitions, `GameAction` types, `MatchTransport` capabilities, or `play.tsx` turn/timer/Auto-Sim behavior.
- **Update `docs/engine-and-rules.md`** if you add/rename `src/engine/` modules, house rules, scoring logic, or test/simulation setup.
- **Update `docs/ui-and-settings.md`** if you change routes/query params, `PersistedSettings` fields, shared components, deck styles, or sound/theme assets.
