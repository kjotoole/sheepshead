# User Profiles, Google OAuth & Google Play Linking

The Sheepshead Fold supports **persistable user profiles** with **Google OAuth 2.0 + PKCE** as the unified cross-platform identity (Android, Web PWA, and iOS), optional **Google Play Games linking** (`games_lite`), and **zero-friction Guest bot play**.

Why Google OIDC (`sub`) is primary instead of Play Games-only:
- Google Play Games Services v2 is Android-only and would lock out Web PWA and iOS players from sharing their rating, career stats, bot memory, active matches, and online multiplayer rooms.
- Deriving the canonical opaque profile ID from Google `sub` (`google_<sha256(sub)>`) keeps one shared account across every platform while Google Play Games attaches as an optional linked gamer-tag/player-ID provider.

## Architecture

1. **Pure Domain & Security Layer (`src/engine/profiles.ts`)**:
   - RFC 7636 PKCE (`S256`) verifier/challenge generation + FIPS 180-4 SHA-256 fallback.
   - Constant-time CSRF `state` and `nonce` verification (`verifyConstantTimeEqual`).
   - Open-redirect protection (`getSafeReturnRoute`).
   - Google avatar host allowlist (`*.googleusercontent.com`, `*.ggpht.com`) & HTTPS enforcement.
   - Email sanitization & optional privacy masking (`maskEmailForDisplay`).
   - Deterministic opaque profile IDs derived from Google `sub` via SHA-256 (never storing raw `sub` as a storage key).
   - Strict runtime schema validator (`validateProfileStore`) rejecting prototype-pollution keys and malformed records.
   - **Per-profile isolated storage keys** (`getProfileStorageKeys`):
     - Guest uses legacy keys (`sheepshead_club_settings_v1`, `sheepshead_club_active_match_v1`) plus `sheepshead_club_guest_sync_meta_v1` so existing players keep all progress.
     - Signed-in profiles use `sheepshead_club_profile_<opaqueId>_settings_v1`, `sheepshead_club_profile_<opaqueId>_active_match_v1`, and `sheepshead_club_profile_<opaqueId>_sync_meta_v1`.
   - **3-Way Sync & Conflict Reconciliation (`src/engine/profileSync.ts`)**:
     - `syncVersion` is strictly server-owned (client mutations like `mergeGuestProfileIntoRegistered` never bump `syncVersion` locally).
     - Tracks a persisted `ProfileSyncBaseline` per profile (`dirty` flag + last-synced ancestor snapshot) so `409 Conflict` responses merge unsynced local hand deltas, rating deltas, completed lessons (union), bot memory deltas, and newer `activeMatch` snapshots instead of silently discarding local progress.
     - Detects and self-heals legacy devices holding unsynced progress while the server record is still empty (`shouldPushLocalOverEmptyServer`).
