# Deploying to Google Cloud Run

The Sheepshead Fold runs in the browser as a static Expo Router single-page app (PWA) served by a lightweight `nginx:1.30-alpine` container on **Google Cloud Run**.

Why Cloud Run:

- **Fits GCP Always Free tier**: Scales down to `0` instances when idle, uses `512Mi` RAM (supporting `firebase-admin` + Auth.js Express server alongside `nginx`), and gives 2M requests/month free in eligible regions (such as `us-central1`).
- **Instant HTTPS URL for phones**: Works directly in iOS Safari and Android Chrome and supports **Add to Home Screen** as a standalone app.
- **Full SPA routing & security headers**: `deploy/nginx.conf.template` serves `/play`, `/settings`, `/training`, and `/multiplayer` with SPA fallback to `index.html`, gzip compression, immutable caching for hashed bundles/assets, `/health` (and `/healthz` internally), and the same security headers defined in `public/_headers`.
- **Authoritative Online Multiplayer**: The same container serves the Expo Web SPA via `nginx` and proxies `/api/*` to the loopback Node.js 22+ Express + Auth.js (`@auth/express` + `@auth/firebase-adapter`) Auth & Multiplayer Room API (`server/authServer.mjs` + `server/roomService.mjs`) backed by Firestore Native Mode.

## Current Live Deployment

- **Service URL**: <https://your-service.example.run.app>
- **Project / Region / Service**: `<YOUR_GCP_PROJECT_ID>` (`<YOUR_PROJECT_NUMBER>`) · `us-central1` · `the-sheepshead-fold`
- **Tier Config**: `--min-instances 0`, `--max-instances 3`, `--memory 512Mi`, `--cpu 1`, `--port 8080`, `--allow-unauthenticated`

## Files

- `Dockerfile` — 4-stage BuildKit build (`# syntax=docker/dockerfile:1`): `deps` (Node 26 LTS upgraded to exact-pinned `npm@12.2.3` with `--ignore-scripts` + `npm cache clean --force`, copying `.npmrc`, then `npm ci --ignore-scripts --no-audit --no-fund`, isolated from `EXPO_PUBLIC_*` args), `server-builder` (`tsc -p tsconfig.server.json`), `web-builder` (`expo export --platform web` with public `EXPO_PUBLIC_*` args), and `runtime` (`nginx:1.30-alpine` + pinned `nodejs~=24` running as non-root `USER nginx` with `HEALTHCHECK` on `/api/health`, serving `dist/` on `$PORT` and reverse-proxying `/api/*` to the loopback-only Auth & Room API on `127.0.0.1:8787`).
- `deploy/service.yaml` — Standard declarative Knative `serving.knative.dev/v1` `Service` spec for Cloud Run (scaling `0–3`, `timeoutSeconds: 300`, least-privilege `runtime-sa` SA, `startupProbe` + `livenessProbe` on `/health`, Secret Manager `secretKeyRef` mounts, and documented file-scoped KICS suppressions for K8s-only fields unsupported by Cloud Run). Applied via `gcloud run services replace` after `--dry-run` validation.
- `deploy/start.sh` — Starts and supervises both the loopback Node API (`AUTH_HOST=127.0.0.1`, `AUTH_PORT=8787`, `ALLOW_DEGRADED_AUTH=0`, `TRUST_PROXY_HOPS=2`) and `nginx`, failing fast if `/api/health` readiness times out and forwarding `SIGTERM`/`SIGINT` cleanly to both processes.
- `deploy/cloudbuild.yaml` — Cloud Build config that runs Google **OSV-Scanner** (`ghcr.io/google/osv-scanner:v2.8.0`) and **Checkmarx KICS** (`checkmarx/kics:v2.2.3@sha256:3a4b37f6dc3e76b0169130e670f439f6d58e3a297734ff9ce1ceac5430634120`, auto-loading `kics.config`) in parallel with `setup-buildx`, gating `build-and-push` on all three passing. Builds with Docker Buildx (`docker-container` driver) and Artifact Registry layer caching (`--cache-from` / `--cache-to` `type=registry` with `mode=max` at `_CACHE_REPO:_CACHE_TAG`, defaulting to `cloud-run-source-deploy/the-sheepshead-fold:buildcache`). Passes **public** `EXPO_PUBLIC_*` build args (never secrets!) into the web bundle while keeping secrets strictly in Secret Manager at runtime. Note: top-level `images:` is intentionally omitted because `docker buildx build --push` pushes directly to Artifact Registry without loading into the local daemon, and `$PROJECT_ID` is referenced in `steps[].args` because Cloud Build does not expand built-in substitutions inside `substitutions:` defaults.
- `.dockerignore` & `.gcloudignore` — Exclude `node_modules`, `dist`, `.expo`, `.test-dist`, `.server-dist`, `.auth-data`, tests (`server/__tests__`, `src/engine/__tests__`), `scripts`, native folders, tooling configs, `.github`, and docs from Cloud Build uploads and Docker build contexts. `osv-scanner.toml` and `kics.config` are kept unignored in `.gcloudignore` (required by the Cloud Build `osv-scan` and `kics-scan` steps) and ignored in `.dockerignore`.
- `deploy/nginx.conf.template` — IPv4-only `listen ${PORT}` nginx config template (`NGINX_ENVSUBST_FILTER=PORT` prevents `envsubst` from altering nginx variables like `$uri`), structured JSON `access_log` using `$uri` (omitting query strings & referrers so OAuth codes never leak), `client_body_buffer_size 300k` / `client_max_body_size 300k`, and `/api/` loopback proxy to `127.0.0.1:8787`.
- `deploy/security-headers.conf` — Shared CSP (`script-src 'self'`, Google HTTPS avatar `img-src`), HSTS, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, and `Permissions-Policy` headers included in each `location` block that sets `Cache-Control` (prevents nginx `add_header` inheritance loss).

