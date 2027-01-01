# CI/CD Pipeline & Versioning Guide

This document describes the end-to-end automated pipeline for **The Sheepshead Fold** across local verification, GitHub Actions, Google Cloud Run, Expo EAS Workflows, Maestro Android E2E testing, and Google Play Store Internal Track submission.

## Pipeline Architecture

```mermaid
flowchart LR
  Local["1. Local Dev\nnpm run verify:full"] --> Push["2. Git Push\nmain / tag vX.Y.Z"]
  Push --> CI["3. GitHub Actions\n(Parallel Gates)"]
  subgraph CI["3. GitHub Actions Parallel Gates"]
    Q["quality-and-tests\n(typecheck, lint, check:unused, unit, server, sim,\nhtml-validate, stylelint, validate:maestro)"]
    A["android-preflight\n(validate:android, Android & iOS expo export)"]
    MA["maestro-android-ci\n(expo prebuild + Gradle x86_64\n+ KVM Emulator Maestro, no EAS)"]
    MI["maestro-ios-ci\n(expo prebuild + CocoaPods + Xcode Sim\n+ iPhone Simulator Maestro, no EAS)"]
    W["web-build-and-e2e\n(build:web + HTML/CSS validation\n+ Playwright Chromium & Firefox E2E)"]
    S["security.yml\n(lockfile, OSV, KICS,\nCodeQL SAST, ZAP DAST)"]
    P["performance.yml\n(bundle, engine, API, web)"]
    WC["wcag.yml\n(token contrast, color drift,\naxe-core WCAG 2.2 AA)"]
  end
  A --> MA
  A --> MI
  CI --> CR["4. deploy-cloud-run\n(Buildx + 0%-traffic candidate\n-> /api/ready & live validation\n-> promote 100% + rollback)"]
  CR --> Rel{"Release trigger?\n(app.json minor/major bump\n/ manual dispatch)"}
  Rel -- Yes --> EAS["5. EAS Build (1 credit)\nSigned Production AAB"]
  EAS --> Val["6. GitHub Actions (Free)\nvalidate-aab + bundletool\nuniversal APK -> KVM Emulator\nMaestro E2E"]
  Val --> Play["7. eas submit\nGoogle Play Internal Track"]
```

All npm-based GitHub Actions jobs share the local composite action [`.github/actions/setup-toolchain/action.yml`](../.github/actions/setup-toolchain/action.yml) (**Node.js 26 LTS** + exact-pinned **`npm@12.2.3`** with `--ignore-scripts --no-audit --no-fund` and runtime version assertion), enforced for exact version/flag parity with `Dockerfile` by `scripts/security-lib.mjs` and configured via root `.npmrc` (`strict-allow-scripts=true`, `allow-git=none`, `allow-remote=none`).

## API Versioning & Play Store Backward Compatibility

Because Google Cloud Run deploys immediately on green `main` pushes while Android builds on the Play Store update gradually, the backend and client enforce a strict compatibility contract:

- **Canonical versioned routes**: All new client requests target `/api/v1/*` (`src/utils/clientVersion.ts`).
- **Permanent legacy alias**: `server/authServer.mjs` canonicalizes both `/api/v1/*` and unversioned `/api/*` to the same internal route handlers so already-shipped `1.0.0` builds continue working seamlessly.
- **Version headers**: Clients send:
  - `X-Sheepshead-Api-Version: 1`
  - `X-Sheepshead-App-Version: <expo.version>`
  - `X-Sheepshead-Platform: android | ios | web`
- **Version handshake**: `GET /api/v1/version` (and `/api/version`) returns:
  - `apiVersion`, `supportedApiVersions`, `minSupportedApiVersion`, `minSupportedAppVersion`, `latestAppVersion`, `serverVersion`, `serverBuild`, `storeUrls.android`.
- **Build hash stamping**:
  - Cloud Run builds pass the 8-character commit SHA (`SHORT_SHA`) into both `EXPO_PUBLIC_APP_BUILD` (web client) and `SERVER_BUILD` (Node API).
  - EAS Android release builds in `.github/workflows/ci-cd.yml` pass the same 8-character `EXPO_PUBLIC_APP_BUILD` into `eas.build.production.env`, and `app.config.js` falls back to `git rev-parse --short=8 HEAD` in `expo.extra.appBuild` for local builds. `src/utils/clientVersion.ts` resolves `EXPO_PUBLIC_APP_BUILD` → `Constants.expoConfig.extra.appBuild` → native `versionCode`/`buildNumber` (no longer relying on the removed `Constants.nativeBuildVersion` property from older `expo-constants` releases).
