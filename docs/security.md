# Security, Supply-Chain & IaC Scanning

The Sheepshead Fold uses a **100% free, zero-API-key** defense-in-depth toolchain to detect known vulnerabilities (CVEs/GHSAs), malicious packages (OpenSSF `MAL-*`), lockfile tampering, risky install scripts, EOL/deprecated packages, license issues, EOL container base images, and Infrastructure-as-Code / CI workflow misconfigurations.

## Security Stack

| Layer | Tool | What It Catches | Where It Runs |
| --- | --- | --- | --- |
| Vulnerability & Malware DB | **Google OSV-Scanner** (`ghcr.io/google/osv-scanner:v2.8.0`) + `api.osv.dev/v1/querybatch` | GHSA, NVD/CVE, npm advisories, and **OpenSSF Malicious Packages (`MAL-*`)** (malware, typosquats, credential stealers) | Cloud Build (`deploy/cloudbuild.yaml`), GitHub Actions (`.github/workflows/security.yml`), local `npm run security:check` |
| IaC & CI Workflow Scanning | **Checkmarx KICS** (`checkmarx/kics:v2.2.3@sha256:3a4b37f6...`, configured via root `kics.config`) | `Dockerfile`, declarative Cloud Run Knative YAML (`deploy/service.yaml`), and GitHub Actions workflow misconfigurations (injection, unpinned SHAs, secrets, container hardening) | Cloud Build (`deploy/cloudbuild.yaml`), GitHub Actions (`.github/workflows/security.yml` -> `kics-iac-scan` artifact + step summary), local `npm run security:iac` |
| Lockfile Integrity & Registry Hygiene | **`lockfile-lint`** (v5.1.1, Apache-2.0, configured via root `.lockfile-lintrc.json`) | Non-npmjs registries, insecure `http://` URLs, invalid package names, strict SHA-512 integrity hashes (`validateIntegrityStrict: true`) | Local `npm run security:lockfile` / `security:check`, GitHub Actions |
| Registry Advisories & Signatures | **`npm audit`** + **`npm audit signatures`** | Cross-checks npm advisories and verifies ECDSA registry signatures + Sigstore build-provenance attestations | Local `npm run security:check`, GitHub Actions |
| Supply-Chain & IaC Policy | **`scripts/security-check.mjs`** + `scripts/security-lib.mjs` + `security-policy.json` | Lifecycle scripts (`preinstall`/`install`/`postinstall`), `hasInstallScript`, deprecated/EOL packages, unsafe specifiers (`*`, `latest`, `git+`, `file:`, `http://`, `.tgz`), missing or strong-copyleft-only licenses, `Dockerfile` hygiene (`npm ci --ignore-scripts` and EOL base images), `kics.config` integrity, `deploy/service.yaml` `secretKeyRef` / non-`:latest` hygiene, and 40-char commit-SHA pinning on third-party GitHub Actions | Local `npm run security:check` (`--offline`), GitHub Actions |
| Build & Container Hardening | **`Dockerfile`** | `npm ci --ignore-scripts --no-audit --no-fund`, `nginx:1.30-alpine` (Alpine 3.24), pinned `apk add --no-cache nodejs~=24` (isolated from `sed` so KICS verifies the pin), non-root `USER nginx`, and `HEALTHCHECK` against `/api/health` | Cloud Build / Docker |

## Standard Configuration Files

- **`kics.config`** (repo root) — Official KICS Configuration-as-Code YAML auto-discovered by `kics scan -p /workspace`. Enforces `fail-on: [critical, high, medium, low]`, keeps secrets scanning enabled (`disable-secrets: false`), exports both `json` and `sarif` (`kics-results`), and excludes non-IaC directories plus `deploy/security-headers.conf` (an nginx header snippet otherwise misclassified as Ansible Config).
- **`.lockfile-lintrc.json`** (repo root) — Official `lockfile-lint` cosmiconfig file replacing inline CLI flags (`validateIntegrityStrict: true`, `allowedHosts: ["npm"]`, `validateHttps: true`, `validatePackageNames: true`).
- **`deploy/service.yaml`** — Standard Knative `serving.knative.dev/v1` `Service` YAML for Google Cloud Run (applied via `gcloud run services replace` after `--dry-run` validation).
- **`osv-scanner.toml`** — Official Google OSV-Scanner config.
- **`security-policy.json`** — Repo-specific supply-chain policy (`auditLevel`, `allowedDeprecated`, `disallowedLicenses`, `eolDockerBasePatterns`).

