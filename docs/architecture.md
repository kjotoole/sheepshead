# Architecture

The Sheepshead Fold is a cross-platform React Native + Expo (SDK 58, TypeScript) app structured into three layers:

1. **Pure Game Engine (`src/engine/`)**: Immutable state machine, 32-card rules, scoring, AI, strategic advisor, coach review, and hidden-information view projections. Zero React or React Native dependencies—tested directly with Node's test runner.
2. **Match Transport (`src/engine/protocol.ts`, `src/engine/matchController.ts`)**: `MatchTransport` interface decoupling UI screens from how actions are dispatched. `LocalMatchTransport` drives `'solo-bots'` mode in-memory alongside the remote authoritative multiplayer room service.
3. **UI & Persistence (`src/app/`, `src/components/`, `src/state/`)**: Expo Router screens, `GameSettingsContext` and `ActiveMatchContext` (`AsyncStorage`), SVG card rendering, and pooled `expo-audio` sound effects.

---

## `GamePhase` State Machine

Defined in `src/engine/types.ts` and driven by `src/engine/rules.ts`:

```text
startNewHand() ─▶ picking
                    ├─ (all pass + allPassRule === 'leasters') ──▶ playing
                    ├─ (all pass + allPassRule === 'doublers') ──▶ hand-over (2x redeal)
                    └─ (someone picks) ──▶ burying
                                             ├─ (3-player) ──▶ beginPostCallPhase
                                             ├─ (5P J♦ mode) ─▶ beginPostCallPhase
                                             └─ (5P Called Ace) ──▶ calling ──▶ beginPostCallPhase
                                                                              ├─ (allowCracking) ──▶ cracking ──▶ playing
                                                                              └─ (!allowCracking) ──────────────▶ playing

playing ──(all seats play)──▶ trick-over ──(advance-trick)──┬─(more tricks)──▶ playing
                                                            └─(last trick)───▶ hand-over
```

- 5-player hands deal 6 cards each + 2-card blind (6 tricks total).
- 3-player hands deal 10 cards each + 2-card blind (10 tricks total) and skip `calling`.

---

## Actions & Pure Reducer (`src/engine/protocol.ts`)

All mutations go through `dispatchGameAction(state, action, opts?)` handling the `GameAction` union:

- `pick` (`seat`, `pick`) → `applyPickDecision`
- `bury` (`seat`, `cardIds`) → `applyBury`
- `call` (`seat`, `option`) → `applyCallDecision`
- `crack` (`seat`, `crack`) → `applyCrackDecision`
- `play-card` (`seat`, `cardId`) → `applyPlayCard`
- `advance-trick` → `advanceAfterTrick`
- `start-next-hand` → `startNewHand` (carries `doublerMultiplier` on Doubler redeals)

---

## Hidden-Information & Transport Boundaries

- **`createPlayerView(state, viewerSeat)` & `getPlayerHandSlots(state, viewerSeat)` (`src/engine/protocol.ts`)**: `createPlayerView` returns `PlayerGameView` (`viewerHand`, `opponentSeats` ordered clockwise from `viewerSeat`, `handCounts`, `canSeePartner`, `canSeeBuried`, `isViewerTurn`, `legalPlayIds`). `getPlayerHandSlots` returns all cards in the viewer's hand locked in sorted slot positions with `played: boolean` so played cards render in-place empty halo frames without shifting or resizing the hand.
  - `isViewerTurn` is `false` during `'trick-over'` and `'hand-over'`.
- **`LocalMatchTransport` (`src/engine/matchController.ts`)**:
  - Exposes `capabilities: MatchCapabilities`:
    - `solo-bots`: `supportsCoachLive: true`, `supportsAutoSim: true`, `supportsBotBanter: true`, `supportsManualTrickAdvance: true`, `isAuthoritativeRemote: false`
    - `online-multiplayer` / authoritative remote transports set `supportsManualTrickAdvance: false` and `isAuthoritativeRemote: true`.
  - **Snapshot Restore & Partner Crack Skip**: `LocalMatchTransport` accepts an optional `LocalMatchRestoreState` constructor argument to restore a saved solo `ActiveMatchSnapshot` mid-hand, and automatically skips the human viewer's cracking turn when the viewer is the secret partner (on both `dispatch` and snapshot restore) since they cannot crack and bots do not read timing tells.

