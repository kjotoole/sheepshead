import { router, useIsFocused, useLocalSearchParams, usePreventRemove } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { DECK_STYLES } from '../components/cards/deckStyles';
import { SvgCard } from '../components/cards/SvgCard';
import { CoachPanel } from '../components/game/AdviceBanner';
import {
  BotBanterBubble,
  getBanterDurationMs,
  RectLayout,
} from '../components/game/BotBanterBubble';
import { HandResultModal } from '../components/game/HandResultModal';
import { IllegalPlayTooltip } from '../components/game/IllegalPlayTooltip';
import { LastTrickModal } from '../components/game/LastTrickModal';
import { PlayerSeatBadge } from '../components/game/PlayerSeatBadge';
import { LeaveMatchModal } from '../components/game/LeaveMatchModal';
import { MobileTableMenuModal } from '../components/game/MobileTableMenuModal';
import { QuickRulesModal } from '../components/game/QuickRulesModal';
import { RoleBadge } from '../components/game/RoleBadge';
import { RuleReminderModal } from '../components/game/RuleReminderModal';
import { SoloBuryConfirmModal } from '../components/game/SoloBuryConfirmModal';
import { ChessButton } from '../components/ui/ChessButton';
import { SuitText } from '../components/ui/SuitText';
import { getStrategicAdvice } from '../engine/advisor';
import {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  chooseUnderCard,
  decideCrack,
  decidePick,
  makePersonality,
} from '../engine/ai';
import {
  BotBanterEvent,
  getBotBanterLine,
  getBotById,
  getPlayerAvatarId,
  getPlayerRating,
} from '../engine/bots';
import {
  adaptPersonalityToPlayer,
  analyzePlayerStyle,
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
import { countPoints, formatCardShort, getCard, SUIT_NAMES } from '../engine/cards';
import {
  formatContractStatusAction,
  formatSubjectVerb,
  isSecondPerson,
  objectName,
  pluralize,
} from '../engine/grammar';
import { evaluateHumanDecision, summarizeHandReview } from '../engine/coachReview';
import { createPassAndPlayPlayers, LocalMatchTransport } from '../engine/matchController';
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
  analyzeHandForcedGoAlone,
  getCallableOptions,
  getForcedSoloCallOption,
} from '../engine/rules';
import {
  canMarkSeatAsSuspect,
  canUsePartnerSuspects,
  getSeatRoleIndicator,
  SeatRoleIndicator,
  togglePartnerSuspect,
} from '../engine/tableRoles';
import {
  formatAnimationSpeedLabel,
  formatTrickPauseLabel,
  getNextAnimationSpeed,
  resolveTrickProgressionPolicy,
  TABLE_PACE_MS,
} from '../engine/tablePace';
import {
  CallOption,
  Card,
  CardId,
  DeckColorMode,
  DeckStyleId,
  GameState,
  MoveReviewEntry,
} from '../engine/types';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { disambiguatePlayers } from '../engine/playerNames';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import { THEME } from '../theme/colors';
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

const AUTO_COACH_PERSONALITY = makePersonality('balanced', 'hard');
const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const ILLEGAL_CARD_WEB_STYLE =
  Platform.OS === 'web' ? ({ cursor: 'not-allowed' } as unknown as ViewStyle) : null;

