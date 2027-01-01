# Security, SAST, DAST, Supply-Chain & IaC Scanning

The Sheepshead Fold uses a **100% free, zero-API-key** defense-in-depth toolchain (all publishing unified SARIF alerts to the **GitHub Security → Code scanning** tab) to detect known vulnerabilities (CVEs/GHSAs), malicious packages (OpenSSF `MAL-*`), source-code flaws (SAST), live runtime vulnerabilities (DAST), lockfile tampering, risky install scripts, EOL/deprecated packages, license issues, EOL container base images, and Infrastructure-as-Code / CI workflow misconfigurations.

## Security Stack

| Layer | Tool | What It Catches | Where It Runs |
| --- | --- | --- | --- |
| SAST (Source & Workflows) | **GitHub CodeQL** (`github/codeql-action@v4`, SHA-pinned, `.github/codeql/codeql-config.yml` `security-extended`) | JS/TS taint flows (XSS, injection, prototype pollution, SSRF, open redirects, weak crypto) and GitHub Actions workflow vulnerabilities (`javascript-typescript` + `actions` matrix) | GitHub Actions (`.github/workflows/security.yml` -> `codeql-sast` -> GitHub Code Scanning + `check-sarif.mjs` gate + SARIF artifact) |
| DAST (Runtime & API) | **OWASP ZAP** (`ghcr.io/zaproxy/zaproxy:2.17.1`, `security/zap-plan.yaml`, `security/openapi.yaml`) | Missing/weak security headers, CSP issues, hidden file exposure, cookie flags, CSRF/auth bypass probes, XSS/SQLi/injection active scanning across all SPA routes & `/api/v1/*` OpenAPI endpoints | GitHub Actions (`.github/workflows/security.yml` -> `dast-zap-scan` against exact production Docker container -> GitHub Code Scanning + `dast-zap-reports` artifact), local `npm run security:dast` |
| Vulnerability & Malware DB | **Google OSV-Scanner** (`ghcr.io/google/osv-scanner:v2.8.0`) + `api.osv.dev/v1/querybatch` | GHSA, NVD/CVE, npm advisories, and **OpenSSF Malicious Packages (`MAL-*`)** (malware, typosquats, credential stealers) | Cloud Build (`deploy/cloudbuild.yaml`), GitHub Actions (`.github/workflows/security.yml`), local `npm run security:check` |
| IaC & CI Workflow Scanning | **Checkmarx KICS** (`checkmarx/kics:v2.2.3@sha256:3a4b37f6...`, configured via root `kics.config`) | `Dockerfile`, declarative Cloud Run Knative YAML (`deploy/service.yaml`), and GitHub Actions workflow misconfigurations (injection, unpinned SHAs, secrets, container hardening) | Cloud Build (`deploy/cloudbuild.yaml`), GitHub Actions (`.github/workflows/security.yml` -> `kics-iac-scan` -> GitHub Code Scanning + `kics-iac-reports` artifact), local `npm run security:iac` |
| Lockfile Integrity & Registry Hygiene | **`lockfile-lint`** (v5.1.1, Apache-2.0, configured via root `.lockfile-lintrc.json`) | Non-npmjs registries, insecure `http://` URLs, invalid package names, strict SHA-512 integrity hashes (`validateIntegrityStrict: true`) | Local `npm run security:lockfile` / `security:check`, GitHub Actions |
| Registry Advisories & Signatures | **`npm audit`** + **`npm audit signatures`** | Cross-checks npm advisories and verifies ECDSA registry signatures + Sigstore build-provenance attestations | Local `npm run security:check`, GitHub Actions |
| Static Unused Code & Deps | **`knip`** (`knip.json`, `npm run check:unused`) + TypeScript `noUnusedLocals` / `noUnusedParameters` | Unused files, unused/unlisted dependencies, dead exports/types, unused locals/parameters | Local `npm run check:unused` / `verify`, GitHub Actions (`quality-and-tests`) |
| Supply-Chain & IaC Policy | **`scripts/security-check.mjs`** + `scripts/security-lib.mjs` + `security-policy.json` | Lifecycle scripts (`preinstall`/`install`/`postinstall`), `hasInstallScript`, deprecated/EOL packages, unsafe specifiers (`*`, `latest`, `git+`, `file:`, `http://`, `.tgz`), missing or strong-copyleft-only licenses, `Dockerfile` hygiene (`npm ci --ignore-scripts`, exact-pinned global `npm@X.Y.Z --ignore-scripts --no-audit --no-fund`, and EOL base images), CI↔`Dockerfile` npm toolchain parity across `.github/workflows/*.yml` and `.github/actions/**/action.yml`, `kics.config` integrity, CodeQL/ZAP/OpenAPI config presence, `deploy/service.yaml` `secretKeyRef` / non-`:latest` hygiene, and 40-char commit-SHA pinning on third-party GitHub Actions | Local `npm run security:check` (`--offline`), GitHub Actions |
| Build & Container Hardening | **`Dockerfile`** + **`.npmrc`** | Node 26 LTS + exact-pinned `npm@12.2.3` (`--ignore-scripts --no-audit --no-fund` + `npm cache clean --force`), `.npmrc` explicit-trust defaults (`strict-allow-scripts=true`, `allow-git=none`, `allow-remote=none`), `npm ci --ignore-scripts --no-audit --no-fund`, `nginx:1.30-alpine` (Alpine 3.24), pinned `apk add --no-cache nodejs~=24` (isolated from `sed` so KICS verifies the pin), non-root `USER nginx`, and `HEALTHCHECK` against `/api/health` | Cloud Build / Docker |

