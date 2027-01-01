# Changelog

All notable changes to **The Sheepshead Fold** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

> **Release Versioning Policy:** Every Android Play Store release increments **at least the `MINOR` version** (resetting `PATCH` to `0`, e.g. `1.0.0` -> `1.1.0` -> `1.2.0`, or `1.x.0` -> `2.0.0` for breaking changes). Android `versionCode` is auto-incremented remotely by EAS (`autoIncrement: true`).

## [1.1.0] - 2026-12-31

### Added
- **House Rules:** Blitz (High/Low Queens) and No Ace, No Face, No Trump misdeal rules (`e6b00aa`).
- **Coach Academy:** Blitz and Misdeal interactive lessons, in-game rule reminders, and rule summaries (`951b25f`).
- **Gameplay UI:** Prominent in-felt table status bar (shared between solo play and Academy) and floating online chat (`edd4065`, `2937e94`).
- **Navigation:** Learn lesson selector and persistent bottom navigation across primary tabs (`618f6da`).
- **Deployment & Security:** Configurable custom domain support with canonical `*.run.app` redirects and automated zero-downtime `AUTH_SECRET` rotation (`cfbe927`, `c900b65`, `d0bdafc`).
- **Release Tooling:** Added `scripts/release-version.mjs` (`npm run release:bump`) and CI enforcement requiring at least a SemVer minor increment on every Android release, plus `package-lock.json` version consistency checks in `validate-android.mjs`.

### Changed
- **Release Pipeline:** Deduplicated `ci-cd.yml` triggers (removed redundant `tags: ['v*']` push trigger in favor of single-run `main` pushes with `HEAD` tag verification) so `git push origin main --follow-tags` runs one Cloud Run deploy and consumes one EAS build credit.
- **API Version Metadata:** Defaulted `/api/v1/version` `latestAppVersion` to `package.json` version while keeping `minSupportedAppVersion` at `1.0.0` for full backward compatibility with shipped builds.
- **Code Health & Performance:** Removed dead code and legacy migrations, added `knip` unused-code gate, and optimized web bundle and server startup (`0de4d4b`).
- **UI Consistency:** Aligned Game History and Settings headers with Coach Academy (`f235a1e`, `e1bdd54`).

### Fixed
- **Android / Hermes:** Replaced all 14 ES2023 `Array.prototype.toSorted()` calls in `src/engine/` (`cards.ts`, `rules.ts`, `suspicion.ts`, `ai.ts`) with `[...arr].sort()` to fix a crash when starting a match on Android Hermes, and added an ESLint `no-restricted-syntax` guard against unsupported ES2023+ methods in `src/`.
- **Security:** Hardened native PKCE handoff, Firestore token hashing, proxy host validation, and API bounds (`57fac20`).
- **Auth UX:** Hid the guest option when signing in specifically for online multiplayer (`9919cbd`).
- **Navigation:** Eliminated dark screen flashes across primary tab switches and Academy lessons, including Firefox Mobile (`ace4807`, `e16c33c`).
- **Dependencies:** Updated `ws` to `7.5.16` to patch `GHSA-25qv-j4h4-x525` and `GHSA-8862-65x6-997w` (`3d46fef`).
- **Deployment:** Fixed nginx redirect config loading order and regex `server_name` validation (`fbcca32`, `8e13ea0`).

## [1.0.0] - 2026-12-25

### Added
- Initial cross-platform release of **The Sheepshead Fold** for Web, iOS, and Android (`dev.otoole.sheepshead`).
- Authentic 3- and 5-player Wisconsin Sheepshead engine with Called Ace / Jack of Diamonds, Leasters / Doublers, Cracking / Recracking, Schneider, and No-Tricker scoring.
- 4-color vector SVG decks (`Classic`, `Bavarian`, `Minimal`, `Jumbo`), configurable AI personalities with DD/PIMC/CFR+ search, Coach Academy, invite-link online multiplayer rooms, and Auth.js profile sync.
- Full CI/CD pipeline with Cloud Run blue/green deployment, signed EAS AAB production build, `validate-aab` + `bundletool` checks, KVM Android emulator Maestro E2E, and Google Play Internal Track submission.
