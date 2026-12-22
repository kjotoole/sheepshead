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

- `Dockerfile` — Multi-stage build (`node:22-alpine` with `CI=1` and `EXPO_NO_TELEMETRY=1` runs `expo export --platform web`; `nginx:1.27-alpine` serves `dist/` on `$PORT`).
- `.dockerignore` — Excludes `node_modules`, `.git`, `dist`, `.expo`, `.test-dist`, native folders, and docs from Cloud Build uploads.
- `deploy/nginx.conf.template` — IPv4-only `listen ${PORT}` nginx config template (`NGINX_ENVSUBST_FILTER=PORT` prevents `envsubst` from altering nginx variables like `$uri`).
- `deploy/security-headers.conf` — Shared CSP, HSTS, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy` headers included in each `location` block that sets `Cache-Control` (prevents nginx `add_header` inheritance loss).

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