## Standard Configuration Files

- **`.github/codeql/codeql-config.yml`** — CodeQL `security-extended` query suite with generated/test directory ignores.
- **`security/openapi.yaml`** — OpenAPI 3.0.3 specification covering every `/api/v1/*` and key legacy `/api/*` route in `server/authServer.mjs`.
- **`security/zap-plan.yaml`** & **`security/zap-plan-passive.yaml`** — OWASP ZAP Automation Framework plans (full active + OpenAPI scan for ephemeral CI containers; passive-only plan for live/production probes). Emit `traditional-json-plus`, `traditional-html-plus`, and `sarif-json` reports to `reports/dast/`.
- **`kics.config`** (repo root) — Official KICS Configuration-as-Code YAML auto-discovered by `kics scan -p /workspace`. Enforces `fail-on: [critical, high, medium, low]`, keeps secrets scanning enabled (`disable-secrets: false`), exports both `json` and `sarif` (`kics-results`), and excludes non-IaC directories (`security/**`, `.github/codeql/**`, and `deploy/security-headers.conf`).
- **`.npmrc`** (repo root) — Enforces npm 12 explicit-trust supply-chain defaults (`strict-allow-scripts=true`, `allow-git=none`, `allow-remote=none`) locally, in CI, and in Docker builds (`COPY .npmrc`). `engine-strict` is intentionally omitted so `package.json`'s `engines` remains advisory on EAS Build cloud workers (which do not pin Node 26 / npm 12) and pre-upgrade bootstrap flows; CI enforces exact `npm@12.2.3` via `.github/actions/setup-toolchain`.
- **`.lockfile-lintrc.json`** (repo root) — Official `lockfile-lint` cosmiconfig file replacing inline CLI flags (`validateIntegrityStrict: true`, `allowedHosts: ["npm"]`, `validateHttps: true`, `validatePackageNames: true`).
- **`deploy/service.yaml`** — Standard Knative `serving.knative.dev/v1` `Service` YAML for Google Cloud Run (applied via `gcloud run services replace` after `--dry-run` validation).
- **`osv-scanner.toml`** — Official Google OSV-Scanner config.
- **`security-policy.json`** — Repo-specific supply-chain & DAST policy (`auditLevel`, `allowedDeprecated`, `disallowedLicenses`, `eolDockerBasePatterns`, and `dast: { failOnRisk: 2, allowedAlerts: [] }`).