- **`OnlineTableView` (`src/components/game/OnlineTableView.tsx`) & Authoritative Rooms (`server/roomService.mjs`)**:
  - When `play.tsx` receives `?mode=online-multiplayer&code=...`, it delegates directly to `OnlineTableView` (isolated from `LocalMatchTransport`, `ActiveMatchContext`, `CoachPanel`, and `Auto-Sim`).
  - Rooms live in `rooms/{roomCode}` (Firestore Native Mode with `currentDocument.updateTime` optimistic concurrency, plus atomic file & memory adapters) with CSPRNG 10-character room codes, SHA-256-hashed + AES-256-GCM-encrypted 192-bit `inviteToken`s (decrypted for the host only), CSPRNG deals (`crypto.randomInt`), batched bot-chain precomputation (`recentEvents`), server-driven long-polling (`GET /api/rooms/:code?sinceVersion=N&waitMs=8000` with in-process wakeup notifications), idempotent action retries (`clientActionId`), configurable turn timer auto-play (`0/30/60/120s`), and chess.com-style disconnect detection with a **60-second per-game disconnect bank** (turn clock pauses while disconnected, bot takes over at 0s, and the human can return via `POST /api/rooms/:code/reclaim` with a table-wide notice and **0s** remaining disconnect bank).
  - **Play-Style Online Bots**: Empty seats and disconnect/leave substitutes randomly sample with replacement (CSPRNG) from the same unified 7-bot play-style roster as Solo play (`pickOnlineExpertBot` / `resolveBotDisplayName` / `createOnlineExpertPlayer`, all `difficulty: 'hard'`, slight deterministic style variation, unique alternate names across 7×4 primary+alternate names when archetypes repeat or collide with human names, exposing `playStyleLabel` on public seats).
  - Every room response passes through strict allowlist projection `sanitizeOnlineGameState` (`src/engine/online.ts`): opponent `hands` are always `[]` (only `handCounts` sent), `blind` is always `[]`, `buried` is hidden from non-pickers until `hand-over`, `partnerSeat` is `null` for non-partners until revealed, and `calledCard.underCardId` is stripped until played or `hand-over`. Completed hands are recorded via `room.handTape` and archived server-side per human owner in `profiles/{profileId}/handHistory`, are never exposed on `OnlineRoomView` during live games, and are withheld from `GET /api/history` and `GET /api/history/:handId` until the online game ends (`closed` or expired) or the player permanently leaves the room (`POST /api/rooms/:code/leave`).

---

## Table Loop & Timers (`src/app/play.tsx`)

- **`PlayScreen` → `PlayTable` & Rule Locking**: `PlayScreen` waits for `GameSettingsContext` and `ActiveMatchContext` hydration, resolves a session (`resume=1` or matching `activeMatch` vs. `fresh=1&nonce=...`), and keys `PlayTable` by stable `matchId`. Active matches lock core rules (`playerCount`, `partnerRule`, `allPassRule`, `allowCracking`) and `localSeats` via `mergeLiveSettingsIntoMatch` (`src/engine/matchSession.ts`), so Settings edits apply to the next new match without interrupting or resetting the current game.
- **Auto-Save & Leave Protection (`usePreventRemove`, `useIsFocused`)**:
  - `PlayTable` auto-saves `ActiveMatchSnapshot` to `ActiveMatchContext` (`'sheepshead_club_active_match_v1'`) on state/review changes (flushing immediately for new matches, `matchId` changes, `hand-over`, `Save & Go to Lobby`, `visibilitychange`/`pagehide`/`beforeunload`, native backgrounding, and unexpected unmount unless explicitly abandoned). Mid-hand updates use a 150ms local debounce. `isValidActiveMatchSnapshot` accepts the exact `currentTrick.plays` mirror of `completedTricks[last].plays` produced by `advanceAfterTrick` at `hand-over`, and `AuthContext` never lets a null server match clear a newer in-progress local match.
  - On native (`Platform.OS !== 'web'`), `usePreventRemove(Platform.OS !== 'web' && !isExiting, handlePreventRemove)` and `gestureEnabled: false` on `play` intercept back navigation and gestures: dismissing open table modals first, returning from `ReviewTrickInspector` back to the saved scroll position in `HandResultModal`'s Coach Review tab (preserving the active tab if `LeaveMatchModal` is opened and dismissed on the same hand), or opening `LeaveMatchModal` (`Keep Playing`, `Save & Go to Lobby`, or two-step `Abandon Match`). On web, `src/utils/soloBackGuard.ts` uses pure browser detection, arms a capture-phase `popstate` history guard (`sheepshead-solo-guard` with rotating token) immediately with the target `/play` URL from every solo entry route (`index`, `multiplayer`, `profile`, `settings`, `training`), suspends cleanly while focused on child routes like `/settings?from=play`, re-arms on delayed `replaceState` wipes (`150ms`/`350ms` rechecks) and user gestures (`pointerdown`, `click`, `touchend`, `keydown`), intercepts skipped guard entries and rapid consecutive Back taps without disarming, replays Back presses that arrive during lazy `/play` loading, routes Trick Inspector Back back to Coach Review before opening `LeaveMatchModal`, and unwinds cleanly on `Save & Go to Lobby` or `Abandon Match`.
  - `useIsFocused()`, `showLeaveModal`, and `showMobileMenu` pause CPU turns, Auto-Advance, and Auto-Sim timers alongside `lastTrickModalVisible`, `soloBuryModalVisible`, and `shouldPromptRuleReminder` (rare-rule clarification dialogs for Leasters, Doublers, Cracking, Recracking, Going Alone, Call-10, and Unknown / Card Under). `showMobileMenu` also pauses banter auto-clear and dismisses before Leave Match on `Esc`/native back.
