import { useIsFocused } from 'expo-router';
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
import type { AcademyLesson } from '../../engine/academy';
import {
  type AcademyBundle,
  getCachedAcademyBundle,
  loadAcademyBundle,
} from './academyBundleCache';
import { getStrategicAdvice } from '../../engine/advisor';
import {
  chooseBotBury,
  chooseBotCallOption,
  chooseBotCrack,
  chooseBotPick,
  chooseBotPlayCard,
} from '../../engine/botSearch';
import { countPoints, getCard } from '../../engine/cards';
import { evaluateHumanDecision, summarizeHandReview } from '../../engine/coachReview';
import { formatSubjectVerb, objectName } from '../../engine/grammar';
import {
  createPlayerView,
  dispatchGameAction,
  GameAction,
  getPlayerHandSlots,
} from '../../engine/protocol';
import {
  analyzeBuryGoAloneWarning,
  chooseDefaultUnderCard,
  getCallableOptions,
} from '../../engine/rules';
import {
  computeTableLayout,
  formatCompactContractStatus,
  formatContractStatus,
} from '../../engine/tableLayout';
import { TABLE_PACE_MS } from '../../engine/tablePace';
import type { CallOption, CardId, GameState, MoveReviewEntry } from '../../engine/types';
import { useGameSettings } from '../../state/GameSettingsContext';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { pushRoute, replaceRoute, useWarmRoutes } from '../../utils/appNavigation';
import {
  triggerLightHaptic,
  triggerMediumHaptic,
  triggerSuccessHaptic,
} from '../../utils/haptics';
import { getSoundIconName } from '../../utils/sheepsheadIcons';
import { playDealBurst, playShuffleAndDeal, playSound } from '../../utils/sounds';
import { isImeComposingEvent } from '../../utils/webA11y';
import { DECK_STYLES } from '../cards/deckStyles';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';
import type { AcademyCoachFeedback } from './AcademyCoachPanel';
import type { RectLayout } from './BotBanterBubble';
import { HandResultModal } from './HandResultModal';
import { IllegalPlayTooltip } from './IllegalPlayTooltip';
import { LastTrickModal } from './LastTrickModal';
import { MobileTableMenuModal } from './MobileTableMenuModal';
import { PlayerHandFan } from './PlayerHandFan';
import { PlayerSeatBadge } from './PlayerSeatBadge';
import { QuickRulesModal } from './QuickRulesModal';
import { FeltPhasePrompt, TableActionDock } from './TablePhaseControls';
import { TrickCardsGrid } from './TrickCardsGrid';

interface AcademyTableViewProps {
  initialLessonId?: string;
}

const VIEWER_SEAT = 0;

