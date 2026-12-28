# Engine & Rules Reference

All domain logic lives in `src/engine/` with zero React Native dependencies.

---

## Module Map

| File | Responsibility |
| :--- | :--- |
| `src/engine/types.ts` | Core types (`Card`, `CardId`, `GamePhase`, `GameState`, `HouseRules`, `PlayerConfig`, `AIPersonality`, `AdviceSuggestion`, `MoveReviewPlayContext`, `MoveReviewEntry`, `HandReviewSummary`) |
| `src/engine/cards.ts` | 32-card deck (`7`–`A`), point values, 14-card `TRUMP_RANKING`, `getSuitColors` / `getDarkSurfaceSuitColors`, seeded RNG (`createSeededRng`), `sortHand`, `countPoints`, formatting helpers |
| `src/engine/grammar.ts` | Pure TypeScript subject-verb agreement (`You` vs. named players), possessives, singular/plural inflection, name lists, dealt-log and contract-status formatting |
| `src/engine/rules.ts` | `DEFAULT_HOUSE_RULES`, `startNewHand`, `isGoingAlonePublic`, `canSeatSeeGoingAlone`, `getCallableOptions`, `analyzePrePickGoAloneWarning`, `analyzeHandForcedGoAlone`, `analyzeBuryGoAloneWarning`, `getForcedSoloCallOption`, `applyPickDecision`, `applyBury`, `applyCallDecision`, `applyCrackDecision`, `getLegalPlays`, `getIllegalPlayReasons`, `getIllegalPlayReason`, `applyPlayCard`, `advanceAfterTrick`, `scoreHand` |
| `src/engine/ai.ts` | `PERSONALITY_PRESETS`, `makePersonality`, `createDefaultPlayers`, `evaluateHandStrength`, `decidePick`, `chooseBury`, `chooseCallOption`, `decideCrack`, `assessAllyTrickSafety`, `analyzeFirstCalledSuitTrick`, `getPlayedCardKnowledge`, `getKnownVoidThreatSeats`, `getHigherAccountedCardsInSuit`, `getHigherUnseenCardsInSuit`, `countHigherTrumpsOut`, `isBossTrump`, `isBossFailCard`, `countUnseenFailCards`, `choosePlayCard` |
| `src/engine/advisor.ts` | `getStrategicAdvice(state, seat)` for live Coach hints and Auto-Sim human-seat play (accounting for played cards, promoted boss cards, known voids, trump-void threats, guaranteed diamond banking, forced called-card certainty, and cleared defenders); `getEquivalentLegalPlays` and `getInterveningAccountedCards` for hand- and history-aware equivalent card detection |
| `src/engine/coachReview.ts` | `evaluateHumanDecision` (capturing `playContext`, grading equivalent plays as `best`, using played-card knowledge for promoted bosses, known voids, guaranteed diamond banks, safe/unsafe ally schmears, forced called-card certainty, cleared defenders, concrete move-vs-best trade-offs across all phases, and warnings when feeding a suspected unrevealed partner), `summarizeHandReview`, and `buildTrickReviewSnapshot` for chronological trick replay |
| `src/engine/monteCarlo.ts` | Empirical MC calibration tables (`MC_CALIBRATION` from `scripts/monte-carlo-tune.mjs`), O(1) lookup helpers (`getPickMonteCarloStats`, `getSoloMonteCarloStats`, `getCrackMonteCarloStats`), rule-compliant imperfect-information `sampleDeterminizedHands` (with called-card seat eligibility, Picker hold-card rule, and greedy late-trick void repair), `evaluatePlayWithMonteCarlo`, and behind-the-scenes hand-over `enrichHandReviewWithMonteCarlo` (refines grades with plain-English copy and no raw MC percentages in UI) |
| `src/engine/suspicion.ts` | Pure imperfect-information partner suspicion engine (`isSuspicionApplicable`, `analyzeSuspicionThroughTrick`, `getSuspicionBeforePlay`) detecting pre-reveal schmears to the Picker, rule-based Defender clears (`cracked-hand`, `led-called-suit-non-card`, `followed-called-suit-non-card`, `void-called-suit`), and defender-elimination signals (2 of 3 others for a Defender viewer, or 3 of 4 table-wide) strictly from public play plus the viewer's own role |
| `src/engine/bots.ts` | Unified 7-bot play-style `BOT_CATALOG` (Karl/Balanced, Tim/Aggressive, Otto/Mauerer, Greta/Trump Enforcer, Klara/Schmear Artist, Loren/Partner-First, Heidi/Sharp Cracker) — every bot plays at `difficulty: 'hard'` with no ranking scores, tiers, or adaptive labels across both Solo and Online play; `getPlayerPlayStyleLabel`, `getBotPlayStyleShort`, `getOnlineExpertBotProfiles`, `pickOnlineExpertBot`, `createOnlineExpertPlayer`, `HUMAN_AVATAR_OPTIONS`, `getBotBanterLine` |
| `src/engine/banter.ts` | Pure context-accurate banter detector (`detectBanterCandidate`) enforcing crack vs. recrack, confirmed-ally-only schmears, Leaster `leasterOuch`, role-aware `winTrick`, 3P/5P & Called-Ace/Call-10/J♦ accuracy, and forced vs. voluntary solo |
| `src/engine/banterQueue.ts` | Deterministic non-overtalking chat queue (`getBanterMinReadableMs`, `getBanterDurationMs`, `enqueueBanter`, `tickBanterQueue`, `dismissActiveBanter`, `isBanterEventStale`) guaranteeing every quote stays readable before replacement with priority buffering and 150ms breathing gap |
| `src/engine/banterBank.ts` | Concise, context-filtered, personality-flavored table-talk quotes across all 13 events and 7 play styles |
| `src/engine/playerMemory.ts` | Persistent `PlayerStyleMemory` tracking Mauerer passes/wins, picking looseness, solo tendencies, cracking, schmearing, and early trump leads; `analyzePlayerStyle`, `adaptPersonalityToPlayer`, `adaptOnlineBotPersonality` (phase- and role-aware opponent-specific adaptation for online expert bots), and `sanitizePlayerStyleMemory` |
| `src/engine/tableRoles.ts` | `canUsePartnerSuspects`, `canMarkSeatAsSuspect`, `getSeatRoleIndicator`, `togglePartnerSuspect` (safe hidden-info role badges and suspect marking) |
| `src/engine/tablePace.ts` | `ANIMATION_SPEED_ORDER`, `TABLE_PACE_MS`, speed/pause formatters, `getNextAnimationSpeed`, and `resolveTrickProgressionPolicy` (auto-advance default for local games, forced auto-advance for online multiplayer) |
| `src/engine/ruleReminders.ts` | `RULE_REMINDER_IDS`, `RULE_REMINDER_CATALOG`, `resolveActiveRuleReminder`, and `getRuleReminderContent` for skippable rare-rule clarification dialogs (`leaster`, `doubler`, `crack`, `recrack`, `going-alone`, `call-ten`, `call-unknown`) |
| `src/engine/online.ts` | Shared online multiplayer types, room code/invite link helpers, preset reaction catalog, strict `validateClientGameAction` (rejects seat spoofing, `advance-trick`, invalid card IDs, and prototype pollution), `buildOnlineViewerPrivate`, and strict allowlist `sanitizeOnlineGameState` |
| `src/engine/protocol.ts` | `GameAction`, `dispatchGameAction`, `createPlayerView`, `MatchTransport` interface |
| `src/engine/matchController.ts` | `LocalMatchTransport` for Solo vs. Bots (with `LocalMatchRestoreState`) |
| `src/engine/matchSession.ts` | `ActiveMatchSnapshot` strict runtime validation (`isValidActiveMatchSnapshot` checking cards, seats, enums, bounds, and prototype-pollution keys), `hasMatchProgress`, `describeActiveMatch`, and `mergeLiveSettingsIntoMatch` |
| `src/engine/settingsValidation.ts` | `validatePersistedSettings`, `sanitizePlayerName`, `sanitizePlayerNameInput`, `sanitizeHouseRules`, `sanitizePersonality`, and `sanitizePlayerConfig` for untrusted persisted storage and player inputs |
| `src/engine/profiles.ts` | Persistable user profiles, PKCE (`S256`) + pure FIPS 180-4 SHA-256 helpers, constant-time CSRF `state`/`nonce` checks, ID token claim validation, Google avatar host allowlist, open-redirect guard, career stats, guest progress import/merge (preserving server-owned `syncVersion`), Google Play Games account linking, and profile-scoped storage key isolation |
| `src/engine/apiVersion.ts` | API & app SemVer compatibility (`CURRENT_API_VERSION`, `canonicalizeApiPath`, `evaluateClientCompatibility`, `sanitizeBuildId`, `sanitizeStoreUrl`, `formatVersionLabel`) |
| `src/engine/logging.ts` | Shared client/server structured log sanitizer and secret/token redaction (`QUERY_SECRET_RE`, `sanitizeLogText`, `isChunkLoadError`) |
| `src/engine/tableLayout.ts` | Shared responsive table geometry (`computeTableLayout`), contract status formatters (`formatContractStatus`, `formatCompactContractStatus`), and trailing replay yield helper |
| `src/engine/handResultLayout.ts` | Pure content-aware 4-tier density budget (`computeHandResultLayout`, `formatHandResultReasons`) for `HandResultModal` Summary so all real-game optional sections fit without scrolling across mobile/desktop viewports (including Gecko safety buffer) |
| `src/engine/profileSync.ts` | Pure 3-way profile sync reconciliation (`ProfileSyncBaseline`, `validateSyncBaseline`, `mergeCareerStatsThreeWay`, `mergePlayerMemoryThreeWay`, `mergeSettingsThreeWay`, `mergeActiveMatchThreeWay`, `reconcileProfileConflict`, `shouldPushLocalOverEmptyServer`) so concurrent multi-browser/tab edits merge without losing hands or rating |