## Browser & Auth Server Security Hardening

- **Pure Web Security Helper (`server/webSecurity.mjs`) & OAuth Validation Helper (`server/oauthValidation.mjs`)**: Extracted, unit-tested, and StrykerJS-mutated helpers powering `server/authServer.mjs` (`server/__tests__/webSecurity.test.mjs`, `server/__tests__/oauthValidation.test.mjs`). Sessions are cryptographically bound to `SESSION_SECRET` + `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`, verified on every request alongside the provisioned Google profile, and guarded against cross-profile access via `X-Sheepshead-Profile-Id`. All profile, history, and room endpoints—including `GET /api/rooms/:code/preview`—fail closed with `401` when unauthenticated or when server Google OAuth credentials are missing.
- **CSP & Edge Headers**: `base-uri 'none'` enforced consistently across `public/index.html`, `deploy/security-headers.conf`, and `scripts/serve-e2e.mjs`. `deploy/nginx.conf.template` adds `Strict-Transport-Security` on `/healthz?` and serves `/manifest.json` as `application/manifest+json`.
- **Hardened Server & Client Libraries**: Uses `cookie` v2 (`parseCookie` / `stringifySetCookie`) for cookie handling, `lru-cache` for bounded rate-limit/session/handoff caches, `expo-crypto` for native PKCE CSPRNG/SHA-256 and match IDs, and `expo-clipboard` for invite link copying.
- **`__Host-` Session Cookie Prefix**: When `secureCookie` is `true` (HTTPS / Cloud Run), sessions are issued as `__Host-sheepshead_session` (`Path=/; HttpOnly; SameSite=Lax; Secure`, no `Domain`). Auth checks dual-read `__Host-sheepshead_session` first and fall back to legacy `sheepshead_session` for zero forced logouts; logout and account deletion clear **both** cookies.
- **`Clear-Site-Data`**: `POST /api/auth/logout` and `DELETE /api/profile` emit `Clear-Site-Data: "cookies", "cache"` (intentionally omitting `"storage"` so offline Guest profiles, settings, and saved matches remain intact).
- **Fetch Metadata Isolation (`Sec-Fetch-Site`)**: API responses include `Cross-Origin-Opener-Policy: same-origin` and `Vary: Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site` (plus `Origin` when CORS applies), and `OPTIONS` `204` responses include baseline security headers. Requests with cross-site or untrusted `same-site` `Sec-Fetch-Site` are rejected with `403` before auth checks (allowing missing headers for native/CLI clients, `same-origin`, `none`, allowlisted `Origin`, and `GET` top-level `navigate` requests on public endpoints including `/api/auth/native-callback`).

## KICS Supply-Chain Pinning Note

We intentionally run the immutable digest-pinned **`checkmarx/kics:v2.2.3@sha256:3a4b37f6dc3e76b0169130e670f439f6d58e3a297734ff9ce1ceac5430634120`** container directly (released December 4, 2026, after remediation of the March–April 2026 Checkmarx supply-chain incident) with a read-only workspace mount and `permissions: contents: read`. We do **not** use `Checkmarx/kics-github-action` because it was targeted during the 2026 tag-poisoning attack and its `v2.2.3` `action.yml` passes `${{ inputs.config }}` instead of `config_path`. Now that the repository is public, `kics-iac-scan`, `codeql-sast`, and `dast-zap-scan` all upload SARIF reports to **GitHub Security → Code scanning** (in addition to Markdown step summaries and workflow artifacts).

## Running Locally