2. **Auth & Sync API Server (`server/authServer.mjs`, `server/oauthValidation.mjs`, `server/firestoreStore.mjs`, `server/logger.mjs`, `server/index.mjs`)**:
   - Zero-dependency Node.js 22+ HTTP service (`npm run server`).
   - Persists profiles, settings, active matches, hashed Google-OAuth-bound sessions (`sha256(sessionId)` with `authProvider`, `googleSubHash`, `googleAudience`, `googleVerifiedAt`, and `bindingMac`), and atomic Play ID uniqueness indexes (`sha256(playerId)`) in **Google Cloud Firestore (Native Mode)** via the v1 REST API using Cloud Run metadata server ADC tokens (with atomic local file store fallback for dev and in-memory store for unit tests).
   - Keeps `GOOGLE_CLIENT_SECRET` strictly server-side (Google requires `client_secret` on token exchange for Web/Desktop OAuth clients even when using PKCE).
   - Cryptographically verifies Google ID Token **RS256 signatures** against Google's live JWKS (`https://www.googleapis.com/oauth2/v3/certs`, cached by `Cache-Control`), rejecting `crit` headers, invalid JWK `use`/`alg`, mismatched `aud`/`azp`, unverified emails (`email_verified !== true`), and `nbf`/`iat`/`exp` violations.
   - Authenticates **every** profile, history, and room API access (including `GET /api/rooms/:code/preview`) against the server's configured Google OAuth credentials (`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`):
     - Session signing keys are derived via HMAC-SHA256 from `SESSION_SECRET` + `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (rotating/removing OAuth credentials immediately invalidates sessions).
     - Every request verifies the session's `bindingMac`, `authProvider: 'google'`, `googleAudience`, `googleSubHash`, `kind: 'registered'`, and verified `google` linked account deriving the exact provisioned `profile.id`.
     - Also supports direct Google OIDC RS256 ID Token authentication (`Authorization: Bearer <google-jwt>`) against the provisioned profile.
     - Enforces `X-Sheepshead-Profile-Id` (and optional body `expectedProfileId`/`profileId`) cross-profile scope matching (`403` on mismatch).
     - `POST /api/profile/link/google-play` requires a verified Google `id_token` whose `sub` matches the signed-in Google account (`403` on mismatch).
   - Issues HMAC-SHA256 signed opaque sessions:
     - **Web**: `HttpOnly; Secure; SameSite=Lax` cookie (never exposed to `localStorage` or JS).
     - **Native**: Bearer token returned only for `clientType: 'native'` and encrypted in `expo-secure-store` (iOS Keychain / Android Keystore).
   - Endpoints:
     - `GET /health` / `GET /api/health`
     - `POST /api/logs` (CSRF-guarded, rate-limited, schema-validated client diagnostic logs emitted as structured Cloud Logging JSON)
     - `GET /api/auth/native-callback` (strictly validated HTTPS-to-app `302` relay returning `sheepshead://auth/callback?...` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer` so native clients comply with Google OAuth 2.0 HTTPS redirect URI policy)
     - `POST /api/auth/google/exchange`
     - `GET /api/auth/session` (supports `?includeState=1` to hydrate `settings`, `activeMatch`, and `updatedAt` in one round-trip)
     - `POST /api/auth/logout`
     - `POST /api/auth/logout-others` (revokes all other active sessions for the profile while keeping the current session alive)
     - `GET /api/profile`
     - `PUT /api/profile` (optimistic concurrency via `expectedSyncVersion` returning `409 Conflict`)
     - `POST /api/profile/link/google-play` (verifies `games_lite` / `games` scope and queries `games.googleapis.com/games/v1/players/me`; prevents duplicate Play ID hijacking with `409`)
     - `DELETE /api/profile/link/google-play`
     - `DELETE /api/profile` (permanent account & data erasure)
     - `GET /api/history` / `POST /api/history` / `GET /api/history/:handId` / `DELETE /api/history/:handId` (cursor-paginated `profiles/{profileId}/handHistory` subcollection storing completed Online & Solo hands with strict owner isolation and right-to-erasure cleanup)
3. **Client Auth & Storage Layer**:
   - `src/utils/secureStorage.ts` — `expo-secure-store` on native; tab-scoped `sessionStorage` only for ephemeral PKCE pending state on web (one-time-use consume-on-read).
   - `src/utils/authConfig.ts` — Reads `EXPO_PUBLIC_*` variables and enforces HTTPS outside `localhost`.
   - `src/utils/oauthClient.ts` — Cross-platform OAuth 2.0 + PKCE launcher (`expo-web-browser` on native using the verified HTTPS callback relay with `state` prefixed `native.` and callback deduplication for Android App Links; top-level redirect + URL scrubbing on `/auth/callback` on web).
   - `src/state/AuthContext.tsx` — Manages active profile, profile switching, guest progress import (immediate sync + manual re-import option), career stats, full state hydration on startup/focus/resume, web `BroadcastChannel` cross-tab sync, 3-way conflict reconciliation with retry, and optional sign-out of other devices.
   - `src/app/profile.tsx` & `src/app/auth/callback.tsx` — Account management, Google sign-in, Play Games link/unlink, career stats, saved profile switcher, privacy/security summary, and two-step account deletion.