export function AcademyTableView({ initialLessonId }: AcademyTableViewProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [bundle, setBundle] = useState<AcademyBundle | null>(() => getCachedAcademyBundle());

  useEffect(() => {
    if (bundle) return;
    let active = true;
    loadAcademyBundle()
      .then((mod) => {
        if (active) setBundle(mod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bundle]);

  if (!bundle) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View role="main" style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={THEME.accentEmeraldText} />
          <Text style={styles.loadingText}>Loading lesson…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return <AcademyTableInner bundle={bundle} initialLessonId={initialLessonId} />;
}

function AcademyTableInner({
  bundle,
  initialLessonId,
}: {
  bundle: AcademyBundle;
  initialLessonId?: string;
}) {
  const {
    ACADEMY_LESSONS,
    createAcademyLessonState,
    evaluateCheckpointAction,
    findActiveCheckpoint,
    getAcademyCardLockState,
    getAcademyLessonById,
    getFirstUncompletedLesson,
    getNextAcademyLesson,
    getPostTrickNote,
    getScriptedBotAction,
    AcademyCoachPanel,
    AcademyCurriculumModal,
    AcademyLessonGuideModal,
  } = bundle;
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  useWarmRoutes(['play', 'academy-bundle'], ['settings', 'home']);
  const {
    settings,
    toggleSound,
    setDeckStyle,
    markLessonCompleted,
    setAnimationSpeed,
  } = useGameSettings();
  const isFocused = useIsFocused();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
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

  const [lesson, setLesson] = useState<AcademyLesson>(() =>
    initialLessonId
      ? getAcademyLessonById(initialLessonId)
      : getFirstUncompletedLesson(settings.completedLessons),
  );
  const [state, setState] = useState<GameState>(() => createAcademyLessonState(lesson));
  const [guidedMode, setGuidedMode] = useState(true);
  const [coachFeedback, setCoachFeedback] = useState<AcademyCoachFeedback | null>(null);
  const [passedCheckpointIds, setPassedCheckpointIds] = useState<string[]>([]);
  const [handReviewEntries, setHandReviewEntries] = useState<MoveReviewEntry[]>([]);
  const [lastMoveReview, setLastMoveReview] = useState<MoveReviewEntry | null>(null);

  const [selectedBuryIds, setSelectedBuryIds] = useState<CardId[]>([]);
  const [pendingUnknownOption, setPendingUnknownOption] = useState<CallOption | null>(null);
  const [selectedUnderCardId, setSelectedUnderCardId] = useState<CardId | null>(null);

  const [showCurriculumModal, setShowCurriculumModal] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showLastTrickModal, setShowLastTrickModal] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);

  const [hoveredHandCardId, setHoveredHandCardId] = useState<CardId | null>(null);
  const [tappedBlocked, setTappedBlocked] = useState<{ cardId: CardId; turnKey: string } | null>(null);
  const blockedTooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockedTurnKey = `${lesson.id}:${state.phase}:${state.turnSeat}:${state.currentTrick.number}:${state.currentTrick.plays.length}`;
  const tappedBlockedCardId =
    tappedBlocked && tappedBlocked.turnKey === blockedTurnKey ? tappedBlocked.cardId : null;
  const [humanZoneLayout, setHumanZoneLayout] = useState<RectLayout | null>(null);
  const [handFanLayout, setHandFanLayout] = useState<RectLayout | null>(null);
  const [handSlotLayouts, setHandSlotLayouts] = useState<Partial<Record<CardId, RectLayout>>>({});

  const stateRef = useRef<GameState>(state);
  const completedRef = useRef<string | null>(null);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const clearBlockedTooltip = useCallback(() => {
    if (blockedTooltipTimerRef.current) {
      clearTimeout(blockedTooltipTimerRef.current);
      blockedTooltipTimerRef.current = null;
    }
    setTappedBlocked(null);
  }, []);

  useEffect(() => () => {
    if (blockedTooltipTimerRef.current) clearTimeout(blockedTooltipTimerRef.current);
  }, []);

  const loadLesson = useCallback((nextLesson: AcademyLesson) => {
    clearBlockedTooltip();
    completedRef.current = null;
    setLesson(nextLesson);
    const freshState = createAcademyLessonState(nextLesson);
    stateRef.current = freshState;
    setState(freshState);
    setCoachFeedback(null);
    setPassedCheckpointIds([]);
    setHandReviewEntries([]);
    setLastMoveReview(null);
    setSelectedBuryIds([]);
    setPendingUnknownOption(null);
    setSelectedUnderCardId(null);
    setShowLastTrickModal(false);
    playShuffleAndDeal(nextLesson.rules.playerCount === 5 ? 6 : 8);
  }, [clearBlockedTooltip, createAcademyLessonState]);

  const handleSelectLessonById = useCallback(
    (lessonId: string) => {
      loadLesson(getAcademyLessonById(lessonId));
    },
    [loadLesson, getAcademyLessonById],
  );

  const handleReplayLesson = useCallback(() => {
    triggerLightHaptic();
    loadLesson(lesson);
  }, [loadLesson, lesson]);

  const nextLesson = useMemo(() => getNextAcademyLesson(lesson.id), [getNextAcademyLesson, lesson.id]);

  // Mark lesson completed (NEVER touches ActiveMatchContext or career stats!)
  useEffect(() => {
    if (state.phase !== 'hand-over') return;
    if (completedRef.current === lesson.id) return;
    completedRef.current = lesson.id;
    markLessonCompleted(lesson.id);
    triggerSuccessHaptic();
    playSound('handWin', { volumeScale: 0.9 });
  }, [state.phase, lesson.id, markLessonCompleted]);

  const activeCheckpoint = useMemo(
    () => findActiveCheckpoint(lesson, state, VIEWER_SEAT),
    [findActiveCheckpoint, lesson, state],
  );

  const allCheckpointsPassed =
    lesson.checkpoints.length > 0 &&
    lesson.checkpoints.every((cp) => passedCheckpointIds.includes(cp.id));

  const postTrickNote = useMemo(() => {
    if (state.phase !== 'trick-over') return null;
    return getPostTrickNote(lesson, state.currentTrick.number);
  }, [getPostTrickNote, lesson, state.phase, state.currentTrick.number]);

  const view = useMemo(() => createPlayerView(state, VIEWER_SEAT), [state]);
  const isHumanTurn = view.isViewerTurn;

  const commitAction = useCallback(
    (action: GameAction, recordReview = false) => {
      const before = stateRef.current;
      if (recordReview) {
        const entry = evaluateHumanDecision(before, action);
        if (entry) {
          setLastMoveReview(entry);
          setHandReviewEntries((prev) => [...prev, entry]);
        }
      }
      const next = dispatchGameAction(before, action);
      stateRef.current = next;
      setState(next);
      return next;
    },
    [],
  );

  const submitHumanAction = useCallback(
    (action: GameAction) => {
      const cur = stateRef.current;
      const cp = findActiveCheckpoint(lesson, cur, VIEWER_SEAT);
      if (guidedMode && cp) {
        const check = evaluateCheckpointAction(cp, action);
        if (!check.ok) {
          triggerLightHaptic();
          playSound('pass', { volumeScale: 0.65 });
          setCoachFeedback({ ok: false, text: check.feedback });
          return false;
        }
        setPassedCheckpointIds((prev) => (prev.includes(cp.id) ? prev : [...prev, cp.id]));
        setCoachFeedback({ ok: true, text: check.feedback });
      } else {
        setCoachFeedback(null);
      }

      if (action.type === 'pick') {
        triggerMediumHaptic();
        if (action.pick) playDealBurst(2, 95);
        else playSound('pass', { pitchJitter: 0.05 });
      } else if (action.type === 'bury') {
        triggerMediumHaptic();
        playSound('bury');
        setSelectedBuryIds([]);
      } else if (action.type === 'call') {
        triggerMediumHaptic();
        playSound(action.option.type === 'alone' ? 'trumpSlam' : 'select', { volumeScale: 0.8 });
        setPendingUnknownOption(null);
        setSelectedUnderCardId(null);
      } else if (action.type === 'crack') {
        triggerMediumHaptic();
        playSound(action.crack ? 'trumpSlam' : 'pass', { volumeScale: action.crack ? 0.95 : 0.7 });
      } else if (action.type === 'play-card') {
        triggerLightHaptic();
        const isBig = action.cardId.startsWith('Q-') || action.cardId === cur.calledPartnerCardId;
        playSound(isBig ? 'trumpSlam' : 'play', { pitchJitter: 0.05 });
      }

      commitAction(action, true);
      return true;
    },
    [lesson, guidedMode, commitAction, evaluateCheckpointAction, findActiveCheckpoint],
  );

  // Bot automation loop (strictly paused on trick-over, hand-over, modals, or unfocused)
  const anyModalOpen =
    showCurriculumModal ||
    showGuideModal ||
    showRulesModal ||
    showLastTrickModal ||
    showMobileMenu;

  useEffect(() => {
    if (!isFocused || anyModalOpen) return;
    if (state.phase === 'trick-over' || state.phase === 'hand-over') return;
    if (state.turnSeat === VIEWER_SEAT) return;

    const timing = TABLE_PACE_MS[settings.animationSpeed];
    const delayMs =
      state.phase === 'burying' || state.phase === 'calling'
        ? Math.round(timing.cpu * 0.55)
        : Math.max(420, Math.round(timing.cpu * 0.9));

    const timer = setTimeout(() => {
      const cur = stateRef.current;
      if (cur.phase === 'trick-over' || cur.phase === 'hand-over') return;
      if (cur.turnSeat === VIEWER_SEAT) return;

      const seat = cur.turnSeat;
      const scripted = getScriptedBotAction(lesson, cur, seat);
      if (scripted) {
        if (scripted.type === 'play-card') {
          playSound(scripted.cardId.startsWith('Q-') ? 'trumpSlam' : 'play', { pitchJitter: 0.06 });
        } else if (scripted.type === 'crack') {
          playSound(scripted.crack ? 'trumpSlam' : 'pass', { volumeScale: 0.75 });
        } else if (scripted.type === 'pick') {
          playSound(scripted.pick ? 'select' : 'pass', { volumeScale: 0.7 });
        }
        commitAction(scripted, false);
        return;
      }

      const p = cur.players[seat];
      if (!p) return;
      const persona = { ...p.personality, difficulty: 'hard' as const };
      try {
        if (cur.phase === 'picking') {
          const willPick = chooseBotPick(cur, seat, persona, undefined, { profile: 'solo' });
          playSound(willPick ? 'select' : 'pass', { volumeScale: 0.65 });
          commitAction({ type: 'pick', seat, pick: willPick });
        } else if (cur.phase === 'burying') {
          playSound('bury');
          commitAction({
            type: 'bury',
            seat,
            cardIds: chooseBotBury(cur, seat, persona, undefined, { profile: 'solo' }),
          });
        } else if (cur.phase === 'calling') {
          const opt = chooseBotCallOption(cur, seat, persona, undefined, { profile: 'solo' });
          playSound(opt.type === 'alone' ? 'trumpSlam' : 'select', { volumeScale: 0.75 });
          commitAction({ type: 'call', seat, option: opt });
        } else if (cur.phase === 'cracking') {
          const willCrack = chooseBotCrack(cur, seat, persona, undefined, { profile: 'solo' });
          playSound(willCrack ? 'trumpSlam' : 'pass', { volumeScale: 0.75 });
          commitAction({ type: 'crack', seat, crack: willCrack });
        } else if (cur.phase === 'playing') {
          const cardId = chooseBotPlayCard(cur, seat, persona, undefined, { profile: 'solo' });
          playSound(cardId.startsWith('Q-') ? 'trumpSlam' : 'play', { pitchJitter: 0.06 });
          commitAction({ type: 'play-card', seat, cardId });
        }
      } catch {
        // Guard against stale ticks after lesson reset
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    isFocused,
    anyModalOpen,
    state.phase,
    state.turnSeat,
    state.currentTrick.number,
    state.currentTrick.plays.length,
    lesson,
    settings.animationSpeed,
    commitAction,
    getScriptedBotAction,
  ]);

  // Clear temporary feedback when entering a brand new checkpoint or advancing tricks
  const handleAdvanceTrick = useCallback(() => {
    if (stateRef.current.phase !== 'trick-over') return;
    triggerLightHaptic();
    playSound('sweep', { pitchJitter: 0.04 });
    clearBlockedTooltip();
    setCoachFeedback(null);
    commitAction({ type: 'advance-trick' });
  }, [clearBlockedTooltip, commitAction]);

  const handleToggleBuryCard = useCallback((cardId: CardId) => {
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.07 });
    setSelectedBuryIds((prev) => {
      if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
      if (prev.length >= 2) return [prev[1], cardId];
      return [...prev, cardId];
    });
  }, []);

  const handleConfirmBury = useCallback(() => {
    if (selectedBuryIds.length !== 2) return;
    submitHumanAction({
      type: 'bury',
      seat: VIEWER_SEAT,
      cardIds: [selectedBuryIds[0], selectedBuryIds[1]],
    });
  }, [selectedBuryIds, submitHumanAction]);

  const activePendingUnknownOption =
    state.phase === 'calling' && isHumanTurn && pendingUnknownOption?.type === 'call'
      ? pendingUnknownOption
      : null;

  const activeSelectedUnderCardId =
    activePendingUnknownOption &&
    selectedUnderCardId &&
    (state.hands[VIEWER_SEAT] ?? []).some((c) => c.id === selectedUnderCardId && !c.isTrump)
      ? selectedUnderCardId
      : null;

  const handleCallOption = useCallback(
    (opt: CallOption) => {
      if (opt.type === 'call' && opt.isUnknown && !opt.underCardId) {
        triggerLightHaptic();
        playSound('select', { pitchJitter: 0.05 });
        const hand = stateRef.current.hands[VIEWER_SEAT] ?? [];
        setPendingUnknownOption(opt);
        setSelectedUnderCardId(chooseDefaultUnderCard(hand));
        return;
      }
      submitHumanAction({ type: 'call', seat: VIEWER_SEAT, option: opt });
    },
    [submitHumanAction],
  );

  const handleConfirmUnknownCall = useCallback(() => {
    if (!activePendingUnknownOption || !activeSelectedUnderCardId) return;
    submitHumanAction({
      type: 'call',
      seat: VIEWER_SEAT,
      option: {
        ...activePendingUnknownOption,
        underCardId: activeSelectedUnderCardId,
      },
    });
  }, [activePendingUnknownOption, activeSelectedUnderCardId, submitHumanAction]);

  const fallbackAdvice = useMemo(() => {
    if (activeCheckpoint && guidedMode) return null;
    if (!isHumanTurn) return null;
    return getStrategicAdvice(state, VIEWER_SEAT);
  }, [activeCheckpoint, guidedMode, isHumanTurn, state]);

  const cardLock = useMemo(
    () =>
      getAcademyCardLockState({
        state,
        viewerSeat: VIEWER_SEAT,
        guidedMode,
        isHumanTurn,
        activeCheckpoint,
        fallbackAdvice,
        legalPlayIds: view.legalPlayIds,
        illegalPlayReasons: view.illegalPlayReasons,
        isSelectingUnderCard: activePendingUnknownOption !== null,
      }),
    [
      getAcademyCardLockState,
      state,
      guidedMode,
      isHumanTurn,
      activeCheckpoint,
      fallbackAdvice,
      view.legalPlayIds,
      view.illegalPlayReasons,
      activePendingUnknownOption,
    ],
  );

  const handleDisabledCardPress = useCallback((cardId: CardId) => {
    triggerLightHaptic();
    playSound('pass', { volumeScale: 0.55 });
    setTappedBlocked({ cardId, turnKey: blockedTurnKey });
    if (blockedTooltipTimerRef.current) clearTimeout(blockedTooltipTimerRef.current);
    blockedTooltipTimerRef.current = setTimeout(() => {
      setTappedBlocked(null);
      blockedTooltipTimerRef.current = null;
    }, 5000);
  }, [blockedTurnKey]);

  const handleHandCardPress = useCallback(
    (cardId: CardId) => {
      if (!isHumanTurn) return;
      if (cardLock.allowedCardIds && !cardLock.allowedCardIds.has(cardId)) {
        handleDisabledCardPress(cardId);
        return;
      }
      clearBlockedTooltip();
      if (state.phase === 'burying') {
        handleToggleBuryCard(cardId);
      } else if (state.phase === 'calling' && activePendingUnknownOption) {
        const tapped = (state.hands[VIEWER_SEAT] ?? []).find((c) => c.id === cardId);
        if (!tapped || tapped.isTrump) return;
        triggerLightHaptic();
        playSound('select', { pitchJitter: 0.06 });
        setSelectedUnderCardId(cardId);
      } else if (state.phase === 'playing' && view.legalPlayIds.has(cardId)) {
        submitHumanAction({ type: 'play-card', seat: VIEWER_SEAT, cardId });
      }
    },
    [
      isHumanTurn,
      cardLock.allowedCardIds,
      handleDisabledCardPress,
      clearBlockedTooltip,
      state.phase,
      state.hands,
      activePendingUnknownOption,
      view.legalPlayIds,
      handleToggleBuryCard,
      submitHumanAction,
    ],
  );

  const handSlots = useMemo(() => getPlayerHandSlots(state, VIEWER_SEAT), [state]);
  const callOptions = useMemo(() => {
    if (!isHumanTurn || state.phase !== 'calling') return [];
    return getCallableOptions(state.hands[VIEWER_SEAT], state.rules, state.buried);
  }, [isHumanTurn, state.phase, state.hands, state.rules, state.buried]);

  const selectedBuryCards = useMemo(() => selectedBuryIds.map(getCard), [selectedBuryIds]);
  const selectedBuryPoints = useMemo(() => countPoints(selectedBuryCards), [selectedBuryCards]);
  const selectedBuryWarning = useMemo(() => {
    if (!isHumanTurn || state.phase !== 'burying' || selectedBuryIds.length !== 2) return null;
    return analyzeBuryGoAloneWarning(state.hands[VIEWER_SEAT] ?? [], selectedBuryIds, state.rules);
  }, [isHumanTurn, state.phase, selectedBuryIds, state.hands, state.rules]);

  const suggestedCardIds = useMemo(() => {
    if (!isHumanTurn) return undefined;
    if (guidedMode && activeCheckpoint?.highlightCardIds?.length) {
      return new Set<CardId>(activeCheckpoint.highlightCardIds);
    }
    if (fallbackAdvice?.highlightedCardIds?.length) {
      return new Set<CardId>(fallbackAdvice.highlightedCardIds);
    }
    return undefined;
  }, [isHumanTurn, guidedMode, activeCheckpoint, fallbackAdvice]);

  const lastCompletedTrick =
    state.completedTricks.length > 0
      ? state.completedTricks[state.completedTricks.length - 1]
      : null;

  const opponents = useMemo(
    () => view.opponentSeats.map((s) => state.players[s]).filter(Boolean),
    [view.opponentSeats, state.players],
  );

  const isMobile = width < 600;
  const isWide = width >= 820;
  const isShort = height < 790;
  const isVeryShort = height < 680;
  const isLandscapeShort = height < 520;
  const coachSlotHeightOverride = isVeryShort ? 92 : isMobile ? 112 : isWide ? 96 : 102;

  const handSlotCount = Math.max(handSlots.length, state.rules.playerCount === 5 ? 6 : 10);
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
        showCoachSlot: !isLandscapeShort,
        coachSlotHeightOverride,
      }),
    [
      width,
      height,
      insets.top,
      insets.bottom,
      state.rules.playerCount,
      handSlotCount,
      opponents.length,
      isLandscapeShort,
      coachSlotHeightOverride,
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
    () => formatContractStatus(state, { modeTag: 'ACADEMY · ', viewerSeat: VIEWER_SEAT }),
    [state],
  );
  const compactContractStatus = useMemo(
    () => formatCompactContractStatus(state, { viewerSeat: VIEWER_SEAT }),
    [state],
  );

  const latestLog = state.actionLog[state.actionLog.length - 1];
  const reviewSummary = useMemo(() => {
    if (state.phase !== 'hand-over' || handReviewEntries.length === 0) return null;
    return summarizeHandReview(VIEWER_SEAT, handReviewEntries);
  }, [state.phase, handReviewEntries]);

  const handleCycleDeck = useCallback(() => {
    triggerLightHaptic();
    playSound('shuffle', { volumeScale: 0.7 });
    const idx = DECK_STYLES.findIndex((d) => d.id === settings.deckStyle);
    setDeckStyle(DECK_STYLES[(idx + 1) % DECK_STYLES.length].id);
  }, [setDeckStyle, settings.deckStyle]);

  const handleCycleSpeed = useCallback(() => {
    const order = ['fast', 'normal', 'relaxed'] as const;
    const idx = order.indexOf(settings.animationSpeed);
    setAnimationSpeed(order[(idx + 1) % order.length]);
  }, [setAnimationSpeed, settings.animationSpeed]);

  const handleToggleGuidedMode = useCallback(() => {
    triggerLightHaptic();
    clearBlockedTooltip();
    setGuidedMode((prev) => !prev);
    setCoachFeedback(null);
  }, [clearBlockedTooltip]);

  const handleBackToLobby = useCallback(() => {
    triggerLightHaptic();
    replaceRoute('/');
  }, []);

  // Desktop web keyboard shortcuts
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
        if (showMobileMenu) setShowMobileMenu(false);
        else if (showRulesModal) setShowRulesModal(false);
        else if (showLastTrickModal) setShowLastTrickModal(false);
        else if (showGuideModal) setShowGuideModal(false);
        else if (showCurriculumModal) setShowCurriculumModal(false);
        return;
      }
      if (anyModalOpen) return;

      const key = e.key.toLowerCase();
      if (key === 'm') {
        toggleSound();
        return;
      }
      if (key === 'r') {
        setShowRulesModal(true);
        return;
      }
      if (key === 'g') {
        setShowGuideModal(true);
        return;
      }
      if (key === 'l' && lastCompletedTrick && state.phase !== 'hand-over') {
        setShowLastTrickModal(true);
        return;
      }
      if (state.phase === 'trick-over' && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        e.stopPropagation();
        if (target && typeof target.blur === 'function') {
          target.blur();
        }
        handleAdvanceTrick();
        return;
      }
      if (!isHumanTurn) return;
      if (state.phase === 'picking') {
        if (key === 'p') submitHumanAction({ type: 'pick', seat: VIEWER_SEAT, pick: true });
        else if (key === 'x') submitHumanAction({ type: 'pick', seat: VIEWER_SEAT, pick: false });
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
    anyModalOpen,
    showMobileMenu,
    showRulesModal,
    showLastTrickModal,
    showGuideModal,
    showCurriculumModal,
    toggleSound,
    lastCompletedTrick,
    state.phase,
    isHumanTurn,
    selectedBuryIds.length,
    handSlots,
    handleAdvanceTrick,
    submitHumanAction,
    handleConfirmBury,
    handleHandCardPress,
  ]);

  const handleCardPointerEnter = useCallback((cardId: CardId) => {
    setHoveredHandCardId(cardId);
  }, []);
  const handleCardPointerLeave = useCallback((cardId: CardId) => {
    setHoveredHandCardId((cur) => (cur === cardId ? null : cur));
  }, []);

  const activeIllegalTooltip = useMemo(() => {
    if (!isHumanTurn || anyModalOpen || cardLock.allowedCardIds === null) return null;
    const tooltipCardId =
      hoveredHandCardId && cardLock.blockedReasons[hoveredHandCardId]
        ? hoveredHandCardId
        : tappedBlockedCardId;
    if (!tooltipCardId) return null;
    const reason = cardLock.blockedReasons[tooltipCardId];
    if (!reason || !humanZoneLayout || !handFanLayout) return null;
    const slotLayout = handSlotLayouts[tooltipCardId];
    const arenaBottomPad = isShort ? 5 : 8;
    if (slotLayout) {
      return {
        reason,
        anchorCenterX: humanZoneLayout.x + handFanLayout.x + slotLayout.x + slotLayout.width / 2,
        anchorBottomOffset: arenaBottomPad + humanZoneLayout.height - handFanLayout.y - slotLayout.y + 6,
      };
    }
    return {
      reason,
      anchorCenterX: humanZoneLayout.x + handFanLayout.x + handFanLayout.width / 2,
      anchorBottomOffset: arenaBottomPad + humanZoneLayout.height - handFanLayout.y + 6,
    };
  }, [
    isHumanTurn,
    anyModalOpen,
    cardLock,
    hoveredHandCardId,
    tappedBlockedCardId,
    handSlotLayouts,
    humanZoneLayout,
    handFanLayout,
    isShort,
  ]);

  const selectedHandCardIds = useMemo(
    () =>
      state.phase === 'calling' && activePendingUnknownOption !== null
        ? activeSelectedUnderCardId
          ? [activeSelectedUnderCardId]
          : []
        : selectedBuryIds,
    [state.phase, activePendingUnknownOption, activeSelectedUnderCardId, selectedBuryIds],
  );

  const canInteractWithHand =
    isHumanTurn &&
    (state.phase === 'burying' ||
      state.phase === 'playing' ||
      (state.phase === 'calling' && activePendingUnknownOption !== null));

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
      {/* Top Bar */}
      <View
        testID="play-top-bar"
        role="banner"
        style={[styles.topBar, (isMobile || isLandscapeShort) && styles.topBarMobile]}
      >
        <View style={styles.topLeft}>
          <Pressable
            onPress={handleBackToLobby}
            style={[styles.topBtn, isMobile && styles.topBtnCompact]}
            accessibilityRole="button"
            accessibilityLabel="Back to Lobby"
          >
            <Text style={styles.topBtnText}>{isMobile ? '←' : '← Lobby'}</Text>
          </Pressable>

          <Pressable
            testID="academy-lesson-selector"
            onPress={() => {
              triggerLightHaptic();
              setShowCurriculumModal(true);
            }}
            style={[styles.lessonPill, isMobile && styles.lessonPillMobile]}
            accessibilityRole="button"
            accessibilityLabel={`Lesson ${lesson.number} of ${ACADEMY_LESSONS.length}: ${lesson.title}. Tap to switch lessons`}
          >
            <SheepsheadIcon name="academy" size={14} color={THEME.coachTealText} decorative />
            <Text style={styles.lessonPillText} numberOfLines={1}>
              {isMobile
                ? `${lesson.number}/${ACADEMY_LESSONS.length} ▾`
                : `${lesson.number}/${ACADEMY_LESSONS.length} · ${lesson.shortTitle} ▾`}
            </Text>
          </Pressable>

          {isWide && (
            <View style={styles.contractPill}>
              <SuitText text={contractStatus} colorMode={settings.deckColorMode} style={styles.contractText} />
            </View>
          )}
          {isMobile && (
            <View style={styles.mobileInlineContractPill}>
              <SuitText
                text={compactContractStatus}
                colorMode={settings.deckColorMode}
                style={[styles.contractText, styles.mobileInlineContractText]}
                numberOfLines={1}
              />
            </View>
          )}
        </View>

        <View style={styles.topRight}>
          <Pressable
            onPress={() => {
              triggerLightHaptic();
              setShowGuideModal(true);
            }}
            style={[styles.topBtn, isMobile && styles.topBtnMobile]}
            accessibilityRole="button"
            accessibilityLabel="Open lesson guide"
          >
            <SheepsheadIcon name="guide" size={isMobile ? 16 : 14} color={THEME.textPrimary} decorative />
            {!isMobile && <Text style={styles.topBtnText}>Guide</Text>}
          </Pressable>

          {!isMobile && (
            <Pressable
              onPress={handleReplayLesson}
              style={styles.topBtn}
              accessibilityRole="button"
              accessibilityLabel="Replay this lesson"
            >
              <SheepsheadIcon name="replay" size={14} color={THEME.textPrimary} decorative />
              <Text style={styles.topBtnText}>Replay</Text>
            </Pressable>
          )}

          <Pressable
            onPress={() => {
              triggerLightHaptic();
              const turningOn = !settings.soundEnabled;
              toggleSound();
              if (turningOn) setTimeout(() => playSound('select'), 20);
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
            </>
          )}

          {isMobile && (
            <Pressable
              onPress={() => {
                triggerLightHaptic();
                setShowMobileMenu(true);
              }}
              style={[styles.topBtn, styles.topBtnMobile]}
              accessibilityRole="button"
              accessibilityLabel="Open table menu"
            >
              <SheepsheadIcon name="more-menu" size={17} color={THEME.textPrimary} decorative />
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

      {/* Main Tournament Felt Arena */}
      <View
        testID="play-arena"
        role="main"
        style={[
          styles.arena,
          isShort && styles.arenaShort,
          isMobile && styles.arenaMobile,
        ]}
      >
        <Heading level={1} visuallyHidden>
          {`Coach Academy — Lesson ${lesson.number}: ${lesson.title}`}
        </Heading>

        {/* Opponents Row */}
        <View
          style={[
            styles.opponentsRow,
            (isMobile || isLandscapeShort) && styles.opponentsRowMobile,
          ]}
        >
          {opponents.map((opp) => (
            <PlayerSeatBadge
              key={opp.seat}
              player={opp}
              state={state}
              viewerSeat={VIEWER_SEAT}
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
            />
          ))}
        </View>

        {/* Center Felt Oval */}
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
              {isTrickOver && (
                <Pressable
                  onPress={handleAdvanceTrick}
                  accessibilityRole="button"
                  accessibilityLabel={`${formatSubjectVerb(state.players[state.currentTrick.winnerSeat ?? 0]?.name, 'win', 'wins')} the trick. Tap anywhere in trick area to continue`}
                  style={({ pressed }) => [
                    StyleSheet.absoluteFill,
                    styles.feltTapOverlay,
                    pressed && styles.feltTapOverlayPressed,
                  ]}
                />
              )}

              <FeltPhasePrompt
                phase={state.phase}
                state={state}
                deckStyle={settings.deckStyle}
                colorMode={settings.deckColorMode}
                trickCardWidth={trickCardWidth}
                isMyTurn={isHumanTurn}
                selectedBuryCards={selectedBuryCards}
                selectedBuryCount={selectedBuryIds.length}
                selectedBuryPoints={selectedBuryPoints}
                selectedBuryWarning={selectedBuryWarning}
                activePendingUnknownOption={activePendingUnknownOption}
                callOptions={callOptions}
              />

              {isTrickPhase && (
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
                        onPress={() => setShowLastTrickModal(true)}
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
                      viewerSeat={VIEWER_SEAT}
                      viewerSuspectSeats={new Set()}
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
                      canToggleSuspects={false}
                      blockBackdropPress={isTrickOver}
                      reduceMotion={reduceMotion}
                      emptyText={
                        isHumanTurn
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
                      <View style={styles.tapAdvanceBtn}>
                        <Text style={styles.tapAdvanceText} numberOfLines={1}>
                          {formatSubjectVerb(state.players[state.currentTrick.winnerSeat ?? 0]?.name, 'win', 'wins')} · Tap anywhere to continue →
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
            {!isLandscapeShort && latestLog && !(isMobile && isTrickOver) ? (
              <View style={styles.tickerAnchor} pointerEvents="none">
                <View style={[styles.ticker, isMobile && styles.tickerMobile]}>
                  <SuitText
                    text={latestLog.text}
                    colorMode={settings.deckColorMode}
                    style={[styles.tickerText, isMobile && styles.tickerTextMobile]}
                  />
                </View>
              </View>
            ) : null}
          </View>
        </View>

        {/* Action Dock */}
        <TableActionDock
          phase={state.phase}
          isMyTurn={isHumanTurn}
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
          onPick={(pick) => submitHumanAction({ type: 'pick', seat: VIEWER_SEAT, pick })}
          onConfirmBury={handleConfirmBury}
          onClearBury={() => setSelectedBuryIds([])}
          onConfirmUnknownCall={handleConfirmUnknownCall}
          onCancelUnknownCall={() => {
            setPendingUnknownOption(null);
            setSelectedUnderCardId(null);
          }}
          onCallOption={handleCallOption}
          onCrack={(crack) => submitHumanAction({ type: 'crack', seat: VIEWER_SEAT, crack })}
        />

        {/* Academy Coach Slot */}
        {!isLandscapeShort && (
          <View
            testID="play-coach-slot"
            style={[styles.coachSlot, isTrickPhase && { minHeight: coachSlotHeight }]}
          >
            <AcademyCoachPanel
              checkpoint={activeCheckpoint}
              feedback={coachFeedback}
              postTrickNote={postTrickNote}
              guidedMode={guidedMode}
              allCheckpointsPassed={allCheckpointsPassed}
              fallbackAdvice={fallbackAdvice}
              fallbackLastReview={lastMoveReview}
              colorMode={settings.deckColorMode}
              isHumanTurn={isHumanTurn}
              onOpenGuide={() => setShowGuideModal(true)}
              compact={isShort || isMobile}
              tight={isVeryShort}
              hideAvatar={isMobile}
            />
          </View>
        )}

        {/* Viewer Seat + Hand Fan */}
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
                player={state.players[VIEWER_SEAT]}
                state={state}
                viewerSeat={VIEWER_SEAT}
                compact
                slim={isMobile || isVeryShort}
                showPillsInSlim={isMobile}
                width={isMobile ? Math.min(242, Math.max(196, width - 126)) : 176}
              />
              {isHumanTurn ? (
                <View style={[styles.yourTurnPill, isMobile && styles.yourTurnPillMobile]}>
                  <Text style={styles.yourTurnText}>
                    {isMobile
                      ? state.phase === 'burying'
                        ? 'BURY 2'
                        : 'YOUR TURN'
                      : state.phase === 'burying'
                        ? 'YOUR TURN · Bury 2 cards'
                        : state.phase === 'playing'
                          ? 'YOUR TURN · Play a card'
                          : 'YOUR TURN'}
                  </Text>
                </View>
              ) : (
                <Text style={styles.handHint} numberOfLines={1}>
                  {isTrickOver ? 'Tap felt to continue' : 'Trumps ← Fail →'}
                </Text>
              )}
            </View>
          ) : (
            <PlayerSeatBadge
              player={state.players[VIEWER_SEAT]}
              state={state}
              viewerSeat={VIEWER_SEAT}
              compact
              slim
              width={136}
            />
          )}

          <PlayerHandFan
            handSlots={handSlots}
            state={state}
            viewerSeat={VIEWER_SEAT}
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
            onDisabledCardPress={handleDisabledCardPress}
            selectedCardIds={selectedHandCardIds}
            legalPlayIds={cardLock.allowedCardIds ?? view.legalPlayIds}
            illegalPlayReasons={cardLock.blockedReasons}
            isPlayDisabledActive={cardLock.allowedCardIds !== null}
            suggestedCardIds={suggestedCardIds}
            onHandFanLayout={setHandFanLayout}
            onCardSlotLayout={(cardId, l) =>
              setHandSlotLayouts((prev) => {
                const cur = prev[cardId];
                if (
                  cur &&
                  cur.x === l.x &&
                  cur.y === l.y &&
                  cur.width === l.width &&
                  cur.height === l.height
                ) {
                  return prev;
                }
                return { ...prev, [cardId]: l };
              })
            }
            onCardPointerEnter={handleCardPointerEnter}
            onCardPointerLeave={handleCardPointerLeave}
          />
        </View>

        {activeIllegalTooltip && (
          <IllegalPlayTooltip
            reason={activeIllegalTooltip.reason}
            colorMode={settings.deckColorMode}
            containerWidth={width}
            horizontalPad={isMobile ? 6 : 10}
            anchorCenterX={activeIllegalTooltip.anchorCenterX}
            anchorBottomOffset={activeIllegalTooltip.anchorBottomOffset}
            isWide={isWide}
          />
        )}
      </View>

      {/* Hand Result Modal with Lesson Graduation CTA */}
      <HandResultModal
        visible={state.phase === 'hand-over'}
        state={state}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        kickerSuffix={`LESSON ${lesson.number} COMPLETE`}
        primaryActionTitle={
          nextLesson
            ? `Next: ${nextLesson.shortTitle} →`
            : 'Play a Live Solo Match →'
        }
        onNextHand={() => {
          if (nextLesson) {
            loadLesson(nextLesson);
          } else {
            pushRoute('/play?mode=solo-bots');
          }
        }}
        secondaryFooterAction={{
          icon: 'replay',
          title: 'Replay Lesson',
          onPress: handleReplayLesson,
        }}
        onRequestLeave={handleBackToLobby}
        reviewSummary={reviewSummary}
        ratingChange={null}
        viewerSeat={VIEWER_SEAT}
      />

      {/* Curriculum Selector Modal */}
      <AcademyCurriculumModal
        visible={showCurriculumModal}
        currentLessonId={lesson.id}
        completedLessonIds={settings.completedLessons}
        onSelectLesson={handleSelectLessonById}
        onClose={() => setShowCurriculumModal(false)}
      />

      {/* Lesson Guide & Visual Aids Modal */}
      <AcademyLessonGuideModal
        visible={showGuideModal}
        lesson={lesson}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        guidedMode={guidedMode}
        onToggleGuidedMode={handleToggleGuidedMode}
        onReplayLesson={handleReplayLesson}
        onOpenCurriculum={() => setShowCurriculumModal(true)}
        onClose={() => setShowGuideModal(false)}
      />

      {/* Quick Rules Modal */}
      <QuickRulesModal
        visible={showRulesModal}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        onClose={() => setShowRulesModal(false)}
      />

      {/* Last Trick Inspector */}
      <LastTrickModal
        visible={showLastTrickModal && lastCompletedTrick !== null && state.phase !== 'hand-over'}
        trick={lastCompletedTrick}
        state={state}
        viewerSeat={VIEWER_SEAT}
        viewerSuspectSeats={new Set()}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        canToggleSuspects={false}
        onClose={() => setShowLastTrickModal(false)}
      />

      {/* Mobile Overflow Menu */}
      <MobileTableMenuModal
        visible={showMobileMenu}
        handNumber={state.handNumber}
        contractStatus={contractStatus}
        colorMode={settings.deckColorMode}
        deckStyle={settings.deckStyle}
        soundEnabled={settings.soundEnabled}
        showBotBanter={false}
        supportsBotBanter={false}
        supportsAutoSim={false}
        autoPlay={false}
        supportsCoachLive={false}
        coachMode="coach"
        canCustomizeProgression={false}
        autoAdvanceTricks={false}
        animationSpeed={settings.animationSpeed}
        academyMenu={{
          lessonLabel: `${lesson.number}/${ACADEMY_LESSONS.length}`,
          guidedMode,
          onOpenCurriculum: () => setShowCurriculumModal(true),
          onOpenGuide: () => setShowGuideModal(true),
          onToggleGuidedMode: handleToggleGuidedMode,
          onReplayLesson: handleReplayLesson,
        }}
        onClose={() => setShowMobileMenu(false)}
        onToggleSound={toggleSound}
        onToggleBotBanter={() => {}}
        onToggleAutoPlay={() => {}}
        onCycleCoachMode={() => {}}
        onToggleAutoAdvance={() => {}}
        onCycleAnimationSpeed={handleCycleSpeed}
        onCycleDeckStyle={handleCycleDeck}
        onOpenRules={() => setShowRulesModal(true)}
        onOpenSettings={() => pushRoute('/settings')}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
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
    topLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
      minWidth: 0,
    },
    topRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flexShrink: 0,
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
      minWidth: 34,
      minHeight: 34,
    },
    topMenuGlyph: {
      fontSize: 18,
      lineHeight: 18,
      fontWeight: '900',
    },
    topBtnActive: {
      backgroundColor: THEME.accentEmeraldSubtleStrong,
      borderColor: THEME.accentEmerald,
    },
    topBtnText: {
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '700',
    },
    topBtnTextActive: {
      color: THEME.accentEmeraldText,
    },
    lessonPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.coachSubtle,
      borderWidth: 1,
      borderColor: THEME.coachTeal,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      minHeight: 32,
      justifyContent: 'center',
      flexShrink: 1,
    },
    lessonPillMobile: {
      paddingHorizontal: 8,
      paddingVertical: 5,
      minHeight: 34,
    },
    lessonPillText: {
      color: THEME.coachTealText,
      fontSize: 12.5,
      fontWeight: '900',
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
      paddingHorizontal: 7,
      paddingVertical: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      flexShrink: 1,
    },
    mobileInlineContractText: {
      fontSize: 12,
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
    feltLabel: {
      color: THEME.goldLight,
      fontSize: 12.5,
      fontWeight: '900',
      letterSpacing: 1.0,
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
    trickCardsArea: {
      width: '100%',
      justifyContent: 'center',
      alignItems: 'center',
      paddingTop: 8,
    },
    trickCardsAreaTwoRow: {
      paddingTop: 0,
    },
    trickFooterSlot: {
      width: '100%',
      justifyContent: 'center',
      alignItems: 'center',
      overflow: 'hidden',
    },
    tapAdvanceBtn: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderGold,
      paddingHorizontal: 12,
      paddingVertical: 4.5,
      borderRadius: 999,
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
    coachSlot: {
      width: '100%',
      justifyContent: 'center',
      alignItems: 'center',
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
  });