```bash
npm run security:check          # Full online + offline scan (requires internet)
npm run security:check:offline  # Fast offline check (lockfile-lint + supply-chain & IaC policy + Dockerfile)
npm run security:lockfile       # Standalone lockfile-lint check (reads .lockfile-lintrc.json)
npm run security:iac            # Checkmarx KICS IaC scan (uses local kics CLI or digest-pinned Docker; supports --optional/--json)
npm run security:dast           # OWASP ZAP DAST scan via Docker (supports --target=URL, --passive-only, --evaluate-only, --optional, --json)
npm run security:sarif -- <dir> # Summarize & gate SARIF 2.1.0 files (--tool="...", --fail-level=error|warning)
npm run test:security           # Unit tests for scripts/security-lib.mjs
```

On Windows PowerShell with restricted script execution, invoke `npm.cmd` instead of `npm`.

`scripts/security-check.mjs` also accepts `--json` for machine-readable output.

## Managing Temporary Exceptions

- **OSV-Scanner (`osv-scanner.toml`)**: Only suppress non-malware advisories with an unpatchable upstream fix using a time-boxed `[[IgnoredVulns]]` entry (`id`, unquoted `ignoreUntil = YYYY-MM-DD`, `reason`). **`MAL-*` (OpenSSF Malicious Packages) advisories are never ignorable** by `scripts/security-check.mjs` and always fail the check.
- **Supply-Chain Policy (`security-policy.json`)**:
  - `allowInstallScripts`: `["@firebase/util", "protobufjs"]` — audited benign `postinstall` hooks pulled transitively by `firebase-admin` / `@auth/firebase-adapter` (scripts still never execute because `.npmrc` sets `strict-allow-scripts=true` and installs/Docker use `--ignore-scripts`).
  - `allowedDeprecated`: requires `name`, `devOnly`, `expiresOn` (`YYYY-MM-DD`), and `reason`. Expired entries and production uses of `devOnly` exceptions fail the check automatically. Includes `eslint` (`devOnly`, expires `2027-06-30`) and `node-domexception` (`firebase-admin -> google-auth-library -> gaxios -> node-fetch -> fetch-blob`, 0 CVEs, MIT, expires `2027-06-30`).
  - `allowedLicenseExceptions`: `["limiter"]` — `limiter@1.1.5` (pulled by `firebase-admin -> jwks-rsa`) is MIT-licensed using the legacy `licenses: [{ type: "MIT" }]` array instead of SPDX `license`.
  - `disallowedLicenses`: rejects strong-copyleft-only licenses (`GPL`, `AGPL`, `SSPL`, `LGPL`) while allowing dual licenses that include a permissive `OR` option (e.g., `(BSD-3-Clause OR GPL-2.0)`).
  - `eolDockerBasePatterns`: flags known EOL `nginx` / `node` base tags in `Dockerfile`.

## Automated Gates

