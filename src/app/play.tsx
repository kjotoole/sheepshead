import { useIsFocused, useLocalSearchParams, usePreventRemove } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { DECK_STYLES } from '../components/cards/deckStyles';
import { AcademyTableView } from '../components/game/AcademyTableView';
import { CoachPanel } from '../components/game/AdviceBanner';
import {
  BotBanterBubble,
  RectLayout,
} from '../components/game/BotBanterBubble';
import { HandResultModal } from '../components/game/HandResultModal';
import { IllegalPlayTooltip } from '../components/game/IllegalPlayTooltip';
import { LastTrickModal } from '../components/game/LastTrickModal';
import { OnlineTableView } from '../components/game/OnlineTableView';
import { PlayerSeatBadge } from '../components/game/PlayerSeatBadge';
import { LeaveMatchModal } from '../components/game/LeaveMatchModal';
import { MobileTableMenuModal } from '../components/game/MobileTableMenuModal';
import { PlayerHandFan } from '../components/game/PlayerHandFan';
import { QuickRulesModal } from '../components/game/QuickRulesModal';
import { RuleReminderModal } from '../components/game/RuleReminderModal';
import { SoloBuryConfirmModal } from '../components/game/SoloBuryConfirmModal';
import { SoloPickConfirmModal } from '../components/game/SoloPickConfirmModal';
import { FeltPhasePrompt, TableActionDock } from '../components/game/TablePhaseControls';
import { TrickCardsGrid } from '../components/game/TrickCardsGrid';
import { Heading } from '../components/ui/Heading';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import { SuitText } from '../components/ui/SuitText';
import {
  getCoachModeIconName,
  getSoundIconName,
  getTalkIconName,
} from '../utils/sheepsheadIcons';
import { getStrategicAdvice } from '../engine/advisor';
import {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  decideCrack,
  decidePick,
  makePersonality,
} from '../engine/ai';
import {
  BotBanterContext,
  BotBanterEvent,
  detectBanterCandidate,
} from '../engine/banter';
import {
  BanterQueueState,
  createInitialBanterQueue,
  dismissActiveBanter,
  enqueueBanter,
  getNextBanterTickDelayMs,
  tickBanterQueue,
} from '../engine/banterQueue';
import {
  chooseBotBury,
  chooseBotCallOption,
  chooseBotCrack,
  chooseBotPick,
  chooseBotPlayCard,
} from '../engine/botSearch';
import {
  createRandomSoloPlayers,
  getBotBanterLine,
} from '../engine/bots';
import {
  enrichHandReviewWithMonteCarlo,
  ReviewDecisionSnapshot,
} from '../engine/monteCarlo';
import {
  createEmptyHandObservation,
  HandStyleObservation,
  PlayerHandHighlight,
  recordBuryObservation,
  recordCrackObservation,
  recordPickDecisionObservation,
  recordPlayObservation,
} from '../engine/playerMemory';
import {
  getRuleReminderContent,
  makeHandReminderKey,
  resolveActiveRuleReminder,
  RuleReminderId,
} from '../engine/ruleReminders';
import { countPoints, getCard } from '../engine/cards';
import {
  formatSubjectVerb,
  objectName,
} from '../engine/grammar';
import { evaluateHumanDecision, summarizeHandReview } from '../engine/coachReview';
import {
  appendActionToHandTape,
  buildCompletedHandRecordFromTape,
  canCreateHandTape,
  createInProgressHandTape,
} from '../engine/handHistory';
import type { InProgressHandTape } from '../engine/handHistoryMeta';
import { LocalMatchTransport } from '../engine/matchController';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  ActiveMatchMode,
  ActiveMatchSnapshot,
  describeActiveMatch,
  mergeLiveSettingsIntoMatch,
} from '../engine/matchSession';
import { createPlayerView, GameAction, getPlayerHandSlots } from '../engine/protocol';
import {
  analyzeBuryGoAloneWarning,
  analyzePrePickGoAloneWarning,
  canSeatSeeGoingAlone,
  chooseDefaultUnderCard,
  getCallableOptions,
  getForcedSoloCallOption,
  isGoingAlonePublic,
} from '../engine/rules';
import {
  canMarkSeatAsSuspect,
  togglePartnerSuspect,
} from '../engine/tableRoles';
import {
  computeTableLayout,
  formatCompactContractStatus,
  formatContractStatus,
} from '../engine/tableLayout';
import {
  formatAnimationSpeedLabel,
  formatTrickPauseLabel,
  getNextAnimationSpeed,
  resolveTrickProgressionPolicy,
  TABLE_PACE_MS,
} from '../engine/tablePace';
import {
  CallOption,
  CardId,
  GameState,
  MoveReviewEntry,
} from '../engine/types';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { disambiguatePlayers } from '../engine/playerNames';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import {
  dismissToRoute,
  getPrefetchPressProps,
  pushRoute,
  useWarmRoutes,
} from '../utils/appNavigation';
import {
  triggerLightHaptic,
  triggerMediumHaptic,
  triggerSuccessHaptic,
} from '../utils/haptics';
import {
  cancelSoundSequences,
  playDealBurst,
  playShuffleAndDeal,
  playSound,
} from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';
import { saveHandHistoryRecord } from '../utils/handHistoryStore';
import { isImeComposingEvent } from '../utils/webA11y';
import {
  disarmSoloBackGuard,
  hasSoloGuardHistoryState,
  isAtSoloTableUrl,
  registerSoloBackHandler,
  suspendSoloBackGuard,
} from '../utils/soloBackGuard';

const AUTO_COACH_PERSONALITY = makePersonality('balanced', 'hard');

type ResolvedSession = {
  matchId: string;
  mode: ActiveMatchMode;
  initialSnapshot: ActiveMatchSnapshot | null;
};

function resolveSession(params: {
  activeMatch: ActiveMatchSnapshot | null;
  createMatchId: () => string;
  modeParam?: string;
  resumeParam?: string;
  freshParam?: string;
}): ResolvedSession {
  const { activeMatch, createMatchId, modeParam, resumeParam, freshParam } = params;
  const requestedMode: ActiveMatchMode = 'solo-bots';

  if (freshParam === '1') {
    return {
      matchId: createMatchId(),
      mode: requestedMode,
      initialSnapshot: null,
    };
  }

  if (resumeParam === '1' && activeMatch) {
    return {
      matchId: activeMatch.matchId,
      mode: activeMatch.mode,
      initialSnapshot: activeMatch,
    };
  }

  if (activeMatch && (!modeParam || modeParam === activeMatch.mode)) {
    return {
      matchId: activeMatch.matchId,
      mode: activeMatch.mode,
      initialSnapshot: activeMatch,
    };
  }

  return {
    matchId: createMatchId(),
    mode: requestedMode,
    initialSnapshot: null,
  };
}

function PlaySessionResolver({
  activeMatch,
  createMatchId,
  modeParam,
  resumeParam,
  freshParam,
}: {
  activeMatch: ActiveMatchSnapshot | null;
  createMatchId: () => string;
  modeParam?: string;
  resumeParam?: string;
  freshParam?: string;
}) {
  const [session] = useState<ResolvedSession>(() =>
    resolveSession({
      activeMatch,
      createMatchId,
      modeParam,
      resumeParam,
      freshParam,
    }),
  );

  return (
    <PlayTable
      key={session.matchId}
      matchId={session.matchId}
      mode={session.mode}
      initialSnapshot={session.initialSnapshot}
    />
  );
}

export default function PlayScreen() {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { hydrated: settingsHydrated } = useGameSettings();
  const { activeMatch, hydrated: matchHydrated, createMatchId } = useActiveMatch();
  const params = useLocalSearchParams<{
    mode?: string;
    resume?: string;
    fresh?: string;
    nonce?: string;
    code?: string;
    lesson?: string;
  }>();
  const isAcademy = params.mode === 'academy';
  usePageTitle(isAcademy ? 'Academy | The Sheepshead Fold' : 'Play | The Sheepshead Fold');
  useWarmRoutes(
    isAcademy ? ['play'] : ['play'],
    isAcademy ? ['settings', 'home', 'academy-bundle'] : ['settings', 'home', 'academy-bundle'],
  );

  if (!settingsHydrated || !matchHydrated) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View role="main" style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={THEME.accentEmeraldText} />
          <Text style={styles.loadingText}>Preparing table…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (isAcademy) {
    const safeLesson = typeof params.lesson === 'string' ? params.lesson : undefined;
    return <AcademyTableView key={safeLesson ?? 'academy'} initialLessonId={safeLesson} />;
  }

  if (params.mode === 'online-multiplayer') {
    const safeCode = typeof params.code === 'string' ? params.code : '';
    return <OnlineTableView key={safeCode} roomCode={safeCode} />;
  }

  const safeNonce =
    typeof params.nonce === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(params.nonce)
      ? params.nonce
      : '0';
  const sessionKey = params.fresh === '1' ? `fresh-${safeNonce}` : 'active';

  return (
    <PlaySessionResolver
      key={sessionKey}
      activeMatch={activeMatch}
      createMatchId={createMatchId}
      modeParam={params.mode}
      resumeParam={params.resume}
      freshParam={params.fresh}
    />
  );
}