- **Non-breaking policy & `426 Upgrade Required`**:
  - Prefer additive changes on `/api/v1/*` (never remove/rename fields used by older builds).
  - Firestore room docs are stamped with `protocolVersion: 1` and default safely when reading older docs.
  - When a truly breaking change is unavoidable, deploy `/api/v2/*` alongside `/api/v1/*` (expand-and-contract), release the new Android app, and only raise Cloud Run env vars `MIN_SUPPORTED_API_VERSION` or `MIN_SUPPORTED_APP_VERSION` once users have had time to upgrade.
  - Clients receiving `426 Upgrade Required` display `UpdatePromptModal` with **Update on Google Play** and **Play Offline vs. Bots** (offline play is never blocked).

## One-Time Remote Setup Checklist

Complete these three one-time setups to activate fully unattended deployments:

### 1. Google Cloud Workload Identity Federation (Keyless OIDC)

Create a dedicated least-privilege deployer service account (`ci-deployer`) and bind it to `kjotoole/sheepshead` via Workload Identity Federation (no long-lived JSON keys in GitHub).

> [!NOTE]
> Run `gcloud help <leaf_command>` before executing any unfamiliar `gcloud` command on your workstation.

- Roles needed on `ci-deployer@your-gcp-project-id.iam.gserviceaccount.com`:
  - `roles/cloudbuild.builds.editor`
  - `roles/artifactregistry.writer`
  - `roles/run.developer`
  - `roles/logging.viewer`
  - `roles/serviceusage.serviceUsageConsumer`
  - `roles/iam.serviceAccountUser` (on `runtime-sa@your-gcp-project-id.iam.gserviceaccount.com` and `PROJECT_NUMBER-compute@developer.gserviceaccount.com`)
  - `roles/storage.admin` (scoped to `gs://your-gcp-project-id_cloudbuild`, paired with `--gcs-source-staging-dir="gs://your-gcp-project-id_cloudbuild/source"` so `gcloud builds submit` skips project-level `storage.buckets.list`)
  - `roles/secretmanager.secretVersionManager` (scoped strictly to the `SESSION_SECRET` Secret Manager secret for automated quarterly rotation via `.github/workflows/rotate-auth-secret.yml`; grants version creation/disabling without granting plaintext `secretmanager.versions.access`)

### 2. GitHub Actions Secrets

In **GitHub → Settings → Secrets and variables → Actions**, add:

| Secret Name | Value |
| --- | --- |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Full WIF provider resource name (`projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/.../providers/...`) |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | `ci-deployer@<PROJECT_ID>.iam.gserviceaccount.com` |
| `GCP_PROJECT_ID` | Target Google Cloud project ID |
| `GCP_REGION` | Cloud Run & Artifact Registry region (e.g. `us-central1`) |
| `CLOUD_RUN_SERVICE` | Cloud Run service name (e.g. `the-sheepshead-fold`) |
| `CLOUD_RUN_URL` | Deployed Cloud Run HTTPS base URL |
| `CUSTOM_DOMAIN_URL` | Optional custom domain HTTPS origin (e.g. `https://<YOUR_CUSTOM_DOMAIN>`); kept in Secrets so public repos never expose the domain |
| `EXPO_PUBLIC_GOOGLE_CLIENT_ID` | Public Google OAuth 2.0 Web client ID |
| `GCP_RUNTIME_SERVICE_ACCOUNT` | Least-privilege Cloud Run runtime service account email |
| `GCP_ARTIFACT_REPO` | Artifact Registry image repository path |
| `GCP_SESSION_SECRET_NAME` | Secret Manager secret name mounted as `SESSION_SECRET` |
| `GCP_GOOGLE_CLIENT_SECRET_NAME` | Secret Manager secret name mounted as `GOOGLE_CLIENT_SECRET` |
| `ANDROID_ASSETLINKS_SHA256` | Play App Signing SHA-256 certificate fingerprint injected at build time |
| `EAS_PROJECT_ID` | Expo EAS project UUID (injected dynamically via `app.config.js`) |
| `EXPO_OWNER` | Expo account/organization owner slug (injected dynamically via `app.config.js`) |
| `EXPO_TOKEN` | Expo robot/personal access token from [expo.dev/settings/access-tokens](https://expo.dev/settings/access-tokens) |

For local deploys and live verification (`npm run deploy:cloudrun`, `npm run verify:live`), place the same key/value pairs in a gitignored `.env.deploy.local` file at the repository root (ignored by `.gitignore`, `.dockerignore`, and `.gcloudignore`).

### 3. Google Play Service Account (for Automated EAS Submit)

1. Upload the **first** `.aab` manually in **Google Play Console** (Play requires a manual initial upload for new apps).
2. Create a Google Play service account JSON key with release permissions for `dev.otoole.sheepshead`.
3. Upload it to Expo/EAS Credentials (`npx eas-cli@latest credentials --platform android`) so GitHub Actions' `eas submit` step can submit to the `internal` track unattended.

## Semantic Versioning & Minimum-Minor-Bump Policy

This project follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) (`MAJOR.MINOR.PATCH`) with one additional repository rule:

- **Every Android Play Store release must increment at least the `MINOR` version** and reset `PATCH` to `0`:
  - Standard feature/fix release: `1.0.0` → `1.1.0` → `1.2.0`
  - Breaking change / major milestone: `1.x.0` → `2.0.0`
  - Patch-only increments (e.g. `1.0.0` → `1.0.1`), downgrades, and non-zero patch resets (`1.0.0` → `1.1.1`) are **rejected**.
- **Single source of truth across files**: `package.json` (`version`), `package-lock.json` (root `version` and `packages[''].version`), and `app.json` (`expo.version`) must always match exactly. Use `npm run release:bump` (or `npm run release:bump -- major`) to update all three atomically.
- **Automated enforcement**:
  - `scripts/release-version.mjs` refuses unsupported bump types (such as `patch`) and validates transitions with `--check-against <prevVersion>`.
  - `scripts/validate-android.mjs` requires strict `MAJOR.MINOR.PATCH` SemVer and verifies `package.json`, `package-lock.json`, and `app.json` agree.
  - `.github/workflows/ci-cd.yml` runs `node scripts/release-version.mjs --check-against "$PREV_VER"` inside `detect-release` whenever `app.json` changes on `main`, and verifies any `v*` Git tag pointing at `HEAD` matches `app.json`.
- **Android `versionCode` & Expo `runtimeVersion`**:
  - EAS manages Play Store `versionCode` automatically (`appVersionSource: "remote"` and `build.production.autoIncrement: true` in `eas.json`).
  - `app.json` sets `runtimeVersion.policy: "appVersion"`, keeping Expo runtime compatibility tied to each `MAJOR.MINOR.0` release.
- **Release history**: Document every release in [`CHANGELOG.md`](../CHANGELOG.md) (Keep a Changelog format).

## Day-to-Day Release Runbook

1. Make changes locally and run full validation:
   ```bash
   npm run verify:full
   ```