- **Web Keyboard Shortcuts (`src/app/play.tsx`)**: Desktop web supports `1`–`9`/`0` to select/play card slots, `Space`/`Enter` to advance `trick-over` or deal the next hand on `hand-over`, `P`/`X` to pick/pass, `H` for Coach hint (in `hints` mode), `L` for Last Trick, `R` for Quick Rules, `M` to mute, and `Esc` to dismiss modals or open Leave Match. Shortcuts ignore focused text inputs.
- **Reduced Motion & Double-Tap Guards (`src/app/play.tsx`)**: `AnimatedTrickCard` honors `AccessibilityInfo.isReduceMotionEnabled()` / `reduceMotionChanged`, and human action handlers verify live `transport.getState()` phase/turn/legality before dispatching.
- **`TABLE_PACE_MS` & `resolveTrickProgressionPolicy` (`src/engine/tablePace.ts`)**: Maps `settings.animationSpeed` (`fast` / `normal` / `relaxed`) to `{ cpu, trick }` delays (`320/800`, `640/1600`, `1000/2600` ms).
- **Important Timer Invariant (`useEffect` in `PlayTable`)**:
  - `allowSim = transport.capabilities.supportsAutoSim && autoPlay`
  - `trickPolicy = resolveTrickProgressionPolicy(...)`
  - **Offline/local games (`solo-bots`)**: default to `autoAdvanceTricks: true` so completed tricks pause for `trickPolicy.trickDelayMs` before advancing automatically; players can toggle `Auto ✓` / `Manual` (wait until clicking) and cycle `Fast` / `Normal` / `Relaxed` either in the trick header or in Settings.
  - **Online multiplayer (`mode === 'online-multiplayer'`, `isAuthoritativeRemote: true`, or `supportsManualTrickAdvance: false`)**: always auto-advances at the shared `TABLE_PACE_MS.normal.trick` delay, hides the manual/pace toggles, and disables felt-tap / keyboard skip (`canSkipTrickWait: false`).
  - **`hand-over` only auto-advances when `allowSim` is true** (so `HandResultModal` stays open for score and Coach review).
  - Opening `LastTrickModal` (`lastTrickModalVisible`) pauses CPU turns, Auto-Advance, and Auto-Sim timers until dismissed.
  - When `trickPolicy.shouldAutoAdvanceTrick` is false, `trick-over` waits indefinitely for an explicit tap (`handleAdvanceTrick`).
- **Full-Area Trick Continuation & Fixed Sizing (`feltOval` in `src/app/play.tsx`)**:
  - During `trick-over` when `trickPolicy.canSkipTrickWait` is true, a sibling `<Pressable>` (`feltTapOverlay`) fills `feltOval` beneath `trickBox` (`pointerEvents="box-none"`). Tapping any empty felt, header text, or status cue triggers `handleAdvanceTrick`, while `trickHeader`'s `Auto ✓` / `Manual` and pace toggles (`pointerEvents="auto"`) and `AnimatedTrickCard` (`pointerEvents="auto"` + responder block on non-suspect cards) intercept their own taps so card taps never clear the trick.
  - `feltOval` locks to `feltOvalFixedHeight` during `playing`/`trick-over` (derived from `trickHeaderHeight`, `trickCardsAreaHeight`, `trickFooterHeight`, and chrome padding) and `nonTrickFeltMinHeight` during non-trick phases. Paired with fixed-height `trickRoleSlot`, `trickFooterSlot`, `tickerSlot` (kept mounted with `opacity: 0` during mobile `trick-over`), `coachSlot`, and `humanHeaderRow`, the middle box never shifts when the last card is played.