## KICS Supply-Chain Pinning Note

We intentionally run the immutable digest-pinned **`checkmarx/kics:v2.2.3@sha256:3a4b37f6dc3e76b0169130e670f439f6d58e3a297734ff9ce1ceac5430634120`** container directly (released December 4, 2026, after remediation of the March–April 2026 Checkmarx supply-chain incident) with a read-only workspace mount and `permissions: contents: read`. We do **not** use `Checkmarx/kics-github-action` because it was targeted during the 2026 tag-poisoning attack and its `v2.2.3` `action.yml` passes `${{ inputs.config }}` instead of `config_path`. Because this repository is private, GitHub Actions publishes KICS summaries to `$GITHUB_STEP_SUMMARY` and uploads JSON/SARIF reports as workflow artifacts (`kics-iac-reports`) rather than calling `upload-sarif` (which requires GitHub Advanced Security).

## Running Locally

```bash
npm run security:check          # Full online + offline scan (requires internet)
npm run security:check:offline  # Fast offline check (lockfile-lint + supply-chain & IaC policy + Dockerfile)
npm run security:lockfile       # Standalone lockfile-lint check (reads .lockfile-lintrc.json)
npm run security:iac            # Checkmarx KICS IaC scan (uses local kics CLI or digest-pinned Docker; supports --optional/--json)
npm run test:security           # Unit tests for scripts/security-lib.mjs
```

On Windows PowerShell with restricted script execution, invoke `npm.cmd` instead of `npm`.

`scripts/security-check.mjs` also accepts `--json` for machine-readable output.

## Managing Temporary Exceptions

- **OSV-Scanner (`osv-scanner.toml`)**: Only suppress non-malware advisories with an unpatchable upstream fix using a time-boxed `[[IgnoredVulns]]` entry (`id`, unquoted `ignoreUntil = YYYY-MM-DD`, `reason`). **`MAL-*` (OpenSSF Malicious Packages) advisories are never ignorable** by `scripts/security-check.mjs` and always fail the check.
- **Supply-Chain Policy (`security-policy.json`)**:
  - `allowInstallScripts`: keep empty unless a specific package genuinely requires an audited install hook.
  - `allowedDeprecated`: requires `name`, `devOnly`, `expiresOn` (`YYYY-MM-DD`), and `reason`. Expired entries and production uses of `devOnly` exceptions fail the check automatically.
  - `disallowedLicenses`: rejects strong-copyleft-only licenses (`GPL`, `AGPL`, `SSPL`, `LGPL`) while allowing dual licenses that include a permissive `OR` option (e.g., `(BSD-3-Clause OR GPL-2.0)`).
  - `eolDockerBasePatterns`: flags known EOL `nginx` / `node` base tags in `Dockerfile`.

## Automated Gates

- **Google Cloud Build (`deploy/cloudbuild.yaml`)**: Runs `osv-scan` (`ghcr.io/google/osv-scanner:v2.8.0`) and `kics-scan` (`checkmarx/kics:v2.2.3@sha256:3a4b37f6dc3e76b0169130e670f439f6d58e3a297734ff9ce1ceac5430634120`) in parallel with `setup-buildx`, and gates `build-and-push` on all three completing successfully. Both `osv-scanner.toml` and `kics.config` are intentionally kept unignored in `.gcloudignore`.
- **GitHub Actions (`.github/workflows/security.yml`)**: Reusable `workflow_call` workflow invoked by `.github/workflows/ci-cd.yml` on pushes to `main` and pull requests, plus a weekly schedule (`cron: '0 13 * * 1'`) and manual dispatch with `permissions: contents: read`. All third-party GitHub Actions across `.github/workflows/*.yml` are pinned to full 40-character commit SHAs. Runs three parallel jobs: `dependency-security`, `osv-scanner`, and `kics-iac-scan` (publishing a Markdown summary and uploading JSON/SARIF reports as the `kics-iac-reports` artifact).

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