function PlayTable({
  matchId,
  mode,
  initialSnapshot,
}: {
  matchId: string;
  mode: ActiveMatchMode;
  initialSnapshot: ActiveMatchSnapshot | null;
}) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const {
    settings,
    toggleTips,
    toggleSound,
    toggleBotBanter,
    setDeckStyle,
    setAnimationSpeed,
    toggleAutoAdvanceTricks,
    setConfirmSoloBury,
    setRuleReminderEnabled,
    recordHandMemory,
  } = useGameSettings();
  const { saveActiveMatch, flushActiveMatch, clearActiveMatch } = useActiveMatch();
  const { activeProfile, isAuthenticated, recordProfileHandResult } = useAuth();
  const isFocused = useIsFocused();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isMobile = width < 600;
  const isVeryNarrow = width < 420;
  const isWide = width >= 820;
  const isShort = height < 790;
  const isVeryShort = height < 680;
  const isLandscapeShort = height < 520;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => {
        if (active) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (enabled) => {
      setReduceMotion(Boolean(enabled));
    });
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  const activePlayers = useMemo(() => {
    return disambiguatePlayers(settings.players);
  }, [settings.players]);

  const localSeats = useMemo(() => {
    if (initialSnapshot) {
      return initialSnapshot.localSeats;
    }
    return [0];
  }, [initialSnapshot]);

  const [transport] = useState(
    () =>
      new LocalMatchTransport(
        {
          mode,
          players: initialSnapshot
            ? initialSnapshot.state.players
            : createRandomSoloPlayers({
                playerCount: settings.rules.playerCount,
                humanPlayer: settings.players[0],
              }),
          rules: initialSnapshot ? initialSnapshot.state.rules : settings.rules,
          localSeats,
        },
        undefined,
        initialSnapshot
          ? {
              state: initialSnapshot.state,
              viewerSeat: initialSnapshot.viewerSeat,
            }
          : undefined,
      ),
  );

  const [state, setState] = useState<GameState>(() => transport.getState());
  const [selectedBuryIds, setSelectedBuryIds] = useState<CardId[]>([]);
  const [pendingSoloBuryIds, setPendingSoloBuryIds] = useState<[CardId, CardId] | null>(null);
  const [pendingPickConfirm, setPendingPickConfirm] = useState(false);
  const [pendingUnknownOption, setPendingUnknownOption] = useState<CallOption | null>(null);
  const [selectedUnderCardId, setSelectedUnderCardId] = useState<CardId | null>(null);
  const [dismissedReminderKeys, setDismissedReminderKeys] = useState<string[]>([]);
  const [suspectsState, setSuspectsState] = useState<{
    handNumber: number;
    byViewer: Record<number, number[]>;
  }>(() => initialSnapshot?.suspectsState ?? { handNumber: state.handNumber, byViewer: {} });
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showLastTrickModal, setShowLastTrickModal] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const [hintTurnKey, setHintTurnKey] = useState<string | null>(null);
  const [handReviewEntries, setHandReviewEntries] = useState<MoveReviewEntry[]>(
    () => initialSnapshot?.handReviewEntries ?? [],
  );
  const [lastMoveReview, setLastMoveReview] = useState<MoveReviewEntry | null>(
    () => initialSnapshot?.lastMoveReview ?? null,
  );
  const [banterQueue, setBanterQueue] = useState<BanterQueueState>(() =>
    createInitialBanterQueue(),
  );
  const botBanter = banterQueue.active;
  const [lastBanterBySeat, setLastBanterBySeat] = useState<Record<number, string>>({});
  const [hoveredBanterSeat, setHoveredBanterSeat] = useState<number | null>(null);
  const [isBanterBubbleHovered, setIsBanterBubbleHovered] = useState(false);
  const [expandedBanterId, setExpandedBanterId] = useState<string | null>(null);
  const [opponentsRowLayout, setOpponentsRowLayout] = useState<RectLayout | null>(null);
  const [opponentSeatLayouts, setOpponentSeatLayouts] = useState<Record<number, RectLayout>>({});
  const [hoveredHandCardId, setHoveredHandCardId] = useState<CardId | null>(null);
  const [humanZoneLayout, setHumanZoneLayout] = useState<RectLayout | null>(null);
  const [handFanLayout, setHandFanLayout] = useState<RectLayout | null>(null);
  const [handSlotLayouts, setHandSlotLayouts] = useState<Partial<Record<CardId, RectLayout>>>({});

  const announcedHandRef = useRef<number>(
    initialSnapshot?.state.phase === 'hand-over' ? initialSnapshot.state.handNumber : 0,
  );
  const initialResumedHandRef = useRef<number | null>(
    initialSnapshot ? initialSnapshot.state.handNumber : null,
  );
  const isExitingRef = useRef(false);
  const abandonedRef = useRef(false);
  const leaveModalOpenedAtRef = useRef(0);
  const handResultBackRef = useRef<(() => boolean) | null>(null);
  const disablePreventionRef = useRef<() => void>(() => {});
  const exitNavTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitPopCleanupRef = useRef<(() => void) | null>(null);
  const isFocusedRef = useRef(isFocused);
  useEffect(() => {
    isFocusedRef.current = isFocused;
  }, [isFocused]);
  useEffect(() => {
    return () => {
      if (exitNavTimerRef.current) {
        clearTimeout(exitNavTimerRef.current);
        exitNavTimerRef.current = null;
      }
      if (exitPopCleanupRef.current) {
        exitPopCleanupRef.current();
        exitPopCleanupRef.current = null;
      }
    };
  }, []);
  const banterCounterRef = useRef<number>(1);
  const showBotBanterRef = useRef<boolean>(settings.showBotBanter);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const banterTickAtRef = useRef<number>(0);
  const reviewSnapshotsRef = useRef<ReviewDecisionSnapshot[]>([]);
  const handReviewEntriesRef = useRef<MoveReviewEntry[]>(
    initialSnapshot?.handReviewEntries ?? [],
  );
  const handTapeRef = useRef<InProgressHandTape | null>(
    initialSnapshot?.handTape
      ? initialSnapshot.handTape
      : canCreateHandTape(transport.getState())
        ? createInProgressHandTape(transport.getState())
        : null,
  );
  const archivedHandRef = useRef<number>(
    initialSnapshot?.state.phase === 'hand-over' ? initialSnapshot.state.handNumber : 0,
  );
  const handStyleObsRef = useRef<HandStyleObservation>(createEmptyHandObservation(0));
  const currentTurnKey = `${state.handNumber}-${state.phase}-${state.turnSeat}-${state.currentTrick.plays.length}`;
  const hintRequested = hintTurnKey === currentTurnKey;
  const viewerSeat = transport.getViewerSeat();
  const lastCompletedTrick =
    state.completedTricks.length > 0
      ? state.completedTricks[state.completedTricks.length - 1]
      : null;
  const lastTrickModalVisible =
    showLastTrickModal &&
    lastCompletedTrick !== null &&
    state.phase !== 'hand-over';

  // Subscribe to MatchTransport state stream
  useEffect(() => {
    const unsub = transport.subscribe((next) => {
      setState(next);
    });
    return () => {
      unsub();
    };
  }, [transport]);

  // Keep transport players & safe rules synced with live settings without mutating structural match rules
  useEffect(() => {
    const cur = transport.getState();
    const merged = mergeLiveSettingsIntoMatch({
      matchPlayers: cur.players,
      matchRules: cur.rules,
      livePlayers: activePlayers,
      liveRules: settings.rules,
      mode,
      localSeats,
    });
    transport.syncConfig(merged.players, merged.rules);
  }, [transport, activePlayers, settings.rules, mode, localSeats]);

  useEffect(() => {
    handReviewEntriesRef.current = handReviewEntries;
  }, [handReviewEntries]);

  const buildSnapshot = useCallback((): ActiveMatchSnapshot => {
    const tape = handTapeRef.current;
    return {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId,
      mode,
      localSeats,
      viewerSeat: transport.getViewerSeat(),
      state: transport.getState(),
      handReviewEntries,
      lastMoveReview,
      suspectsState,
      ratingChange: null,
      ...(tape ? { handTape: tape } : {}),
      savedAt: Date.now(),
    };
  }, [transport, matchId, mode, localSeats, handReviewEntries, lastMoveReview, suspectsState]);

  const buildSnapshotRef = useRef(buildSnapshot);
  const saveActiveMatchRef = useRef(saveActiveMatch);
  const flushActiveMatchRef = useRef(flushActiveMatch);
  useEffect(() => {
    buildSnapshotRef.current = buildSnapshot;
    saveActiveMatchRef.current = saveActiveMatch;
    flushActiveMatchRef.current = flushActiveMatch;
  }, [buildSnapshot, saveActiveMatch, flushActiveMatch]);

  // Safety net: guarantee the match stays resumable even on unexpected unmount/navigation
  // and clear any lingering web back-guard if PlayTable unmounts outside exitToLobby.
  useEffect(() => {
    return () => {
      if (!abandonedRef.current) {
        saveActiveMatchRef.current(buildSnapshotRef.current(), { immediate: true });
        flushActiveMatchRef.current();
      }
      if (Platform.OS === 'web' && !isAtSoloTableUrl()) {
        disarmSoloBackGuard();
      }
    };
  }, []);

  const currentSnapshot = useMemo<ActiveMatchSnapshot>(
    () => ({
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId,
      mode,
      localSeats,
      viewerSeat,
      state,
      handReviewEntries,
      lastMoveReview,
      suspectsState,
      ratingChange: null,
      savedAt: 0,
    }),
    [
      matchId,
      mode,
      localSeats,
      viewerSeat,
      state,
      handReviewEntries,
      lastMoveReview,
      suspectsState,
    ],
  );

  const leaveSummary = useMemo(
    () => describeActiveMatch(currentSnapshot),
    [currentSnapshot],
  );

  // Auto-save active match snapshot so navigation/refresh/backgrounding never loses progress
  useEffect(() => {
    if (isExitingRef.current) return;
    const tape = handTapeRef.current;
    saveActiveMatch({
      ...currentSnapshot,
      ...(tape ? { handTape: tape } : {}),
      savedAt: Date.now(),
    });
  }, [currentSnapshot, saveActiveMatch]);

  // Clear hover-close timer on unmount
  useEffect(() => {
    return () => {
      if (hoverCloseTimerRef.current) {
        clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = null;
      }
    };
  }, []);

  const handleSeatHoverChange = useCallback((seat: number, hovered: boolean) => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (hovered) {
      setHoveredBanterSeat(seat);
    } else {
      hoverCloseTimerRef.current = setTimeout(() => {
        setHoveredBanterSeat((cur) => (cur === seat ? null : cur));
      }, 120);
    }
  }, []);

  const handleBanterBubbleHoverChange = useCallback((hovered: boolean) => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (hovered) {
      setIsBanterBubbleHovered(true);
    } else {
      hoverCloseTimerRef.current = setTimeout(() => {
        setIsBanterBubbleHovered(false);
        setHoveredBanterSeat(null);
      }, 120);
    }
  }, []);

  const clearBanterState = useCallback(() => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    setBanterQueue(createInitialBanterQueue());
    setLastBanterBySeat({});
    setHoveredBanterSeat(null);
    setIsBanterBubbleHovered(false);
    setExpandedBanterId(null);
  }, []);

  const [prevShowBotBanter, setPrevShowBotBanter] = useState(settings.showBotBanter);
  if (prevShowBotBanter !== settings.showBotBanter) {
    setPrevShowBotBanter(settings.showBotBanter);
    if (!settings.showBotBanter) {
      setBanterQueue(createInitialBanterQueue());
      setLastBanterBySeat({});
      setHoveredBanterSeat(null);
      setIsBanterBubbleHovered(false);
      setExpandedBanterId(null);
    }
  }

  // Keep ref in sync and cancel pending hover-close timer when table talk is disabled
  useEffect(() => {
    showBotBanterRef.current = settings.showBotBanter;
    if (!settings.showBotBanter && hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, [settings.showBotBanter]);

  const handleToggleBotBanter = useCallback(() => {
    triggerLightHaptic();
    clearBanterState();
    toggleBotBanter();
  }, [clearBanterState, toggleBotBanter]);

  const triggerBanter = useCallback(
    (
      seat: number,
      event: BotBanterEvent,
      currentState: GameState,
      context?: BotBanterContext,
    ) => {
      if (!transport.capabilities.supportsBotBanter || !settings.showBotBanter) return;
      const p = currentState.players[seat];
      if (!p || p.isHuman) return;
      const line = getBotBanterLine(
        p,
        event,
        currentState.handNumber * 13 +
          currentState.completedTricks.length * 5 +
          banterCounterRef.current,
        {
          playerCount: currentState.rules.playerCount,
          partnerRule: currentState.rules.partnerRule,
          allPassRule: currentState.rules.allPassRule,
          allowCracking: currentState.rules.allowCracking,
          partnerRevealed: currentState.partnerRevealed,
          isGoingAlonePublic: isGoingAlonePublic(currentState),
          isLeaster: currentState.isLeaster,
          ...context,
        },
      );
      if (line) {
        banterCounterRef.current++;
        setBanterQueue((prev) =>
          enqueueBanter(prev, {
            seat,
            event,
            text: line,
            handNumber: currentState.handNumber,
            trickNumber: currentState.currentTrick.number,
            phase: currentState.phase,
            context,
          }),
        );
      }
    },
    [transport.capabilities.supportsBotBanter, settings.showBotBanter],
  );

  // Shuffle + staggered card deal sound whenever a new hand is dealt
  useEffect(() => {
    if (initialResumedHandRef.current === state.handNumber) {
      initialResumedHandRef.current = null;
      return;
    }
    initialResumedHandRef.current = null;

    const dealBurstCount = state.rules.playerCount === 5 ? 6 : 8;
    playShuffleAndDeal(dealBurstCount);

    let greetingTimer: ReturnType<typeof setTimeout> | undefined;
    if (transport.capabilities.supportsBotBanter && settings.showBotBanter) {
      const bots = state.players.filter((p) => !p.isHuman);
      const speaker =
        bots.length > 0 ? bots[(state.handNumber - 1) % bots.length] : null;
      if (speaker) {
        const line = getBotBanterLine(
          speaker,
          'greeting',
          state.handNumber * 17 + banterCounterRef.current,
          {
            playerCount: state.rules.playerCount,
            partnerRule: state.rules.partnerRule,
            allPassRule: state.rules.allPassRule,
            allowCracking: state.rules.allowCracking,
          },
        );
        if (line) {
          greetingTimer = setTimeout(() => {
            if (!showBotBanterRef.current) return;
            banterCounterRef.current++;
            const cur = transport.getState();
            setBanterQueue((prev) =>
              enqueueBanter(prev, {
                seat: speaker.seat,
                event: 'greeting',
                text: line,
                handNumber: cur.handNumber,
                trickNumber: cur.currentTrick.number,
                phase: cur.phase,
              }),
            );
          }, 350);
        }
      }
    }

    return () => {
      if (greetingTimer) clearTimeout(greetingTimer);
      cancelSoundSequences();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.handNumber, state.rules.playerCount]);

  // Deduplicated end-of-hand sound & haptic feedback
  useEffect(() => {
    if (state.phase !== 'hand-over') return;
    if (announcedHandRef.current === state.handNumber) return;
    announcedHandRef.current = state.handNumber;

    const viewer = transport.getViewerSeat();
    triggerSuccessHaptic();
    const res = state.lastHandResult;
    if (res?.isDoublerRedeal) {
      playSound('sweep');
      return;
    }

    const delta = res?.seatDeltas[viewer] ?? 0;
    if (delta > 0) {
      playSound('handWin');
    } else if (delta < 0) {
      playSound('handLose');
    }
  }, [state.phase, state.handNumber, state.lastHandResult, transport]);

  const dispatchAction = useCallback(
    (action: GameAction, recordReview: boolean = false) => {
      const before = transport.getState();
      if (action.type === 'start-next-hand') {
        setPendingSoloBuryIds(null);
        setDismissedReminderKeys([]);
        setHandReviewEntries([]);
        handReviewEntriesRef.current = [];
        reviewSnapshotsRef.current = [];
        setLastMoveReview(null);
        setBanterQueue(createInitialBanterQueue());
        setLastBanterBySeat({});
        setHoveredBanterSeat(null);
        setIsBanterBubbleHovered(false);
        setExpandedBanterId(null);
        handStyleObsRef.current = createEmptyHandObservation(transport.getViewerSeat());
      }
      if (
        mode === 'solo-bots' &&
        !autoPlay &&
        action.type !== 'advance-trick' &&
        action.type !== 'start-next-hand' &&
        action.seat === transport.getViewerSeat() &&
        before.players[action.seat]?.isHuman
      ) {
        if (action.type === 'pick') {
          handStyleObsRef.current = recordPickDecisionObservation(
            handStyleObsRef.current,
            before,
            action.pick,
          );
        } else if (action.type === 'bury') {
          const buriedCards = action.cardIds.map(getCard);
          handStyleObsRef.current = recordBuryObservation(
            handStyleObsRef.current,
            buriedCards,
          );
        } else if (action.type === 'crack') {
          handStyleObsRef.current = recordCrackObservation(
            handStyleObsRef.current,
            action.crack,
          );
        } else if (action.type === 'play-card') {
          handStyleObsRef.current = recordPlayObservation(
            handStyleObsRef.current,
            before,
            getCard(action.cardId),
          );
        }
      }
      if (recordReview && transport.capabilities.supportsCoachLive && !autoPlay) {
        const entry = evaluateHumanDecision(before, action);
        if (entry) {
          if (
            action.type === 'play-card' &&
            entry.classification !== 'best' &&
            entry.playContext?.bestCardId &&
            entry.playContext.bestCardId !== action.cardId
          ) {
            reviewSnapshotsRef.current.push({
              entryId: entry.id,
              stateBefore: before,
              seat: action.seat,
              playedCardId: action.cardId,
              bestCardId: entry.playContext.bestCardId,
            });
          }
          setLastMoveReview(entry);
          const nextEntries = [...handReviewEntriesRef.current, entry];
          handReviewEntriesRef.current = nextEntries;
          setHandReviewEntries(nextEntries);
        }
      }
      const next = transport.dispatch(action);
      if (action.type === 'start-next-hand') {
        handTapeRef.current = canCreateHandTape(next)
          ? createInProgressHandTape(next, before.scores)
          : null;
      } else if (action.type !== 'advance-trick' && handTapeRef.current !== null) {
        handTapeRef.current = appendActionToHandTape(handTapeRef.current, action);
      }
      if (action.type === 'start-next-hand' || next.phase === 'hand-over') {
        setShowLastTrickModal(false);
      }
      if (
        next.handNumber !== before.handNumber ||
        (!before.partnerRevealed && next.partnerRevealed)
      ) {
        setSuspectsState({ handNumber: next.handNumber, byViewer: {} });
      }

      // Update persistent style memory, career stats, MC Coach Review & Hand History archive at hand-over
      let handHighlight: PlayerHandHighlight | null = null;
      if (
        mode === 'solo-bots' &&
        before.phase !== 'hand-over' &&
        next.phase === 'hand-over' &&
        next.lastHandResult
      ) {
        const viewer = transport.getViewerSeat();
        const delta = next.lastHandResult.seatDeltas[viewer] ?? 0;
        if (!autoPlay) {
          let finalEntries = handReviewEntriesRef.current;
          if (reviewSnapshotsRef.current.length > 0) {
            const snaps = reviewSnapshotsRef.current;
            reviewSnapshotsRef.current = [];
            finalEntries = enrichHandReviewWithMonteCarlo(finalEntries, snaps, { rollouts: 24 });
            handReviewEntriesRef.current = finalEntries;
            setHandReviewEntries(finalEntries);
          }
          if (archivedHandRef.current !== next.handNumber) {
            archivedHandRef.current = next.handNumber;
            const completedTape = handTapeRef.current;
            if (completedTape !== null) {
              try {
                const record = buildCompletedHandRecordFromTape({
                  id: `solo_${matchId}_h${next.handNumber}`,
                  mode: 'solo-bots',
                  matchId,
                  tape: completedTape,
                  finalState: next,
                  viewerSeat: viewer,
                  existingReviewEntries: finalEntries,
                });
                saveHandHistoryRecord(activeProfile.id, record, {
                  syncToServer: isAuthenticated,
                }).catch(() => {});
              } catch {
                // Ignore history archive errors during live gameplay
              }
            }
          }
          if (!next.lastHandResult.isDoublerRedeal) {
            handHighlight = recordHandMemory(handStyleObsRef.current, next);
            recordProfileHandResult(delta, {
              isPicker: next.pickerSeat === viewer,
              isSolo: next.pickerSeat === viewer && next.goingAlone,
              isLeaster: next.lastHandResult.isLeaster,
              trickPoints: next.trickPoints[viewer] ?? 0,
            });
          }
        }
      }

      // Trigger strictly context-accurate bot banter candidate
      const banterCandidate = detectBanterCandidate(
        before,
        next,
        action,
        handHighlight,
        () => {
          const bots = next.players.filter((pl) => !pl.isHuman);
          return bots[(next.handNumber - 1) % Math.max(1, bots.length)]?.seat ?? null;
        },
      );
      if (banterCandidate) {
        triggerBanter(
          banterCandidate.seat,
          banterCandidate.event,
          next,
          banterCandidate.context,
        );
      }

      return next;
    },
    [
      transport,
      autoPlay,
      triggerBanter,
      mode,
      matchId,
      activeProfile.id,
      isAuthenticated,
      recordHandMemory,
      recordProfileHandResult,
    ],
  );

  const view = useMemo(() => createPlayerView(state, viewerSeat), [state, viewerSeat]);

  const isHumanTurn =
    view.isViewerTurn &&
    Boolean(state.players[viewerSeat]?.isHuman);

  const prePickGoAloneWarning = useMemo(() => {
    if (!isHumanTurn || autoPlay || state.phase !== 'picking') {
      return null;
    }
    return analyzePrePickGoAloneWarning(state.hands[viewerSeat] ?? [], state.rules);
  }, [isHumanTurn, autoPlay, state.phase, state.hands, viewerSeat, state.rules]);

  const soloPickModalVisible = Boolean(
    pendingPickConfirm &&
      prePickGoAloneWarning?.forcesGoAlone &&
      state.phase === 'picking' &&
      isHumanTurn &&
      !autoPlay,
  );

  const activePendingUnknownOption =
    state.phase === 'calling' && isHumanTurn && pendingUnknownOption?.type === 'call'
      ? pendingUnknownOption
      : null;

  const activeSelectedUnderCardId =
    activePendingUnknownOption &&
    selectedUnderCardId &&
    (state.hands[viewerSeat] ?? []).some((c) => c.id === selectedUnderCardId && !c.isTrump)
      ? selectedUnderCardId
      : null;

  const selectedBuryWarning = useMemo(() => {
    if (
      !isHumanTurn ||
      autoPlay ||
      state.phase !== 'burying' ||
      selectedBuryIds.length !== 2
    ) {
      return null;
    }
    return analyzeBuryGoAloneWarning(
      state.hands[viewerSeat] ?? [],
      selectedBuryIds,
      state.rules,
    );
  }, [isHumanTurn, autoPlay, state.phase, selectedBuryIds, state.hands, viewerSeat, state.rules]);

  const pendingSoloBuryCards = useMemo(
    () => (pendingSoloBuryIds ? pendingSoloBuryIds.map((id) => getCard(id)) : []),
    [pendingSoloBuryIds],
  );

  const pendingSoloBuryWarning = useMemo(() => {
    if (!pendingSoloBuryIds || state.phase !== 'burying') return null;
    return analyzeBuryGoAloneWarning(
      state.hands[viewerSeat] ?? [],
      pendingSoloBuryIds,
      state.rules,
    );
  }, [pendingSoloBuryIds, state.phase, state.hands, viewerSeat, state.rules]);

  const soloBuryModalVisible = Boolean(
    pendingSoloBuryIds &&
      pendingSoloBuryWarning?.forcesGoAlone &&
      state.phase === 'burying' &&
      isHumanTurn &&
      !autoPlay,
  );

  const disabledReminderSet = useMemo(
    () => new Set<RuleReminderId>(settings.disabledRuleReminders),
    [settings.disabledRuleReminders],
  );
  const dismissedReminderKeySet = useMemo(
    () => new Set<string>(dismissedReminderKeys),
    [dismissedReminderKeys],
  );

  const activeRuleReminderId = useMemo(() => {
    if (autoPlay) return null;
    return resolveActiveRuleReminder({
      state,
      viewerSeat,
      disabledReminders: disabledReminderSet,
      dismissedForHand: dismissedReminderKeySet,
    });
  }, [autoPlay, state, viewerSeat, disabledReminderSet, dismissedReminderKeySet]);

  const shouldPromptRuleReminder = activeRuleReminderId !== null;

  const ruleReminderModalVisible =
    shouldPromptRuleReminder &&
    !showLeaveModal &&
    !showMobileMenu &&
    !showRulesModal &&
    !lastTrickModalVisible &&
    !soloPickModalVisible &&
    !soloBuryModalVisible;

  const handleHandFanLayout = useCallback(
    (layout: { x: number; y: number; width: number; height: number }) =>
      setHandFanLayout((prev) =>
        prev &&
        prev.x === layout.x &&
        prev.y === layout.y &&
        prev.width === layout.width &&
        prev.height === layout.height
          ? prev
          : layout,
      ),
    [],
  );

  const handleCardSlotLayout = useCallback(
    (cardId: CardId, layout: { x: number; y: number; width: number; height: number }) =>
      setHandSlotLayouts((prev) => {
        const cur = prev[cardId];
        if (
          cur &&
          cur.x === layout.x &&
          cur.y === layout.y &&
          cur.width === layout.width &&
          cur.height === layout.height
        ) {
          return prev;
        }
        return { ...prev, [cardId]: layout };
      }),
    [],
  );

  const selectedHandCardIds = useMemo(
    () =>
      state.phase === 'calling' && activePendingUnknownOption !== null
        ? activeSelectedUnderCardId
          ? [activeSelectedUnderCardId]
          : []
        : selectedBuryIds,
    [state.phase, activePendingUnknownOption, activeSelectedUnderCardId, selectedBuryIds],
  );

  const activeRuleReminderContent = useMemo(
    () =>
      activeRuleReminderId
        ? getRuleReminderContent(activeRuleReminderId, state, viewerSeat)
        : null,
    [activeRuleReminderId, state, viewerSeat],
  );

  const activeBanterId = useMemo(() => {
    if (!transport.capabilities.supportsBotBanter || !settings.showBotBanter) return null;
    if (hoveredBanterSeat !== null && lastBanterBySeat[hoveredBanterSeat]) {
      return `hover:${hoveredBanterSeat}:${lastBanterBySeat[hoveredBanterSeat]}`;
    }
    if (botBanter) {
      return `live:${botBanter.id}`;
    }
    return null;
  }, [transport.capabilities.supportsBotBanter, settings.showBotBanter, hoveredBanterSeat, lastBanterBySeat, botBanter]);

  const isBanterExpanded = activeBanterId !== null && expandedBanterId === activeBanterId;

  const isBanterTimerPaused =
    isBanterBubbleHovered ||
    isBanterExpanded ||
    (botBanter !== null && hoveredBanterSeat === botBanter.seat) ||
    !isFocused ||
    showLeaveModal ||
    showMobileMenu ||
    lastTrickModalVisible ||
    showRulesModal ||
    soloPickModalVisible ||
    soloBuryModalVisible ||
    ruleReminderModalVisible;

  // Record each bot's last shown quote when it actually becomes active on screen
  const [prevActiveBanterKey, setPrevActiveBanterKey] = useState<number | null>(null);
  if (botBanter && botBanter.id !== prevActiveBanterKey) {
    setPrevActiveBanterKey(botBanter.id);
    if (lastBanterBySeat[botBanter.seat] !== botBanter.text) {
      setLastBanterBySeat((prev) => ({ ...prev, [botBanter.seat]: botBanter.text }));
    }
  }

  // Flush elapsed unpaused display time only when transitioning into a paused state
  const wasBanterPausedRef = useRef(isBanterTimerPaused);
  useEffect(() => {
    const wasPaused = wasBanterPausedRef.current;
    wasBanterPausedRef.current = isBanterTimerPaused;
    if (!wasPaused && isBanterTimerPaused && banterTickAtRef.current > 0) {
      const elapsed = Math.max(0, Date.now() - banterTickAtRef.current);
      banterTickAtRef.current = 0;
      if (elapsed >= 20) {
        const cur = transport.getState();
        setBanterQueue((prev) => tickBanterQueue(prev, elapsed, cur));
      }
    }
  }, [isBanterTimerPaused, transport]);

  // Drive non-overtalking banter queue (no setState inside cleanup!)
  useEffect(() => {
    if (!settings.showBotBanter || isBanterTimerPaused) {
      banterTickAtRef.current = 0;
      return;
    }
    const delayMs = getNextBanterTickDelayMs(banterQueue);
    if (delayMs === null) {
      banterTickAtRef.current = 0;
      return;
    }
    const startedAt = Date.now();
    banterTickAtRef.current = startedAt;
    const t = setTimeout(() => {
      const elapsed = Math.max(0, Date.now() - startedAt);
      banterTickAtRef.current = 0;
      const cur = transport.getState();
      setBanterQueue((prev) => tickBanterQueue(prev, elapsed, cur));
    }, delayMs);
    return () => {
      clearTimeout(t);
    };
  }, [settings.showBotBanter, banterQueue, isBanterTimerPaused, transport]);

  const trickPolicy = useMemo(
    () =>
      resolveTrickProgressionPolicy({
        mode,
        capabilities: transport.capabilities,
        autoAdvanceTricks: settings.autoAdvanceTricks,
        animationSpeed: settings.animationSpeed,
        autoPlay,
      }),
    [
      mode,
      transport.capabilities,
      settings.autoAdvanceTricks,
      settings.animationSpeed,
      autoPlay,
    ],
  );

  // Automated CPU turns, live Auto-Sim for human seat (solo-bots only), & trick-clear / hand-over timers
  useEffect(() => {
    if (
      !isFocused ||
      showLeaveModal ||
      showMobileMenu ||
      showRulesModal ||
      lastTrickModalVisible ||
      soloPickModalVisible ||
      soloBuryModalVisible ||
      shouldPromptRuleReminder
    ) return;
    const timing = TABLE_PACE_MS[settings.animationSpeed];
    const allowSim = transport.capabilities.supportsAutoSim && autoPlay;

    if (state.phase === 'trick-over') {
      if (!trickPolicy.shouldAutoAdvanceTrick) return;
      const timer = setTimeout(() => {
        playSound('sweep', { pitchJitter: 0.04 });
        if (transport.getState().phase === 'trick-over') {
          dispatchAction({ type: 'advance-trick' });
        }
      }, trickPolicy.trickDelayMs);
      return () => clearTimeout(timer);
    }

    if (state.phase === 'hand-over') {
      if (!allowSim) return;
      const timer = setTimeout(() => {
        setSelectedBuryIds([]);
        if (transport.getState().phase === 'hand-over') {
          dispatchAction({ type: 'start-next-hand' });
        }
      }, Math.round(timing.trick * 1.15));
      return () => clearTimeout(timer);
    }

    const activePlayer = state.players[state.turnSeat];
    if (!activePlayer) return;
    if (activePlayer.isHuman && !allowSim) return;

    const isFastInternalStep =
      state.phase === 'burying' || state.phase === 'calling';
    const delayMs = isFastInternalStep ? Math.round(timing.cpu * 0.65) : timing.cpu;

    const timer = setTimeout(() => {
      const cur = transport.getState();
      const seat = cur.turnSeat;
      const p = cur.players[seat];
      if (!p) return;
      if (p.isHuman && !allowSim) return;

      try {
        if (p.isHuman && allowSim) {
          const advice = getStrategicAdvice(cur, seat);
          const act = advice?.recommendedAction;
          if (act?.type === 'pick') {
            playDealBurst(2, 95);
            dispatchAction({ type: 'pick', seat, pick: true });
            return;
          }
          if (act?.type === 'pass') {
            playSound('pass', { pitchJitter: 0.06 });
            dispatchAction({ type: 'pick', seat, pick: false });
            return;
          }
          if (act?.type === 'bury') {
            playSound('bury');
            dispatchAction({ type: 'bury', seat, cardIds: act.cardIds });
            return;
          }
          if (act?.type === 'call') {
            playSound(act.option.type === 'alone' ? 'trumpSlam' : 'select', {
              volumeScale: 0.75,
            });
            dispatchAction({ type: 'call', seat, option: act.option });
            return;
          }
          if (act?.type === 'crack' || act?.type === 'no-crack') {
            const willCrack = act.type === 'crack';
            playSound(willCrack ? 'trumpSlam' : 'pass', {
              volumeScale: willCrack ? 0.95 : 0.65,
            });
            dispatchAction({ type: 'crack', seat, crack: willCrack });
            return;
          }
          if (act?.type === 'play') {
            const isQueenOrReveal =
              act.cardId.startsWith('Q-') || act.cardId === cur.calledPartnerCardId;
            playSound(isQueenOrReveal ? 'trumpSlam' : 'play', { pitchJitter: 0.06 });
            dispatchAction({ type: 'play-card', seat, cardId: act.cardId });
            return;
          }
        }

        const persona = p.isHuman
          ? AUTO_COACH_PERSONALITY
          : { ...p.personality, difficulty: 'hard' as const };
        if (cur.phase === 'picking') {
          const willPick = p.isHuman
            ? decidePick(cur, seat, persona)
            : chooseBotPick(cur, seat, persona, undefined, { profile: 'solo' });
          if (willPick) {
            playDealBurst(2, 95);
          } else {
            playSound('pass', { pitchJitter: 0.06 });
          }
          dispatchAction({ type: 'pick', seat, pick: willPick });
        } else if (cur.phase === 'burying') {
          playSound('bury');
          dispatchAction({
            type: 'bury',
            seat,
            cardIds: p.isHuman
              ? chooseBury(cur, seat, persona)
              : chooseBotBury(cur, seat, persona, undefined, { profile: 'solo' }),
          });
        } else if (cur.phase === 'calling') {
          const opt = p.isHuman
            ? chooseCallOption(cur, seat, persona)
            : chooseBotCallOption(cur, seat, persona, undefined, { profile: 'solo' });
          playSound(opt.type === 'alone' ? 'trumpSlam' : 'select', { volumeScale: 0.75 });
          dispatchAction({ type: 'call', seat, option: opt });
        } else if (cur.phase === 'cracking') {
          const willCrack = p.isHuman
            ? decideCrack(cur, seat, persona)
            : chooseBotCrack(cur, seat, persona, undefined, { profile: 'solo' });
          playSound(willCrack ? 'trumpSlam' : 'pass', {
            volumeScale: willCrack ? 0.95 : 0.65,
          });
          dispatchAction({ type: 'crack', seat, crack: willCrack });
        } else if (cur.phase === 'playing') {
          const cardId = p.isHuman
            ? choosePlayCard(cur, seat, persona)
            : chooseBotPlayCard(cur, seat, persona, undefined, { profile: 'solo' });
          const isQueenOrReveal =
            cardId.startsWith('Q-') || cardId === cur.calledPartnerCardId;
          playSound(isQueenOrReveal ? 'trumpSlam' : 'play', { pitchJitter: 0.06 });
          dispatchAction({ type: 'play-card', seat, cardId });
        }
      } catch {
        // Guard against stale async ticks
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    state.phase,
    state.turnSeat,
    state.handNumber,
    state.currentTrick.plays.length,
    state.players,
    autoPlay,
    isFocused,
    showLeaveModal,
    showMobileMenu,
    showRulesModal,
    lastTrickModalVisible,
    soloPickModalVisible,
    soloBuryModalVisible,
    shouldPromptRuleReminder,
    settings.animationSpeed,
    trickPolicy.shouldAutoAdvanceTrick,
    trickPolicy.trickDelayMs,
    transport,
    dispatchAction,
  ]);

  const viewerSuspectSeats = useMemo(() => {
    if (suspectsState.handNumber !== state.handNumber || state.partnerRevealed) {
      return new Set<number>();
    }
    return new Set(suspectsState.byViewer[viewerSeat] ?? []);
  }, [suspectsState, state.handNumber, state.partnerRevealed, viewerSeat]);

  const handleTogglePartnerSuspect = useCallback(
    (targetSeat: number) => {
      if (!canMarkSeatAsSuspect(state, viewerSeat, targetSeat)) return;
      triggerLightHaptic();
      playSound('select', { pitchJitter: 0.08, volumeScale: 0.55 });
      setSuspectsState((prev) => {
        const prevByViewer = prev.handNumber === state.handNumber ? prev.byViewer : {};
        const current = prevByViewer[viewerSeat] ?? [];
        const updated = togglePartnerSuspect(current, state, viewerSeat, targetSeat);
        return {
          handNumber: state.handNumber,
          byViewer: { ...prevByViewer, [viewerSeat]: updated },
        };
      });
    },
    [state, viewerSeat],
  );

  const callOptions = useMemo(() => {
    if (!isHumanTurn || state.phase !== 'calling') return [];
    return getCallableOptions(state.hands[viewerSeat], state.rules, state.buried);
  }, [isHumanTurn, state.phase, state.hands, state.rules, state.buried, viewerSeat]);

  const showCoachAdvice =
    transport.capabilities.supportsCoachLive &&
    !autoPlay &&
    isHumanTurn &&
    (settings.coachMode === 'coach' || (settings.coachMode === 'hints' && hintRequested));

  const advice = useMemo(() => {
    if (!showCoachAdvice) return null;
    return getStrategicAdvice(state, viewerSeat);
  }, [showCoachAdvice, state, viewerSeat]);

  const highlightedIds = useMemo(
    () => new Set(advice?.highlightedCardIds ?? []),
    [advice],
  );

  // Human Actions (guarded against stale double-taps)
  const executePick = useCallback(
    (pick: boolean) => {
      const cur = transport.getState();
      if (cur.phase !== 'picking' || cur.turnSeat !== viewerSeat) return;
      triggerMediumHaptic();
      if (pick) {
        playDealBurst(2, 95);
      } else {
        playSound('pass', { pitchJitter: 0.05 });
      }
      setSelectedBuryIds([]);
      setPendingPickConfirm(false);
      dispatchAction({ type: 'pick', seat: viewerSeat, pick }, true);
    },
    [transport, dispatchAction, viewerSeat],
  );

  const requestPick = useCallback(
    (pick: boolean) => {
      const cur = transport.getState();
      if (cur.phase !== 'picking' || cur.turnSeat !== viewerSeat) return;
      if (pick && settings.confirmSoloBury) {
        const warning = analyzePrePickGoAloneWarning(cur.hands[viewerSeat] ?? [], cur.rules);
        if (warning.forcesGoAlone) {
          triggerLightHaptic();
          playSound('select', { pitchJitter: 0.05 });
          setPendingPickConfirm(true);
          return;
        }
      }
      executePick(pick);
    },
    [transport, viewerSeat, settings.confirmSoloBury, executePick],
  );

  const handleCancelSoloPick = useCallback(() => {
    triggerLightHaptic();
    setPendingPickConfirm(false);
  }, []);

  const handlePassFromSoloPick = useCallback(() => {
    executePick(false);
  }, [executePick]);

  const handleConfirmSoloPick = useCallback(
    (dontShowAgain: boolean) => {
      if (dontShowAgain) {
        setConfirmSoloBury(false);
      }
      executePick(true);
    },
    [setConfirmSoloBury, executePick],
  );

  const handleToggleBuryCard = useCallback((cardId: CardId) => {
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.07 });
    setSelectedBuryIds((prev) => {
      if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
      if (prev.length >= 2) return [prev[1], cardId];
      return [...prev, cardId];
    });
  }, []);

  const executeBury = useCallback(
    (pair: [CardId, CardId]) => {
      const cur = transport.getState();
      if (cur.phase !== 'burying' || cur.pickerSeat !== viewerSeat) return;
      triggerMediumHaptic();
      setSelectedBuryIds([]);
      setPendingSoloBuryIds(null);
      setPendingUnknownOption(null);
      setSelectedUnderCardId(null);
      const afterBury = dispatchAction({ type: 'bury', seat: viewerSeat, cardIds: pair }, true);
      const forcedAlone = getForcedSoloCallOption(afterBury, viewerSeat);
      if (forcedAlone) {
        playSound('trumpSlam', { volumeScale: 0.8 });
        dispatchAction({ type: 'call', seat: viewerSeat, option: forcedAlone }, false);
        return;
      }
      playSound('bury');
    },
    [transport, dispatchAction, viewerSeat],
  );

  const requestBury = useCallback(
    (pair: [CardId, CardId]) => {
      const warning = analyzeBuryGoAloneWarning(
        state.hands[viewerSeat] ?? [],
        pair,
        state.rules,
      );
      if (warning.forcesGoAlone && settings.confirmSoloBury) {
        triggerLightHaptic();
        playSound('select', { pitchJitter: 0.05 });
        setSelectedBuryIds([pair[0], pair[1]]);
        setPendingSoloBuryIds(pair);
        return;
      }
      executeBury(pair);
    },
    [state.hands, state.rules, viewerSeat, settings.confirmSoloBury, executeBury],
  );

  const handleConfirmBury = useCallback(() => {
    if (selectedBuryIds.length !== 2) return;
    requestBury([selectedBuryIds[0], selectedBuryIds[1]]);
  }, [selectedBuryIds, requestBury]);

  const handleCancelSoloBury = useCallback(() => {
    triggerLightHaptic();
    setPendingSoloBuryIds(null);
  }, []);

  const dismissReminderForHand = useCallback((handNumber: number, id: RuleReminderId) => {
    const key = makeHandReminderKey(handNumber, id);
    setDismissedReminderKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }, []);

  const handleConfirmSoloBury = useCallback(
    (dontShowAgain: boolean) => {
      if (!pendingSoloBuryIds) return;
      if (dontShowAgain) {
        setConfirmSoloBury(false);
      }
      dismissReminderForHand(state.handNumber, 'going-alone');
      executeBury(pendingSoloBuryIds);
    },
    [pendingSoloBuryIds, setConfirmSoloBury, dismissReminderForHand, state.handNumber, executeBury],
  );

  const handleDismissRuleReminder = useCallback(
    (dontShowAgain: boolean) => {
      if (!activeRuleReminderId) return;
      triggerLightHaptic();
      if (dontShowAgain) {
        setRuleReminderEnabled(activeRuleReminderId, false);
      }
      dismissReminderForHand(state.handNumber, activeRuleReminderId);
    },
    [activeRuleReminderId, setRuleReminderEnabled, dismissReminderForHand, state.handNumber],
  );

  const handleCallOption = useCallback(
    (opt: CallOption) => {
      const cur = transport.getState();
      if (cur.phase !== 'calling' || cur.pickerSeat !== viewerSeat) return;
      if (opt.type === 'call' && opt.isUnknown && !opt.underCardId) {
        triggerLightHaptic();
        playSound('select', { pitchJitter: 0.05 });
        const hand = cur.hands[viewerSeat] ?? [];
        setPendingUnknownOption(opt);
        setSelectedUnderCardId(chooseDefaultUnderCard(hand));
        return;
      }
      triggerMediumHaptic();
      playSound(opt.type === 'alone' ? 'trumpSlam' : 'select', { volumeScale: 0.8 });
      setPendingUnknownOption(null);
      setSelectedUnderCardId(null);
      if (opt.type === 'alone') {
        dismissReminderForHand(cur.handNumber, 'going-alone');
      }
      dispatchAction({ type: 'call', seat: viewerSeat, option: opt }, true);
    },
    [transport, dispatchAction, viewerSeat, dismissReminderForHand],
  );

  const handleConfirmUnknownCall = useCallback(() => {
    if (
      !activePendingUnknownOption ||
      activePendingUnknownOption.type !== 'call' ||
      !activeSelectedUnderCardId
    ) {
      return;
    }
    handleCallOption({
      ...activePendingUnknownOption,
      underCardId: activeSelectedUnderCardId,
    });
  }, [activePendingUnknownOption, activeSelectedUnderCardId, handleCallOption]);

  const handleCancelUnknownCall = useCallback(() => {
    triggerLightHaptic();
    setPendingUnknownOption(null);
    setSelectedUnderCardId(null);
  }, []);

  const handleCrack = useCallback(
    (crack: boolean) => {
      const cur = transport.getState();
      if (cur.phase !== 'cracking' || cur.turnSeat !== viewerSeat) return;
      triggerMediumHaptic();
      playSound(crack ? 'trumpSlam' : 'pass', { volumeScale: crack ? 1.0 : 0.7 });
      if (cur.pickerSeat === viewerSeat) {
        dismissReminderForHand(cur.handNumber, 'recrack');
      } else if (crack) {
        dismissReminderForHand(cur.handNumber, 'crack');
      }
      dispatchAction({ type: 'crack', seat: viewerSeat, crack }, true);
    },
    [transport, dispatchAction, viewerSeat, dismissReminderForHand],
  );

  const handlePlayCard = useCallback(
    (cardId: CardId) => {
      const cur = transport.getState();
      if (cur.phase !== 'playing' || cur.turnSeat !== viewerSeat) return;
      if (!view.legalPlayIds.has(cardId)) return;
      triggerLightHaptic();
      const isQueenOrReveal =
        cardId.startsWith('Q-') || cardId === cur.calledPartnerCardId;
      playSound(isQueenOrReveal ? 'trumpSlam' : 'play', { pitchJitter: 0.05 });
      dispatchAction({ type: 'play-card', seat: viewerSeat, cardId }, true);
    },
    [transport, view.legalPlayIds, dispatchAction, viewerSeat],
  );

  const handleHandCardPress = useCallback(
    (cardId: CardId) => {
      if (autoPlay || !isHumanTurn) return;
      if (state.phase === 'burying') {
        handleToggleBuryCard(cardId);
      } else if (state.phase === 'calling' && activePendingUnknownOption) {
        const tapped = (state.hands[viewerSeat] ?? []).find((c) => c.id === cardId);
        if (!tapped || tapped.isTrump) return;
        triggerLightHaptic();
        playSound('select', { pitchJitter: 0.06 });
        setSelectedUnderCardId(cardId);
      } else if (state.phase === 'playing' && view.legalPlayIds.has(cardId)) {
        handlePlayCard(cardId);
      }
    },
    [
      autoPlay,
      isHumanTurn,
      state.phase,
      state.hands,
      viewerSeat,
      activePendingUnknownOption,
      view.legalPlayIds,
      handleToggleBuryCard,
      handlePlayCard,
    ],
  );

  const handleApplyAdvice = useCallback(() => {
    if (!advice?.recommendedAction) return;
    const act = advice.recommendedAction;
    if (act.type === 'pick') requestPick(true);
    else if (act.type === 'pass') requestPick(false);
    else if (act.type === 'bury') {
      requestBury(act.cardIds);
    } else if (act.type === 'call') handleCallOption(act.option);
    else if (act.type === 'crack') handleCrack(true);
    else if (act.type === 'no-crack') handleCrack(false);
    else if (act.type === 'play') handlePlayCard(act.cardId);
  }, [advice, handleCallOption, handleCrack, requestPick, handlePlayCard, requestBury]);

  const handleAdvanceTrick = useCallback(() => {
    if (!trickPolicy.canSkipTrickWait) return;
    if (transport.getState().phase !== 'trick-over') return;
    triggerLightHaptic();
    playSound('sweep', { pitchJitter: 0.04 });
    dispatchAction({ type: 'advance-trick' });
  }, [trickPolicy.canSkipTrickWait, transport, dispatchAction]);

  const handleNextHand = useCallback(() => {
    triggerMediumHaptic();
    setSelectedBuryIds([]);
    setPendingSoloBuryIds(null);
    setPendingPickConfirm(false);
    setPendingUnknownOption(null);
    setSelectedUnderCardId(null);
    setDismissedReminderKeys([]);
    dispatchAction({ type: 'start-next-hand' });
  }, [dispatchAction]);

  const handleCycleDeck = useCallback(() => {
    triggerLightHaptic();
    playSound('shuffle', { volumeScale: 0.72 });
    const idx = DECK_STYLES.findIndex((d) => d.id === settings.deckStyle);
    const next = DECK_STYLES[(idx + 1) % DECK_STYLES.length];
    setDeckStyle(next.id);
  }, [setDeckStyle, settings.deckStyle]);

  const handleToggleAutoPlay = useCallback(() => {
    if (!transport.capabilities.supportsAutoSim) return;
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.05 });
    setPendingPickConfirm(false);
    setPendingSoloBuryIds(null);
    setAutoPlay((prev) => !prev);
  }, [transport.capabilities.supportsAutoSim]);

  const handleToggleAutoAdvance = useCallback(() => {
    if (!trickPolicy.canCustomizeProgression) return;
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.05 });
    toggleAutoAdvanceTricks();
  }, [trickPolicy.canCustomizeProgression, toggleAutoAdvanceTricks]);

  const handleCycleAnimationSpeed = useCallback(() => {
    if (!trickPolicy.canCustomizeProgression) return;
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.06 });
    setAnimationSpeed(getNextAnimationSpeed(settings.animationSpeed));
  }, [trickPolicy.canCustomizeProgression, setAnimationSpeed, settings.animationSpeed]);

  const handleCloseRules = useCallback(() => setShowRulesModal(false), []);

  const handleOpenLastTrick = useCallback(() => {
    if (!lastCompletedTrick) return;
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.05 });
    setShowLastTrickModal(true);
  }, [lastCompletedTrick]);

  const handleCloseLastTrick = useCallback(() => setShowLastTrickModal(false), []);

  const handleOpenLeaveModal = useCallback(() => {
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.04, volumeScale: 0.65 });
    setShowRulesModal(false);
    setShowLastTrickModal(false);
    setShowMobileMenu(false);
    leaveModalOpenedAtRef.current = Date.now();
    setShowLeaveModal(true);
  }, []);

  const handleKeepPlaying = useCallback(() => {
    leaveModalOpenedAtRef.current = 0;
    setShowLeaveModal(false);
  }, []);

  const handlePreventRemove = useCallback(() => {
    if (isExitingRef.current || showLeaveModal) return;
    if (showMobileMenu) {
      setShowMobileMenu(false);
      return;
    }
    if (showRulesModal) {
      setShowRulesModal(false);
      return;
    }
    if (showLastTrickModal) {
      setShowLastTrickModal(false);
      return;
    }
    if (soloPickModalVisible) {
      setPendingPickConfirm(false);
      return;
    }
    if (soloBuryModalVisible) {
      setPendingSoloBuryIds(null);
      return;
    }
    if (ruleReminderModalVisible) {
      handleDismissRuleReminder(false);
      return;
    }
    if (handResultBackRef.current?.()) {
      return;
    }
    triggerLightHaptic();
    leaveModalOpenedAtRef.current = Date.now();
    setShowLeaveModal(true);
  }, [
    showLeaveModal,
    showMobileMenu,
    showRulesModal,
    showLastTrickModal,
    soloPickModalVisible,
    soloBuryModalVisible,
    ruleReminderModalVisible,
    handleDismissRuleReminder,
  ]);

  // Only engage usePreventRemove on native iOS/Android; web uses a history guard
  // (popstate) so pressing Back opens LeaveMatchModal without triggering intrusive
  // browser beforeunload "Leave site?" dialogs.
  const disablePrevention = usePreventRemove(
    Platform.OS !== 'web' && !isExiting,
    handlePreventRemove,
  );
  useEffect(() => {
    disablePreventionRef.current = disablePrevention;
  }, [disablePrevention]);

  const modalStateRef = useRef({
    showMobileMenu,
    showRulesModal,
    showLastTrickModal,
    soloPickModalVisible,
    soloBuryModalVisible,
    ruleReminderModalVisible,
    showLeaveModal,
    handleDismissRuleReminder,
  });
  useEffect(() => {
    modalStateRef.current = {
      showMobileMenu,
      showRulesModal,
      showLastTrickModal,
      soloPickModalVisible,
      soloBuryModalVisible,
      ruleReminderModalVisible,
      showLeaveModal,
      handleDismissRuleReminder,
    };
  }, [
    showMobileMenu,
    showRulesModal,
    showLastTrickModal,
    soloPickModalVisible,
    soloBuryModalVisible,
    ruleReminderModalVisible,
    showLeaveModal,
    handleDismissRuleReminder,
  ]);

  // Web back button (popstate) triggers the same leave/dismiss flow as native back.
  // Uses the module-level soloBackGuard so Back presses fired while the lazy /play
  // chunk is still loading/hydrating (e.g. Firefox mobile) are intercepted immediately
  // and replayed as soon as PlayTable mounts.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !isFocused || isExiting) return;
    return registerSoloBackHandler(() => {
      if (isExitingRef.current || !isFocusedRef.current) return;
      const modals = modalStateRef.current;
      if (modals.showMobileMenu) {
        setShowMobileMenu(false);
      } else if (modals.showRulesModal) {
        setShowRulesModal(false);
      } else if (modals.showLastTrickModal) {
        setShowLastTrickModal(false);
      } else if (modals.soloPickModalVisible) {
        setPendingPickConfirm(false);
      } else if (modals.soloBuryModalVisible) {
        setPendingSoloBuryIds(null);
      } else if (modals.ruleReminderModalVisible) {
        modals.handleDismissRuleReminder(false);
      } else if (modals.showLeaveModal) {
        if (Date.now() - leaveModalOpenedAtRef.current < 600) {
          return;
        }
        leaveModalOpenedAtRef.current = 0;
        modalStateRef.current = { ...modals, showLeaveModal: false };
        setShowLeaveModal(false);
      } else if (handResultBackRef.current?.()) {
        return;
      } else {
        triggerLightHaptic();
        leaveModalOpenedAtRef.current = Date.now();
        modalStateRef.current = { ...modals, showLeaveModal: true };
        setShowLeaveModal(true);
      }
    });
  }, [isFocused, isExiting]);

  const exitToLobby = useCallback(() => {
    isExitingRef.current = true;
    setIsExiting(true);
    setShowLeaveModal(false);
    disarmSoloBackGuard();
    disablePreventionRef.current();
    if (hasSoloGuardHistoryState()) {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (exitNavTimerRef.current) {
          clearTimeout(exitNavTimerRef.current);
          exitNavTimerRef.current = null;
        }
        if (exitPopCleanupRef.current) {
          exitPopCleanupRef.current();
          exitPopCleanupRef.current = null;
        }
        dismissToRoute('/');
      };
      const onPop = () => finish();
      exitPopCleanupRef.current?.();
      window.addEventListener('popstate', onPop, { once: true });
      exitPopCleanupRef.current = () => window.removeEventListener('popstate', onPop);
      window.history.back();
      exitNavTimerRef.current = setTimeout(finish, 250);
      return;
    }
    dismissToRoute('/');
  }, []);

  const handleSaveAndLobby = useCallback(() => {
    saveActiveMatch(buildSnapshot(), { immediate: true });
    exitToLobby();
  }, [saveActiveMatch, buildSnapshot, exitToLobby]);

  const handleOpenAcademyFromTable = useCallback(() => {
    saveActiveMatch(buildSnapshot(), { immediate: true });
    pushRoute('/play?mode=academy', {
      onBeforeNavigate: () => {
        isExitingRef.current = true;
        setIsExiting(true);
        disarmSoloBackGuard();
        disablePreventionRef.current();
      },
    });
  }, [saveActiveMatch, buildSnapshot]);

  const handleAbandonMatch = useCallback(() => {
    abandonedRef.current = true;
    isExitingRef.current = true;
    clearActiveMatch();
    exitToLobby();
  }, [clearActiveMatch, exitToLobby]);

  const handSlots = useMemo(
    () => getPlayerHandSlots(state, viewerSeat),
    [state, viewerSeat],
  );

  // Desktop web keyboard shortcuts (chess.com-style fast play)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !isFocused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposingEvent(e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if (e.key === 'Escape') {
        if (showMobileMenu) {
          setShowMobileMenu(false);
        } else if (showRulesModal) {
          setShowRulesModal(false);
        } else if (showLastTrickModal) {
          setShowLastTrickModal(false);
        } else if (soloPickModalVisible) {
          setPendingPickConfirm(false);
        } else if (soloBuryModalVisible) {
          setPendingSoloBuryIds(null);
        } else if (ruleReminderModalVisible) {
          handleDismissRuleReminder(false);
        } else if (showLeaveModal) {
          leaveModalOpenedAtRef.current = 0;
          setShowLeaveModal(false);
        } else if (handResultBackRef.current?.()) {
          return;
        } else {
          leaveModalOpenedAtRef.current = Date.now();
          setShowLeaveModal(true);
        }
        return;
      }

      if (
        showMobileMenu ||
        showRulesModal ||
        showLastTrickModal ||
        soloPickModalVisible ||
        soloBuryModalVisible ||
        ruleReminderModalVisible ||
        showLeaveModal
      ) {
        if (e.key.toLowerCase() === 'r' && showRulesModal) setShowRulesModal(false);
        if (e.key.toLowerCase() === 'l' && showLastTrickModal) setShowLastTrickModal(false);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'm') {
        const turningOn = !settings.soundEnabled;
        toggleSound();
        if (turningOn) setTimeout(() => playSound('select'), 20);
        return;
      }
      if (key === 'r') {
        setShowRulesModal(true);
        return;
      }
      if (key === 'l' && lastCompletedTrick && state.phase !== 'hand-over') {
        handleOpenLastTrick();
        return;
      }
      if (key === 'h' && transport.capabilities.supportsCoachLive && settings.coachMode === 'hints' && isHumanTurn) {
        setHintTurnKey(currentTurnKey);
        return;
      }

      if (state.phase === 'trick-over' && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        handleAdvanceTrick();
        return;
      }
      if (state.phase === 'hand-over' && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        handleNextHand();
        return;
      }

      if (!isHumanTurn || autoPlay) return;
      if (state.phase === 'picking') {
        if (key === 'p') requestPick(true);
        else if (key === 'x') requestPick(false);
        return;
      }
      if (state.phase === 'burying' && e.key === 'Enter' && selectedBuryIds.length === 2) {
        e.preventDefault();
        handleConfirmBury();
        return;
      }
      if (state.phase === 'burying' || state.phase === 'playing') {
        const digit = e.key === '0' ? 9 : /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
        if (digit >= 0 && digit < handSlots.length) {
          const slot = handSlots[digit];
          if (slot && !slot.played) {
            handleHandCardPress(slot.card.id);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isFocused,
    showMobileMenu,
    showRulesModal,
    showLastTrickModal,
    soloPickModalVisible,
    soloBuryModalVisible,
    ruleReminderModalVisible,
    showLeaveModal,
    transport.capabilities.supportsCoachLive,
    settings.soundEnabled,
    settings.coachMode,
    toggleSound,
    lastCompletedTrick,
    state.phase,
    isHumanTurn,
    autoPlay,
    currentTurnKey,
    selectedBuryIds.length,
    handSlots,
    handleOpenLastTrick,
    handleAdvanceTrick,
    handleNextHand,
    requestPick,
    handleConfirmBury,
    handleDismissRuleReminder,
    handleHandCardPress,
  ]);
  const selectedBuryCards = useMemo(
    () => selectedBuryIds.map((id) => getCard(id)),
    [selectedBuryIds],
  );
  const selectedBuryPoints = useMemo(
    () => countPoints(selectedBuryCards),
    [selectedBuryCards],
  );
  const opponents = useMemo(
    () => view.opponentSeats.map((s) => state.players[s]).filter(Boolean),
    [view.opponentSeats, state.players],
  );

  const reviewSummary = useMemo(() => {
    if (state.phase !== 'hand-over' || mode !== 'solo-bots' || handReviewEntries.length === 0) {
      return null;
    }
    return summarizeHandReview(viewerSeat, handReviewEntries);
  }, [state.phase, mode, handReviewEntries, viewerSeat]);

  // Responsive card sizing for hand & trick (shared with OnlineTableView)
  const handSlotCount = Math.max(
    handSlots.length,
    state.rules.playerCount === 5 ? 6 : 10,
  );
  const showCoachSlot =
    transport.capabilities.supportsCoachLive &&
    !autoPlay &&
    !isLandscapeShort &&
    settings.coachMode !== 'challenge';
  const layout = useMemo(
    () =>
      computeTableLayout({
        width,
        height,
        insetTop: insets.top,
        insetBottom: insets.bottom,
        playerCount: state.rules.playerCount,
        handSlotCount,
        opponentCount: opponents.length,
        showCoachSlot,
      }),
    [
      width,
      height,
      insets.top,
      insets.bottom,
      state.rules.playerCount,
      handSlotCount,
      opponents.length,
      showCoachSlot,
    ],
  );
  const {
    useTwoRowHand,
    handCardWidth,
    handCardHeight,
    handOverlap,
    useLeftAlignedHandIndices,
    coachSlotHeight,
    useTwoRowTrick,
    trickCardWidth,
    opponentBadgeWidth,
    trickRowHeight,
    trickRowGap,
    trickCardsAreaHeight,
    trickFooterHeight,
    trickHeaderHeight,
    feltOvalFixedHeight,
    nonTrickFeltMinHeight,
    compactNonTrickFeltMinHeight,
  } = layout;
  const isTrickPhase = state.phase === 'playing' || state.phase === 'trick-over';
  const isCompactNonTrickPhase =
    state.phase === 'calling' || state.phase === 'burying' || state.phase === 'cracking';

  const isTrickOver = state.phase === 'trick-over';

  const contractStatus = useMemo(
    () =>
      formatContractStatus(state, {
        modeTag: '',
        autoPlay,
        viewerSeat,
      }),
    [state, autoPlay, viewerSeat],
  );

  const compactContractStatus = useMemo(
    () => formatCompactContractStatus(state, { autoPlay, viewerSeat }),
    [state, autoPlay, viewerSeat],
  );

  const latestLog = state.actionLog[state.actionLog.length - 1];
  const canInteractWithHand =
    !autoPlay &&
    isHumanTurn &&
    (state.phase === 'burying' ||
      state.phase === 'playing' ||
      (state.phase === 'calling' && activePendingUnknownOption !== null));

  const coachModeText =
    settings.coachMode === 'coach'
      ? 'Coach'
      : settings.coachMode === 'hints'
        ? 'Hints'
        : 'Solo';

  const handleCardPointerEnter = useCallback((cardId: CardId) => {
    setHoveredHandCardId(cardId);
  }, []);

  const handleCardPointerLeave = useCallback((cardId: CardId) => {
    setHoveredHandCardId((cur) => (cur === cardId ? null : cur));
  }, []);

  const activeIllegalTooltip = useMemo(() => {
    const isSelectingUnderCard =
      !autoPlay && isHumanTurn && state.phase === 'calling' && activePendingUnknownOption !== null;
    if (
      !hoveredHandCardId ||
      autoPlay ||
      !isHumanTurn ||
      (state.phase !== 'playing' && !isSelectingUnderCard) ||
      showRulesModal ||
      showMobileMenu ||
      lastTrickModalVisible ||
      soloBuryModalVisible ||
      ruleReminderModalVisible ||
      showLeaveModal
    ) {
      return null;
    }
    const effectiveIllegalReasons =
      state.phase === 'calling' && activePendingUnknownOption !== null
        ? (() => {
            const reasons: Partial<Record<CardId, string>> = {};
            for (const c of state.hands[viewerSeat] ?? []) {
              if (c.isTrump) {
                reasons[c.id] = 'Only fail cards (non-trump) can be placed as Card Under.';
              }
            }
            return reasons;
          })()
        : view.illegalPlayReasons;
    const reason = (
      state.phase === 'calling' && activePendingUnknownOption !== null
        ? effectiveIllegalReasons
        : view.illegalPlayReasons
    )[hoveredHandCardId];
    if (!reason) return null;
    const slotLayout = handSlotLayouts[hoveredHandCardId];
    if (!humanZoneLayout || !handFanLayout || !slotLayout) return null;
    const arenaBottomPad = isShort ? 5 : 8;
    const anchorCenterX =
      humanZoneLayout.x + handFanLayout.x + slotLayout.x + slotLayout.width / 2;
    const anchorBottomOffset =
      arenaBottomPad + humanZoneLayout.height - handFanLayout.y - slotLayout.y + 6;
    return {
      cardId: hoveredHandCardId,
      reason,
      anchorCenterX,
      anchorBottomOffset,
    };
  }, [
    hoveredHandCardId,
    autoPlay,
    isHumanTurn,
    state.phase,
    showRulesModal,
    showMobileMenu,
    lastTrickModalVisible,
    soloBuryModalVisible,
    ruleReminderModalVisible,
    showLeaveModal,
    view.illegalPlayReasons,
    state.hands,
    viewerSeat,
    activePendingUnknownOption,
    handSlotLayouts,
    humanZoneLayout,
    handFanLayout,
    isShort,
  ]);

  const banterHorizontalPad = isMobile || isLandscapeShort ? 6 : 10;
  const banterContainerWidth =
    opponentsRowLayout && opponentsRowLayout.width > 0 ? opponentsRowLayout.width : width;

  const activeBanter = useMemo(() => {
    if (
      !transport.capabilities.supportsBotBanter ||
      !settings.showBotBanter ||
      state.phase === 'hand-over' ||
      showRulesModal ||
      showMobileMenu ||
      lastTrickModalVisible ||
      soloBuryModalVisible ||
      ruleReminderModalVisible ||
      showLeaveModal
    ) {
      return null;
    }

    let seat: number | null = null;
    let text: string | null = null;
    let isReplay = false;

    if (hoveredBanterSeat !== null && lastBanterBySeat[hoveredBanterSeat]) {
      seat = hoveredBanterSeat;
      text = lastBanterBySeat[hoveredBanterSeat];
      isReplay = botBanter?.seat !== hoveredBanterSeat;
    } else if (botBanter) {
      seat = botBanter.seat;
      text = botBanter.text;
    }

    if (seat === null || !text) return null;

    const oppIndex = opponents.findIndex((o) => o.seat === seat);
    if (oppIndex < 0) return null;

    const seatLayout = opponentSeatLayouts[seat];
    const rowY = opponentsRowLayout?.y ?? (isShort ? 5 : 8);
    const rowH =
      opponentsRowLayout?.height ??
      (isMobile ? 68 : isLandscapeShort ? 44 : !isWide ? 62 : 70);
    const rowX = opponentsRowLayout?.x ?? 0;

    let anchorCenterX: number;
    if (seatLayout && seatLayout.width > 0) {
      anchorCenterX = rowX + seatLayout.x + seatLayout.width / 2;
    } else {
      const gap = isMobile ? 4 : isLandscapeShort ? 6 : 8;
      const totalRowW = opponents.length * opponentBadgeWidth + Math.max(0, opponents.length - 1) * gap;
      const startX = (banterContainerWidth - totalRowW) / 2;
      anchorCenterX = startX + oppIndex * (opponentBadgeWidth + gap) + opponentBadgeWidth / 2;
    }

    return {
      seat,
      text,
      isReplay,
      anchorCenterX,
      anchorBottomY: rowY + rowH,
    };
  }, [
    transport.capabilities.supportsBotBanter,
    settings.showBotBanter,
    state.phase,
    showRulesModal,
    showMobileMenu,
    lastTrickModalVisible,
    soloBuryModalVisible,
    ruleReminderModalVisible,
    showLeaveModal,
    hoveredBanterSeat,
    lastBanterBySeat,
    botBanter,
    opponents,
    opponentSeatLayouts,
    opponentsRowLayout,
    isShort,
    isMobile,
    isLandscapeShort,
    isWide,
    opponentBadgeWidth,
    banterContainerWidth,
  ]);

  const handleBanterBubblePress = useCallback(() => {
    if (isLandscapeShort && activeBanterId && !isBanterExpanded && !isBanterBubbleHovered) {
      setExpandedBanterId(activeBanterId);
      return;
    }
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (activeBanter && !activeBanter.isReplay) {
      banterTickAtRef.current = 0;
      setBanterQueue((prev) => dismissActiveBanter(prev));
    }
    setExpandedBanterId(null);
    setIsBanterBubbleHovered(false);
    setHoveredBanterSeat(null);
  }, [isLandscapeShort, activeBanterId, isBanterExpanded, isBanterBubbleHovered, activeBanter]);

  return (
    <SafeAreaView
      style={[
        styles.safe,
        Platform.OS === 'web'
          ? ({ touchAction: 'none', overscrollBehavior: 'none' } as any)
          : null,
      ]}
      edges={['top', 'bottom']}
    >
      {/* Top Navigation & Table HUD Bar */}
      <View
        testID="play-top-bar"
        role="banner"
        style={[
          styles.topBar,
          (isMobile || isLandscapeShort) && styles.topBarMobile,
          isVeryNarrow && styles.topBarTight,
        ]}
      >
        <View style={[styles.topLeft, isVeryNarrow && styles.topLeftTight]}>
          <Pressable
            onPress={handleOpenLeaveModal}
            style={[
              styles.topBtn,
              isMobile && styles.topBtnCompact,
              isVeryNarrow && styles.topBtnTight,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Leave or pause match"
          >
            <Text style={styles.topBtnText}>{isMobile ? '←' : '← Lobby'}</Text>
          </Pressable>
          <View
            style={[
              styles.handPill,
              isMobile && styles.handPillCompact,
              isVeryNarrow && styles.handPillTight,
            ]}
          >
            <Text style={styles.handPillText}>
              {isMobile ? `#${state.handNumber}` : `Hand #${state.handNumber}`}
            </Text>
          </View>
          {isWide && (
            <View style={styles.contractPill}>
              <SuitText
                text={contractStatus}
                colorMode={settings.deckColorMode}
                style={styles.contractText}
              />
            </View>
          )}
          {isMobile && (
            <View style={styles.mobileInlineContractPill}>
              <SuitText
                text={
                  !canSeatSeeGoingAlone(state, viewerSeat) &&
                  (state.calledCard || state.calledPartnerCardId)
                    ? `Partner: ${compactContractStatus}`
                    : compactContractStatus
                }
                colorMode={settings.deckColorMode}
                style={[styles.contractText, styles.mobileInlineContractText]}
                numberOfLines={1}
              />
            </View>
          )}
        </View>

        <View style={[styles.topRight, isVeryNarrow && styles.topRightTight]}>
          {!isMobile && transport.capabilities.supportsAutoSim && (
            <Pressable
              onPress={handleToggleAutoPlay}
              style={[
                styles.topBtn,
                autoPlay && styles.topBtnAutoActive,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: autoPlay }}
              accessibilityLabel="Toggle auto-play"
            >
              <SheepsheadIcon
                name={autoPlay ? 'pause-auto' : 'play-auto'}
                size={13}
                color={autoPlay ? THEME.goldLight : THEME.textPrimary}
                decorative
              />
              <Text style={[styles.topBtnText, autoPlay && styles.topBtnAutoText]}>
                {autoPlay ? 'Stop Auto' : 'Auto-Play'}
              </Text>
            </Pressable>
          )}
          {transport.capabilities.supportsCoachLive && (
            <Pressable
              onPress={() => {
                triggerLightHaptic();
                toggleTips();
              }}
              style={[
                styles.topBtn,
                isMobile && styles.topBtnMobile,
                settings.coachMode !== 'challenge' && styles.topBtnActive,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Cycle coach assist mode"
            >
              <SheepsheadIcon
                name={getCoachModeIconName(settings.coachMode)}
                size={isMobile ? 16 : 14}
                color={
                  settings.coachMode !== 'challenge'
                    ? THEME.accentEmeraldText
                    : THEME.textPrimary
                }
                decorative
              />
              {!isMobile && (
                <Text
                  style={[
                    styles.topBtnText,
                    settings.coachMode !== 'challenge' && styles.topBtnTextActive,
                  ]}
                >
                  {coachModeText}
                </Text>
              )}
            </Pressable>
          )}
          <Pressable
            onPress={() => {
              triggerLightHaptic();
              const turningOn = !settings.soundEnabled;
              toggleSound();
              if (turningOn) {
                setTimeout(() => playSound('select'), 20);
              }
            }}
            style={[
              styles.topBtn,
              isMobile && styles.topBtnMobile,
              settings.soundEnabled && styles.topBtnActive,
            ]}
            accessibilityRole="switch"
            accessibilityState={{ checked: settings.soundEnabled }}
            aria-checked={settings.soundEnabled}
            accessibilityLabel={settings.soundEnabled ? 'Mute card sounds' : 'Enable card sounds'}
          >
            <SheepsheadIcon
              name={getSoundIconName(settings.soundEnabled)}
              size={isMobile ? 16 : 15}
              color={settings.soundEnabled ? THEME.accentEmeraldText : THEME.textSecondary}
              decorative
            />
          </Pressable>
          {!isMobile && transport.capabilities.supportsBotBanter && (
            <Pressable
              onPress={handleToggleBotBanter}
              style={[
                styles.topBtn,
                settings.showBotBanter && styles.topBtnActive,
              ]}
              accessibilityRole="switch"
              accessibilityState={{ checked: settings.showBotBanter }}
              aria-checked={settings.showBotBanter}
              accessibilityLabel={
                settings.showBotBanter
                  ? 'Table talk on. Tap to disable bot chat and banter'
                  : 'Table talk off. Tap to enable bot chat and banter'
              }
            >
              <SheepsheadIcon
                name={getTalkIconName(settings.showBotBanter)}
                size={14}
                color={settings.showBotBanter ? THEME.accentEmeraldText : THEME.textMuted}
                decorative
              />
              <Text
                style={[
                  styles.topBtnText,
                  settings.showBotBanter ? styles.topBtnTextActive : styles.talkTextOff,
                ]}
              >
                {settings.showBotBanter ? 'Talk' : 'Off'}
              </Text>
            </Pressable>
          )}
          {!isMobile && (
            <>
              <Pressable
                onPress={handleCycleDeck}
                style={styles.topBtn}
                accessibilityRole="button"
                accessibilityLabel="Cycle card deck style"
              >
                <SheepsheadIcon name="deck" size={14} color={THEME.textPrimary} decorative />
                <Text style={styles.topBtnText}>Deck</Text>
              </Pressable>
              <Pressable
                onPress={() => setShowRulesModal(true)}
                style={styles.topBtn}
                accessibilityRole="button"
                accessibilityLabel="Open quick rules reference"
              >
                <SheepsheadIcon name="rules" size={14} color={THEME.textPrimary} decorative />
                <Text style={styles.topBtnText}>Rules</Text>
              </Pressable>
              <Pressable
                {...getPrefetchPressProps('/settings?from=play')}
                onPress={() => {
                  pushRoute('/settings?from=play', {
                    onBeforeNavigate: suspendSoloBackGuard,
                  });
                }}
                style={styles.topBtn}
                accessibilityRole="button"
                accessibilityLabel="Open settings"
              >
                <SheepsheadIcon name="settings" size={15} color={THEME.textPrimary} decorative />
              </Pressable>
            </>
          )}
          {isMobile && (
            <Pressable
              onPress={() => {
                triggerLightHaptic();
                setShowMobileMenu(true);
              }}
              style={[
                styles.topBtn,
                styles.topBtnMobile,
                autoPlay && styles.topBtnAutoActive,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Open table menu for pace, deck, rules, auto-play, and settings"
            >
              <SheepsheadIcon
                name="more-menu"
                size={17}
                color={autoPlay ? THEME.goldLight : THEME.textPrimary}
                decorative
              />
              {autoPlay && <View style={styles.autoSimDot} pointerEvents="none" />}
            </Pressable>
          )}
        </View>
      </View>

      {!isWide && !isMobile && (
        <View style={styles.mobileContractStrip}>
          <SuitText
            text={contractStatus}
            colorMode={settings.deckColorMode}
            style={styles.contractText}
            numberOfLines={1}
          />
        </View>
      )}

      {/* Main Tournament Green Felt Arena */}
      <View
        testID="play-arena"
        role="main"
        style={[
          styles.arena,
          isShort && styles.arenaShort,
          isMobile && styles.arenaMobile,
        ]}
      >
        <Heading level={1} visuallyHidden>Sheepshead Table</Heading>
        {/* Opponents Row (clockwise from viewerSeat) */}
        <View
          onLayout={(e: LayoutChangeEvent) => {
            const { x, y, width: w, height: h } = e.nativeEvent.layout;
            setOpponentsRowLayout((prev) =>
              prev && prev.x === x && prev.y === y && prev.width === w && prev.height === h
                ? prev
                : { x, y, width: w, height: h },
            );
          }}
          style={[
            styles.opponentsRow,
            (isMobile || isLandscapeShort) && styles.opponentsRowMobile,
          ]}
        >
          {opponents.map((opp) => {
            const canToggleOppSuspect = canMarkSeatAsSuspect(state, viewerSeat, opp.seat);
            return (
              <View
                key={opp.seat}
                onLayout={(e: LayoutChangeEvent) => {
                  const { x, y, width: w, height: h } = e.nativeEvent.layout;
                  setOpponentSeatLayouts((prev) => {
                    const cur = prev[opp.seat];
                    if (cur && cur.x === x && cur.y === y && cur.width === w && cur.height === h) {
                      return prev;
                    }
                    return { ...prev, [opp.seat]: { x, y, width: w, height: h } };
                  });
                }}
              >
                <PlayerSeatBadge
                  player={opp}
                  state={state}
                  viewerSeat={viewerSeat}
                  compact={!isWide}
                  ultraCompact={isMobile}
                  slim={isLandscapeShort}
                  width={opponentBadgeWidth}
                  isThinking={
                    !opp.isHuman &&
                    state.turnSeat === opp.seat &&
                    state.phase !== 'trick-over' &&
                    state.phase !== 'hand-over'
                  }
                  isPartnerSuspect={canToggleOppSuspect && viewerSuspectSeats.has(opp.seat)}
                  canToggleSuspect={canToggleOppSuspect}
                  onToggleSuspect={handleTogglePartnerSuspect}
                  onHoverChange={
                    !opp.isHuman &&
                    transport.capabilities.supportsBotBanter &&
                    settings.showBotBanter
                      ? handleSeatHoverChange
                      : undefined
                  }
                />
              </View>
            );
          })}
        </View>

        {/* Center Felt Surface (Blind or Current Trick) */}
        <View
          style={[
            styles.feltCenter,
            isShort && styles.feltCenterShort,
            isMobile && styles.feltCenterMobile,
          ]}
        >
          <View style={styles.feltCenterInner}>
          <View
            testID="play-felt-oval"
            style={[
              styles.feltOval,
              isShort && styles.feltOvalShort,
              isMobile && styles.feltOvalMobile,
              isLandscapeShort && styles.feltOvalLandscape,
              isCompactNonTrickPhase &&
                (isMobile ? styles.feltOvalCompactPromptMobile : styles.feltOvalCompactPrompt),
              isTrickPhase
                ? { height: feltOvalFixedHeight }
                : {
                    minHeight: isCompactNonTrickPhase
                      ? compactNonTrickFeltMinHeight
                      : nonTrickFeltMinHeight,
                  },
              isTrickOver && styles.feltOvalTrickOver,
            ]}
          >
            {isTrickOver && trickPolicy.canSkipTrickWait && (
              <Pressable
                onPress={handleAdvanceTrick}
                accessibilityRole="button"
                accessibilityLabel={`${formatSubjectVerb(state.players[state.currentTrick.winnerSeat ?? 0]?.name, 'win', 'wins')} the trick. ${
                  trickPolicy.shouldAutoAdvanceTrick
                    ? 'Auto-continuing. Tap trick area to continue immediately'
                    : 'Tap anywhere in trick area to continue'
                }`}
                style={({ pressed }) => [
                  StyleSheet.absoluteFill,
                  styles.feltTapOverlay,
                  pressed && styles.feltTapOverlayPressed,
                ]}
              />
            )}
            {/* Phase: Picking / Burying / Calling / Cracking */}
            <FeltPhasePrompt
              phase={state.phase}
              state={state}
              deckStyle={settings.deckStyle}
              colorMode={settings.deckColorMode}
              trickCardWidth={trickCardWidth}
              isMyTurn={isHumanTurn}
              autoPlay={autoPlay}
              selectedBuryCards={selectedBuryCards}
              selectedBuryCount={selectedBuryIds.length}
              selectedBuryPoints={selectedBuryPoints}
              selectedBuryWarning={selectedBuryWarning}
              activePendingUnknownOption={activePendingUnknownOption}
              callOptions={callOptions}
            />

            {/* Phase: Playing / Trick Over -> Show Trick Cards */}
            {(state.phase === 'playing' || state.phase === 'trick-over') && (
              <View style={styles.trickBox} pointerEvents="box-none">
                <View
                  style={[
                    styles.trickHeader,
                    isMobile && styles.trickHeaderMobile,
                    { height: trickHeaderHeight },
                  ]}
                  pointerEvents="box-none"
                >
                  <Text style={styles.feltLabel} pointerEvents="none">
                    TRICK {state.currentTrick.number}/{state.rules.playerCount === 5 ? 6 : 10}
                  </Text>
                  <View style={styles.trickPtsPill} pointerEvents="none">
                    <Text style={styles.trickPtsText}>
                      {isMobile
                        ? `${state.currentTrick.points} pts`
                        : `${state.currentTrick.points} pts in trick`}
                    </Text>
                  </View>
                  {lastCompletedTrick && (
                    <Pressable
                      onPress={handleOpenLastTrick}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={`View previous trick (Trick ${lastCompletedTrick.number}, won by ${objectName(state.players[lastCompletedTrick.winnerSeat ?? 0]?.name, 'player')})`}
                      style={({ pressed }) => [
                        styles.lastTrickPill,
                        isMobile && styles.headerPillCompact,
                        pressed && styles.tapAdvanceBtnPressed,
                      ]}
                    >
                      <SheepsheadIcon name="replay" size={11} color={THEME.goldLight} decorative />
                      <Text style={styles.lastTrickPillText}>
                        {isMobile ? 'Last' : 'Last Trick'}
                      </Text>
                    </Pressable>
                  )}
                  {trickPolicy.canCustomizeProgression && !autoPlay && !isMobile && (
                    <>
                      <Pressable
                        onPress={handleToggleAutoAdvance}
                        hitSlop={6}
                        accessibilityRole="switch"
                        accessibilityState={{ checked: settings.autoAdvanceTricks }}
                        aria-checked={settings.autoAdvanceTricks}
                        accessibilityLabel={
                          settings.autoAdvanceTricks
                            ? 'Auto-advance tricks is on. Tap to wait until you click.'
                            : 'Waiting for click after each trick. Tap to enable auto-advance.'
                        }
                        style={({ pressed }) => [
                          styles.autoAdvancePill,
                          settings.autoAdvanceTricks && styles.autoAdvancePillActive,
                          pressed && styles.tapAdvanceBtnPressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.autoAdvanceText,
                            settings.autoAdvanceTricks && styles.autoAdvanceTextActive,
                          ]}
                        >
                          {settings.autoAdvanceTricks ? 'Auto' : 'Manual'}
                        </Text>
                        {settings.autoAdvanceTricks ? (
                          <SheepsheadIcon
                            name="check"
                            size={11}
                            color={THEME.accentEmeraldText}
                            decorative
                          />
                        ) : null}
                      </Pressable>
                      {settings.autoAdvanceTricks && (
                        <Pressable
                          onPress={handleCycleAnimationSpeed}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`Table pace: ${formatAnimationSpeedLabel(settings.animationSpeed)} (${formatTrickPauseLabel(settings.animationSpeed)} trick pause). Tap to cycle Fast, Normal, Relaxed.`}
                          style={({ pressed }) => [
                            styles.pacePill,
                            pressed && styles.tapAdvanceBtnPressed,
                          ]}
                        >
                          <Text style={styles.pacePillText}>
                            {formatAnimationSpeedLabel(settings.animationSpeed)} ⇄
                          </Text>
                        </Pressable>
                      )}
                    </>
                  )}
                  {trickPolicy.canCustomizeProgression && !autoPlay && isMobile && !settings.autoAdvanceTricks && (
                    <Pressable
                      onPress={handleToggleAutoAdvance}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel="Manual trick advance active. Tap to switch back to Auto."
                      style={({ pressed }) => [
                        styles.autoAdvancePill,
                        styles.headerPillCompact,
                        pressed && styles.tapAdvanceBtnPressed,
                      ]}
                    >
                      <Text style={styles.autoAdvanceText}>Manual</Text>
                    </Pressable>
                  )}
                </View>

                <View
                  style={[
                    styles.trickCardsArea,
                    useTwoRowTrick && styles.trickCardsAreaTwoRow,
                    { height: trickCardsAreaHeight },
                  ]}
                  pointerEvents="box-none"
                >
                  <TrickCardsGrid
                    plays={state.currentTrick.plays}
                    phase={state.phase}
                    winnerSeat={state.currentTrick.winnerSeat}
                    players={state.players}
                    state={state}
                    viewerSeat={viewerSeat}
                    viewerSuspectSeats={viewerSuspectSeats}
                    deckStyle={settings.deckStyle}
                    colorMode={settings.deckColorMode}
                    showTrumpBadges={settings.showTrumpBadges}
                    showPointBadges={settings.showPointBadges}
                    trickCardWidth={trickCardWidth}
                    trickRowHeight={trickRowHeight}
                    trickRowGap={trickRowGap}
                    useTwoRowTrick={useTwoRowTrick}
                    isMobile={isMobile}
                    width={width}
                    canToggleSuspects={true}
                    onToggleSuspect={handleTogglePartnerSuspect}
                    blockBackdropPress={isTrickOver}
                    reduceMotion={reduceMotion}
                    emptyText={
                      isHumanTurn && !autoPlay
                        ? 'Your lead! Tap a card from your hand.'
                        : `${formatSubjectVerb(state.players[state.turnSeat]?.name, 'lead', 'leads')} next...`
                    }
                  />
                </View>

                <View
                  style={[styles.trickFooterSlot, { height: trickFooterHeight }]}
                  pointerEvents="none"
                >
                  {isTrickOver && (
                    <View
                      style={[
                        styles.tapAdvanceBtn,
                        isMobile && !isLandscapeShort && activeBanter && styles.tapAdvanceBtnHidden,
                      ]}
                    >
                      <Text style={styles.tapAdvanceText} numberOfLines={1}>
                        {formatSubjectVerb(state.players[state.currentTrick.winnerSeat ?? 0]?.name, 'win', 'wins')} ·{' '}
                        {!trickPolicy.canSkipTrickWait
                          ? 'Auto-continuing...'
                          : trickPolicy.shouldAutoAdvanceTrick
                            ? 'Auto-continuing (tap to skip)'
                            : 'Tap anywhere to continue →'}
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            )}
          </View>

          {!isLandscapeShort && (
            <View style={[styles.tickerSlot, isMobile && styles.tickerSlotMobile]} />
          )}
          {!isLandscapeShort &&
          !(isMobile && activeBanter) &&
          latestLog &&
          !(isMobile && isTrickOver) ? (
            <View style={styles.tickerAnchor} pointerEvents="none">
              <View
                testID="play-action-ticker"
                style={[styles.ticker, isMobile && styles.tickerMobile]}
              >
                <SuitText
                  text={latestLog.text}
                  colorMode={settings.deckColorMode}
                  style={[styles.tickerText, isMobile && styles.tickerTextMobile]}
                />
              </View>
            </View>
          ) : null}
          {isMobile && !isLandscapeShort && activeBanter ? (
            <View style={styles.mobileBanterAnchor} pointerEvents="box-none">
              <Pressable
                onPress={handleBanterBubblePress}
                accessibilityRole="button"
                accessibilityLabel={`${state.players[activeBanter.seat]?.name ?? 'Bot'} says: ${activeBanter.text}. Tap to dismiss.`}
                style={({ pressed }) => [
                  styles.mobileBanterPill,
                  pressed && styles.mobileBanterPillPressed,
                ]}
              >
                <Text style={[styles.mobileBanterText, isVeryShort && styles.mobileBanterTextShort]}>
                  <Text style={styles.mobileBanterSpeaker}>
                    {state.players[activeBanter.seat]?.name ?? 'Bot'}:{' '}
                  </Text>
                  “{activeBanter.text}”
                </Text>
              </Pressable>
            </View>
          ) : null}
          </View>
        </View>

            {/* Contextual Action Controls for Active Human */}
            <TableActionDock
              phase={state.phase}
              isMyTurn={isHumanTurn && !autoPlay}
              isPickerCracking={state.turnSeat === state.pickerSeat}
              canCrack={
                (state.goingAlone || state.turnSeat !== state.partnerSeat) &&
                !state.passedSeats.includes(state.turnSeat)
              }
              isShort={isShort}
              isMobile={isMobile}
              isCompactSize={isVeryShort || isLandscapeShort}
              selectedBuryCount={selectedBuryIds.length}
              selectedBuryPoints={selectedBuryPoints}
              selectedBuryWarning={selectedBuryWarning}
              activePendingUnknownOption={activePendingUnknownOption}
              activeSelectedUnderCardId={activeSelectedUnderCardId}
              callOptions={callOptions}
              onPick={requestPick}
              onConfirmBury={handleConfirmBury}
              onClearBury={() => setSelectedBuryIds([])}
              onConfirmUnknownCall={handleConfirmUnknownCall}
              onCancelUnknownCall={handleCancelUnknownCall}
              onCallOption={handleCallOption}
              onCrack={handleCrack}
            />

            {/* Chess.com Coach Panel (fixed-height slot during play so middle felt box never shifts) */}
            {showCoachSlot && (
              <View
                testID="play-coach-slot"
                style={[
                  styles.coachSlot,
                  isTrickPhase && { height: coachSlotHeight },
                ]}
              >
                <CoachPanel
                  advice={advice}
                  coachMode={settings.coachMode}
                  colorMode={settings.deckColorMode}
                  lastReview={lastMoveReview}
                  isHumanTurn={isHumanTurn}
                  hintRequested={hintRequested}
                  onRequestHint={() => {
                    triggerLightHaptic();
                    setHintTurnKey(currentTurnKey);
                  }}
                  onApply={handleApplyAdvice}
                  compact={isShort || isMobile}
                  tight={isVeryShort}
                  hideAvatar={isMobile}
                />
              </View>
            )}

            {/* Viewer Seat + Fanned Hand */}
            <View
              testID="play-human-zone"
              onLayout={(e: LayoutChangeEvent) => {
                const { x, y, width: w, height: h } = e.nativeEvent.layout;
                setHumanZoneLayout((prev) =>
                  prev && prev.x === x && prev.y === y && prev.width === w && prev.height === h
                    ? prev
                    : { x, y, width: w, height: h },
                );
              }}
              style={[
                styles.humanZone,
                isShort && styles.humanZoneShort,
                isMobile && styles.humanZoneMobile,
                isLandscapeShort && styles.humanZoneLandscape,
              ]}
            >
              {!isLandscapeShort ? (
                <View
                  style={[
                    styles.humanHeaderRow,
                    (isVeryShort || isMobile) && styles.humanHeaderRowTight,
                  ]}
                >
                  <PlayerSeatBadge
                    player={state.players[viewerSeat]}
                    state={state}
                    viewerSeat={viewerSeat}
                    compact
                    slim={isMobile || isVeryShort}
                    showPillsInSlim={isMobile}
                    width={isMobile ? Math.min(242, Math.max(196, width - 126)) : 176}
                  />
                  {isHumanTurn && !autoPlay ? (
                    <View style={[styles.yourTurnPill, isMobile && styles.yourTurnPillMobile]}>
                      <Text style={styles.yourTurnText}>
                        {isMobile
                          ? state.phase === 'playing'
                            ? 'YOUR TURN'
                            : state.phase === 'burying'
                              ? 'BURY 2'
                              : 'YOUR TURN'
                          : state.phase === 'playing'
                            ? 'YOUR TURN · Play a card'
                            : state.phase === 'burying'
                              ? 'YOUR TURN · Bury 2 cards'
                              : 'YOUR TURN'}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.handHint} numberOfLines={1}>
                      {autoPlay
                        ? isMobile
                          ? 'Auto-Play on'
                          : 'Auto-Play on (tap Stop Auto to take over)'
                        : state.phase === 'trick-over'
                          ? !trickPolicy.canSkipTrickWait
                            ? 'Auto-advancing...'
                            : trickPolicy.shouldAutoAdvanceTrick
                              ? isMobile
                                ? 'Tap felt to skip'
                                : 'Auto-advancing · Tap felt to skip'
                              : isMobile
                                ? 'Tap felt to continue'
                                : 'Tap felt anywhere to continue'
                          : isMobile
                            ? 'Trumps ← Fail →'
                            : 'Trumps left → Fail right'}
                    </Text>
                  )}
                </View>
              ) : (
                <PlayerSeatBadge
                  player={state.players[viewerSeat]}
                  state={state}
                  viewerSeat={viewerSeat}
                  compact
                  slim
                  width={136}
                />
              )}

              <PlayerHandFan
                handSlots={handSlots}
                state={state}
                viewerSeat={viewerSeat}
                deckStyle={settings.deckStyle}
                colorMode={settings.deckColorMode}
                showTrumpBadges={settings.showTrumpBadges}
                showPointBadges={settings.showPointBadges}
                useTwoRowHand={useTwoRowHand}
                handCardWidth={handCardWidth}
                handCardHeight={handCardHeight}
                handOverlap={handOverlap}
                useLeftAlignedHandIndices={useLeftAlignedHandIndices}
                isShort={isShort}
                isMobile={isMobile}
                isLandscapeShort={isLandscapeShort}
                canInteract={canInteractWithHand}
                onCardPress={handleHandCardPress}
                selectedCardIds={selectedHandCardIds}
                legalPlayIds={
                  !autoPlay &&
                  isHumanTurn &&
                  state.phase === 'calling' &&
                  activePendingUnknownOption !== null
                    ? new Set(
                        (state.hands[viewerSeat] ?? [])
                          .filter((c) => !c.isTrump)
                          .map((c) => c.id),
                      )
                    : view.legalPlayIds
                }
                illegalPlayReasons={
                  !autoPlay &&
                  isHumanTurn &&
                  state.phase === 'calling' &&
                  activePendingUnknownOption !== null
                    ? Object.fromEntries(
                        (state.hands[viewerSeat] ?? [])
                          .filter((c) => c.isTrump)
                          .map((c) => [
                            c.id,
                            'Only fail cards (non-trump) can be placed as Card Under.',
                          ]),
                      )
                    : view.illegalPlayReasons
                }
                isPlayDisabledActive={
                  !autoPlay &&
                  isHumanTurn &&
                  (state.phase === 'playing' ||
                    (state.phase === 'calling' && activePendingUnknownOption !== null))
                }
                suggestedCardIds={showCoachAdvice && !autoPlay ? highlightedIds : undefined}
                onHandFanLayout={handleHandFanLayout}
                onCardSlotLayout={handleCardSlotLayout}
                onCardPointerEnter={handleCardPointerEnter}
                onCardPointerLeave={handleCardPointerLeave}
              />
            </View>

        {activeBanter && !isMobile && (
          <BotBanterBubble
            text={activeBanter.text}
            speakerName={state.players[activeBanter.seat]?.name}
            showSpeakerName={activeBanter.isReplay}
            containerWidth={banterContainerWidth}
            horizontalPad={banterHorizontalPad}
            anchorCenterX={activeBanter.anchorCenterX}
            anchorBottomY={activeBanter.anchorBottomY}
            isWide={isWide}
            compactMode={isLandscapeShort || isVeryShort}
            isExpanded={isBanterExpanded}
            isHovered={
              isBanterBubbleHovered || hoveredBanterSeat === activeBanter.seat
            }
            onHoverChange={handleBanterBubbleHoverChange}
            onPress={handleBanterBubblePress}
          />
        )}
        {activeIllegalTooltip && (
          <IllegalPlayTooltip
            reason={activeIllegalTooltip.reason}
            colorMode={settings.deckColorMode}
            containerWidth={banterContainerWidth}
            horizontalPad={banterHorizontalPad}
            anchorCenterX={activeIllegalTooltip.anchorCenterX}
            anchorBottomOffset={activeIllegalTooltip.anchorBottomOffset}
            isWide={isWide}
          />
        )}
      </View>

      {/* End-of-Hand Scoring + Coach Game Review Modal */}
      <HandResultModal
        visible={state.phase === 'hand-over' && !showLeaveModal}
        state={state}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        onNextHand={handleNextHand}
        onRequestLeave={handleOpenLeaveModal}
        backHandlerRef={handResultBackRef}
        reviewSummary={reviewSummary}
        ratingChange={null}
        viewerSeat={viewerSeat}
      />

      {/* Quick Rules & Trump Reference Modal */}
      <QuickRulesModal
        visible={showRulesModal}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        onClose={handleCloseRules}
        onOpenAcademy={handleOpenAcademyFromTable}
      />

      {/* Previous Completed Trick Inspector Modal */}
      <LastTrickModal
        visible={lastTrickModalVisible}
        trick={lastCompletedTrick}
        state={state}
        viewerSeat={viewerSeat}
        viewerSuspectSeats={viewerSuspectSeats}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        canToggleSuspects={true}
        onToggleSuspect={handleTogglePartnerSuspect}
        onClose={handleCloseLastTrick}
      />

      {/* Solo Pick Confirmation Modal (No Callable Partner in Current 6-Card Hand) */}
      <SoloPickConfirmModal
        visible={soloPickModalVisible}
        warning={prePickGoAloneWarning}
        onCancel={handleCancelSoloPick}
        onPass={handlePassFromSoloPick}
        onConfirm={handleConfirmSoloPick}
      />

      {/* Solo Bury Confirmation Modal (No Fail Cards / No Callable Partner) */}
      <SoloBuryConfirmModal
        visible={soloBuryModalVisible}
        buriedCards={pendingSoloBuryCards}
        warning={pendingSoloBuryWarning}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        onCancel={handleCancelSoloBury}
        onConfirm={handleConfirmSoloBury}
      />

      {/* Rare Rule Reminder Modal (Leaster, Doubler, Crack, Recrack, Going Alone, Call-10, Unknown) */}
      <RuleReminderModal
        visible={ruleReminderModalVisible}
        reminder={activeRuleReminderContent}
        colorMode={settings.deckColorMode}
        onDismiss={handleDismissRuleReminder}
      />

      {/* Leave / Pause / Two-Step Abandon Match Modal */}
      <LeaveMatchModal
        visible={showLeaveModal}
        summary={leaveSummary}
        mode={mode}
        onKeepPlaying={handleKeepPlaying}
        onSaveAndLobby={handleSaveAndLobby}
        onAbandonMatch={handleAbandonMatch}
      />

      {/* Mobile Overflow Table Options Sheet */}
      <MobileTableMenuModal
        visible={showMobileMenu}
        handNumber={state.handNumber}
        contractStatus={contractStatus}
        colorMode={settings.deckColorMode}
        deckStyle={settings.deckStyle}
        soundEnabled={settings.soundEnabled}
        showBotBanter={settings.showBotBanter}
        supportsBotBanter={transport.capabilities.supportsBotBanter}
        supportsAutoSim={transport.capabilities.supportsAutoSim}
        autoPlay={autoPlay}
        supportsCoachLive={transport.capabilities.supportsCoachLive}
        coachMode={settings.coachMode}
        canCustomizeProgression={trickPolicy.canCustomizeProgression}
        autoAdvanceTricks={settings.autoAdvanceTricks}
        animationSpeed={settings.animationSpeed}
        onClose={() => setShowMobileMenu(false)}
        onToggleSound={() => {
          const turningOn = !settings.soundEnabled;
          toggleSound();
          if (turningOn) {
            setTimeout(() => playSound('select'), 20);
          }
        }}
        onToggleBotBanter={handleToggleBotBanter}
        onToggleAutoPlay={handleToggleAutoPlay}
        onCycleCoachMode={toggleTips}
        onToggleAutoAdvance={handleToggleAutoAdvance}
        onCycleAnimationSpeed={handleCycleAnimationSpeed}
        onCycleDeckStyle={handleCycleDeck}
        onOpenRules={() => setShowRulesModal(true)}
        onOpenAcademy={handleOpenAcademyFromTable}
        onOpenSettings={() => {
          pushRoute('/settings?from=play', {
            onBeforeNavigate: suspendSoloBackGuard,
          });
        }}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
  loadingText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    backgroundColor: THEME.bgInset,
    gap: 8,
  },
  topBarMobile: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 4,
  },
  topBarTight: {
    paddingHorizontal: 6,
    gap: 3,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  topLeftTight: {
    gap: 4,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  topRightTight: {
    gap: 3,
  },
  topBtn: {
    flexDirection: 'row',
    gap: 5,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    minHeight: 32,
    justifyContent: 'center',
    alignItems: 'center',
  },
  topBtnCompact: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    minWidth: 32,
  },
  topBtnMobile: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    minWidth: 36,
    minHeight: 34,
    position: 'relative',
  },
  topMenuGlyph: {
    fontSize: 18,
    lineHeight: 18,
    fontWeight: '900',
  },
  autoSimDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: THEME.gold,
  },
  topBtnTight: {
    paddingHorizontal: 5,
    minWidth: 28,
  },
  talkIconWrap: {
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  talkIconOff: {
    opacity: 0.48,
  },
  talkSlash: {
    position: 'absolute',
    width: 18,
    height: 2,
    backgroundColor: THEME.textMuted,
    borderRadius: 1,
    transform: [{ rotate: '-45deg' }],
  },
  talkTextOff: {
    color: THEME.textMuted,
  },
  topBtnActive: {
    backgroundColor: THEME.accentEmeraldSubtleStrong,
    borderColor: THEME.accentEmerald,
  },
  topBtnAutoActive: {
    backgroundColor: THEME.goldSubtleStrong,
    borderColor: THEME.gold,
  },
  topBtnText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  topBtnTextActive: {
    color: THEME.accentEmeraldText,
  },
  topBtnAutoText: {
    color: THEME.goldLight,
    fontWeight: '900',
  },
  handPill: {
    backgroundColor: THEME.bgCard,
    borderColor: THEME.borderStrong,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  handPillCompact: {
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  handPillTight: {
    paddingHorizontal: 6,
  },
  handPillText: {
    color: THEME.goldLight,
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  contractPill: {
    backgroundColor: THEME.bgCard,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  mobileInlineContractPill: {
    backgroundColor: THEME.bgCard,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    flexShrink: 1,
  },
  mobileInlineContractText: {
    fontSize: 12.5,
  },
  mobileContractStrip: {
    backgroundColor: THEME.bgInset,
    paddingVertical: 4,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  contractText: {
    color: THEME.goldLight,
    fontSize: 13,
    fontWeight: '700',
  },
  arena: {
    flex: 1,
    position: 'relative',
    backgroundColor: THEME.bgFelt,
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 8,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({ touchAction: 'none', overscrollBehavior: 'none' } as any)
      : {}),
  },
  arenaShort: {
    paddingTop: 5,
    paddingBottom: 5,
  },
  arenaMobile: {
    paddingTop: 3,
    paddingBottom: 3,
  },
  opponentsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 10,
    zIndex: 20,
  },
  opponentsRowMobile: {
    flexWrap: 'nowrap',
    gap: 4,
    paddingHorizontal: 5,
  },
  feltCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  feltCenterShort: {
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  feltCenterMobile: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  feltCenterInner: {
    width: '100%',
    alignItems: 'center',
    position: 'relative',
  },
  feltOval: {
    width: '100%',
    maxWidth: 880,
    backgroundColor: THEME.bgFeltLight,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: THEME.feltBorder,
    paddingHorizontal: 14,
    paddingVertical: 12,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  feltOvalShort: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
  },
  feltOvalMobile: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 14,
  },
  feltOvalLandscape: {
    paddingVertical: 6,
  },
  feltOvalCompactPrompt: {
    paddingVertical: 10,
  },
  feltOvalCompactPromptMobile: {
    paddingVertical: 8,
  },
  feltOvalTrickOver: {
    borderColor: THEME.borderGold,
  },
  feltTapOverlay: {
    borderRadius: 18,
  },
  feltTapOverlayPressed: {
    backgroundColor: THEME.goldSubtle,
  },
  blindBox: {
    alignItems: 'center',
    gap: 8,
  },
  buryPreviewRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  buryCardChip: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  buryCardChipText: {
    color: THEME.goldLight,
    fontSize: 11,
    fontWeight: '800',
  },
  buryTotalPillActive: {
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
  },
  buryTotalText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '800',
  },
  soloBuryWarnPill: {
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  soloBuryWarnText: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '800',
    textAlign: 'center',
  },
  cardUnderBadge: {
    backgroundColor: THEME.goldSubtleStrong,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  cardUnderBadgeText: {
    color: THEME.goldLight,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  handUnderPill: {
    position: 'absolute',
    bottom: 2,
    alignSelf: 'center',
    backgroundColor: THEME.goldPillBg,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  handUnderPillText: {
    color: THEME.bgDeep,
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  blindCards: {
    flexDirection: 'row',
    gap: 12,
  },
  feltLabel: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '900',
    letterSpacing: 1.0,
  },
  feltSub: {
    color: THEME.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    maxWidth: 460,
    lineHeight: 20,
  },
  trickBox: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
  },
  trickHeader: {
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'nowrap',
    gap: 8,
  },
  trickHeaderMobile: {
    gap: 5,
  },
  headerPillCompact: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  autoAdvancePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  pacePill: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  pacePillText: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '700',
  },
  lastTrickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  lastTrickPillText: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '800',
  },
  autoAdvancePillActive: {
    backgroundColor: THEME.accentEmeraldSubtleStrong,
    borderColor: THEME.accentEmerald,
  },
  autoAdvanceText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  autoAdvanceTextActive: {
    color: THEME.accentEmeraldText,
    fontWeight: '800',
  },
  trickCardsArea: {
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 8,
  },
  trickCardsAreaTwoRow: {
    paddingTop: 0,
  },
  trickTwoRowWrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trickTwoRowLine: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    gap: 8,
    paddingTop: 8,
  },
  trickFooterSlot: {
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  trickRoleSlot: {
    minHeight: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  trickRoleSlotCompact: {
    minHeight: 19,
  },
  trickPtsPill: {
    backgroundColor: THEME.bgDeep,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  trickPtsText: {
    color: THEME.accentEmeraldText,
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  trickCardsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'flex-start',
    gap: 10,
  },
  trickCardsRowMobile: {
    gap: 4,
  },
  trickCardsNoWrap: {
    flexWrap: 'nowrap',
  },
  trickCardSlot: {
    alignItems: 'center',
    gap: 3,
  },
  trickCardSlotPressable: {
    alignItems: 'center',
    gap: 3,
  },
  trickCardSlotPressed: {
    opacity: 0.82,
  },
  trickPlayerTag: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    maxWidth: 78,
  },
  trickPlayerTagCompact: {
    fontSize: 11,
    maxWidth: 66,
  },
  trickWinnerTag: {
    color: THEME.goldLight,
    fontWeight: '900',
  },
  tapAdvanceBtn: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 12,
    paddingVertical: 4.5,
    borderRadius: 999,
  },
  tapAdvanceBtnHidden: {
    opacity: 0,
  },
  tapAdvanceBtnPressed: {
    opacity: 0.78,
  },
  tapAdvanceText: {
    color: THEME.goldLight,
    fontSize: 13,
    fontWeight: '800',
  },
  tickerSlot: {
    height: 28,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickerSlotMobile: {
    height: 26,
  },
  tickerAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  ticker: {
    backgroundColor: THEME.overlaySurface,
    paddingHorizontal: 12,
    paddingVertical: 3.5,
    borderRadius: 13,
    maxWidth: '96%',
    alignSelf: 'center',
  },
  tickerMobile: {
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  tickerText: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
    textAlign: 'center',
  },
  tickerTextMobile: {
    fontSize: 12,
    lineHeight: 16,
  },
  mobileBanterAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    zIndex: 40,
  },
  mobileBanterPill: {
    backgroundColor: THEME.surfaceLight,
    borderWidth: 1.5,
    borderColor: THEME.borderGold,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    maxWidth: '98%',
    alignSelf: 'center',
    shadowColor: THEME.shadowColor,
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 10,
  },
  mobileBanterPillPressed: {
    opacity: 0.86,
  },
  mobileBanterText: {
    color: THEME.textOnLight,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '700',
    textAlign: 'center',
    flexShrink: 1,
  },
  mobileBanterTextShort: {
    fontSize: 12.5,
    lineHeight: 16.5,
  },
  mobileBanterSpeaker: {
    color: THEME.actionPrimary,
    fontWeight: '900',
  },
  actionDock: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  actionDockShort: {
    gap: 8,
    marginBottom: 4,
  },
  callDock: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  humanZone: {
    paddingHorizontal: 10,
    paddingTop: 2,
    alignItems: 'center',
  },
  humanZoneShort: {
    paddingHorizontal: 8,
    paddingTop: 0,
  },
  humanZoneMobile: {
    paddingHorizontal: 6,
    paddingTop: 0,
    paddingBottom: 2,
  },
  humanZoneLandscape: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingBottom: 2,
  },
  coachSlot: {
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  humanHeaderRow: {
    width: '100%',
    maxWidth: 820,
    height: 68,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
    paddingHorizontal: 4,
    gap: 6,
  },
  humanHeaderRowTight: {
    height: 48,
    marginBottom: 0,
  },
  yourTurnPill: {
    backgroundColor: THEME.turnActiveSubtle,
    borderWidth: 1,
    borderColor: THEME.turnActiveBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  yourTurnPillMobile: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    flexShrink: 0,
  },
  yourTurnText: {
    color: THEME.turnActiveText,
    fontSize: 12.5,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  handHint: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  handFan: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingTop: 10,
    paddingBottom: 8,
  },
  handSingleRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  handGrid: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingTop: 12,
    paddingBottom: 8,
  },
  handGridRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  handFanShort: {
    paddingTop: 4,
    paddingBottom: 4,
  },
  handFanMobile: {
    paddingTop: 10,
    paddingBottom: 4,
  },
  handFanLandscape: {
    paddingTop: 4,
    paddingBottom: 2,
  },
  emptyCardHalo: {
    borderRadius: 9,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: THEME.goldHaloBorder,
    backgroundColor: THEME.feltInset,
    padding: 4,
  },
  emptyCardHaloInner: {
    flex: 1,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: THEME.neutralTintBg,
  },
});