---

## Key Sheepshead Invariants

- **Deck & Points**: 32 cards (`7`–`A` across 4 suits), totaling **120 points** (`A=11`, `10=10`, `K=4`, `Q=3`, `J=2`, `9/8/7=0`).
- **Trump Hierarchy (`TRUMP_RANKING`)**: `Q♣ > Q♠ > Q♥ > Q♦ > J♣ > J♠ > J♥ > J♦ > A♦ > 10♦ > K♦ > 9♦ > 8♦ > 7♦` (14 trumps, 18 fail cards across Clubs/Spades/Hearts).
- **Legal Play Rules (`getLegalPlays`)**:
  - Must follow `leadEffectiveSuit` (`'trump'` or fail suit `'clubs' | 'spades' | 'hearts'`).
  - In Called Ace mode: partner holding the called card must play it when that suit is led, cannot slough it off-suit, and picker must retain a hold card of the called suit until the called suit is led (unless no other legal play exists).
  - **Call-10 Fallback (`allowCallTen`)**: Only triggers when the picker holds **all 3 fail Aces** (`A♣`, `A♠`, `A♥`) across hand + bury.
  - **Unknown / Card Under (`allowUnknown`, optional house rule, default `false`)**: Aligned with `sheepsheadclub.com/card-under.html`. In 5-player Called Ace mode, when the picker has no standard callable Ace, does **not** hold all 3 fail Aces, and holds **at least 1 fail card** (all-trump hands must go alone), they may call the Ace of a fail suit they are void in by placing 1 **fail (non-trump)** card face-down (`underCardId`) as their Card Under. The human player's default selection (`chooseDefaultUnderCard`) picks the cheapest fail card (`points`, then rank `7 < 8 < 9 < K < 10 < A`). The picker may lead it at any time as a lead of the called suit, must hold it off-suit until the called suit is led, and must play it on the first lead of that suit (or on the final trick if never led). It is always marked `isCardUnder: true` and cannot win that trick (counts as lowest card of the called suit), though its points still count. Monte Carlo simulations (`node scripts/monte-carlo-tune.mjs --card-under`) drive bot behavior: bots place their cheapest fail card under, pick the void suit with the fewest buried cards (tie-break: fewest buried points), avoid leading Card Under early before bleeding trump, and go alone with `3Q+5T` when only Unknown options exist (`+1.63` EV, `z=15.93`).
  - `getCallableOptions` forbids calling any card that was buried by the picker; in Jack of Diamonds (`J♦`) mode, there is **no calling phase** (`getCallableOptions` returns `[]`), the `J♦` holder is automatically the secret partner, and holding or burying `J♦` puts the picker into a **silent solo** (`goingAlone: true`, `partnerRevealed: false` until the picker plays `J♦` or `hand-over`). `isGoingAlonePublic` and `canSeatSeeGoingAlone` enforce zero leaks across views, UI badges, contract status, AI defenders, suspicion, banter, online snapshots, and server events; `analyzePrePickGoAloneWarning`, `analyzeHandForcedGoAlone`, and `analyzeBuryGoAloneWarning` detect risky/forced solo hands for both Called Ace and `J♦` modes.
