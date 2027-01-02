# User Profiles, Auth.js Authentication (Google & Apple) & Keycloak E2E

The Sheepshead Fold uses **Auth.js** (`@auth/core`, `@auth/express`, `@auth/firebase-adapter`) as its cross-platform identity and session system across Web PWA, Android, and iOS, with **zero-friction Guest bot play** always available without signing in.

## Supported Providers

| Provider | Status | Callback URL | Notes |
| --- | --- | --- | --- |
| **Google** | Production | `<ORIGIN>/api/auth/callback/google` | OIDC with PKCE & verified-email enforcement (`email_verified === true`) |
| **Apple** | Production | `<ORIGIN>/api/auth/callback/apple` | OIDC `response_mode=form_post`; supports pre-signed JWT (`AUTH_APPLE_SECRET`) or dynamic ES256 signing via `AUTH_APPLE_TEAM_ID` + `AUTH_APPLE_KEY_ID` + `AUTH_APPLE_PRIVATE_KEY` |
| **Keycloak** | E2E Test Only | `<ORIGIN>/api/auth/callback/keycloak` | Follows the official Auth.js Playwright + Keycloak testing guide; **disabled in production** unless `ALLOW_KEYCLOAK_TEST_PROVIDER=1` |

The client UI displays the **unaltered official Google and Apple brand logos** inside `<AuthSheetModal />` ("Log in or sign up" bottom sheet on mobile / centered modal on desktop) and on `/profile`.

## Architecture