const AnimatedTrickCard = React.memo(function AnimatedTrickCard({
  card,
  deckStyle,
  colorMode,
  width,
  isWinner,
  showTrumpBadge,
  showPointBadge,
  playerName,
  compact,
  seat,
  roleIndicator,
  goingAlone,
  partnerRevealed,
  isCardUnder = false,
  canToggleSuspect,
  onToggleSuspect,
  blockBackdropPress = false,
  reduceMotion = false,
}: {
  card: Card;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  width: number;
  isWinner: boolean;
  showTrumpBadge: boolean;
  showPointBadge: boolean;
  playerName: string;
  compact: boolean;
  seat: number;
  roleIndicator: SeatRoleIndicator;
  goingAlone: boolean;
  partnerRevealed: boolean;
  isCardUnder?: boolean;
  canToggleSuspect: boolean;
  onToggleSuspect?: (seat: number) => void;
  blockBackdropPress?: boolean;
  reduceMotion?: boolean;
}) {
  const [anim] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));
  const [winScale] = useState(() => new Animated.Value(1));
  const [translateY] = useState(() =>
    anim.interpolate({
      inputRange: [0, 1],
      outputRange: [-14, 0],
    }),
  );
  const [enterScale] = useState(() =>
    anim.interpolate({
      inputRange: [0, 1],
      outputRange: [0.88, 1],
    }),
  );
  const [combinedScale] = useState(() => Animated.multiply(enterScale, winScale));

  useEffect(() => {
    if (reduceMotion) {
      anim.setValue(1);
      return;
    }
    Animated.timing(anim, {
      toValue: 1,
      duration: 180,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [anim, reduceMotion]);

  useEffect(() => {
    if (isWinner && !reduceMotion) {
      Animated.spring(winScale, {
        toValue: 1.06,
        friction: 6,
        tension: 120,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    } else {
      winScale.setValue(isWinner ? 1.04 : 1);
    }
  }, [isWinner, winScale, reduceMotion]);

  const useFullRoleLabel = width >= 72 || !compact;
  const roleBadge =
    roleIndicator === 'picker' ? (
      <RoleBadge
        role="picker"
        label={goingAlone ? (useFullRoleLabel ? 'ALONE' : 'SOLO') : useFullRoleLabel ? 'PICKER' : 'PICK'}
        compact={!useFullRoleLabel}
      />
    ) : roleIndicator === 'partner' ? (
      <RoleBadge
        role="partner"
        label={useFullRoleLabel ? (partnerRevealed ? 'PARTNER' : 'SECRET') : 'PART'}
        compact={!useFullRoleLabel}
      />
    ) : roleIndicator === 'suspect' ? (
      <RoleBadge
        role="suspect"
        compact
      />
    ) : null;

  const slotContent = (
    <>
      <SvgCard
        card={card}
        deckStyle={deckStyle}
        colorMode={colorMode}
        width={width}
        selected={isWinner}
        selectedLift={-6}
        showTrumpBadge={showTrumpBadge}
        showPointBadge={showPointBadge}
      />
      <Text
        style={[
          styles.trickPlayerTag,
          compact && styles.trickPlayerTagCompact,
          { maxWidth: Math.max(width + 4, compact ? 66 : 82) },
          isWinner && styles.trickWinnerTag,
        ]}
        numberOfLines={1}
      >
        {isWinner ? '★ ' : ''}
        {playerName}
      </Text>
      <View style={[styles.trickRoleSlot, compact && styles.trickRoleSlotCompact]}>
        {isCardUnder ? (
          <View style={styles.cardUnderBadge}>
            <Text style={styles.cardUnderBadgeText}>UNDER</Text>
          </View>
        ) : (
          roleBadge
        )}
      </View>
    </>
  );

  return (
    <Animated.View
      pointerEvents="auto"
      style={[
        styles.trickCardSlot,
        {
          opacity: anim,
          transform: [{ translateY }, { scale: combinedScale }],
        },
      ]}
    >
      {canToggleSuspect && onToggleSuspect ? (
        <Pressable
          onPress={(e) => {
            e.stopPropagation?.();
            onToggleSuspect(seat);
          }}
          style={({ pressed }) => [
            styles.trickCardSlotPressable,
            pressed && styles.trickCardSlotPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            roleIndicator === 'suspect'
              ? `Remove partner suspect mark from ${objectName(playerName)}`
              : `Mark ${objectName(playerName)} as a partner suspect`
          }
          accessibilityState={{ selected: roleIndicator === 'suspect' }}
        >
          {slotContent}
        </Pressable>
      ) : blockBackdropPress ? (
        <View
          onStartShouldSetResponder={() => true}
          style={styles.trickCardSlotPressable}
        >
          {slotContent}
        </View>
      ) : (
        slotContent
      )}
    </Animated.View>
  );
});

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
  const requestedMode: ActiveMatchMode =
    modeParam === 'pass-and-play' ? 'pass-and-play' : 'solo-bots';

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
  const { hydrated: settingsHydrated } = useGameSettings();
  const { activeMatch, hydrated: matchHydrated, createMatchId } = useActiveMatch();
  const params = useLocalSearchParams<{
    mode?: string;
    resume?: string;
    fresh?: string;
    nonce?: string;
  }>();

  if (!settingsHydrated || !matchHydrated) {
    return <SafeAreaView style={styles.safe} edges={['top', 'bottom']} />;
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
    recordHumanHandResult,
    recordHandMemory,
  } = useGameSettings();
  const { saveActiveMatch, clearActiveMatch } = useActiveMatch();
  const { recordProfileHandResult } = useAuth();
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
    if (mode === 'pass-and-play') {
      return disambiguatePlayers(
        createPassAndPlayPlayers(
          settings.players,
          settings.passAndPlayHumanSeats,
          settings.passAndPlayHumanNames,
          settings.passAndPlayHumanAvatars,
        ),
      );
    }
    return disambiguatePlayers(settings.players);
  }, [
    mode,
    settings.players,
    settings.passAndPlayHumanSeats,
    settings.passAndPlayHumanNames,
    settings.passAndPlayHumanAvatars,
  ]);

  const localSeats = useMemo(() => {
    if (initialSnapshot) {
      return initialSnapshot.localSeats;
    }
    if (mode === 'pass-and-play') {
      return settings.passAndPlayHumanSeats.filter((s) => s < settings.rules.playerCount);
    }
    return [0];
  }, [initialSnapshot, mode, settings.passAndPlayHumanSeats, settings.rules.playerCount]);

  const [transport] = useState(
    () =>
      new LocalMatchTransport(
        {
          mode,
          players: initialSnapshot ? initialSnapshot.state.players : activePlayers,
          rules: initialSnapshot ? initialSnapshot.state.rules : settings.rules,
          localSeats,
        },
        undefined,
        initialSnapshot
          ? {
              state: initialSnapshot.state,
              viewerSeat: initialSnapshot.viewerSeat,
              confirmedSeat: initialSnapshot.confirmedSeat,
              requireHandoffOnRestore: true,
            }
          : undefined,
      ),
  );

  const [state, setState] = useState<GameState>(() => transport.getState());
  const [handoffTick, setHandoffTick] = useState(0);
  const [selectedBuryIds, setSelectedBuryIds] = useState<CardId[]>([]);
  const [pendingSoloBuryIds, setPendingSoloBuryIds] = useState<[CardId, CardId] | null>(null);
  const [dismissedForcedAloneKey, setDismissedForcedAloneKey] = useState<string | null>(null);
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
  const [ratingChange, setRatingChange] = useState<{
    before: number;
    after: number;
    delta: number;
  } | null>(() => initialSnapshot?.ratingChange ?? null);
  const [botBanter, setBotBanter] = useState<{
    seat: number;
    text: string;
    key: number;
  } | null>(null);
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
  const banterCounterRef = useRef<number>(1);
  const showBotBanterRef = useRef<boolean>(settings.showBotBanter);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handStyleObsRef = useRef<HandStyleObservation>(createEmptyHandObservation(0));
  const currentTurnKey = `${state.handNumber}-${state.phase}-${state.turnSeat}-${state.currentTrick.plays.length}`;
  const hintRequested = hintTurnKey === currentTurnKey;
  const pendingHandoffSeat = transport.getPendingHandoffSeat();
  const viewerSeat = transport.getViewerSeat();
  const lastCompletedTrick =
    state.completedTricks.length > 0
      ? state.completedTricks[state.completedTricks.length - 1]
      : null;
  const lastTrickModalVisible =
    showLastTrickModal &&
    lastCompletedTrick !== null &&
    state.phase !== 'hand-over' &&
    pendingHandoffSeat === null;

  // Subscribe to MatchTransport state stream
  useEffect(() => {
    const unsub = transport.subscribe((next) => {
      setState(next);
      setHandoffTick((t) => t + 1);
    });
    return () => {
      unsub();
      transport.dispose();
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

  const buildSnapshot = useCallback((): ActiveMatchSnapshot => {
    return {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId,
      mode,
      localSeats,
      viewerSeat: transport.getViewerSeat(),
      confirmedSeat: transport.getConfirmedSeat(),
      state: transport.getState(),
      handReviewEntries,
      lastMoveReview,
      suspectsState,
      ratingChange,
      savedAt: Date.now(),
    };
  }, [transport, matchId, mode, localSeats, handReviewEntries, lastMoveReview, suspectsState, ratingChange]);

  const currentSnapshot = useMemo<ActiveMatchSnapshot>(
    () => ({
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId,
      mode,
      localSeats,
      viewerSeat,
      confirmedSeat: transport.getConfirmedSeat(),
      state,
      handReviewEntries,
      lastMoveReview,
      suspectsState,
      ratingChange,
      savedAt: 0,
    }),
    // handoffTick ensures snapshot updates when confirmHandoff(seat) changes confirmedSeat
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      matchId,
      mode,
      localSeats,
      viewerSeat,
      handoffTick,
      state,
      handReviewEntries,
      lastMoveReview,
      suspectsState,
      ratingChange,
      transport,
    ],
  );

  const leaveSummary = useMemo(
    () => describeActiveMatch(currentSnapshot),
    [currentSnapshot],
  );

  // Auto-save active match snapshot so navigation/refresh/backgrounding never loses progress
  useEffect(() => {
    if (isExitingRef.current) return;
    saveActiveMatch({
      ...currentSnapshot,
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
    setBotBanter(null);
    setLastBanterBySeat({});
    setHoveredBanterSeat(null);
    setIsBanterBubbleHovered(false);
    setExpandedBanterId(null);
  }, []);

  const [prevShowBotBanter, setPrevShowBotBanter] = useState(settings.showBotBanter);
  if (prevShowBotBanter !== settings.showBotBanter) {
    setPrevShowBotBanter(settings.showBotBanter);
    if (!settings.showBotBanter) {
      setBotBanter(null);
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
      highlight?: PlayerHandHighlight | null,
    ) => {
      if (!transport.capabilities.supportsBotBanter || !settings.showBotBanter) return;
      const p = currentState.players[seat];
      if (!p || p.isHuman) return;
      const style = analyzePlayerStyle(settings.playerMemory);
      const line = getBotBanterLine(
        p,
        event,
        currentState.handNumber * 13 + currentState.completedTricks.length * 5 + banterCounterRef.current,
        {
          archetype: style.primary,
          highlight: highlight ?? settings.playerMemory.lastHandHighlight,
        },
      );
      if (line) {
        banterCounterRef.current++;
        setBotBanter({ seat, text: line, key: banterCounterRef.current });
        setLastBanterBySeat((prev) => ({ ...prev, [seat]: line }));
      }
    },
    [transport.capabilities.supportsBotBanter, settings.showBotBanter, settings.playerMemory],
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
      const adaptiveBot = state.players.find(
        (p) => !p.isHuman && getBotById(p.botId)?.isAdaptive,
      );
      const speaker = adaptiveBot ?? state.players.find((p) => !p.isHuman);
      if (speaker) {
        const style = analyzePlayerStyle(settings.playerMemory);
        const openingEvent: BotBanterEvent =
          state.handNumber >= 2 && style.primary !== 'balanced' && state.handNumber % 3 === 0
            ? 'styleCallout'
            : state.handNumber >= 2 && state.handNumber % 4 === 0
              ? 'strategyTip'
              : 'greeting';
        const line = getBotBanterLine(
          speaker,
          openingEvent,
          state.handNumber * 17 + banterCounterRef.current,
          { archetype: style.primary, highlight: settings.playerMemory.lastHandHighlight },
        );
        if (line) {
          greetingTimer = setTimeout(() => {
            if (!showBotBanterRef.current) return;
            banterCounterRef.current++;
            setBotBanter({ seat: speaker.seat, text: line, key: banterCounterRef.current });
            setLastBanterBySeat((prev) => ({ ...prev, [speaker.seat]: line }));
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
        setLastMoveReview(null);
        setRatingChange(null);
        setBotBanter(null);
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
          setLastMoveReview(entry);
          setHandReviewEntries((prev) => [...prev, entry]);
        }
      }
      const next = transport.dispatch(action);
      if (action.type === 'start-next-hand' || next.phase === 'hand-over') {
        setShowLastTrickModal(false);
      }
      if (
        next.handNumber !== before.handNumber ||
        (!before.partnerRevealed && next.partnerRevealed)
      ) {
        setSuspectsState({ handNumber: next.handNumber, byViewer: {} });
      }

      // Update Player Rating & persistent style memory once when hand completes in solo-bots mode
      let handHighlight: PlayerHandHighlight | null = null;
      if (
        mode === 'solo-bots' &&
        before.phase !== 'hand-over' &&
        next.phase === 'hand-over' &&
        next.lastHandResult &&
        !next.lastHandResult.isDoublerRedeal
      ) {
        const viewer = transport.getViewerSeat();
        const delta = next.lastHandResult.seatDeltas[viewer] ?? 0;
        const bots = next.players.filter((p) => !p.isHuman);
        const avgOpp = bots.length
          ? Math.round(bots.reduce((acc, b) => acc + getPlayerRating(b), 0) / bots.length)
          : 1200;
        setRatingChange(recordHumanHandResult(delta, avgOpp));
        if (!autoPlay) {
          handHighlight = recordHandMemory(handStyleObsRef.current, next);
          recordProfileHandResult(delta, {
            isPicker: next.pickerSeat === viewer,
            isSolo: next.pickerSeat === viewer && next.goingAlone,
            isLeaster: next.lastHandResult.isLeaster,
            trickPoints: next.trickPoints[viewer] ?? 0,
          });
        }
      }

      // Trigger contextual bot banter on notable events
      const pickBotSpeaker = (preferredSeat?: number): number | null => {
        if (preferredSeat !== undefined && !next.players[preferredSeat]?.isHuman) {
          return preferredSeat;
        }
        const adaptive = next.players.find(
          (pl) => !pl.isHuman && getBotById(pl.botId)?.isAdaptive,
        );
        if (adaptive) return adaptive.seat;
        const sortedBots = next.players
          .filter((pl) => !pl.isHuman)
          .sort((a, b) => getPlayerRating(b) - getPlayerRating(a));
        return sortedBots[0]?.seat ?? null;
      };

      if (
        handHighlight === 'mauer-partner-win' ||
        handHighlight === 'mauer-defender-win'
      ) {
        const speaker = pickBotSpeaker();
        if (speaker !== null) {
          triggerBanter(speaker, 'mauerCallout', next, handHighlight);
        }
      } else if (action.type === 'pick' && action.pick && !before.players[action.seat]?.isHuman) {
        triggerBanter(action.seat, 'pick', next);
      } else if (
        action.type === 'call' &&
        action.option.type === 'alone' &&
        !before.players[action.seat]?.isHuman
      ) {
        triggerBanter(action.seat, 'alone', next);
      } else if (
        action.type === 'crack' &&
        action.crack &&
        !before.players[action.seat]?.isHuman
      ) {
        triggerBanter(action.seat, 'crack', next);
      } else if (
        action.type === 'play-card' &&
        !before.partnerRevealed &&
        next.partnerRevealed &&
        !before.players[action.seat]?.isHuman
      ) {
        triggerBanter(action.seat, 'reveal', next);
      } else if (
        action.type === 'play-card' &&
        !before.players[action.seat]?.isHuman &&
        before.currentTrick.plays.length > 0 &&
        getCard(action.cardId).points >= 10 &&
        !getCard(action.cardId).isTrump &&
        next.currentTrick.winnerSeat !== action.seat &&
        next.currentTrick.plays.length > 1
      ) {
        triggerBanter(action.seat, 'schmear', next);
      } else if (
        action.type === 'play-card' &&
        next.phase === 'trick-over' &&
        next.currentTrick.points >= 15 &&
        next.currentTrick.winnerSeat !== null &&
        !next.players[next.currentTrick.winnerSeat]?.isHuman
      ) {
        triggerBanter(next.currentTrick.winnerSeat, 'winTrick', next);
      }

      return next;
    },
    [
      transport,
      autoPlay,
      triggerBanter,
      mode,
      recordHumanHandResult,
      recordHandMemory,
      recordProfileHandResult,
    ],
  );

  const view = useMemo(() => createPlayerView(state, viewerSeat), [state, viewerSeat]);

  const isHumanTurn =
    view.isViewerTurn &&
    pendingHandoffSeat === null &&
    Boolean(state.players[viewerSeat]?.isHuman);

  const forcedGoAloneKey = `${state.handNumber}:${viewerSeat}`;
  const forcedGoAloneAfterPick = useMemo(() => {
    if (!isHumanTurn || autoPlay || state.phase !== 'burying') {
      return null;
    }
    return analyzeHandForcedGoAlone(state.hands[viewerSeat] ?? [], state.rules);
  }, [isHumanTurn, autoPlay, state.phase, state.hands, viewerSeat, state.rules]);

  const showForcedAlonePickBanner = Boolean(
    forcedGoAloneAfterPick?.forcesGoAlone &&
      dismissedForcedAloneKey !== forcedGoAloneKey,
  );

  const activePendingUnknownOption =
    state.phase === 'calling' && isHumanTurn && pendingUnknownOption?.type === 'call'
      ? pendingUnknownOption
      : null;

  const activeSelectedUnderCardId =
    activePendingUnknownOption &&
    selectedUnderCardId &&
    (state.hands[viewerSeat] ?? []).some((c) => c.id === selectedUnderCardId)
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
    if (autoPlay || pendingHandoffSeat !== null) return null;
    return resolveActiveRuleReminder({
      state,
      viewerSeat,
      disabledReminders: disabledReminderSet,
      dismissedForHand: dismissedReminderKeySet,
    });
  }, [autoPlay, pendingHandoffSeat, state, viewerSeat, disabledReminderSet, dismissedReminderKeySet]);

  const shouldPromptRuleReminder = activeRuleReminderId !== null;

  const ruleReminderModalVisible =
    shouldPromptRuleReminder &&
    !showLeaveModal &&
    !showMobileMenu &&
    !showRulesModal &&
    !lastTrickModalVisible &&
    !soloBuryModalVisible;

  const activeRuleReminderContent = useMemo(
    () => (activeRuleReminderId ? getRuleReminderContent(activeRuleReminderId, state) : null),
    [activeRuleReminderId, state],
  );

  const activeBanterId = useMemo(() => {
    if (!transport.capabilities.supportsBotBanter || !settings.showBotBanter) return null;
    if (hoveredBanterSeat !== null && lastBanterBySeat[hoveredBanterSeat]) {
      return `hover:${hoveredBanterSeat}:${lastBanterBySeat[hoveredBanterSeat]}`;
    }
    if (botBanter) {
      return `live:${botBanter.key}`;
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
    soloBuryModalVisible ||
    ruleReminderModalVisible ||
    pendingHandoffSeat !== null;

  // Auto-clear bot banter bubble after reading-time-adjusted duration (paused while hovering/expanded)
  useEffect(() => {
    if (!settings.showBotBanter || !botBanter || isBanterTimerPaused) return;
    const t = setTimeout(() => setBotBanter(null), getBanterDurationMs(botBanter.text));
    return () => clearTimeout(t);
  }, [settings.showBotBanter, botBanter, isBanterTimerPaused]);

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
      lastTrickModalVisible ||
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
          : adaptPersonalityToPlayer(p.personality, settings.playerMemory, {
              isAdaptive: Boolean(getBotById(p.botId)?.isAdaptive),
            });
        if (cur.phase === 'picking') {
          const willPick = decidePick(cur, seat, persona);
          if (willPick) {
            playDealBurst(2, 95);
          } else {
            playSound('pass', { pitchJitter: 0.06 });
          }
          dispatchAction({ type: 'pick', seat, pick: willPick });
        } else if (cur.phase === 'burying') {
          playSound('bury');
          dispatchAction({ type: 'bury', seat, cardIds: chooseBury(cur, seat, persona) });
        } else if (cur.phase === 'calling') {
          const opt = chooseCallOption(cur, seat, persona);
          playSound(opt.type === 'alone' ? 'trumpSlam' : 'select', { volumeScale: 0.75 });
          dispatchAction({ type: 'call', seat, option: opt });
        } else if (cur.phase === 'cracking') {
          const willCrack = decideCrack(cur, seat, persona);
          playSound(willCrack ? 'trumpSlam' : 'pass', {
            volumeScale: willCrack ? 0.95 : 0.65,
          });
          dispatchAction({ type: 'crack', seat, crack: willCrack });
        } else if (cur.phase === 'playing') {
          const cardId = choosePlayCard(cur, seat, persona);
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
    lastTrickModalVisible,
    soloBuryModalVisible,
    shouldPromptRuleReminder,
    settings.animationSpeed,
    settings.playerMemory,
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
  const suspectMarkingEnabled =
    pendingHandoffSeat === null && canUsePartnerSuspects(state, viewerSeat);

  const handleTogglePartnerSuspect = useCallback(
    (targetSeat: number) => {
      if (pendingHandoffSeat !== null) return;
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
    [pendingHandoffSeat, state, viewerSeat],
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
  const handlePick = useCallback(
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
      setDismissedForcedAloneKey(null);
      dispatchAction({ type: 'pick', seat: viewerSeat, pick }, true);
    },
    [transport, dispatchAction, viewerSeat],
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
        setSelectedUnderCardId(hand.length > 0 ? chooseUnderCard(hand) : null);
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
      activePendingUnknownOption,
      view.legalPlayIds,
      handleToggleBuryCard,
      handlePlayCard,
    ],
  );

  const handleApplyAdvice = useCallback(() => {
    if (!advice?.recommendedAction) return;
    const act = advice.recommendedAction;
    if (act.type === 'pick') handlePick(true);
    else if (act.type === 'pass') handlePick(false);
    else if (act.type === 'bury') {
      requestBury(act.cardIds);
    } else if (act.type === 'call') handleCallOption(act.option);
    else if (act.type === 'crack') handleCrack(true);
    else if (act.type === 'no-crack') handleCrack(false);
    else if (act.type === 'play') handlePlayCard(act.cardId);
  }, [advice, handleCallOption, handleCrack, handlePick, handlePlayCard, requestBury]);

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
    setDismissedForcedAloneKey(null);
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
    setShowLeaveModal(true);
  }, []);

  const handleKeepPlaying = useCallback(() => {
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
    if (soloBuryModalVisible) {
      setPendingSoloBuryIds(null);
      return;
    }
    if (ruleReminderModalVisible) {
      handleDismissRuleReminder(false);
      return;
    }
    triggerLightHaptic();
    setShowLeaveModal(true);
  }, [
    showLeaveModal,
    showMobileMenu,
    showRulesModal,
    showLastTrickModal,
    soloBuryModalVisible,
    ruleReminderModalVisible,
    handleDismissRuleReminder,
  ]);

  // Only engage usePreventRemove on native iOS/Android; web auto-saves locally so
  // skipping beforeunload avoids browser console errors & intrusive "Leave site?" dialogs.
  const disablePrevention = usePreventRemove(
    Platform.OS !== 'web' && !isExiting,
    handlePreventRemove,
  );

  const handleSaveAndLobby = useCallback(() => {
    saveActiveMatch(buildSnapshot());
    isExitingRef.current = true;
    setIsExiting(true);
    setShowLeaveModal(false);
    disablePrevention();
    router.replace('/');
  }, [saveActiveMatch, buildSnapshot, disablePrevention]);

  const handleAbandonMatch = useCallback(() => {
    isExitingRef.current = true;
    setIsExiting(true);
    setShowLeaveModal(false);
    clearActiveMatch();
    disablePrevention();
    router.replace('/');
  }, [clearActiveMatch, disablePrevention]);

  const handSlots = useMemo(
    () => getPlayerHandSlots(state, viewerSeat),
    [state, viewerSeat],
  );

  // Desktop web keyboard shortcuts (chess.com-style fast play)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !isFocused) return;
    const onKeyDown = (e: KeyboardEvent) => {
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
        } else if (soloBuryModalVisible) {
          setPendingSoloBuryIds(null);
        } else if (ruleReminderModalVisible) {
          handleDismissRuleReminder(false);
        } else if (showLeaveModal) {
          setShowLeaveModal(false);
        } else {
          setShowLeaveModal(true);
        }
        return;
      }

      if (
        showMobileMenu ||
        showRulesModal ||
        showLastTrickModal ||
        soloBuryModalVisible ||
        ruleReminderModalVisible ||
        showLeaveModal
      ) {
        if (e.key.toLowerCase() === 'r' && showRulesModal) setShowRulesModal(false);
        if (e.key.toLowerCase() === 'l' && showLastTrickModal) setShowLastTrickModal(false);
        return;
      }

      if (pendingHandoffSeat !== null) {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          triggerMediumHaptic();
          playSound('select', { pitchJitter: 0.05 });
          transport.confirmHandoff(pendingHandoffSeat);
        }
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
        if (key === 'p') handlePick(true);
        else if (key === 'x') handlePick(false);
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
    soloBuryModalVisible,
    ruleReminderModalVisible,
    showLeaveModal,
    pendingHandoffSeat,
    transport,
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
    handlePick,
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

  // Responsive card sizing for hand & trick
  const handSlotCount = Math.max(
    handSlots.length,
    state.rules.playerCount === 5 ? 6 : 10,
  );
  const useTwoRowHand =
    isMobile && !isLandscapeShort && !isVeryShort && handSlotCount > 7;
  const handCardWidth = useMemo(() => {
    if (isLandscapeShort) return handSlotCount > 8 ? 48 : 54;
    if (useTwoRowHand) {
      const cols = Math.ceil(handSlotCount / 2);
      const available = width - 16 - (cols - 1) * 4;
      return Math.max(56, Math.min(78, Math.floor(available / cols)));
    }
    if (isVeryShort && isMobile) {
      const available = width - 14;
      const overlapAllowance = handSlotCount > 7 ? 22 : 20;
      const ideal = Math.floor(
        (available + (handSlotCount - 1) * overlapAllowance) / handSlotCount,
      );
      return Math.max(48, Math.min(handSlotCount > 7 ? 64 : 78, ideal));
    }
    if (isWide && isShort) return handSlotCount > 8 ? 68 : 78;
    if (isWide) return handSlotCount > 8 ? 78 : 94;
    if (isMobile) {
      // Portrait phone 5P (6-8 slots): overlap smoothly with left-aligned indices for large, thumb-friendly cards
      const available = width - 14;
      const overlapAllowance = height >= 810 ? 36 : 34;
      const ideal = Math.floor((available + (handSlotCount - 1) * overlapAllowance) / handSlotCount);
      return Math.max(70, Math.min(98, ideal));
    }
    if (isShort) {
      const available = width - 22;
      const ideal = Math.floor((available + (handSlotCount - 1) * 14) / handSlotCount);
      return Math.max(52, Math.min(72, ideal));
    }
    const available = width - 20;
    const perCardClean = Math.floor((available - (handSlotCount - 1) * 4) / handSlotCount);
    if (perCardClean >= 54) return Math.min(82, perCardClean);
    const ideal = Math.floor((available + (handSlotCount - 1) * 18) / handSlotCount);
    return Math.max(52, Math.min(82, ideal));
  }, [handSlotCount, isLandscapeShort, useTwoRowHand, isVeryShort, isMobile, isWide, isShort, width, height]);

  const handCardHeight = Math.round(handCardWidth * 1.4);

  const handOverlap = useMemo(() => {
    if (useTwoRowHand) return 4;
    if (handSlotCount <= 1) return 0;
    const totalW = handSlotCount * handCardWidth;
    const maxW = isLandscapeShort
      ? width - 170
      : isMobile
        ? width - 14
        : Math.min(width - 16, isWide ? 820 : width - 16);
    const gapTotal = (handSlotCount - 1) * 4;
    if (totalW + gapTotal <= maxW) return 4;
    if (totalW <= maxW) return Math.max(0, Math.floor((maxW - totalW) / (handSlotCount - 1)));
    const neededOverlap = Math.ceil((totalW - maxW) / (handSlotCount - 1));
    return -Math.min(neededOverlap, Math.floor(handCardWidth * 0.56));
  }, [useTwoRowHand, handSlotCount, handCardWidth, isLandscapeShort, isMobile, isWide, width]);

  const useLeftAlignedHandIndices = handOverlap < -6;

  const showCoachSlot =
    transport.capabilities.supportsCoachLive &&
    !autoPlay &&
    !isLandscapeShort &&
    settings.coachMode !== 'challenge';
  const coachSlotHeight = isVeryShort ? 58 : isMobile ? 68 : 78;

  const mobileHandFanChromeH = useTwoRowHand ? 24 : 16;
  const mobileAvailableForFelt = useMemo(() => {
    if (!isMobile || isLandscapeShort) return 0;
    const topBarH = 44;
    const arenaPadV = 6;
    const opponentsRowH = 68;
    const feltCenterPadV = 4;
    const tickerSlotH = 20;
    const coachH = showCoachSlot ? coachSlotHeight : 0;
    const humanHeaderH = 44;
    const handAreaH = useTwoRowHand
      ? handCardHeight * 2 + mobileHandFanChromeH
      : handCardHeight + mobileHandFanChromeH;
    const used =
      insets.top +
      insets.bottom +
      topBarH +
      arenaPadV +
      opponentsRowH +
      feltCenterPadV +
      tickerSlotH +
      coachH +
      humanHeaderH +
      handAreaH;
    return Math.max(0, height - used);
  }, [
    isMobile,
    isLandscapeShort,
    showCoachSlot,
    coachSlotHeight,
    useTwoRowHand,
    handCardHeight,
    mobileHandFanChromeH,
    insets.top,
    insets.bottom,
    height,
  ]);

  const useTwoRowTrick =
    isMobile &&
    !isLandscapeShort &&
    state.rules.playerCount === 5 &&
    mobileAvailableForFelt >= 316;

  const trickCardWidth = useMemo(() => {
    if (isLandscapeShort) return 44;
    if (isWide && isShort) return 68;
    if (isWide) return 80;
    const playerCount = state.rules.playerCount;
    if (isMobile) {
      if (useTwoRowTrick) {
        const gap = 8;
        const maxPerCol = Math.floor((width - 20 - gap * 2) / 3);
        const feltOverhead = 26 + 30 + 18 + 4 + 42 * 2;
        const maxCardH = Math.floor((mobileAvailableForFelt - feltOverhead) / 2);
        const maxByHeight = Math.floor(maxCardH / 1.4);
        const targetCap = Math.min(104, handCardWidth + 4);
        return Math.max(60, Math.min(maxByHeight, maxPerCol, targetCap));
      }
      const gap = playerCount === 3 ? 6 : 4;
      const maxRowWidth = width - 20;
      const maxPerSlot = Math.floor((maxRowWidth - (playerCount - 1) * gap) / playerCount);
      const feltOverhead = 26 + 30 + 18 + 42;
      const maxByHeight =
        mobileAvailableForFelt > feltOverhead
          ? Math.floor((mobileAvailableForFelt - feltOverhead) / 1.4)
          : 64;
      const ceiling = playerCount === 3 ? 110 : 76;
      return Math.max(52, Math.min(ceiling, maxPerSlot, maxByHeight));
    }
    const gap = 10;
    const maxRowWidth = Math.min(width - 64, 700);
    const maxPerSlot = Math.floor((maxRowWidth - (playerCount - 1) * gap) / playerCount);
    const ceiling = isShort ? 58 : 72;
    return Math.max(46, Math.min(ceiling, maxPerSlot));
  }, [
    isLandscapeShort,
    isWide,
    isMobile,
    isShort,
    width,
    state.rules.playerCount,
    useTwoRowTrick,
    mobileAvailableForFelt,
    handCardWidth,
  ]);

  const opponentBadgeWidth = useMemo(() => {
    const count = Math.max(opponents.length, 1);
    if (isWide) return 184;
    if (!isMobile && !isLandscapeShort) {
      const available = width - 20 - (count - 1) * 8;
      return Math.max(124, Math.min(156, Math.floor(available / count)));
    }
    const gap = isMobile ? 4 : 6;
    const available = width - (isMobile ? 10 : 16) - (count - 1) * gap;
    return Math.max(76, Math.min(168, Math.floor(available / count)));
  }, [opponents.length, isWide, isMobile, isLandscapeShort, width]);

  const trickCardHeight = Math.round(trickCardWidth * 1.4);
  const trickRowHeight =
    trickCardHeight + (isLandscapeShort ? 34 : isMobile ? 42 : isVeryShort ? 40 : 46);
  const trickRowGap = 4;
  const trickCardsAreaHeight = useTwoRowTrick
    ? trickRowHeight * 2 + trickRowGap
    : trickRowHeight;
  const trickFooterHeight = isLandscapeShort ? 26 : isMobile ? 30 : 32;
  const trickHeaderHeight = isLandscapeShort ? 22 : 26;
  const feltOvalFixedHeight = useMemo(() => {
    const chromeH = isLandscapeShort ? 14 : isMobile ? 18 : isShort ? 26 : 34;
    return trickHeaderHeight + trickCardsAreaHeight + trickFooterHeight + chromeH;
  }, [isLandscapeShort, isMobile, isShort, trickHeaderHeight, trickCardsAreaHeight, trickFooterHeight]);
  const nonTrickFeltMinHeight = useMemo(() => {
    return isLandscapeShort ? 104 : isVeryShort ? 128 : isMobile ? 210 : isShort ? 148 : 184;
  }, [isLandscapeShort, isVeryShort, isMobile, isShort]);
  const isTrickPhase = state.phase === 'playing' || state.phase === 'trick-over';

  const isTrickOver = state.phase === 'trick-over';

  const contractStatus = useMemo(() => {
    const modeTag = mode === 'pass-and-play' ? 'PASS & PLAY · ' : autoPlay ? 'AUTO-SIM · ' : '';
    if (state.isLeaster) return `${modeTag}LEASTER (Lowest Total Wins)`;
    if (state.pickerSeat === null) {
      if (state.doublerMultiplier <= 1 && !state.rules.doubleOnTheBump) {
        return `${modeTag}Picking Phase`;
      }
      const parts: string[] = ['Picking'];
      if (state.doublerMultiplier > 1) parts.push(`${state.doublerMultiplier}x Doubler`);
      if (state.rules.doubleOnTheBump) parts.push('Bump 2x');
      return `${modeTag}${parts.join(' · ')}`;
    }
    const pickerName = state.players[state.pickerSeat].name;
    const parts: string[] = [];
    if (state.goingAlone) {
      parts.push(formatContractStatusAction(pickerName, 'alone'));
    } else if (state.calledCard) {
      parts.push(
        `Partner: ${formatCardShort(state.calledCard.cardId)}${state.calledCard.isUnknown ? ' (Unknown)' : ''}`,
      );
    } else if (state.calledPartnerCardId) {
      parts.push(`Partner: ${formatCardShort(state.calledPartnerCardId)}`);
    } else if (state.phase === 'burying') {
      parts.push(formatContractStatusAction(pickerName, 'burying'));
    } else if (state.phase === 'calling') {
      parts.push(formatContractStatusAction(pickerName, 'calling'));
    } else {
      parts.push(formatContractStatusAction(pickerName, 'picked'));
    }
    if (state.crackedBySeat !== null) {
      parts.push(state.recracked ? 'Recracked 4x' : 'Cracked 2x');
    } else if (state.doublerMultiplier > 1) {
      parts.push(`${state.doublerMultiplier}x Doubler`);
    }
    if (state.rules.doubleOnTheBump) {
      parts.push('Bump 2x');
    }
    return `${modeTag}${parts.join(' · ')}`;
  }, [state, autoPlay, mode]);

  const compactContractStatus = useMemo(() => {
    if (autoPlay) return 'AUTO-SIM';
    if (state.isLeaster) return 'Leaster';
    if (state.pickerSeat === null) {
      if (state.doublerMultiplier > 1) return `${state.doublerMultiplier}x Pick`;
      return 'Picking';
    }
    const parts: string[] = [];
    if (state.goingAlone) {
      parts.push('Solo');
    } else if (state.calledCard) {
      parts.push(
        `${formatCardShort(state.calledCard.cardId)}${state.calledCard.isUnknown ? ' (U)' : ''}`,
      );
    } else if (state.calledPartnerCardId) {
      parts.push(formatCardShort(state.calledPartnerCardId));
    } else if (state.phase === 'burying') {
      parts.push('Bury');
    } else if (state.phase === 'calling') {
      parts.push('Call');
    } else {
      parts.push('Picked');
    }
    if (state.crackedBySeat !== null) {
      parts.push(state.recracked ? '4x' : '2x');
    } else if (state.doublerMultiplier > 1) {
      parts.push(`${state.doublerMultiplier}x`);
    }
    if (state.rules.doubleOnTheBump) {
      parts.push('B2x');
    }
    return parts.join(' · ');
  }, [state, autoPlay]);

  const latestLog = state.actionLog[state.actionLog.length - 1];
  const canInteractWithHand =
    pendingHandoffSeat === null &&
    !autoPlay &&
    isHumanTurn &&
    (state.phase === 'burying' ||
      state.phase === 'playing' ||
      (state.phase === 'calling' && activePendingUnknownOption !== null));

  const coachPillLabel =
    settings.coachMode === 'coach'
      ? isMobile
        ? '💡'
        : '💡 Coach'
      : settings.coachMode === 'hints'
        ? isMobile
          ? '❔'
          : '❔ Hints'
        : isMobile
          ? '🎯'
          : '🎯 Solo';

  const handoffPlayer =
    pendingHandoffSeat !== null ? state.players[pendingHandoffSeat] : null;

  const handleCardPointerEnter = useCallback((cardId: CardId) => {
    setHoveredHandCardId(cardId);
  }, []);

  const handleCardPointerLeave = useCallback((cardId: CardId) => {
    setHoveredHandCardId((cur) => (cur === cardId ? null : cur));
  }, []);

  const activeIllegalTooltip = useMemo(() => {
    if (
      !hoveredHandCardId ||
      pendingHandoffSeat !== null ||
      autoPlay ||
      !isHumanTurn ||
      state.phase !== 'playing' ||
      showRulesModal ||
      showMobileMenu ||
      lastTrickModalVisible ||
      soloBuryModalVisible ||
      ruleReminderModalVisible ||
      showLeaveModal
    ) {
      return null;
    }
    const reason = view.illegalPlayReasons[hoveredHandCardId];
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
    pendingHandoffSeat,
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
      pendingHandoffSeat !== null ||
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
    pendingHandoffSeat,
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
      setBotBanter(null);
    }
    setExpandedBanterId(null);
    setIsBanterBubbleHovered(false);
    setHoveredBanterSeat(null);
  }, [isLandscapeShort, activeBanterId, isBanterExpanded, isBanterBubbleHovered, activeBanter]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Top Navigation & Table HUD Bar */}
      <View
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
                  !state.goingAlone && (state.calledCard || state.calledPartnerCardId)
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
              accessibilityLabel="Toggle live AI simulation"
            >
              <Text style={[styles.topBtnText, autoPlay && styles.topBtnAutoText]}>
                {autoPlay ? '⏸ Pause Sim' : '▶ Auto-Sim'}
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
              <Text
                style={[
                  styles.topBtnText,
                  settings.coachMode !== 'challenge' && styles.topBtnTextActive,
                ]}
              >
                {coachPillLabel}
              </Text>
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
            accessibilityLabel={settings.soundEnabled ? 'Mute card sounds' : 'Enable card sounds'}
          >
            <Text style={[styles.topBtnText, settings.soundEnabled && styles.topBtnTextActive]}>
              {settings.soundEnabled ? '🔊' : '🔇'}
            </Text>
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
              accessibilityLabel={
                settings.showBotBanter
                  ? 'Table talk on. Tap to disable bot chat and banter'
                  : 'Table talk off. Tap to enable bot chat and banter'
              }
            >
              <Text
                style={[
                  styles.topBtnText,
                  settings.showBotBanter ? styles.topBtnTextActive : styles.talkTextOff,
                ]}
              >
                {settings.showBotBanter ? '💬 Talk' : '💬 Off'}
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
                <Text style={styles.topBtnText}>🃏 Deck</Text>
              </Pressable>
              <Pressable
                onPress={() => setShowRulesModal(true)}
                style={styles.topBtn}
                accessibilityRole="button"
                accessibilityLabel="Open quick rules reference"
              >
                <Text style={styles.topBtnText}>📖 Rules</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push('/settings?from=play')}
                style={styles.topBtn}
                accessibilityRole="button"
                accessibilityLabel="Open settings"
              >
                <Text style={styles.topBtnText}>⚙️</Text>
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
              accessibilityLabel="Open table menu for pace, deck, rules, auto-sim, and settings"
            >
              <Text style={[styles.topBtnText, styles.topMenuGlyph, autoPlay && styles.topBtnAutoText]}>
                ⋯
              </Text>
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
      <ScrollView
        style={styles.arenaScrollView}
        contentContainerStyle={[
          styles.arena,
          isShort && styles.arenaShort,
          isMobile && styles.arenaMobile,
        ]}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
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
          {opponents.map((opp) => (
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
                isPartnerSuspect={suspectMarkingEnabled && viewerSuspectSeats.has(opp.seat)}
                canToggleSuspect={
                  pendingHandoffSeat === null && canMarkSeatAsSuspect(state, viewerSeat, opp.seat)
                }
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
          ))}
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
            style={[
              styles.feltOval,
              isShort && styles.feltOvalShort,
              isMobile && styles.feltOvalMobile,
              isLandscapeShort && styles.feltOvalLandscape,
              isTrickPhase
                ? { height: feltOvalFixedHeight }
                : { minHeight: nonTrickFeltMinHeight },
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
            {/* Phase: Picking -> Show Blind */}
            {state.phase === 'picking' && (
              <View style={styles.blindBox}>
                <Text style={styles.feltLabel}>THE BLIND (2 CARDS)</Text>
                <View style={styles.blindCards}>
                  <SvgCard faceDown deckStyle={settings.deckStyle} width={trickCardWidth} />
                  <SvgCard faceDown deckStyle={settings.deckStyle} width={trickCardWidth} />
                </View>
                <Text style={styles.feltSub} numberOfLines={2}>
                  {autoPlay
                    ? isSecondPerson(state.players[state.turnSeat]?.name)
                      ? 'Auto-Sim: Evaluating your hand...'
                      : `Auto-Sim: ${state.players[state.turnSeat]?.name} is evaluating...`
                    : isHumanTurn
                      ? 'Your turn: Pick up the blind or Pass?'
                      : `Waiting on ${objectName(state.players[state.turnSeat]?.name)}...`}
                </Text>
              </View>
            )}

            {/* Phase: Burying / Calling / Cracking */}
            {(state.phase === 'burying' ||
              state.phase === 'calling' ||
              state.phase === 'cracking') && (
              <View style={styles.blindBox}>
                <Text style={styles.feltLabel}>
                  {state.phase === 'burying'
                    ? 'BURY 2 CARDS'
                    : state.phase === 'calling'
                      ? 'PARTNER CALL'
                      : 'CRACKING STAKES'}
                </Text>
                {state.phase === 'burying' && isHumanTurn && !autoPlay && (
                  <View style={styles.buryPreviewRow}>
                    {selectedBuryCards.map((c) => (
                      <View key={c.id} style={styles.buryCardChip}>
                        <SuitText
                          text={`${formatCardShort(c)} · ${pluralize(c.points, 'pt')}`}
                          colorMode={settings.deckColorMode}
                          style={styles.buryCardChipText}
                        />
                      </View>
                    ))}
                    <View
                      style={[
                        styles.trickPtsPill,
                        selectedBuryPoints > 0 && styles.buryTotalPillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.buryTotalText,
                          selectedBuryPoints > 0 && styles.trickPtsText,
                        ]}
                      >
                        {selectedBuryPoints > 0
                          ? `Burying +${selectedBuryPoints} pts`
                          : 'Burying 0 pts'}
                      </Text>
                    </View>
                  </View>
                )}
                {state.phase === 'burying' &&
                  isHumanTurn &&
                  !autoPlay &&
                  showForcedAlonePickBanner &&
                  forcedGoAloneAfterPick && (
                    <View style={styles.forcedAloneBanner}>
                      <View style={styles.forcedAloneBannerCopy}>
                        <Text style={styles.forcedAloneBannerTitle}>
                          {forcedGoAloneAfterPick.reason === 'holding-both-jacks'
                            ? '⚠️ Must Go It Alone (Hold J♦ & J♥)'
                            : forcedGoAloneAfterPick.reason === 'no-fail-cards'
                              ? '⚠️ All Trump — Must Go It Alone (4x)'
                              : '⚠️ No Callable Partner — Must Go It Alone (4x)'}
                        </Text>
                        <Text style={styles.forcedAloneBannerSub}>
                          {forcedGoAloneAfterPick.reason === 'holding-both-jacks'
                            ? 'You hold both J♦ and J♥, so there is no partner to call up regardless of your bury.'
                            : forcedGoAloneAfterPick.canUseCallTenRule
                              ? 'You hold all 3 fail Aces and Call-10 is off, so you must play 1 vs. 4. Enable Call-10 in Settings for next time.'
                              : forcedGoAloneAfterPick.canUseUnknownRule
                                ? 'No Ace is callable in this hand (Call-10 requires all 3 fail Aces). You must play 1 vs. 4, or enable Call Unknown in Settings.'
                                : 'No partner card is callable from this hand regardless of which 2 cards you bury.'}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => {
                          triggerLightHaptic();
                          setDismissedForcedAloneKey(forcedGoAloneKey);
                        }}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel="Dismiss forced solo warning"
                        style={({ pressed }) => [
                          styles.forcedAloneDismissBtn,
                          pressed && { opacity: 0.7 },
                        ]}
                      >
                        <Text style={styles.forcedAloneDismissText}>Dismiss</Text>
                      </Pressable>
                    </View>
                  )}
                {state.phase === 'burying' &&
                  isHumanTurn &&
                  !autoPlay &&
                  !showForcedAlonePickBanner &&
                  selectedBuryWarning?.forcesGoAlone && (
                    <View style={styles.soloBuryWarnPill}>
                      <Text style={styles.soloBuryWarnText}>
                        {selectedBuryWarning.reason === 'holding-both-jacks'
                          ? '⚠️ Hold J♦ & J♥ — Going It Alone (4x)'
                          : selectedBuryWarning.reason === 'no-fail-cards'
                            ? '⚠️ No fail cards left — Going It Alone (4x)'
                            : '⚠️ No callable partner — Going It Alone (4x)'}
                      </Text>
                    </View>
                  )}
                <Text style={styles.feltSub} numberOfLines={3}>
                  {isHumanTurn && !autoPlay
                    ? state.phase === 'burying'
                      ? `Tap 2 cards in your hand to bury (${selectedBuryIds.length}/2 selected). Buried points count for you!`
                      : state.phase === 'calling'
                        ? activePendingUnknownOption
                          ? `Tap 1 card in your hand as your face-down Card Under for ${formatCardShort(activePendingUnknownOption.cardId)} (loses when ${SUIT_NAMES[activePendingUnknownOption.suit]} is led).`
                          : callOptions.some((o) => o.type === 'call-jack-hearts')
                            ? 'Call up the Jack of Hearts (J♥) as your secret partner, or Go It Alone!'
                            : callOptions.some((o) => o.type === 'call' && o.rank === '10')
                              ? 'You hold all 3 fail Aces — call a fail 10 as your secret partner, or Go It Alone!'
                              : callOptions.some((o) => o.type === 'call' && o.isUnknown)
                                ? 'Void in an unheld fail Ace — call an Unknown Ace (Card Under), or Go It Alone!'
                                : callOptions.some((o) => o.type === 'call')
                                  ? 'Choose a fail Ace to call as your secret partner, or Go It Alone!'
                                  : 'No partner card is callable — Go It Alone for 4x stakes!'
                        : state.turnSeat === state.pickerSeat
                          ? 'A defender cracked! Recrack for 4x stakes or accept 2x?'
                          : 'Want to Crack (double stakes) against the Picker?'
                    : `${formatSubjectVerb(state.players[state.turnSeat]?.name, 'are', 'is')} deciding...`}
                </Text>
              </View>
            )}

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
                      <Text style={styles.lastTrickPillText}>
                        {isMobile ? '↺ Last' : '↺ Last Trick'}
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
                          {settings.autoAdvanceTricks ? 'Auto ✓' : 'Manual'}
                        </Text>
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
                  {state.currentTrick.plays.length === 0 ? (
                    <Text style={styles.feltSub} pointerEvents="none">
                      {isHumanTurn && !autoPlay
                        ? 'Your lead! Tap a card from your hand.'
                        : `${formatSubjectVerb(state.players[state.turnSeat]?.name, 'lead', 'leads')} next...`}
                    </Text>
                  ) : useTwoRowTrick ? (
                    <View
                      pointerEvents="box-none"
                      style={[styles.trickTwoRowWrap, { gap: trickRowGap }]}
                    >
                      {[
                        state.currentTrick.plays.slice(0, 3),
                        state.currentTrick.plays.slice(3, 5),
                      ].map((rowPlays, rowIdx) => (
                        <View
                          key={rowIdx}
                          pointerEvents="box-none"
                          style={[
                            styles.trickTwoRowLine,
                            { height: trickRowHeight },
                          ]}
                        >
                          {rowPlays.map((play) => {
                            const isWinner =
                              state.phase === 'trick-over' &&
                              state.currentTrick.winnerSeat === play.seat;
                            const roleIndicator = getSeatRoleIndicator(
                              state,
                              viewerSeat,
                              play.seat,
                              viewerSuspectSeats,
                            );
                            const canToggleCardSuspect =
                              pendingHandoffSeat === null &&
                              canMarkSeatAsSuspect(state, viewerSeat, play.seat);
                            return (
                              <AnimatedTrickCard
                                key={play.card.id}
                                card={play.card}
                                deckStyle={settings.deckStyle}
                                colorMode={settings.deckColorMode}
                                width={trickCardWidth}
                                isWinner={isWinner}
                                showTrumpBadge={settings.showTrumpBadges}
                                showPointBadge={settings.showPointBadges}
                                playerName={state.players[play.seat]?.name ?? ''}
                                compact={isMobile}
                                seat={play.seat}
                                roleIndicator={roleIndicator}
                                goingAlone={state.goingAlone}
                                partnerRevealed={state.partnerRevealed}
                                isCardUnder={Boolean(play.isCardUnder)}
                                canToggleSuspect={canToggleCardSuspect}
                                onToggleSuspect={handleTogglePartnerSuspect}
                                blockBackdropPress={isTrickOver}
                                reduceMotion={reduceMotion}
                              />
                            );
                          })}
                        </View>
                      ))}
                    </View>
                  ) : (
                    <View
                      pointerEvents="box-none"
                      style={[
                        styles.trickCardsRow,
                        isMobile && styles.trickCardsRowMobile,
                        width >= 340 && styles.trickCardsNoWrap,
                      ]}
                    >
                      {state.currentTrick.plays.map((play) => {
                        const isWinner =
                          state.phase === 'trick-over' &&
                          state.currentTrick.winnerSeat === play.seat;
                        const roleIndicator = getSeatRoleIndicator(
                          state,
                          viewerSeat,
                          play.seat,
                          viewerSuspectSeats,
                        );
                        const canToggleCardSuspect =
                          pendingHandoffSeat === null &&
                          canMarkSeatAsSuspect(state, viewerSeat, play.seat);
                        return (
                          <AnimatedTrickCard
                            key={play.card.id}
                            card={play.card}
                            deckStyle={settings.deckStyle}
                            colorMode={settings.deckColorMode}
                            width={trickCardWidth}
                            isWinner={isWinner}
                            showTrumpBadge={settings.showTrumpBadges}
                            showPointBadge={settings.showPointBadges}
                            playerName={state.players[play.seat]?.name ?? ''}
                            compact={isMobile}
                            seat={play.seat}
                            roleIndicator={roleIndicator}
                            goingAlone={state.goingAlone}
                            partnerRevealed={state.partnerRevealed}
                            isCardUnder={Boolean(play.isCardUnder)}
                            canToggleSuspect={canToggleCardSuspect}
                            onToggleSuspect={handleTogglePartnerSuspect}
                            blockBackdropPress={isTrickOver}
                            reduceMotion={reduceMotion}
                          />
                        );
                      })}
                    </View>
                  )}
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
            <View style={[styles.tickerSlot, isMobile && styles.tickerSlotMobile]}>
              {!(isMobile && activeBanter) && latestLog && !(isMobile && isTrickOver) ? (
                <View style={[styles.ticker, isMobile && styles.tickerMobile]}>
                  <SuitText
                    text={latestLog.text}
                    colorMode={settings.deckColorMode}
                    style={[styles.tickerText, isMobile && styles.tickerTextMobile]}
                    numberOfLines={1}
                  />
                </View>
              ) : null}
            </View>
          )}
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

        {/* Pass & Play Privacy Handoff Curtain OR Active Human Controls + Hand */}
        {handoffPlayer && pendingHandoffSeat !== null ? (
          <View style={styles.handoffCard}>
            <PlayerAvatar
              avatarId={getPlayerAvatarId(handoffPlayer)}
              size={54}
              active
              badge="HUMAN"
            />
            <Text style={styles.handoffTitle}>
              {isSecondPerson(handoffPlayer.name)
                ? 'Your turn — take the device'
                : `Pass the device to ${handoffPlayer.name}`}
            </Text>
            <Text style={styles.handoffSub}>
              Cards are hidden so other players cannot peek at your hand.
            </Text>
            <ChessButton
              title={
                isSecondPerson(handoffPlayer.name)
                  ? 'Ready — Show My Hand'
                  : `I'm ${handoffPlayer.name} — Show My Hand`
              }
              variant="primary"
              size="lg"
              onPress={() => {
                triggerMediumHaptic();
                playSound('select', { pitchJitter: 0.05 });
                transport.confirmHandoff(pendingHandoffSeat);
              }}
              style={{ marginTop: 8, width: '100%', maxWidth: 320 }}
            />
          </View>
        ) : (
          <>
            {/* Contextual Action Controls for Active Human */}
            {isHumanTurn && !autoPlay && state.phase === 'picking' && (
              <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
                <ChessButton
                  title="Pick Up Blind"
                  size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                  onPress={() => handlePick(true)}
                  variant="primary"
                />
                <ChessButton
                  title="Pass"
                  size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                  onPress={() => handlePick(false)}
                  variant="secondary"
                />
              </View>
            )}

            {isHumanTurn && !autoPlay && state.phase === 'burying' && (
              <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
                <ChessButton
                  title={
                    selectedBuryIds.length === 2
                      ? selectedBuryWarning?.forcesGoAlone
                        ? `Bury & Go Alone (${selectedBuryPoints > 0 ? `+${selectedBuryPoints}` : '0'} pts)`
                        : `Confirm Bury (${selectedBuryPoints > 0 ? `+${selectedBuryPoints}` : '0'} pts)`
                      : selectedBuryIds.length === 1
                        ? `Confirm Bury (1/2 · ${selectedBuryPoints > 0 ? `+${selectedBuryPoints}` : '0'} pts)`
                        : 'Confirm Bury (0/2)'
                  }
                  size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                  onPress={handleConfirmBury}
                  disabled={selectedBuryIds.length !== 2}
                  variant={
                    selectedBuryIds.length === 2 && selectedBuryWarning?.forcesGoAlone
                      ? 'gold'
                      : 'primary'
                  }
                />
                {selectedBuryIds.length > 0 && (
                  <ChessButton
                    title="Clear"
                    size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                    onPress={() => setSelectedBuryIds([])}
                    variant="secondary"
                  />
                )}
              </View>
            )}

            {isHumanTurn && !autoPlay && state.phase === 'calling' && (
              activePendingUnknownOption ? (
                <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
                  <ChessButton
                    title={
                      activeSelectedUnderCardId
                        ? `Confirm ${formatCardShort(activePendingUnknownOption.cardId)} (Under: ${formatCardShort(activeSelectedUnderCardId)})`
                        : 'Select Card Under'
                    }
                    size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                    onPress={handleConfirmUnknownCall}
                    disabled={!activeSelectedUnderCardId}
                    variant="gold"
                  />
                  <ChessButton
                    title="Back"
                    size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                    onPress={handleCancelUnknownCall}
                    variant="secondary"
                  />
                </View>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[styles.callDock, isShort && styles.actionDockShort]}
                >
                  {callOptions.map((opt) => (
                    <ChessButton
                      key={opt.label}
                      title={opt.label}
                      size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                      onPress={() => handleCallOption(opt)}
                      variant={
                        opt.type === 'alone'
                          ? 'danger'
                          : opt.type === 'call' && opt.isUnknown
                            ? 'gold'
                            : 'primary'
                      }
                    />
                  ))}
                </ScrollView>
              )
            )}

            {isHumanTurn && !autoPlay && state.phase === 'cracking' && (
              <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
                <ChessButton
                  title={state.turnSeat === state.pickerSeat ? 'Recrack (4x)!' : 'Crack (2x)!'}
                  size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                  onPress={() => handleCrack(true)}
                  variant="danger"
                />
                <ChessButton
                  title={state.turnSeat === state.pickerSeat ? 'Accept 2x' : 'No Crack'}
                  size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                  onPress={() => handleCrack(false)}
                  variant="secondary"
                />
              </View>
            )}

            {/* Chess.com Coach Panel (fixed-height slot during play so middle felt box never shifts) */}
            {showCoachSlot && (
              <View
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
                          ? 'Auto-Sim active'
                          : 'Auto-Sim active (tap ⏸ to take over)'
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

              <View
                onLayout={(e: LayoutChangeEvent) => {
                  const { x, y, width: w, height: h } = e.nativeEvent.layout;
                  setHandFanLayout((prev) =>
                    prev && prev.x === x && prev.y === y && prev.width === w && prev.height === h
                      ? prev
                      : { x, y, width: w, height: h },
                  );
                }}
                style={[
                  useTwoRowHand ? styles.handGrid : styles.handFan,
                  isShort && !useTwoRowHand && styles.handFanShort,
                  isMobile && !useTwoRowHand && styles.handFanMobile,
                  isLandscapeShort && styles.handFanLandscape,
                  {
                    minHeight: useTwoRowHand
                      ? handCardHeight * 2 + 24
                      : handCardHeight + (isLandscapeShort ? 8 : isMobile ? 14 : isShort ? 10 : 16),
                  },
                ]}
              >
                {(useTwoRowHand
                  ? [
                      handSlots.slice(0, Math.ceil(handSlots.length / 2)),
                      handSlots.slice(Math.ceil(handSlots.length / 2)),
                    ]
                  : [handSlots]
                ).map((rowSlots, rowIdx) => (
                  <View
                    key={rowIdx}
                    style={useTwoRowHand ? styles.handGridRow : styles.handSingleRow}
                  >
                    {rowSlots.map((slot, idx) => {
                      const { card, played } = slot;
                      if (played) {
                        return (
                          <View
                            key={card.id}
                            pointerEvents="none"
                            accessible={false}
                            importantForAccessibility="no-hide-descendants"
                            style={{
                              marginLeft: idx === 0 ? 0 : handOverlap,
                              zIndex: 0,
                            }}
                          >
                            <View
                              style={[
                                styles.emptyCardHalo,
                                { width: handCardWidth, height: handCardHeight },
                              ]}
                            >
                              <View style={styles.emptyCardHaloInner} />
                            </View>
                          </View>
                        );
                      }

                      const isSelectedForBury =
                        selectedBuryIds.includes(card.id) ||
                        (state.phase === 'calling' &&
                          activePendingUnknownOption !== null &&
                          activeSelectedUnderCardId === card.id);
                      const isReservedUnderCard =
                        !state.goingAlone &&
                        !state.calledSuitLed &&
                        viewerSeat === state.pickerSeat &&
                        state.calledCard?.isUnknown === true &&
                        state.calledCard.underCardId === card.id;
                      const isLegalPlay =
                        isHumanTurn && state.phase === 'playing' && view.legalPlayIds.has(card.id);
                      const isDisabled =
                        !autoPlay && isHumanTurn && state.phase === 'playing' && !isLegalPlay;
                      const illegalReason = isDisabled
                        ? view.illegalPlayReasons[card.id]
                        : undefined;
                      const isSuggested =
                        showCoachAdvice && !autoPlay && highlightedIds.has(card.id);

                      return (
                        <View
                          key={card.id}
                          onLayout={(e: LayoutChangeEvent) => {
                            if (useTwoRowHand) return;
                            const { x, y, width: w, height: h } = e.nativeEvent.layout;
                            setHandSlotLayouts((prev) => {
                              const cur = prev[card.id];
                              if (
                                cur &&
                                cur.x === x &&
                                cur.y === y &&
                                cur.width === w &&
                                cur.height === h
                              ) {
                                return prev;
                              }
                              return { ...prev, [card.id]: { x, y, width: w, height: h } };
                            });
                          }}
                          onPointerEnter={() => handleCardPointerEnter(card.id)}
                          onPointerLeave={() => handleCardPointerLeave(card.id)}
                          style={[
                            {
                              marginLeft: idx === 0 ? 0 : handOverlap,
                              zIndex: isSelectedForBury ? 40 : idx + 1,
                            },
                            isDisabled && illegalReason ? ILLEGAL_CARD_WEB_STYLE : null,
                          ]}
                        >
                          <SvgCard
                            card={card}
                            deckStyle={settings.deckStyle}
                            colorMode={settings.deckColorMode}
                            width={handCardWidth}
                            selected={isSelectedForBury}
                            highlighted={isSuggested && !isSelectedForBury}
                            disabled={isDisabled}
                            disabledReason={illegalReason}
                            showTrumpBadge={settings.showTrumpBadges}
                            showPointBadge={settings.showPointBadges}
                            leftAlignedIndices={useLeftAlignedHandIndices}
                            onPressCard={canInteractWithHand ? handleHandCardPress : undefined}
                          />
                          {isReservedUnderCard && (
                            <View pointerEvents="none" style={styles.handUnderPill}>
                              <Text style={styles.handUnderPillText}>UNDER</Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>
          </>
        )}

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
      </ScrollView>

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
        reviewSummary={reviewSummary}
        ratingChange={mode === 'solo-bots' ? ratingChange : null}
        viewerSeat={viewerSeat}
      />

      {/* Quick Rules & Trump Reference Modal */}
      <QuickRulesModal
        visible={showRulesModal}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        onClose={handleCloseRules}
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
        canToggleSuspects={pendingHandoffSeat === null}
        onToggleSuspect={handleTogglePartnerSuspect}
        onClose={handleCloseLastTrick}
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

      {/* Rare Rule Reminder Modal (Leaster, Doubler, Crack, Recrack, Going Alone, Call-10, Call J♥) */}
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
        onOpenSettings={() => router.push('/settings?from=play')}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    backgroundColor: THEME.bgDeep,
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
    backgroundColor: 'rgba(129, 182, 76, 0.22)',
    borderColor: THEME.chessGreen,
  },
  topBtnAutoActive: {
    backgroundColor: 'rgba(247, 198, 49, 0.22)',
    borderColor: THEME.gold,
  },
  topBtnText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  topBtnTextActive: {
    color: THEME.chessGreenLight,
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
    fontSize: 12,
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
    fontSize: 11,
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
    fontSize: 12,
    fontWeight: '700',
  },
  arenaScrollView: {
    flex: 1,
    backgroundColor: THEME.bgFelt,
  },
  arena: {
    flexGrow: 1,
    position: 'relative',
    backgroundColor: THEME.bgFelt,
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 8,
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
    maxWidth: 740,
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
  feltOvalTrickOver: {
    borderColor: THEME.borderGold,
  },
  feltTapOverlay: {
    borderRadius: 18,
  },
  feltTapOverlayPressed: {
    backgroundColor: 'rgba(247, 198, 49, 0.08)',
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
    borderColor: THEME.chessGreen,
  },
  buryTotalText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '800',
  },
  soloBuryWarnPill: {
    backgroundColor: 'rgba(247, 198, 49, 0.16)',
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
  forcedAloneBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(247, 198, 49, 0.16)',
    borderWidth: 1.5,
    borderColor: THEME.borderGold,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    maxWidth: 460,
    width: '100%',
  },
  forcedAloneBannerCopy: {
    flex: 1,
    gap: 2,
  },
  forcedAloneBannerTitle: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '900',
  },
  forcedAloneBannerSub: {
    color: THEME.textPrimary,
    fontSize: 11.5,
    lineHeight: 15.5,
  },
  forcedAloneDismissBtn: {
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  forcedAloneDismissText: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '800',
  },
  cardUnderBadge: {
    backgroundColor: 'rgba(247, 198, 49, 0.22)',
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
    backgroundColor: 'rgba(247, 198, 49, 0.92)',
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
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.0,
  },
  feltSub: {
    color: THEME.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    maxWidth: 460,
    lineHeight: 18,
  },
  trickBox: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
  },
  trickHeader: {
    height: 26,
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
    fontSize: 10.5,
    fontWeight: '700',
  },
  lastTrickPill: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  lastTrickPillText: {
    color: THEME.goldLight,
    fontSize: 10.5,
    fontWeight: '800',
  },
  autoAdvancePillActive: {
    backgroundColor: 'rgba(129, 182, 76, 0.22)',
    borderColor: THEME.chessGreen,
  },
  autoAdvanceText: {
    color: THEME.textSecondary,
    fontSize: 10.5,
    fontWeight: '700',
  },
  autoAdvanceTextActive: {
    color: THEME.chessGreenLight,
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
    color: THEME.chessGreenLight,
    fontSize: 11,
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
    fontSize: 11.5,
    fontWeight: '800',
  },
  tickerSlot: {
    height: 26,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickerSlotMobile: {
    height: 20,
  },
  ticker: {
    backgroundColor: 'rgba(33, 32, 29, 0.85)',
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderRadius: 999,
    maxWidth: '94%',
    alignSelf: 'center',
  },
  tickerMobile: {
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  tickerText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  tickerTextMobile: {
    fontSize: 10.5,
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
    backgroundColor: 'rgba(255, 255, 255, 0.98)',
    borderWidth: 1.5,
    borderColor: THEME.borderGold,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    maxWidth: '98%',
    alignSelf: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 10,
  },
  mobileBanterPillPressed: {
    opacity: 0.86,
  },
  mobileBanterText: {
    color: '#1F1E1C',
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
    color: '#14532D',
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
  handoffCard: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    padding: 18,
    marginHorizontal: 14,
    marginBottom: 10,
    alignItems: 'center',
    gap: 6,
    maxWidth: 520,
    alignSelf: 'center',
    width: '94%',
  },
  handoffTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
    marginTop: 4,
    textAlign: 'center',
  },
  handoffSub: {
    color: THEME.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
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
    height: 44,
    marginBottom: 0,
  },
  yourTurnPill: {
    backgroundColor: 'rgba(247, 198, 49, 0.16)',
    borderWidth: 1,
    borderColor: THEME.borderGold,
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
    color: THEME.goldLight,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  handHint: {
    color: THEME.textSecondary,
    fontSize: 11,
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
    borderColor: 'rgba(247, 198, 49, 0.30)',
    backgroundColor: 'rgba(15, 24, 18, 0.24)',
    padding: 4,
  },
  emptyCardHaloInner: {
    flex: 1,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.07)',
  },
});
