# Dependency Security & Supply-Chain Scanning

The Sheepshead Fold uses a **100% free, zero-API-key** defense-in-depth toolchain to detect known vulnerabilities (CVEs/GHSAs), malicious packages (OpenSSF `MAL-*`), lockfile tampering, risky install scripts, EOL/deprecated packages, license issues, and EOL container base images.

## Security Stack

| Layer | Tool | What It Catches | Where It Runs |
| --- | --- | --- | --- |
| Vulnerability & Malware DB | **Google OSV-Scanner** (`ghcr.io/google/osv-scanner`) + `api.osv.dev/v1/querybatch` | GHSA, NVD/CVE, npm advisories, and **OpenSSF Malicious Packages (`MAL-*`)** (malware, typosquats, credential stealers) | Cloud Build (`deploy/cloudbuild.yaml`), GitHub Actions (`.github/workflows/security.yml`), local `npm run security:check` |
| Lockfile Integrity & Registry Hygiene | **`lockfile-lint`** (v5.1.1, Apache-2.0) | Non-npmjs registries, insecure `http://` URLs, invalid package names, missing integrity hashes | Local `npm run security:lockfile` / `security:check`, GitHub Actions |
| Registry Advisories & Signatures | **`npm audit`** + **`npm audit signatures`** | Cross-checks npm advisories and verifies ECDSA registry signatures + Sigstore build-provenance attestations | Local `npm run security:check`, GitHub Actions |
| Supply-Chain & "Bad Library" Policy | **`scripts/security-check.mjs`** + `scripts/security-lib.mjs` + `security-policy.json` | Lifecycle scripts (`preinstall`/`install`/`postinstall`), `hasInstallScript`, deprecated/EOL packages, unsafe specifiers (`*`, `latest`, `git+`, `file:`, `http://`, `.tgz`), missing or strong-copyleft-only licenses, `Dockerfile` hygiene (`npm ci --ignore-scripts` and EOL base images) | Local `npm run security:check` (`--offline`), GitHub Actions |
| Build & Container Hardening | **`Dockerfile`** | `npm ci --ignore-scripts --no-audit --no-fund` blocks arbitrary install-time code; `nginx:1.30-alpine` replaces EOL `nginx:1.27-alpine` | Cloud Build / Docker |

## Running Locally

```bash
npm run security:check          # Full online + offline scan (requires internet)
npm run security:check:offline  # Fast offline check (lockfile-lint + policy + Dockerfile)
npm run security:lockfile       # Standalone lockfile-lint check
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

- **Google Cloud Build (`deploy/cloudbuild.yaml`)**: Runs `osv-scan` (`ghcr.io/google/osv-scanner:v2.8.0`) in parallel with `setup-buildx`, and gates `build-and-push` on both completing successfully. If a vulnerable or malicious dependency is detected, no image is built or pushed. `osv-scanner.toml` is intentionally kept unignored in `.gcloudignore`.
- **GitHub Actions (`.github/workflows/security.yml`)**: Reusable `workflow_call` workflow invoked by `.github/workflows/ci-cd.yml` on pushes to `main` and pull requests, plus a weekly schedule (`cron: '0 13 * * 1'`) and manual dispatch with `permissions: contents: read`. Executes `npm ci --ignore-scripts`, `npm run test:security`, `npm run security:check`, and Google OSV-Scanner (`v2.8.0`) via Docker.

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