- **Google Cloud Build (`deploy/cloudbuild.yaml`)**: Runs `osv-scan` (`ghcr.io/google/osv-scanner:v2.8.0`) and `kics-scan` (`checkmarx/kics:v2.2.3@sha256:3a4b37f6dc3e76b0169130e670f439f6d58e3a297734ff9ce1ceac5430634120`) in parallel with `setup-buildx`, and gates `build-and-push` on all three completing successfully. Both `osv-scanner.toml` and `kics.config` are intentionally kept unignored in `.gcloudignore`.
- **GitHub Actions (`.github/workflows/security.yml`)**: Reusable `workflow_call` workflow invoked by `.github/workflows/ci-cd.yml` on pushes to `main` and pull requests, plus a weekly schedule (`cron: '0 13 * * 1'`) and manual dispatch with top-level `permissions: contents: read` (and job-level `security-events: write` only on SARIF-uploading jobs). All third-party GitHub Actions across `.github/workflows/*.yml` are pinned to full 40-character commit SHAs. Runs five parallel jobs: `dependency-security`, `osv-scanner`, `kics-iac-scan` (SARIF upload `category: kics-iac` + artifact), `codeql-sast` (`javascript-typescript` + `actions` matrix, SARIF upload + `check-sarif.mjs` gate + artifact), and `dast-zap-scan` (exact `Dockerfile` container + OWASP ZAP Active/OpenAPI scan + SARIF upload `category: owasp-zap-dast` + artifact).
- **Automated `AUTH_SECRET` Rotation (`.github/workflows/rotate-auth-secret.yml`)**: Runs quarterly (`0 9 1 */3 *`) and on-demand (`workflow_dispatch`, with optional `dry_run: true`) using keyless WIF (`roles/secretmanager.secretVersionManager` scoped exclusively to `GCP_SESSION_SECRET_NAME`, never reading secret plaintext). Pipes a 256-bit CSPRNG secret directly into `gcloud secrets versions add --data-file=-`, deploys a 0%-traffic Cloud Run `candidate` revision with dual-secret overlap (`SESSION_SECRET=latest` + `SESSION_SECRET_PREVIOUS=<prevVersion>`), validates via `scripts/verify-live.mjs --wait-ready`, promotes to 100% traffic with automatic rollback on failure, and disables superseded secret versions older than the previous overlap version.
- **DAST Policy (`security-policy.json` -> `dast`)**: Fails on any unapproved alert at or above `failOnRisk` (default `2` = Medium; `3` = High). High-risk alerts can **never** be suppressed via `allowedAlerts`; Medium exceptions require `pluginId`, optional `alertRef`, `maxRisk <= 2`, `expiresOn` (`YYYY-MM-DD`), and `reason`. Current time-boxed exception (`expiresOn: "2027-06-30"`): `10055`/`10055-6` (`CSP: style-src unsafe-inline`, required by React Native Web `StyleSheet` injection; `script-src` stays strictly `'self'`).
- **GitHub Code Scanning SARIF Normalization**: Because GitHub Code Scanning requires file-scheme relative URIs, `scripts/run-dast.mjs` rewrites ZAP HTTP URIs to repository-relative paths (`zap-report.github.sarif.json`) while preserving the full target URL in each finding message.
- **Baseline SAST/DAST Audit (December 2026)**: Initial CodeQL `security-extended` (`javascript-typescript`) flagged 32 alerts across `server/` and `scripts/`; 23 were remediated directly in code (e.g., `Map`-based `parseCookies` & `sanitizeContext`, `Set.has` scope checks, `splice` bounds checks, startup static file allowlist `Map`, `mkdtempSync` temp dir, fixed-point HTML stripping, backslash-first Markdown escaping) and the remaining 9 `js/user-controlled-bypass` alerts on fail-closed HTTP `400` OAuth parameter validation guards in `server/authServer.mjs` were dismissed as false positives (`0` open alerts across CodeQL `javascript-typescript`, CodeQL `actions`, and KICS). Initial OWASP ZAP 2.17.1 active + OpenAPI scan found **0 High**, **1 Medium** (`10055-6`, React Native Web `style-src 'unsafe-inline'`), **1 Low** (`10096`), and **2 Informational** (`10109`, `10104`).

## KICS Findings & Remediations (December 2026)

Baseline Cloud Build KICS `v2.2.3` scan (`478` queries loaded across `Dockerfile`, `deploy/service.yaml`, and `deploy/security-headers.conf`) flagged **20 findings** (`0 CRITICAL, 2 HIGH, 9 MEDIUM, 9 LOW`) plus 1 parse error:

| Finding | Root Cause | Resolution |
| --- | --- | --- |
| `deploy/security-headers.conf` parse error | Misclassified as Ansible Config | Added `deploy/security-headers.conf` to `exclude-paths` in `kics.config` |
| `Dockerfile` `Unpinned Package Version in Apk Add` (MEDIUM) | `sed` `;` delimiter shared the same `RUN` as `apk add`, triggering KICS's `;` split before `&&` | Split `RUN apk add --no-cache nodejs~=24` into its own cached layer separated from `RUN rm -f ... && sed ...` by `ENV` |
| `Dockerfile` missing `HEALTHCHECK` | No container healthcheck directive | Added `HEALTHCHECK` probing `http://127.0.0.1:8787/api/health` |
| `deploy/service.yaml` `Passwords And Secrets - Google OAuth` (HIGH) | Public `GOOGLE_CLIENT_ID` matched secret regex | Added `# kics-scan ignore-line` with note (not a secret; `GOOGLE_CLIENT_SECRET` uses `secretKeyRef`) |
| `deploy/service.yaml` 17 Kubernetes Pod/Container checks (1 HIGH, 8 MEDIUM, 8 LOW) | KICS loads K8s queries for Knative manifests, though Cloud Run's Knative v1 API forbids Pod `securityContext`, `readinessProbe`, `resources.requests`, `imagePullPolicy`, `automountServiceAccountToken`, and custom namespaces | Added documented file-scoped `# kics-scan disable=<uuid>` list at top of `deploy/service.yaml` (enforced via Cloud Run gVisor sandbox, `USER nginx`, `startupProbe`/`livenessProbe`, `secretKeyRef`, and concrete release tags) |
| `.github/workflows/*.yml` unpinned actions | Tag-based `uses:` refs (`@v7`, `@v3`, `@v2`) | Pinned every third-party action to its full 40-char commit SHA with version comment; enforced offline by `evaluateWorkflowPinningPolicy` |

Verified follow-up Cloud Build run (`verified-cloud-build`): **2 files scanned, 2 parsed, 478 queries loaded, 0 failed queries, 0 findings (`CRITICAL=0, HIGH=0, MEDIUM=0, LOW=0, INFO=0`)** in `27.8 s`.

## Initial Audit Findings & Resolutions (December 2026)

Baseline scan across 1,004 locked packages identified **10 npm audit vulnerabilities** (2 High, 8 Moderate, 0 Critical, 0 `MAL-*`), **1 EOL container base image**, **1 deprecated dev dependency**, and **Expo SDK 58 peer/version drift**:

| Finding | Root Cause | Resolution |
| --- | --- | --- |
| `domutils@3.2.2` (2 High, 4 Moderate) & `css-what@6.2.2` (3 Moderate) | `react-native-svg@15.16.0` -> `css-select@5.2.2` | Targeted `overrides` entry `"react-native-svg": { "css-select": "^7.0.0" }` -> `css-what@8.1.0` & `domutils@4.1.2` |
| `minimatch@10.2.6` (2 Moderate) | `@expo/fingerprint@0.22.0` & `@stryker-mutator/core@10.2.0` | Targeted `overrides` for both packages to `minimatch@^11.0.22` (preserving `minimatch@3.1.5` for ESLint 9) |
| `qs@6.15.1` (4 Moderate) | `@stryker-mutator/core@10.2.0` -> `typed-rest-client@2.3.1` | `overrides` entry `"qs": "^6.17.2"` |
| `nginx:1.27-alpine` EOL base image (EOL June 24, 2025) | `Dockerfile` runtime stage | Upgraded to `nginx:1.30-alpine`; added `--ignore-scripts` to `npm ci` |
| Missing `expo-asset` peer dep & minor/patch drift | `expo-audio` peer requirement; SDK 58 patch lag | Ran `npx expo install expo-asset expo expo-router expo-linking` (`expo-doctor` 20/20 passed) |
| `eslint@9.39.5` deprecated (dev-only) | `eslint-config-expo@58.0.4` pins `eslint-plugin-react@7.37.5` & `eslint-plugin-import@2.32.0` (`peerDependencies` up to `eslint ^9`) | Kept on `eslint@^9.0.0` with a time-boxed `devOnly` exception in `security-policy.json` (`expiresOn: "2027-06-30"`) |