- **Hidden Partner Identity**:
  - `partnerSeat` remains hidden (`partnerRevealed === false`) until the called partner card is played or `hand-over`.
  - `tableRoles.ts` enforces that neither `getSeatRoleIndicator` nor suspect marking leaks `partnerSeat` early (and prevents marking the picker or viewer, or using suspects if the viewer is the secret partner).
- **Cracking Eligibility**: Only Defenders who have not passed during picking may crack. Passed seats are omitted from `crackingQueue` (and the secret partner stays in the queue to avoid leaking hidden identity, though cracking is blocked for them). If the dealer picks after every other seat passes, the cracking phase is skipped and play begins immediately. `applyCrackDecision` also rejects crack attempts from passed seats or the secret partner. In offline solo bot play (`LocalMatchTransport`), the human viewer's cracking turn is automatically skipped when they are the secret partner (since they cannot crack and bots do not read timing tells), whereas bot secret partners and online multiplayer keep the partner turn to avoid leaking hidden identity.
- **Zero-Sum Scoring (`scoreHand`)**: `seatDeltas` across all players always sum to `0`. Supports Called Ace / Jack of Diamonds (`J♦`, silent solo if picker holds or buries `J♦`), Go Alone, Leasters (all pass, lowest points among trick-takers wins, blind goes to last trick winner), Doublers (2x multiplier redeal), Cracking (2x) / Recracking (4x), Schneider (2x for <31 pts), No-Tricker / Schwarz (3x for 0 tricks), and Double on the Bump (optional 2x when the picker side loses).