2. **Routine web/API change**: Commit using Conventional Commits and push to `main`. **Only after all parallel GitHub checks pass**, GitHub Actions runs `deploy-cloud-run`, deploys the new revision at **0% traffic** with tag `candidate`, runs deep pre-traffic readiness and security validation (`GET /api/ready`, `/api/v1/ready`, build SHA match, Firestore probe, built JS bundle, dotfile block, CORS, Fetch Metadata, auth & room guards) directly against the candidate URL, and **switches 100% of live traffic only after validation passes** (removing the `candidate` tag on pass or failure, plus post-promotion live verification with automatic rollback to the previous active revision).
3. **Manual redeploy (only after GH checks pass)**: Run `npm run deploy:cloudrun` after committing/pushing to `origin/main` and verifying all GitHub checks pass. It enforces a clean working tree and passing GitHub checks for `HEAD` (pass `--wait-gh` to wait for in-progress checks; `--skip-gh-checks` is emergency break-glass only) and performs the same 0%-traffic candidate → validate → promote → post-promote `@smoke` flow.
4. **Android Play Store release**:
   - Bump the version atomically in `package.json`, `package-lock.json`, and `app.json` (increments `MINOR` by default; pass `-- major` for a major release):
     ```bash
     npm run release:bump
     ```
   - Update `CHANGELOG.md` with the new `[X.Y.0]` section and release notes.
   - Run `npm run verify:full` locally.
   - Commit with Conventional Commits, create an annotated tag `vX.Y.0`, and push branch + tag together:
     ```bash
     git commit -am "chore(release): bump version to X.Y.0"
     git tag -a vX.Y.0 -m "Release vX.Y.0"
     git push origin main --follow-tags
     ```
   - *(CI deduplication: `ci-cd.yml` triggers only on `push` to `main`, not separately on `refs/tags/v*`, so `git push origin main --follow-tags` starts exactly **one** workflow run, verifies the `v*` tag on `HEAD` matches `app.json`, validates the minimum-minor increment, deploys Cloud Run, and consumes **one** EAS build credit.)*
   - GitHub Actions verifies everything, deploys Cloud Run, builds the signed production `.aab` on EAS (1 build credit), downloads it, validates it with `scripts/validate-aab.mjs` + `bundletool`, runs Maestro E2E against a universal APK extracted from that **exact** `.aab` on a free KVM Android emulator, and runs `eas submit` to the Google Play Internal Testing track.
   - *(Note: `.eas/workflows/` was removed because Expo's GitHub App attempts to create workflow runs on every push even for `workflow_dispatch: {}` files, and `type: maestro` requires a paid Expo plan. All Android release and Maestro E2E orchestration lives in `.github/workflows/ci-cd.yml`.)*

## Cross-Platform Maestro E2E Testing (No EAS / No Publishing)

All flows in [`.maestro/`](../.maestro/) (`01-lobby-and-navigation.yml`, `02-solo-gameplay.yml`, `03-settings-and-persistence.yml`) are validated to run identically on **both Android and iPhone (iOS)** with zero npm dependencies:

- **Parameterized `appId` (no CI secrets required)**: Every flow declares `appId: ${APP_ID}` and receives the identifier at runtime via `-e APP_ID=...`. Unsigned/debug CI builds (`maestro-android-ci`, `maestro-ios-ci`) use the hardcoded test-only `com.example.sheepshead.e2e` (`DEFAULT_CI_TEST_APP_ID` in `scripts/maestro-lib.mjs`), while the production AAB test (`maestro-android-e2e`) reads `expo.android.package` directly from `app.json`. `app.config.js` still supports optional `ANDROID_APP_ID` and `IOS_APP_ID` env overrides during `expo prebuild`.
- **Cross-platform navigation & effectiveness guards**: `scripts/maestro-lib.mjs` (`npm run validate:maestro`) rejects bare Android-only `- back` commands and slow optional `"Close app"` taps (Android ANR dismissal is handled via `adb` before Maestro runs), and requires at least one cold-relaunch persistence check (`clearState: false`), live gameplay table assertions (`play-hand-fan` + `play-felt-oval`), and the `assertNotVisible: "UNEXPECTED ERROR"` guard:
  - `01-lobby-and-navigation.yml`: lobby → new game → private online table → Academy Lesson 1 live table (`play-felt-oval`, `play-hand-fan`, `academy-coach-panel`) → History → Settings → Home.
  - `02-solo-gameplay.yml`: start solo match → verify live table → pause & save to lobby → cold restart (`clearState: false`) → verify resume card persisted → resume saved match → pause & abandon → verify resume card cleared.
  - `03-settings-and-persistence.yml`: switch deck color mode from 4-color to 2-color → visit Rules & Profile → cold restart (`clearState: false`) → verify 2-color preference persisted in native `AsyncStorage`.
- **Native shell caching & JS bundle injection in CI**:
  - `maestro-android-ci` caches the prebuilt x86_64 APK shell (keyed strictly on `package-lock.json`, `app.json`, `app.config.js`, and `assets/**`), the Android AVD snapshot, and the pinned Maestro CLI. On cache hits, it skips `expo prebuild` and Gradle completely, compiles a fresh Hermes bytecode bundle (`expo export:embed --bytecode --minify false`), repacks/zipaligns/signs the cached APK, and runs all 3 flows.
  - `maestro-ios-ci` caches the unsigned Release iPhone Simulator `.app` shell (keyed strictly on host arch, Xcode version, `package-lock.json`, `app.json`, `app.config.js`, and `assets/**`) and the pinned Maestro CLI. On cache hits, it skips `expo prebuild`, CocoaPods, and `xcodebuild`, boots the iPhone Simulator in parallel with Hermes JS bundling, ad-hoc re-signs the updated `.app`, and runs all 3 flows.
- **Local vs. CI execution**:
  - Locally on any OS: `npm run validate:maestro`, `npm run build:android:bundle`, `npm run build:ios:bundle`, and `npm run verify:full` validate flows, unit tests, and both JS bundles without publishing.
  - Locally on Android (when JDK 17+, Android SDK/emulator, and Maestro CLI are installed): `npm run test:maestro:android` (pass `--apk=<path>` to test a prebuilt APK or `--keep-native` to retain generated `android/`).
  - Locally on macOS for iPhone: `npm run test:maestro:ios`. On Windows/Linux, `test:maestro:ios` prints a deferral message pointing to GitHub Actions job `maestro-ios-ci` (`macos-latest`).
  - In GitHub Actions CI (no `EXPO_TOKEN`, no EAS credits, no signing certs, no appId secrets): `maestro-android-ci` and `maestro-ios-ci` test the full native apps on every run.

## Post-Push Verification

After pushing to `origin/main`, run:

```bash
npm run verify:gh
```

This polls both GitHub Actions **check-runs** and external **commit statuses** for `HEAD` (via the Antigravity GitHub plugin's `gh` launcher, falling back to `gh` on `PATH`) until every check completes, exiting non-zero if any check or status fails or errors. Pass `--no-wait` for an immediate snapshot, or `--sha=<commit>` to inspect a specific commit.