## Secure Secret Configuration (Secret Manager + Least-Privilege SA)

For production Google OAuth & Play Games linking on Cloud Run:

- **Never** pass `GOOGLE_CLIENT_SECRET` or `SESSION_SECRET` via `--set-env-vars`, `Dockerfile` `ARG`/`ENV`, or `.env` files committed to git.
- Store secrets in **Google Cloud Secret Manager** (`session-secret-name`, `google-client-secret-name`).
- Run Cloud Run as a **dedicated least-privilege service account** (`runtime-sa@your-gcp-project-id.iam.gserviceaccount.com`), NOT the default Compute Engine SA, granting `roles/secretmanager.secretAccessor` *only* on those specific secrets.
- Mount secrets via `--set-secrets="SESSION_SECRET=session-secret-name:latest,GOOGLE_CLIENT_SECRET=google-client-secret-name:latest"`.
- Serving `/api/*` through `nginx` on the **same origin** eliminates cross-site `*.run.app` cookie issues (since `run.app` is on the Public Suffix List) and keeps `HttpOnly; Secure; SameSite=Lax` cookies and `connect-src 'self'` strict.
- **Durable persistence (Firestore Native Mode + Auth.js Adapter)**: `server/authAdapter.mjs` initializes `firebase-admin` Firestore via Application Default Credentials (ADC) and wraps the official `@auth/firebase-adapter` `FirestoreAdapter(firestoreDb)` alongside `server/firestoreStore.mjs` for app data. On the initial deploy of Auth.js v2, `server/index.mjs` runs `ensureAuthJsFreshStart(firestoreDb)` (`server/firestoreReset.mjs`) **before** listening: if `systemMeta/authjs_schema_version` does not hold `'authjs-v2-fresh-start'`, it recursively deletes all non-`systemMeta` collections once and writes the marker doc so subsequent boots leave new users untouched. Collections are server-only via IAM `roles/datastore.user` on `runtime-sa@your-gcp-project-id.iam.gserviceaccount.com`:
  - **Auth.js collections** (managed by `@auth/firebase-adapter`): `users`, `accounts`, `sessions`, `verification_tokens`.
  - **Schema marker**: `systemMeta/authjs_schema_version` (one-time reset gate; operators can also run `node scripts/clear-firestore.mjs --confirm [--force]`).
  - **App collections**: `profiles/{profileId}` (`profileJson`, `displayName`, `syncVersion`, `updatedAt`, `hasActiveMatch`, `settingsJson`, `activeMatchJson`), `playIdIndex/{sha256(playerId)}`, `rooms/{roomCode}`, and `playerBehaviors/{profileId}` (deleted on `DELETE /api/profile`).