---

## Testing & Simulation

- **Test config (`tsconfig.test.json`)**: Compiles `src/engine/**/*.ts` to `.test-dist/` with CommonJS output.
- **Run unit tests**: `npm.cmd test` runs `tsc -p tsconfig.test.json && node --test .test-dist/engine/__tests__/*.test.js`.
- **Test files (`src/engine/__tests__/`)**:
  - `rules.test.ts`
  - `ai.test.ts`
  - `chess_alignment.test.ts`
  - `grammar.test.ts`
  - `matchSession.test.ts`
  - `table_roles.test.ts`
  - `table_pace.test.ts`
  - `sounds.test.ts`
  - `security.test.ts`
  - `ruleReminders.test.ts`
  - `suspicion.test.ts`
  - `adaptive_and_banter.test.ts`
  - `monteCarlo.test.ts`
  - `profiles.test.ts`
  - `profileSync.test.ts`
  - `apiVersion.test.ts`
  - `logging.test.ts`
  - `online.test.ts`
  - `playerNames.test.ts`
  - `tableLayout.test.ts`
  - `handResultLayout.test.ts`
- **Game simulator**: `npm.cmd run simulate` executes `scripts/simulate-game.mjs` against the compiled engine.
- **RNG & Security**: `cards.ts` provides `createSecureRng` / `secureRandomInt` using `globalThis.crypto.getRandomValues` with rejection sampling (with `Math.random` fallback if Web Crypto is unavailable). `security.test.ts` verifies name sanitization, tampered settings/snapshot validation, prototype-pollution guards, and CSPRNG shuffle invariants.

- `playerNames.ts` � `disambiguateNames` / `disambiguatePlayers`: players sharing a name (case-insensitive) get numeric suffixes (`Sam (1)`, `Sam (2)`); first `You` stays second-person. Applied in `play.tsx` `activePlayers` and previewed in Settings.
