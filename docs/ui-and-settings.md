# UI, Settings & Assets Reference

## Expo Router Screens (`src/app/`)

- `src/app/_layout.tsx`: Root `SafeAreaProvider` → `AppCompatibilityProvider` → `AuthProvider` → `GameSettingsProvider` → `ActiveMatchProvider` → dark `StatusBar` → Expo Router `Stack` (`headerShown: false`, `fade` animation, `gestureEnabled: false` on `play`), global unhandled error hooks (`src/utils/logger.ts`), and branded `ErrorBoundary` recovery UI with structured error logging and single-shot guarded auto-reload on stale-bundle chunk 404s.
- `public/`: Web SPA template (`index.html` with CSP allowing `img-src` Google avatar hosts while keeping `script-src 'self'`, referrer, `viewport-fit=cover`, fixed root viewport `height: 100dvh` with `100%` fallback, `overflow: hidden` + `overscroll-behavior: none` across all descendants to stop mobile browser overscroll/toolbar nudging, `:focus-visible`, `prefers-reduced-motion`, and dark initial background), `manifest.json`, `_headers` (recommended static-host headers including `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS, and `Permissions-Policy`), and copied brand icons.
- `src/app/profile.tsx`: Account, Google OAuth 2.0 + PKCE sign-in, Google Play Games linking (`games_lite`), career stats, saved profile switcher, privacy/security summary, guest progress import modal, and two-step permanent account deletion.
- `src/app/auth/callback.tsx`: OAuth 2.0 redirect callback route that immediately scrubs query params from browser history, verifies CSRF `state` & TTL, completes backend exchange, and safely navigates via `getSafeReturnRoute`.
- `src/app/index.tsx`: Main Lobby—`AppLogo` crest + title, human profile/rating chip, **Match in Progress** resume/abandon card when a saved match exists (plus `AbandonMatchModal` guard before starting a new match), hero card fan, prominent **Play Online** and **Play vs. Bots** hero CTAs, **Online Tables** / **Coach Academy** / **Bot Roster & Rules** feature cards, quick-toggle pills (Seats, Assist, Sound, Table Talk, Deck, Colors), and subtle clickable `VersionFooter` showing live client & server versions.
- `src/app/play.tsx`: Active game table (`?mode=solo-bots|online-multiplayer`, optional `&resume=1`, `&fresh=1&nonce=...`, or `&code=...`). Auto-saves `ActiveMatchSnapshot`, intercepts back/exit actions via `usePreventRemove` + `LeaveMatchModal`, pauses timers while unfocused or in modals, provides desktop/tablet top-bar quick toggles (Auto-Sim, Sound, Table Talk, Coach, Deck, Rules, Settings) and a streamlined mobile top bar (`←`, `#hand`, inline contract pill, Coach, Sound, `⋯` `MobileTableMenuModal` sheet), and houses `AnimatedTrickCard` (with `UNDER` badge for Card Under plays), fixed-height `feltOval` (dynamically sized 2-row `3+2` trick grid on 5P portrait phones matching hand card size when space permits, e.g., when Coach is off in Solo mode; fixed `tickerSlot`/`coachSlot`/`humanHeaderRow` heights so playing the last card never shifts the table) with full-area `trick-over` tap-to-continue/skip (excluding played cards; disabled in authoritative online multiplayer), `↺ Last Trick` inspector pill, in-table `Auto ✓` / `Manual` trick-advance and `Fast` / `Normal` / `Relaxed` pace pills (desktop/tablet inline; mobile inside `MobileTableMenuModal`), fixed-slot player hand with empty halo frames for played cards (`getPlayerHandSlots`), responsive larger card sizing (overlapped single row with `leftAlignedIndices` for 5P mobile hands, 2-row zero-overlap grid for 3P portrait mobile hands), dismissible pre-pick confirmation modal (`SoloPickConfirmModal` when picking with no callable partner in the current 6-card hand, for both Called Ace and `J♦` modes), Unknown / Card Under selection flow during calling, inline solo-bury warning & confirmation modal (`SoloBuryConfirmModal` with Call-10/Unknown/J♦ explanations), rare-rule clarification modal (`RuleReminderModal` for Leasters, Doublers, Cracking, Recracking, Going Alone, Call-10, Unknown / Card Under, and Call-J♥, each skippable with "don't show again"), Coach panel (`hideAvatar` on mobile), and modals.
- `src/app/settings.tsx`: 3-tab settings screen (`?tab=cpu|decks|rules`, optional `&from=play`) for Heritage Bot Roster / Human profile & portrait, 4-color vs. 2-color SVG deck selection, house rules (including Call-10 fallback when holding all 3 fail Aces and optional Unknown / Card Under) / coach mode / Table Talk (`showBotBanter`) / solo-bury confirmation / Rule Clarification Reminders (`disabledRuleReminders`, synced with `showLeasterRules`, plus **Show All Again**) / sound / `autoAdvanceTricks` (default `true`) / table pace (`fast` 0.8s, `normal` 1.6s, `relaxed` 2.6s trick pause), with a Resume header CTA, locked-rules notice when a match is in progress, and an **About & Version** (`VersionInfoCard`) panel below the tabs with manual refresh.
- `src/app/training.tsx`: 5-lesson interactive Academy (deck points, trump order, follow suit, burying & calling, schmearing & scoring) tracking `completedLessons`, linking back to any active match via Resume CTA.
- `src/app/multiplayer.tsx`: Dedicated **Play Online** screen featuring Private Online Table creation (table size, turn timer), paste invite link/code join, **Your Active Tables** list, **Adaptive Expert Online Bots** showcase (2100–2200 rated, server-trained per player), and active solo match Resume banner.
- `src/app/join.tsx`: Deep-link invite preview screen (`/join?code=...&t=...`) displaying safe lobby metadata (no card/PII disclosure), optional seat claim, and Google sign-in redirecting straight back to the invite link.
- `src/app/room.tsx`: Online waiting lobby (`/room?code=...`) with room code, copy/share invite link, host link rotation, player kick, ready toggles, and Start Game (auto-filling open seats with heritage bots).

---

## Persisted State (`src/state/AuthContext.tsx`, `src/state/GameSettingsContext.tsx` & `src/state/ActiveMatchContext.tsx`)

- **Profiles (`src/state/AuthContext.tsx`)**: Stored in `AsyncStorage` under key `'sheepshead_club_profiles_v1'` with optional backend Auth API sync (`server/authServer.mjs`). Web uses `HttpOnly; SameSite=Lax` cookies; native uses `expo-secure-store` (`src/utils/secureStorage.ts`). Guest play always works offline without authentication.
- **Settings (`src/state/GameSettingsContext.tsx`)**: Profile-scoped storage keys via `getProfileStorageKeys(activeProfile.id)`. Guest preserves legacy key `'sheepshead_club_settings_v1'`.
- **Active Match (`src/state/ActiveMatchContext.tsx`)**: Profile-scoped storage keys (`'sheepshead_club_active_match_v1'` for Guest; isolated per signed-in user ID otherwise). Persists the validated `ActiveMatchSnapshot` (`matchId`, `mode`, `localSeats`, `viewerSeat`, `confirmedSeat`, `state`, `handReviewEntries`, `lastMoveReview`, `suspectsState`, `ratingChange`, `savedAt`) across Lobby visits, Settings trips, refreshes, account switches, and app restarts until explicitly abandoned or replaced.
- `PersistedSettings` includes `settingsVersion` (`SETTINGS_SCHEMA_VERSION = 2`), `rules`, `players`, `deckStyle` (defaults to `'jumbo'` on narrow mobile viewports `< 600px` and `'classic'` on wider screens; `deckStyleCustomized` preserves explicit user overrides), `deckColorMode`, `showTips`, `coachMode` (`'coach' | 'hints' | 'challenge'`), `showBotBanter`, `humanRating`, `humanAvatarId`, `showTrumpBadges`, `showPointBadges` (defaults to `true`), `confirmSoloBury`, `showLeasterRules` (legacy-synced with `'leaster'` in `disabledRuleReminders`), `disabledRuleReminders` (`RuleReminderId[]`), `soundEnabled`, `soundVolume` (0–100), `animationSpeed`, `autoAdvanceTricks` (defaults to `true`; migrates pre-v2 stored payloads), `completedLessons`, and `playerMemory` (`PlayerStyleMemory`, strictly validated on hydration via `validatePersistedSettings` / `sanitizePlayerStyleMemory`).
- `recordHumanHandResult(seatDelta, avgOpponentRating)` updates `humanRating` (clamped 400–2600) and syncs Seat 0 metadata.
- Syncs `soundEnabled` / `soundVolume` to `src/utils/sounds.ts` via `configureSound` and `preloadCardSounds`.

---

## Components, Theme & Utilities

- **Cards (`src/components/cards/`)**:
  - `SvgCard.tsx`: Pure vector card rendering (`react-native-svg`) with `deckStyle`, `colorMode` (`'4-color' | '2-color'`), `selected`, `selectedLift` (defaults to `-14` for hand cards; `-6` inside `AnimatedTrickCard` so winning trick cards pop without colliding with `TRICK X/Y`), `highlighted`, `disabled`, `disabledReason` (`accessibilityHint`), `showTrumpBadge`, `showPointBadge` (bottom-left pill for scoring cards: `11p`/`10p` charcoal-gold, `4p`/`3p`/`2p` slate-white; zero-point cards unmarked), `leftAlignedIndices` (moves the gold `T` trump badge and Jumbo suit pip to the left index column when `handOverlap < -6` so overlapped neighbors never obscure them), and `onPressCard`.
  - `deckStyles.ts`: `DECK_STYLES` (`classic`, `heritage`, `modern`, `jumbo`).
- **Game UI (`src/components/game/`)**:
  - `AdviceBanner.tsx` (exports `CoachPanel` and alias `AdviceBanner`; supports `hideAvatar` on mobile so full-width text wraps cleanly and allows 2-line post-move review comments inside the fixed `coachSlot`).
  - `HandResultModal.tsx` (end-of-hand score breakdown + move-by-move Coach Review with clickable trick inspection, inline partner suspicion pills, pinned non-scrolling action footer with side-by-side secondary actions, and compact mobile summary sizing so single-screen advancement requires no scrolling on phones)
  - `ReviewTrickInspector.tsx` (inline Coach Review trick replay showing play order, prior-play table state, Reasonable Suspicion partner tells, decision-time hand/legal plays, and trick stepper)
  - `LastTrickModal.tsx` (previous completed trick inspector: lead/winner summary, ordered plays, card points, and safe role/suspect badges)
  - `LeaveMatchModal.tsx` (in-table exit modal: Keep Playing, Save & Go to Lobby, or two-step Abandon/End Match confirmation)
  - `AbandonMatchModal.tsx` (Lobby/Multiplayer confirmation modal before discarding a saved match)
  - `BotBanterBubble.tsx` (arena-level speech callout overlay on tablet/desktop clamped horizontally within the viewport with upward caret aligned to the speaking bot; shows full untruncated quotes when space permits, caps to 2 lines on compact landscape heights with hover/tap expansion, pauses auto-clear while hovered/expanded, and replays a bot's last quote when hovering its seat badge. On mobile `< 600px`, live banter renders inside `feltCenterInner` anchored cleanly over `tickerSlot` with full wrapping, larger `13.5px` / `12.5px` text, and upward expansion so quotes never clip or shift the table, never cover `TRICK X/Y`, `pts`, `↺ Last`, or cards, and stay within parent bounds for Android hit-testing.)
  - `IllegalPlayTooltip.tsx` (arena-level dark charcoal tooltip with gold border and downward caret anchored above a hovered illegal hand card, horizontally clamped, rendered with `SuitText` and `pointerEvents="none"`)
  - `PlayerSeatBadge.tsx` (fixed-height player box with readable `68px` `ultraCompact` layout on narrow phones `< 600px` featuring full-width `19px` role banners for `PICKER`/`ALONE`/`PARTNER`/`SECRET`/`Partner?`/`Suspect?`, `2px` gold/emerald borders & tints, and `D`/`2x` chips tucked onto the stats row; `44px` `slim` viewer bar with `showPillsInSlim`; suppresses online `connectionStatus` dots for local bots; `tabular-nums`; and pointer hover callbacks for bot banter)
  - `OnlineTableView.tsx` (isolated authoritative online table UI mounted by `play.tsx` for `?mode=online-multiplayer&code=...`; shares `computeTableLayout`, `formatContractStatus`, `TrickCardsGrid`, `PlayerHandFan`, `FeltPhasePrompt`, `TableActionDock`, `HandResultModal`, `IllegalPlayTooltip`, and `MobileTableMenuModal` with `play.tsx`, while hiding Coach, Auto-Sim, Bot Banter, and manual trick-advance controls and yielding trailing bot replay frames immediately when it is the viewer's turn).
  - `TrickCardsGrid.tsx` (shared `AnimatedTrickCard` + `TrickCardsGrid` with fixed-height 2-row `3+2` mobile trick rows so cards 1–3 never jump or rearrange when card 4 is played), `PlayerHandFan.tsx` (shared fixed-slot hand fan / 2-row grid with empty halo frames, optimistic play halo, `UNDER` pill, and hover tooltips), `TablePhaseControls.tsx` (shared `FeltPhasePrompt` + `TableActionDock` for picking/burying/calling/cracking).
  - `QuickRulesModal.tsx`, `RoleBadge.tsx` (`9.5–10px` bold labels and `11–12px` icons), `MoveBadge.tsx`, `SoloPickConfirmModal.tsx`, `SoloBuryConfirmModal.tsx`, `RuleReminderModal.tsx`, `MobileTableMenuModal.tsx` (mobile `⋯` bottom sheet consolidating Auto-Advance, Table Pace, Auto-Sim, Coach Assist, Sound, Table Talk, Deck Style, Quick Rules, and Full Settings).
- **Avatars & Shared UI**:
  - `src/components/avatars/PlayerAvatar.tsx`
  - `src/components/ui/AppLogo.tsx` (`APP_NAME`, `APP_SUBTITLE`, crowned sheep + `Q♣` vector logo rendered natively via `react-native-svg`; platform PNG icons in `assets/` are generated via `scripts/generate-brand-assets.mjs`), `ChessButton.tsx`, `SuitText.tsx` (colorizes suit symbols per `DeckColorMode`), `TraitSlider.tsx`, `VersionInfoCard.tsx` (`VersionInfoCard` for Settings and `VersionFooter` for Lobby, reading client & live `/api/v1/version` server info from `AppCompatibilityContext`)
- **Theme & Feedback**:
  - `src/theme/colors.ts`: `THEME` palette and `MOVE_CLASS_STYLE`
  - `src/utils/haptics.ts`: `triggerLightHaptic`, `triggerMediumHaptic`, `triggerSuccessHaptic`
  - `src/utils/sounds.ts`: `expo-audio` pooled players (`NATIVE_POOL_SIZES`) for 10 WAV assets in `assets/sounds/` (`shuffle`, `deal`, `play`, `trump-slam`, `bury`, `select`, `sweep`, `pass`, `hand-win`, `hand-lose`), generated by `scripts/generate-card-sounds.mjs`.

---

## Responsive Layout Breakpoints (`src/app/play.tsx`)

- `isMobile = width < 600`
- `isWide = width >= 820`
- `isShort = height < 790`
- `isVeryShort = height < 680` (tightens Coach panel, cards, and spacing on small phones like 360×640)
- `isLandscapeShort = height < 520` (hides `CoachPanel`, switches opponents to `slim` horizontal badges, and lays viewer badge beside hand fan)

---

## Mobile-First Table Layout & Verification Guidelines

Follow these invariants whenever changing `src/app/play.tsx`, cards, badges, or table chrome:

- **Default Deck by Viewport (`GameSettingsContext.tsx`)**:
  - Narrow screens (`Dimensions.get('window').width < 600`) default to **`jumbo`** for arm's-length phone readability; wider screens (`>= 600px`) default to **`classic`**.
  - Existing mobile sessions with `deckStyle === 'classic'` and `!deckStyleCustomized` migrate once to `'jumbo'`. Explicit selections via `setDeckStyle` set `deckStyleCustomized: true` so user choices always persist.
- **Streamlined Mobile Chrome (Desktop Preserved)**:
  - Keep the mobile (`< 600px`) top bar to a single row: `←`, `#hand`, inline contract pill, Coach, Sound, and `⋯` (`MobileTableMenuModal`). Keep all 8 labeled controls intact on tablet/desktop (`>= 600px` / `>= 820px`).
  - Route mobile bot banter into a bottom-anchored, upward-expanding wrapping card inside `feltCenterInner` (aligned with `tickerSlot`, tap to dismiss, `opacity: 0` on `tapAdvanceBtn` while banter is visible on `trick-over`) so full quotes remain readable at `13.5px` (`12.5px` on `isVeryShort`) with zero clipping, zero shift, and full Android hit-testing; keep the floating `BotBanterBubble` on desktop/tablet.
  - Suppress online connection dots on local bots (`seatType === 'bot'`).
  - Hide the redundant floating Coach avatar on mobile (`hideAvatar={isMobile}`) to maximize text width and avoid wrapping.
- **Unmistakable Role Indicators**:
  - On mobile, give Picker and known Partner `2px` gold/emerald borders, subtle tinted backgrounds, and full-width `19px` role banners (`PICKER`, `ALONE`, `PARTNER`, `SECRET`) inside `PlayerSeatBadge`, moving `D` and `2x` chips onto the stats row.
  - Inside `AnimatedTrickCard`, show full `PICKER`/`PARTNER`/`ALONE` labels whenever card width is `>= 72px` (or on non-compact desktop).
- **Dynamic Card Sizing & Real-Estate Utilization**:
  - Never rely on rigid height breakpoints that ignore `showCoachSlot` or safe-area insets. Compute `mobileAvailableForFelt` from `height - insets.top - insets.bottom` minus actual chrome heights (counting `coachSlot` as `0px` when Coach is off in Solo/Challenge mode).
  - On 5-player portrait phones with `mobileAvailableForFelt >= 332`, use a **2-row `3 + 2` trick grid** capped at `min(104, handCardWidth + 4)` so trick cards match hand card size when space permits (e.g., `87×122` vs `90×126` hand at `384×735` Coach OFF; `100×140` vs `96×134` at `412×846` Coach ON), with a portrait-mobile safety clamp so `feltOvalFixedHeight` never exceeds `mobileAvailableForFelt`. Fall back to a 1-row trick on very tight viewports (`360×640` Coach ON).
  - Keep both `play.tsx` and `OnlineTableView.tsx` playing arenas locked inside a non-scrolling `View` (`testID="play-arena"`, `overflow: 'hidden'`, web `touchAction: 'none'` + `overscrollBehavior: 'none'`) rather than a vertical `ScrollView`, and harden all horizontal/screen `ScrollView`s with `bounces={false}`, `overScrollMode="never"`, and `touchAction: 'pan-x'` for horizontal strips so finger drags never budge the table.
  - On 3-player portrait phones (`!isVeryShort`), render the 10-card hand in a **2-row `5 + 5` zero-overlap grid** and enlarge single-row trick/blind cards up to `110px`.
  - Pass `leftAlignedIndices={handOverlap < -6}` to hand `SvgCard`s so overlapped neighbors never obscure rank, suit pip, gold `T` trump badge, or bottom-left point pill (in both Classic and Jumbo styles).
  - Use `height: 100dvh` (with `height: 100%` fallback) in `public/index.html` and `useSafeAreaInsets()` so Chrome/PWA status and navigation bars never clip the bottom of the hand.
- **Zero-Shift Stability Contract (`playing` ↔ `trick-over`)**:
  - Lock heights during trick play for `feltOval` (`feltOvalFixedHeight`, not just `minHeight`), `trickHeader`, `trickCardsArea`, `trickFooterSlot` (ensure `tapAdvanceBtn` stays shorter than the slot), `tickerSlot` (keep mounted with `opacity: 0` on mobile `trick-over` instead of unmounting), `coachSlot`, and `humanHeaderRow`.
  - Use `selectedLift={-6}` on winning trick cards inside `AnimatedTrickCard` (hand cards keep default `-14`).
  - Playing the final card of a trick must produce **`0px` vertical shift** and **`0px` height delta** on `feltOval`.
- **Visual & Layout Verification Matrix (`e2e/layout-matrix.spec.ts`)**:
  - After UI/layout changes to `play.tsx`, cards, or HUD components, run `npm run test:e2e:build` (or `npm run test:e2e` if `dist/` is fresh) to verify in headless Chromium (zero console/page errors, `scrollWidth <= innerWidth`, no bottom hand clipping, `0px` `feltOval` shift across cards `1→5` through `trick-over`) across:
    - Phone with status/nav bars: `384×735` (Coach ON **and** Coach OFF / Solo mode)
    - Standard/tall phone: `384×780` & `412×846` (5P + 3P + mobile `⋯` menu + Jumbo default)
    - Small phone: `360×640`
    - Desktop: `1280×800` (verify Classic default, top-bar controls, and zero `feltOval` shift)
  - To verify the E2E suite actually kills UI/layout/persistence/API regressions, run `npm run test:e2e:mutation` (`scripts/mutate-e2e.mjs` + `e2e/mutants.ts`, writes `reports/mutation/e2e-mutation.json`).
  - To run live smoke checks against Cloud Run, set `E2E_BASE_URL=https://<service-url>` and run `npm run test:e2e:smoke`.
  - On Windows when `~/.expo` is read-only inside sandboxes, run web export with `CI=1 EXPO_NO_TELEMETRY=1 npx expo export --platform web`.
