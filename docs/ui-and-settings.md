# UI, Settings & Assets Reference

## Expo Router Screens (`src/app/`)

- `src/app/_layout.tsx`: Root `SafeAreaProvider` → `GameSettingsProvider` → `ActiveMatchProvider` → dark `StatusBar` → Expo Router `Stack` (`headerShown: false`, `fade` animation, `gestureEnabled: false` on `play`), plus branded `ErrorBoundary` recovery UI.
- `public/`: Web SPA template (`index.html` with CSP, referrer, `viewport-fit=cover`, `:focus-visible`, `prefers-reduced-motion`, and dark initial background), `manifest.json`, `_headers` (recommended static-host headers including `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS, and `Permissions-Policy`), and copied brand icons.
- `src/app/index.tsx`: Main Lobby—`AppLogo` crest + title, human profile/rating chip, **Match in Progress** resume/abandon card when a saved match exists (plus `AbandonMatchModal` guard before starting a new match), hero card fan, quick-launch into Solo vs. Bots, Pass & Play, Training Academy, and quick-toggle pills (Seats, Assist, Sound, Table Talk, Deck, Colors).
- `src/app/play.tsx`: Active game table (`?mode=solo-bots|pass-and-play`, optional `&resume=1` or `&fresh=1&nonce=...`). Auto-saves `ActiveMatchSnapshot`, intercepts back/exit actions via `usePreventRemove` + `LeaveMatchModal`, pauses timers while unfocused or in modals, provides desktop/tablet top-bar quick toggles (Auto-Sim, Sound, Table Talk, Coach, Deck, Rules, Settings) and a streamlined mobile top bar (`←`, `#hand`, inline contract pill, Coach, Sound, `⋯` `MobileTableMenuModal` sheet), and houses `AnimatedTrickCard`, fixed-height `feltOval` (dynamically sized 2-row `3+2` trick grid on 5P portrait phones matching hand card size when space permits, e.g., when Coach is off in Solo mode; fixed `tickerSlot`/`coachSlot`/`humanHeaderRow` heights so playing the last card never shifts the table) with full-area `trick-over` tap-to-continue/skip (excluding played cards; disabled in authoritative online multiplayer), `↺ Last Trick` inspector pill, in-table `Auto ✓` / `Manual` trick-advance and `Fast` / `Normal` / `Relaxed` pace pills (desktop/tablet inline; mobile inside `MobileTableMenuModal`), fixed-slot player hand with empty halo frames for played cards (`getPlayerHandSlots`), responsive larger card sizing (overlapped single row with `leftAlignedIndices` for 5P mobile hands, 2-row zero-overlap grid for 3P portrait mobile hands), inline solo-bury warning & confirmation modal, Coach panel (`hideAvatar` on mobile), Pass & Play handoff curtain, and modals.
- `src/app/settings.tsx`: 3-tab settings screen (`?tab=cpu|decks|rules`, optional `&from=play`) for Heritage Bot Roster / Human profile & portrait, 4-color vs. 2-color SVG deck selection, and house rules / coach mode / Table Talk (`showBotBanter`) / solo-bury confirmation / sound / `autoAdvanceTricks` (default `true`) / table pace (`fast` 0.8s, `normal` 1.6s, `relaxed` 2.6s trick pause), with a Resume header CTA and locked-rules notice when a match is in progress.
- `src/app/training.tsx`: 5-lesson interactive Academy (deck points, trump order, follow suit, burying & calling, schmearing & scoring) tracking `completedLessons`, linking back to any active match via Resume CTA.
- `src/app/multiplayer.tsx`: Local Pass & Play setup (table size, human seat selection, seat names/avatars) with active match Resume banner and `AbandonMatchModal` guard before overwriting a saved match.

---

## Persisted State (`src/state/GameSettingsContext.tsx` & `src/state/ActiveMatchContext.tsx`)

- **Settings (`src/state/GameSettingsContext.tsx`)**: Stored in `AsyncStorage` under key `'sheepshead_club_settings_v1'`.
- **Active Match (`src/state/ActiveMatchContext.tsx`)**: Stored in `AsyncStorage` under key `'sheepshead_club_active_match_v1'`. Persists the validated `ActiveMatchSnapshot` (`matchId`, `mode`, `localSeats`, `viewerSeat`, `confirmedSeat`, `state`, `handReviewEntries`, `lastMoveReview`, `suspectsState`, `ratingChange`, `savedAt`) across Lobby visits, Settings trips, refreshes, and app restarts until explicitly abandoned or replaced.
- `PersistedSettings` includes `settingsVersion` (`SETTINGS_SCHEMA_VERSION = 2`), `rules`, `players`, `deckStyle` (defaults to `'jumbo'` on narrow mobile viewports `< 600px` and `'classic'` on wider screens; `deckStyleCustomized` preserves explicit user overrides), `deckColorMode`, `showTips`, `coachMode` (`'coach' | 'hints' | 'challenge'`), `showBotBanter`, `humanRating`, `humanAvatarId`, `passAndPlayHumanSeats`, `passAndPlayHumanNames`, `passAndPlayHumanAvatars`, `showTrumpBadges`, `showPointBadges` (defaults to `true`), `confirmSoloBury`, `soundEnabled`, `soundVolume` (0–100), `animationSpeed`, `autoAdvanceTricks` (defaults to `true`; migrates pre-v2 stored payloads), `completedLessons`, and `playerMemory` (`PlayerStyleMemory`, strictly validated on hydration via `validatePersistedSettings` / `sanitizePlayerStyleMemory`).
- `recordHumanHandResult(seatDelta, avgOpponentRating)` updates `humanRating` (clamped 400–2600) and syncs Seat 0 metadata.
- Syncs `soundEnabled` / `soundVolume` to `src/utils/sounds.ts` via `configureSound` and `preloadCardSounds`.

---

## Components, Theme & Utilities

- **Cards (`src/components/cards/`)**:
  - `SvgCard.tsx`: Pure vector card rendering (`react-native-svg`) with `deckStyle`, `colorMode` (`'4-color' | '2-color'`), `selected`, `highlighted`, `disabled`, `disabledReason` (`accessibilityHint`), `showTrumpBadge`, `showPointBadge` (bottom-left pill for scoring cards: `11p`/`10p` charcoal-gold, `4p`/`3p`/`2p` slate-white; zero-point cards unmarked), and `onPressCard`.
  - `deckStyles.ts`: `DECK_STYLES` (`classic`, `heritage`, `modern`, `jumbo`).
- **Game UI (`src/components/game/`)**:
  - `AdviceBanner.tsx` (exports `CoachPanel` and alias `AdviceBanner`)
  - `HandResultModal.tsx` (end-of-hand score breakdown + move-by-move Coach Review with clickable trick inspection, inline partner suspicion pills, + Leave Table action)
  - `ReviewTrickInspector.tsx` (inline Coach Review trick replay showing play order, prior-play table state, Reasonable Suspicion partner tells, decision-time hand/legal plays, and trick stepper)
  - `LastTrickModal.tsx` (previous completed trick inspector: lead/winner summary, ordered plays, card points, and safe role/suspect badges)
  - `LeaveMatchModal.tsx` (in-table exit modal: Keep Playing, Save & Go to Lobby, or two-step Abandon/End Match confirmation)
  - `AbandonMatchModal.tsx` (Lobby/Multiplayer confirmation modal before discarding a saved match)
  - `BotBanterBubble.tsx` (arena-level speech callout overlay clamped horizontally within the viewport with upward caret aligned to the speaking bot; shows full untruncated quotes when space permits, caps to 2 lines on compact landscape heights with hover/tap expansion, pauses auto-clear while hovered/expanded, and replays a bot's last quote when hovering its seat badge)
  - `IllegalPlayTooltip.tsx` (arena-level dark charcoal tooltip with gold border and downward caret anchored above a hovered illegal hand card, horizontally clamped, rendered with `SuitText` and `pointerEvents="none"`)
  - `PlayerSeatBadge.tsx` (fixed-height player box with stacked vertical `ultraCompact` layout on narrow phones `< 600px`, slim horizontal bar on compact landscape heights, reserved role/suspect `pillRow`, `tabular-nums`, and pointer hover callbacks for bot banter)
  - `QuickRulesModal.tsx`, `RoleBadge.tsx`, `MoveBadge.tsx`, `SoloBuryConfirmModal.tsx`, `MobileTableMenuModal.tsx`
- **Avatars & Shared UI**:
  - `src/components/avatars/PlayerAvatar.tsx`
  - `src/components/ui/AppLogo.tsx` (`APP_NAME`, `APP_SUBTITLE`, crowned sheep + `Q♣` vector logo rendered natively via `react-native-svg`; platform PNG icons in `assets/` are generated via `scripts/generate-brand-assets.mjs`), `ChessButton.tsx`, `SuitText.tsx` (colorizes suit symbols per `DeckColorMode`), `TraitSlider.tsx`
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