1. **Auth.js Backend Adapter (`server/authServer.mjs`, `server/authConfig.mjs`, `server/webSecurity.mjs`, `server/index.mjs`)**:
   - Powered by **Express 4** + **`@auth/express`** (`ExpressAuth` mounted at `/api/auth/*`, `getSession` cross-checked against the database adapter).
   - **Database session strategy** (`strategy: 'database'`, 30-day maxAge) for instant server-side revocation on logout, multi-device sign-out (`POST /api/auth/logout-others`), and permanent account deletion (`DELETE /api/profile`).
   - Hardened cookies: `__Secure-authjs.session-token` (`HttpOnly; Secure; SameSite=Lax`) and `__Host-authjs.csrf-token` on HTTPS.
   - Fetch Metadata isolation (`Sec-Fetch-Site`) allows cross-site top-level `POST` navigation strictly on `/api/auth/callback/apple` from `https://appleid.apple.com` (required by Apple's `form_post` mode) while blocking cross-site API mutations everywhere else.
   - On Web (desktop, mobile browsers, and Android Chrome PWAs), sign-in opens a **same-origin popup directly at `GET /api/auth/web-start?provider=...&returnTo=...&nonce=...`** (`window.open(startUrl, 'sheepshead-oauth', ...)`, invoked synchronously inside the user click gesture before any `await` so popup blockers allow it, mobile browsers like Firefox for Android never open `about:blank`, and `window.close()` works on completion). The server performs the Auth.js CSRF + `POST /api/auth/signin/:provider` handshake internally and responds with a single `302` redirect to the provider authorization URL with `Cross-Origin-Opener-Policy: same-origin-allow-popups` and `callbackUrl=/auth/callback?popup=1&nonce=...&returnTo=...`, keeping the main window on the app so Google/Apple/Keycloak never enter its history stack. On completion, `/auth/callback` broadcasts via `BroadcastChannel('sheepshead-auth-popup')` plus a `localStorage` fallback (resilient to cross-origin COOP opener severing and backgrounded mobile tabs) and closes itself. If a browser blocks `window.close()`, clicking **Continue to App** arms `authBackGuard` before navigating. On iOS standalone Home Screen PWAs (where `window.open` uses an isolated `SFSafariViewController` cookie jar), cross-origin API setups, or when popups are blocked, it falls back to a top-level redirect with `src/utils/authBackGuard.ts` (`authReturn=1` + `sessionStorage` pending marker) so pressing Back after login routes cleanly to the Lobby (`/`) instead of returning to Google or Apple.
   - On Native (iOS / Android), `expo-web-browser` opens `/api/auth/native-start?provider=...&returnTo=...&code_challenge=...&code_challenge_method=S256` using `expo-crypto` CSPRNG & SHA-256 (setting a single-use `HttpOnly` `__Host-sheepshead_native_handoff` cookie), completes through Auth.js and `/api/auth/native-complete`, and issues a 60-second single-use CSPRNG handoff ticket bound to the S256 PKCE challenge—redeemed via `POST /api/auth/native-exchange` (`{ ticket, codeVerifier }`) for an isolated Auth.js database session token stored in `expo-secure-store`.
2. **Auth.js Database Adapter (`server/authAdapter.mjs`)**:
   - **Production (Firestore Native Mode)**: Wraps **`FirestoreAdapter(firestoreDb)`** from **`@auth/firebase-adapter`** with `firebase-admin` ADC (`applicationDefault()` — zero JSON private keys), stripping third-party OAuth tokens (`access_token`, `refresh_token`, `id_token`) on `linkAccount` and hashing session & verification tokens with SHA-256 (`sessionTokenHash`, `tokenHash`) plus native Firestore TTL `expireAt` timestamps. Standard Auth.js collections:
     - `users`
     - `accounts` (OAuth provider tokens stripped at rest)
     - `sessions` (SHA-256 hashed document IDs + `expireAt` TTL `Timestamp`)
     - `verificationTokens` (SHA-256 hashed tokens + `expireAt` TTL `Timestamp`)
   - **Local Dev / Unit Tests / E2E**: Uses `createAuthJsStoreAdapter(store)` implementing the complete `@auth/core/adapters` interface inside `createMemoryStore()` and `createFileStore()`.
   - Game-domain collections (`profiles`, `rooms`, `playerBehaviors`, `handHistory`, `playIdIndex`) continue using `server/firestoreStore.mjs`, synced automatically on Auth.js `events.signIn`.
3. **Endpoints**:
   - `GET /api/auth/config` — Public Auth.js engine & provider availability (`{ google, apple, keycloak }`).
   - `GET /api/auth/providers`, `GET /api/auth/csrf`, `GET /api/auth/session`, `POST /api/auth/signin/:provider`, `GET|POST /api/auth/callback/:provider`, `GET /api/auth/error` — Handled by `@auth/express`.
   - `GET /api/auth/me` (supports `?includeState=1`) — Returns authenticated Auth.js session + hydrated Sheepshead profile, settings, and active match.
   - `GET /api/auth/native-start`, `GET /api/auth/native-complete`, `POST /api/auth/native-exchange` — Native mobile Auth.js ticket bridge.
   - `POST /api/auth/logout` — Revokes the current Auth.js session, clears Auth.js + legacy cookies, emits `Clear-Site-Data: "cookies", "cache"`.
   - `POST /api/auth/logout-others` — Revokes all other Auth.js database sessions for the signed-in user.
   - `GET|PUT|DELETE /api/profile`, `GET|POST /api/history`, `GET|DELETE /api/history/:handId`, `/api/rooms/*`, `POST /api/logs`.
4. **Pure Domain & Client Sync (`src/engine/profiles.ts`, `src/engine/profileSync.ts`, `src/state/AuthContext.tsx`, `src/components/ui/AuthSheetModal.tsx`)**:
   - Supports `google`, `apple`, and `keycloak` (plus optional `google-play` badge metadata).
   - Preserves isolated per-profile storage keys (`getProfileStorageKeys`), 3-way conflict reconciliation on `409 Conflict`, stats regression protection, guest progress import, and two-step permanent account deletion.

## Setup (Google Cloud Console & Apple Developer Portal)

### Google OAuth 2.0
1. Open **Google Cloud Console → APIs & Services → Credentials** and edit your Web Application OAuth client.
2. Add **Authorized redirect URIs**:
   - Production: `https://<your-cloud-run-domain>/api/auth/callback/google`
   - Local dev: `http://localhost:8787/api/auth/callback/google` (or `http://localhost:8081/api/auth/callback/google` when proxied)
3. Set `GOOGLE_CLIENT_ID` / `AUTH_GOOGLE_ID` and mount `GOOGLE_CLIENT_SECRET` / `AUTH_GOOGLE_SECRET` via Secret Manager.

### Sign in with Apple
1. In **Apple Developer Portal → Certificates, Identifiers & Profiles**:
   - Register a **Services ID** (e.g. `com.sheepsheadfold.web`) and enable **Sign in with Apple**.
   - Configure Domains (`<your-cloud-run-domain>`) and Return URL: `https://<your-cloud-run-domain>/api/auth/callback/apple`.
   - Create a Sign in with Apple **Key** (`.p8`), noting your **Team ID** and **Key ID**.
2. Configure server secrets in Secret Manager:
   - Either set `AUTH_APPLE_ID`, `AUTH_APPLE_TEAM_ID`, `AUTH_APPLE_KEY_ID`, and `AUTH_APPLE_PRIVATE_KEY` (server auto-signs valid 150-day ES256 client secret JWTs using `node:crypto`),
   - Or supply a pre-signed JWT in `AUTH_APPLE_SECRET` (rotate every 180 days).

## Keycloak E2E Testing (Official Auth.js Guide)

1. **GitHub Actions CI (`.github/workflows/ci-cd.yml`)**: Starts a real pinned `quay.io/keycloak/keycloak:26.1.4` Docker container preloaded with `e2e/keycloak/realm-export.json` (realm `sheepshead-test`, client `sheepshead-authjs`, users `bob` and `alice`) and runs `e2e/auth-keycloak.spec.ts`.
2. **Local Docker**:
   ```bash
   docker compose -f e2e/keycloak/docker-compose.yml up -d
   ```
   Then set `AUTH_KEYCLOAK_ID=sheepshead-authjs`, `AUTH_KEYCLOAK_SECRET=sheepshead-keycloak-test-secret`, `AUTH_KEYCLOAK_ISSUER=http://127.0.0.1:8085/realms/sheepshead-test`, `ALLOW_KEYCLOAK_TEST_PROVIDER=1`.
3. **Zero-Docker Local Dev (Windows/macOS/Linux)**: `npm run test:e2e` automatically spawns `scripts/mock-keycloak-idp.mjs` using the exact same `e2e/keycloak/realm-export.json` fixture when `AUTH_KEYCLOAK_ISSUER` is unset.

## Security Checklist

- [x] Auth.js database sessions (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS) with instant revocation on logout, `logout-others`, and `DELETE /api/profile`.
- [x] `AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`, and Apple private keys remain strictly server-side (never in `EXPO_PUBLIC_*`).
- [x] Verified-email enforcement on Google (`email_verified === true`) and Apple (when email present).
- [x] Strict internal redirect allowlist (`resolveSafeAuthRedirect`) blocking open redirects.
- [x] Fetch Metadata resource isolation with surgical `POST /api/auth/callback/apple` `form_post` allowlist for `https://appleid.apple.com`.
- [x] Cross-profile scope guard (`X-Sheepshead-Profile-Id`) and prototype-pollution rejection on all JSON endpoints.
- [x] Native mobile OAuth enforces S256 PKCE (`code_challenge` / `codeVerifier`), a single-use `HttpOnly` handoff cookie (`__Host-sheepshead_native_handoff`), and isolated 60-second single-use CSPRNG tickets exchanged server-side into `expo-secure-store`.
- [x] Production Firestore Auth.js adapter hashes session & verification tokens with SHA-256 (`expireAt` TTL) and strips third-party OAuth provider tokens at rest.
- [x] Keycloak E2E provider strictly disabled in production unless `ALLOW_KEYCLOAK_TEST_PROVIDER=1`.
- [x] `Clear-Site-Data: "cookies", "cache"` on logout and account deletion (omits `"storage"` to preserve Guest data), while client `signOut` purges the signed-out registered profile's cached PII, match state, and hand history from local device storage.
- [x] Unaltered official Google and Apple brand logos following brand guidelines.