### Current Secret Manager & Runtime Identity Setup

- **Runtime service account**: `runtime-sa@your-gcp-project-id.iam.gserviceaccount.com` (least-privilege; holds `roles/secretmanager.secretAccessor` only on the mounted secrets and `roles/datastore.user` for Firestore).
- **Secrets** (region `us-central1`, `user-managed` replication):
  - `session-secret-name` — mounted as `SESSION_SECRET` (`:latest`, also read as `AUTH_SECRET` fallback).
  - `google-client-secret-name` — mounted as `GOOGLE_CLIENT_SECRET` (`:latest`).
  - **Optional Apple Sign In secrets** (not required until Apple is enabled in Apple Developer Portal; add to Secret Manager and `deploy/service.yaml` when ready): `APPLE_ID` (Services ID), `APPLE_SECRET` (pre-signed ES256 client secret JWT) **or** `APPLE_TEAM_ID` + `APPLE_KEY_ID` + `APPLE_PRIVATE_KEY` (auto-signed on boot).
- **Non-secret Cloud Run env vars**: `ALLOWED_ORIGINS`, `ALLOWED_REDIRECT_URIS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLOUD_PROJECT`, `FIRESTORE_PROJECT_ID`, `ALLOW_DEGRADED_AUTH=0`.
- **OAuth Redirect / Callback URLs**:
  - Google Cloud Console: `https://<YOUR_SERVICE_URL>/api/auth/callback/google`
  - Apple Developer Portal (`form_post` Return URL): `https://<YOUR_SERVICE_URL>/api/auth/callback/apple`
- **Cloud Build image**: built via `deploy/cloudbuild.yaml` with **only public** `EXPO_PUBLIC_GOOGLE_CLIENT_ID` and `EXPO_PUBLIC_AUTH_API_URL` baked into `dist/`.

### Repeatable Runbook: Adding or Rotating OAuth Secrets

Never commit secrets or paste them into chat/build args. To update or rotate:

1. **Add a new version of `google-client-secret-name` from stdin** (PowerShell, no echo/history):
   ```powershell
   $s = Read-Host "Paste GOOGLE_CLIENT_SECRET" -AsSecureString
   $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
   try {
     $env:TMP_OAUTH_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)
     node -e "process.stdout.write(process.env.TMP_OAUTH_SECRET)" | & "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" secrets versions add google-client-secret-name --project=your-gcp-project-id --data-file=- --quiet
   } finally {
     Remove-Item Env:TMP_OAUTH_SECRET -ErrorAction SilentlyContinue
     [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)
     Remove-Variable s, b -ErrorAction SilentlyContinue
   }
   ```
   *(To rotate `session-secret-name`, pipe a new CSPRNG value directly: `node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" | gcloud secrets versions add session-secret-name --project=your-gcp-project-id --data-file=- --quiet`.)*
2. **If `GOOGLE_CLIENT_ID` (or optional Play Games App ID) changed**, rebuild the web image with public substitutions only:
   ```powershell
   & "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" builds submit . --project=your-gcp-project-id --region=us-central1 --config=deploy/cloudbuild.yaml --substitutions="_EXPO_PUBLIC_GOOGLE_CLIENT_ID=YOUR_CLIENT_ID,_EXPO_PUBLIC_AUTH_API_URL=https://your-service.example.run.app,_IMAGE=us-central1-docker.pkg.dev/your-gcp-project-id/cloud-run-source-deploy/the-sheepshead-fold:oauth-YYYYMMDD" --quiet
   ```