## Setup (Google Cloud Console & Play Console)

1. **Create OAuth 2.0 Credentials** in Google Cloud Console (`APIs & Services → Credentials`):
   - **Web Application Client ID**:
     - Authorized JavaScript origins: `http://localhost:8081` (dev) and your Cloud Run/custom domain (prod).
     - Authorized redirect URIs: `http://localhost:8081/auth/callback` and `https://<your-domain>/auth/callback`.
   - **Android / iOS Client IDs** (for native EAS dev builds):
     - Package name: `dev.otoole.sheepshead` (with upload & Play App Signing SHA-1 fingerprints).
     - Bundle ID: `com.sheepsheadfold.app`.
2. **Configure Google Play Games Services** (optional, for Play linking):
   - Enable **Google Play Game Services API** in your linked GCP project.
   - Configure Play Games Services in Google Play Console and link your Web + Android OAuth clients.
   - Add `https://www.googleapis.com/auth/games_lite` to your OAuth consent screen scopes (non-sensitive scope for player identity/gamer tag).
3. **Configure Environment Variables**:
   - Copy `.env.example` to `.env.local` for the Expo client (`EXPO_PUBLIC_GOOGLE_CLIENT_ID`, `EXPO_PUBLIC_AUTH_API_URL`, optional native IDs).
   - Set server secrets (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `ALLOWED_ORIGINS`, `ALLOWED_REDIRECT_URIS`) on the Auth API runtime — **never** in `EXPO_PUBLIC_*`.
4. **Run Locally**:
   - Start Auth API: `npm run server`
   - Start Expo Web/App: `npm run web`
   - Run Auth API integration tests: `npm run test:server`

## Security Checklist

- [x] PKCE (`S256`) + CSPRNG `state` (CSRF) + `nonce` (replay) with 10-minute TTL and one-time consumption.
- [x] `GOOGLE_CLIENT_SECRET` never bundled in the client.
- [x] Server-side RS256 ID token verification against Google JWKS (including `aud`, `azp`, `nbf`, `crit`, JWK `use`/`alg`, and strict `email_verified === true`).
- [x] Every profile, history, and room API access (including room invite previews) validates Google-OAuth-credential-bound sessions or direct Google ID tokens against the provisioned `registered` Google profile.
- [x] Cross-profile scope guard (`X-Sheepshead-Profile-Id`) and Google Play linking `sub` match prevent cross-account reads or mutations.
- [x] Web sessions use `HttpOnly; SameSite=Lax` cookies (+ `Secure` in production); native uses `expo-secure-store` (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
- [x] Strict CORS origin allowlist + `X-Requested-With: SheepsheadFold` CSRF guard on cookie mutations.
- [x] Rate limiting on auth/link endpoints + payload size caps (`8 KB` auth / `256 KB` profile).
- [x] Authorization code scrubbed immediately from browser history via `window.history.replaceState` on `/auth/callback`.
- [x] Open-redirect prevention via `getSafeReturnRoute` allowlist.
- [x] Prototype-pollution rejection across `profiles.ts` and `server/authServer.mjs`.
- [x] Optimistic concurrency (`expectedSyncVersion` → `409 Conflict`) to avoid silently overwriting newer multi-device saves.
- [x] Unique Play Games `playerId` index preventing cross-account hijacking.
- [x] Two-step permanent account & data deletion (`DELETE /api/profile`).
- [x] Guest bot play always available without authentication.
- [x] CSP `script-src 'self'` preserved; `img-src` allows only Google's HTTPS avatar hosts (`*.googleusercontent.com`, `*.ggpht.com`).
