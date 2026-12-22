# Deploying to Google Cloud Run

The Sheepshead Fold runs in the browser as a static Expo Router single-page app (PWA) served by a lightweight `nginx:1.27-alpine` container on **Google Cloud Run**.

Why Cloud Run:

- **Fits GCP Always Free tier**: Scales down to `0` instances when idle, uses ~256 MiB RAM, and gives 2M requests/month free in eligible regions (such as `us-central1`).
- **Instant HTTPS URL for phones**: Works directly in iOS Safari and Android Chrome and supports **Add to Home Screen** as a standalone app.
- **Full SPA routing & security headers**: `deploy/nginx.conf.template` serves `/play`, `/settings`, `/training`, and `/multiplayer` with SPA fallback to `index.html`, gzip compression, immutable caching for hashed bundles/assets, `/health` (and `/healthz` internally), and the same security headers defined in `public/_headers`.
- **Room to grow**: When online multiplayer is added, the same container pattern can run a Node/WebSocket server or pair with a dedicated backend service.

## Current Live Deployment

- **Service URL**: <https://your-service.example.run.app>
- **Project / Region / Service**: `<YOUR_GCP_PROJECT_ID>` (`<YOUR_PROJECT_NUMBER>`) · `us-central1` · `the-sheepshead-fold`
- **Tier Config**: `--min-instances 0`, `--max-instances 3`, `--memory 256Mi`, `--cpu 1`, `--port 8080`, `--allow-unauthenticated`

## Files

- `Dockerfile` — Multi-stage build (`node:22-alpine` with `CI=1` and `EXPO_NO_TELEMETRY=1` runs `expo export --platform web`; `nginx:1.27-alpine` + `nodejs` serves `dist/` on `$PORT` and reverse-proxies `/api/*` to the loopback-only Auth API on `127.0.0.1:8787` running as `nobody`).
- `deploy/start.sh` — Starts the unprivileged loopback Auth API (`AUTH_HOST=127.0.0.1`, `AUTH_PORT=8787`, `ALLOW_DEGRADED_AUTH=1` until Secret Manager secrets are attached) and execs `nginx`.
- `deploy/cloudbuild.yaml` — Optional Cloud Build config for passing **public** `EXPO_PUBLIC_*` build args (never secrets!) into the web bundle while keeping secrets strictly in Secret Manager at runtime.
- `.dockerignore` — Excludes `node_modules`, `.git`, `dist`, `.expo`, `.test-dist`, `.auth-data`, native folders, and docs from Cloud Build uploads.
- `deploy/nginx.conf.template` — IPv4-only `listen ${PORT}` nginx config template (`NGINX_ENVSUBST_FILTER=PORT` prevents `envsubst` from altering nginx variables like `$uri`), `client_max_body_size 300k`, and `/api/` loopback proxy to `127.0.0.1:8787`.
- `deploy/security-headers.conf` — Shared CSP (`script-src 'self'`, Google HTTPS avatar `img-src`), HSTS, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy` headers included in each `location` block that sets `Cache-Control` (prevents nginx `add_header` inheritance loss).

## Secure Secret Configuration (Secret Manager + Least-Privilege SA)

For production Google OAuth & Play Games linking on Cloud Run:

- **Never** pass `GOOGLE_CLIENT_SECRET` or `SESSION_SECRET` via `--set-env-vars`, `Dockerfile` `ARG`/`ENV`, or `.env` files committed to git.
- Store secrets in **Google Cloud Secret Manager** (`session-secret-name`, `google-client-secret-name`).
- Run Cloud Run as a **dedicated least-privilege service account** (`runtime-sa@your-gcp-project-id.iam.gserviceaccount.com`), NOT the default Compute Engine SA, granting `roles/secretmanager.secretAccessor` *only* on those specific secrets.
- Mount secrets via `--set-secrets="SESSION_SECRET=session-secret-name:latest,GOOGLE_CLIENT_SECRET=google-client-secret-name:latest"`.
- Serving `/api/*` through `nginx` on the **same origin** eliminates cross-site `*.run.app` cookie issues (since `run.app` is on the Public Suffix List) and keeps `HttpOnly; Secure; SameSite=Lax` cookies and `connect-src 'self'` strict.
- **Persistence note**: `server/authServer.mjs` currently writes JSON to `DATA_DIR` (ephemeral on Cloud Run container restart/scale-to-zero). For durable multi-revision cloud persistence across scale-to-zero, mount a Cloud Storage FUSE volume or swap the store adapter in `server/authServer.mjs` to Firestore / Cloud SQL.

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

From the repository root:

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

- **Redeploy after code changes**: Run the same `gcloud run deploy` command above (passing `--project=your-gcp-project-id` explicitly; on Windows if `gcloud` isn't on `PATH`, invoke `& "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd"`).
- **Post-deploy verification**: Confirm these return `200`:
  - `GET /health` → `ok` (do not rely on `/healthz` externally; Google Front End reserves it)
  - `GET /` → HTML with title `The Sheepshead Fold`, `Cache-Control: no-cache`, and CSP/HSTS/`X-Frame-Options: DENY`/`X-Content-Type-Options: nosniff` headers
  - `GET /play` → `200` HTML (SPA fallback check)
  - `GET /manifest.json` → `200` JSON containing `"The Sheepshead Fold"`
- **Troubleshooting notes**:
  - `UREQ_PROJECT_BILLING_NOT_FOUND`: Confirm billing is linked specifically on the target project ID.
  - `listen [::]:${PORT}` startup failure on IPv4-only runtimes: keep `listen ${PORT};` IPv4-only in `deploy/nginx.conf.template`.
  - Expo telemetry `EPERM` on `~/.expo/state.json` during builds: keep `CI=1` and `EXPO_NO_TELEMETRY=1` in `Dockerfile`.
- **Delete the service**:
  ```bash
  gcloud run services delete the-sheepshead-fold --project=your-gcp-project-id --region us-central1
  ```