3. **Roll out a new Cloud Run revision** (use `--env-vars-file` on Windows to avoid `cmd.exe` escaping commas/`|`):
   ```powershell
   & "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" run services update the-sheepshead-fold --project=your-gcp-project-id --region=us-central1 --image=us-central1-docker.pkg.dev/your-gcp-project-id/cloud-run-source-deploy/the-sheepshead-fold:oauth-YYYYMMDD --service-account=runtime-sa@your-gcp-project-id.iam.gserviceaccount.com --set-secrets=SESSION_SECRET=session-secret-name:latest,GOOGLE_CLIENT_SECRET=google-client-secret-name:latest --env-vars-file=path\to\non-secret-env.yaml --quiet
   ```
4. **Verify live deployment** (no secrets printed):
   - `GET /api/auth/config` → `200` `{"ok":true,"oauthConfigured":true}`
   - `GET /api/health` → `200` `{"ok":true,"service":"sheepshead-auth-api"}`
   - `GET /api/auth/session` → `200` `{"authenticated":false}`
   - `GET /`, `/profile`, `/auth/callback`, `/play` → `200`
   - If using a temporary `.env.gcloud.local` file, delete it immediately after step 1.
   - Check in Cloud Run Console (`gcloud run services describe`) that `SESSION_SECRET` and `GOOGLE_CLIENT_SECRET` appear only as `secretKeyRef`, never plaintext `value`.

*(Console links: [Secret Manager](https://console.cloud.google.com/security/secret-manager?project=your-gcp-project-id) · [OAuth Credentials](https://console.cloud.google.com/apis/credentials?project=your-gcp-project-id))*

## First-Time Setup

1. Install the Google Cloud CLI (`gcloud`) and restart your shell:
   - Windows: <https://cloud.google.com/sdk/docs/install>
2. Sign in and select your GCP project:
   ```bash
   gcloud auth login
   gcloud config set project YOUR_PROJECT_ID
   ```
3. Ensure billing is linked (required by Cloud Run even when staying inside the Always Free tier; link at `https://console.cloud.google.com/billing/linkedaccount?project=YOUR_PROJECT_ID`) and enable required APIs:
   ```bash
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
   ```
4. **New-project Cloud Build IAM note**: If the first `gcloud run deploy --source .` fails with `PERMISSION_DENIED` referencing `<PROJECT_NUMBER>-compute@developer.gserviceaccount.com`, grant `roles/cloudbuild.builds.builder` to that service account (after confirming IAM policy authorization):
   ```bash
   gcloud projects add-iam-policy-binding YOUR_PROJECT_ID \
     --member="serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
     --role="roles/cloudbuild.builds.builder"
   ```

## Deploy to Cloud Run

### Build Caching & Measured Timings

Cloud Build runs on ephemeral default workers (staying inside the Always Free tier), so `deploy/cloudbuild.yaml` persists BuildKit intermediate layers (`mode=max`) in Artifact Registry under the `:buildcache` tag. Measured on Cloud Run (`us-central1`):

| Build | Mode | Cloud Build Duration | Notes |
| --- | --- | --- | --- |
| `build-1` | Legacy uncached `docker build` | **117.9 s** | `BUILD` 110.7 s + `PUSH` 5.7 s (`4.39 MB` context) |
| `build-2` | Buildx cold cache-priming | **115.1 s** | Includes 5.1 s BuildKit bootstrap + 25.2 s `mode=max` cache export (`3.87 MB` context) |
| `build-3` | Buildx warm cache hit | **15.4 s** | **87% faster**; cache manifest imported in 0.6 s, all stages (`deps`, `server-builder`, `web-builder`, `runtime`) `CACHED` |

Because the 4 stages are isolated:

- Changing `server/*.mjs` or `deploy/*` skips `npm ci`, `build:server`, and the Metro web export.
- Changing UI code under `src/` skips `npm ci`, `build:server`, and `apk add nodejs`.
- Only `package.json` / `package-lock.json` changes invalidate the `deps` (`npm ci`) layer.

### Standard Redeploy (Recommended — Preserves OAuth & Firestore)

> [!IMPORTANT]
> Do **not** use bare `gcloud run deploy --source .` for routine redeploys once OAuth is configured: it skips `deploy/cloudbuild.yaml`, which omits the public `EXPO_PUBLIC_GOOGLE_CLIENT_ID` and `EXPO_PUBLIC_AUTH_API_URL` build args baked into `dist/` and breaks web Google sign-in.

The simplest pre-approvable way to manually build, validate before switching traffic, promote, and verify live (**only after all GitHub checks pass for `HEAD`**) is:

```bash
npm run deploy:cloudrun
```

It enforces a clean working tree and verifies via `scripts/verify-gh.mjs` that every GitHub check-run and commit status on `HEAD` has passed (pass `--wait-gh` to wait for in-progress checks, or `--skip-gh-checks` strictly for emergencies). It loads deployment identifiers from a gitignored `.env.deploy.local` file (or shell environment variables matching the GitHub Actions secrets in [docs/ci-cd.md](ci-cd.md)), accepts optional `--dry-run`, `--tag=<tag>`, and `--skip-verify` flags, renders `deploy/service.yaml` keeping **100% of live traffic pinned to the active revision** while tagging the new candidate revision at **0% traffic** (`tag: candidate`), validates the candidate URL deeply (`GET /api/ready`, `/api/v1/ready`, expected `serverBuild` SHA, `storageBackend=firestore`, built JS bundle, dotfile deny, CORS, Fetch Metadata, auth & room guards) **before shifting traffic**, promotes the validated revision to 100% traffic only on pass, removes the temporary tag, and finishes with post-promotion `verify:live:all` (with automatic rollback on post-promotion failure).

> [!NOTE]
> Routine pushes to `main` are already deployed automatically by `.github/workflows/ci-cd.yml` after all parallel GitHub checks pass using the exact same 0%-traffic candidate → validate → promote flow. Do not run `npm run deploy:cloudrun` prior to pushing and passing all GitHub checks.

Or run the steps manually:

1. **Build the image via Cloud Build** with only **public** `EXPO_PUBLIC_*` substitutions (never secrets; on Windows if `gcloud` isn't on `PATH`, invoke `& "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd"`):
   ```powershell
   & "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" builds submit . `
     --project=your-gcp-project-id `
     --region=us-central1 `
     --config=deploy/cloudbuild.yaml `
     --substitutions="_EXPO_PUBLIC_GOOGLE_CLIENT_ID=YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com,_EXPO_PUBLIC_AUTH_API_URL=https://your-service.example.run.app,_IMAGE=us-central1-docker.pkg.dev/your-gcp-project-id/cloud-run-source-deploy/the-sheepshead-fold:TAG_NAME" `
     --quiet
   ```
2. **Roll out the new image declaratively from `deploy/service.yaml`** (renders a temp copy with the new image tag, runs `gcloud run services replace --dry-run`, then applies `gcloud run services replace` — handled automatically by `npm run deploy:cloudrun`, preserving Secret Manager mounts, env vars, probes, Firestore config, and runtime service account).
3. **Verify live endpoints** (see **Updating, Verifying, or Deleting** below).

### Initial / Static-Only Deploy (Without OAuth Build Args)

Only for initial service creation or a static-only preview without web OAuth:

```bash
gcloud run deploy the-sheepshead-fold \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 3 \
  --memory 256Mi \
  --cpu 1 \
  --port 8080
```

PowerShell single-line equivalent:

```powershell
gcloud run deploy the-sheepshead-fold --source . --region us-central1 --allow-unauthenticated --min-instances 0 --max-instances 3 --memory 256Mi --cpu 1 --port 8080
```

Cloud Build builds the `Dockerfile` in the cloud (no local Docker required) and prints an HTTPS service URL such as:

```text
https://the-sheepshead-fold-XXXXXXXXXX-uc.a.run.app
```

## Testing on Your Phone

1. Open the printed HTTPS URL in Safari (iOS) or Chrome (Android).
2. Optional PWA install:
   - **iOS Safari**: Share → **Add to Home Screen**.
   - **Android Chrome**: Menu (`⋮`) → **Add to Home screen** / **Install app**.
3. Health check: `https://<your-service-url>/health` should return `ok` (Cloud Run's Google Front End reserves `/healthz` externally).

## Updating, Verifying, or Deleting

- **Custom Domain (Optional, e.g. via Cloudflare)**:
  - **Why Cloud Run Domain Mapping**: Costs **$0/month** (keeps the GCP Always Free tier, unlike Cloud Load Balancer).
  - **Keep real hostnames out of public repos**: Configure `CUSTOM_DOMAIN_URL=https://<YOUR_CUSTOM_DOMAIN>` only via GitHub Actions Secrets, Cloud Run runtime env vars, and your gitignored `.env.deploy.local` (never hardcode real domains in tracked files).
  - **Canonical origin & `*.run.app` redirect**: When `CUSTOM_DOMAIN_URL` is set, deployments restrict `ALLOWED_ORIGINS` / `ALLOWED_REDIRECT_URIS` (via `buildCloudRunOriginConfig` in `scripts/security-lib.mjs`) exclusively to the custom domain (dropping `*.run.app`), `src/utils/authConfigCore.ts` keeps non-localhost HTTPS web origins strictly same-origin, and `deploy/start.sh` dynamically generates `z-canonical-redirect.conf` in nginx to 301-redirect both `www.<CANONICAL_HOST>` and non-candidate `*.run.app` traffic to `https://<CANONICAL_HOST>$request_uri` (preserving HSTS, path, and query string) while keeping `/health` (`/healthz`) and `candidate---*.run.app` allowed for Cloud Run probes and 0%-traffic CI/CD candidate validation.
  - **Setup steps**:
    1. Verify ownership of `<YOUR_CUSTOM_DOMAIN>` in [Google Search Console](https://search.google.com/search-console) (Domain property) using the `TXT` record in Cloudflare DNS (or run `gcloud domains verify <YOUR_CUSTOM_DOMAIN>`).
    2. Create the Cloud Run Domain Mappings (`<YOUR_CUSTOM_DOMAIN>` and `www.<YOUR_CUSTOM_DOMAIN>`) without needing the `gcloud beta` component:
       ```bash
       npm run gcp:domain -- --apply --domain=<YOUR_CUSTOM_DOMAIN>
       ```
    3. Add the exact `A`, `AAAA`, and `CNAME` (`www` → `ghs.googlehosted.com`) records printed by `npm run gcp:domain -- --status --domain=<YOUR_CUSTOM_DOMAIN>` in Cloudflare DNS with **DNS only (grey cloud)** so Google can provision and auto-renew the managed TLS certificate. *(If you later enable Cloudflare Proxied / orange cloud, set SSL/TLS mode to **Full (strict)** and temporarily pause proxy if Google-managed cert renewal ever stalls.)*
    4. In **Google Cloud Console → APIs & Services → Credentials**, add `https://<YOUR_CUSTOM_DOMAIN>` under **Authorized JavaScript origins** and `https://<YOUR_CUSTOM_DOMAIN>/api/auth/callback/google` under **Authorized redirect URIs**, and remove any `*.run.app` origin/redirect URI once the custom domain is live so logins are restricted strictly to `<YOUR_CUSTOM_DOMAIN>`.
    5. Confirm certificate provisioning with `npm run gcp:domain -- --status --domain=<YOUR_CUSTOM_DOMAIN>`, then verify live:
       ```bash
       node scripts/verify-live.mjs https://<YOUR_CUSTOM_DOMAIN> --smoke
       ```
- **Redeploy after code changes**: Use the **Standard Redeploy** workflow above (`deploy/cloudbuild.yaml` + `gcloud run services update --image=...`) so public `EXPO_PUBLIC_*` build args, Secret Manager mounts, Firestore env vars, and the least-privilege runtime service account are all preserved.
- **Post-deploy verification**: Confirm these return `200`:
  - `GET /health` → `ok` (do not rely on `/healthz` externally; Google Front End reserves it)
  - `GET /` → HTML with title `The Sheepshead Fold`, `Cache-Control: no-cache`, and CSP/HSTS/`X-Frame-Options: DENY`/`X-Content-Type-Options: nosniff` headers
  - `GET /play`, `/profile`, `/auth/callback`, `/multiplayer`, `/join`, `/room` → `200` HTML (SPA fallback check)
  - `GET /auth/callback?code=smoke_code&state=native.0123456789abcdef` (no redirect follow) → `302` with `Location: sheepshead://auth/callback?code=smoke_code&state=native.0123456789abcdef` and `Cache-Control: no-store`
  - `GET /manifest.json` → `200` JSON containing `"The Sheepshead Fold"`
  - `GET /.well-known/assetlinks.json` → `200` `application/json` containing `"dev.otoole.sheepshead"` and the Play signing SHA-256 fingerprint
  - `GET /api/health` → `200` `{"ok":true,"service":"sheepshead-auth-api","authEngine":"authjs"}`
  - `GET /api/ready` & `GET /api/v1/ready` → `200` `{"ok":true,"status":"ready","authEngine":"authjs","storageBackend":"firestore","checks":{"engine":"ok","storage":"ok","authConfig":"ok"}}` (performs a lightweight Firestore sentinel read, cached 5s; returns `503` if storage or production auth config is unavailable)
  - `GET /api/auth/config` → `200` `{"ok":true,"authEngine":"authjs","oauthConfigured":true,"storageBackend":"firestore"}`
  - `GET /api/auth/session` → `200` `null` (standard Auth.js unauthenticated response)
  - `GET /api/auth/me` → `200` `{"authenticated":false}`
  - `POST /api/rooms` (no auth) → `401` (and `403` without `X-Requested-With: SheepsheadFold`), `GET /api/rooms/mine` (no auth) → `401`, `GET /api/rooms/K7P4M9TX2R/preview` (no/bad token) → identical `404`
- **Troubleshooting notes**:
  - `UREQ_PROJECT_BILLING_NOT_FOUND`: Confirm billing is linked specifically on the target project ID.
  - `listen [::]:${PORT}` startup failure on IPv4-only runtimes: keep `listen ${PORT};` IPv4-only in `deploy/nginx.conf.template`.
  - Expo telemetry `EPERM` on `~/.expo/state.json` during builds: keep `CI=1` and `EXPO_NO_TELEMETRY=1` in `Dockerfile`.
- **Delete the service**:
  ```bash
  gcloud run services delete the-sheepshead-fold --project=your-gcp-project-id --region us-central1
  ```

## Publishing to Google Play Store (Android AAB via EAS)

For the full automated GitHub Actions → Cloud Run → EAS Workflows → Maestro E2E → AAB validation → Play Internal Track pipeline and API versioning strategy, see [docs/ci-cd.md](ci-cd.md).

The backend (`server/`, Firestore persistence, OAuth secret exchange, and Secret Manager secrets) remains hosted on Cloud Run. The Android `.aab` produced by **EAS Build** bundles only the client-side React Native / Expo app and connects to the hosted Cloud Run API using public `EXPO_PUBLIC_*` values configured in `eas.json` (never secrets).

- **Android package ID**: `dev.otoole.sheepshead` (configured in `app.json`)
- **Digital Asset Links**: Served live at `/.well-known/assetlinks.json` (`public/.well-known/assetlinks.json`, allowed before the dotfile deny rule in `deploy/nginx.conf.template`)

### Release Steps

1. Sign in to Expo from your local terminal:
   ```bash
   npx eas-cli@latest login
   ```
2. Configure the Android upload keystore in EAS from your local signing archive (kept strictly outside the repository, e.g., `%USERPROFILE%\.sheepshead-signing\certificates.zip`):
   ```bash
   npx eas-cli@latest credentials --platform android
   ```
3. Build the signed production Android App Bundle (`.aab`). Because this repository uses SHA-256 Git commit hashes (64 chars), pass `EAS_NO_VCS=1` so `eas-cli` does not fail the 40-char commit hash validation check:
   ```powershell
   $env:EAS_NO_VCS='1'; npx eas-cli@latest build --platform android --profile production
   ```
4. Upload the first `.aab` manually in **Google Play Console** (required by Google Play for new apps). For subsequent releases, submit automatically to the internal track:
   ```bash
   npx eas-cli@latest submit --platform android --profile production
   ```
