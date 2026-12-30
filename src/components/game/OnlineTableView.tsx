import { router, useIsFocused, usePreventRemove } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { countPoints, sortHand } from '../../engine/cards';
import { objectName } from '../../engine/grammar';
import {
  buildInviteUrl,
  buildOnlineDisplayGameState,
  buildOnlineReplayFrames,
  ClientOnlineAction,
  formatRoomCodeDisplay,
  getReactionById,
  isValidRoomCode,
  normalizeRoomCode,
  ONLINE_REACTIONS,
  OnlineReactionEvent,
  OnlineReactionId,
  OnlineReplayFrame,
  OnlineRoomView,
  OnlineTableNotice,
} from '../../engine/online';
import { getPlayerHandSlots } from '../../engine/protocol';
import {
  analyzeBuryGoAloneWarning,
  analyzePrePickGoAloneWarning,
  chooseDefaultUnderCard,
  getTrickWinningPlay,
} from '../../engine/rules';
import {
  computeTableLayout,
  formatCompactContractStatus,
  formatContractStatus,
  shouldYieldTrailingReplayFrame,
} from '../../engine/tableLayout';
import {
  canMarkSeatAsSuspect,
  canUsePartnerSuspects,
  togglePartnerSuspect,
} from '../../engine/tableRoles';
import { CallOption, Card, CardId, DeckStyleId, PlayedCard } from '../../engine/types';
import { useAuth } from '../../state/AuthContext';
import { useGameSettings } from '../../state/GameSettingsContext';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { triggerLightHaptic, triggerMediumHaptic, triggerSuccessHaptic } from '../../utils/haptics';
import {
  fetchOnlineRoomState,
  getAppShareOrigin,
  leaveOnlineRoom,
  reclaimOnlineSeat,
  sendOnlineReaction,
  submitOnlineAction,
  toggleOnlineReady,
} from '../../utils/onlineApi';
import { copyTextToClipboard } from '../../utils/shareInvite';
import {
  getReactionIconName,
  getReactionIconTone,
  getSoundIconName,
} from '../../utils/sheepsheadIcons';
import { playSound } from '../../utils/sounds';
import { isImeComposingEvent } from '../../utils/webA11y';
import { DECK_STYLES } from '../cards/deckStyles';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';
import type { RectLayout } from './BotBanterBubble';
import { HandResultModal } from './HandResultModal';
import { IllegalPlayTooltip } from './IllegalPlayTooltip';
import { LastTrickModal } from './LastTrickModal';
import { MobileTableMenuModal } from './MobileTableMenuModal';
import { PlayerHandFan } from './PlayerHandFan';
import { PlayerSeatBadge } from './PlayerSeatBadge';
import { QuickRulesModal } from './QuickRulesModal';
import { SoloPickConfirmModal } from './SoloPickConfirmModal';
import { FeltPhasePrompt, TableActionDock } from './TablePhaseControls';
import { TrickCardsGrid } from './TrickCardsGrid';

interface OnlineTableViewProps {
  roomCode: string;
}

interface OptimisticPlay {
  cardId: CardId;
  card: Card;
  seat: number;
  trickNumber: number;
}

function isAppVisible(): boolean {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return document.visibilityState !== 'hidden';
  }
  return AppState.currentState === 'active';
}

export function OnlineTableView({ roomCode: rawRoomCode }: OnlineTableViewProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const roomCode = normalizeRoomCode(rawRoomCode);
  const validCode = isValidRoomCode(roomCode);

  const { settings, toggleSound, setDeckStyle, setConfirmSoloBury } = useGameSettings();
  const { isAuthenticated, recordProfileHandResult } = useAuth();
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

  const [room, setRoom] = useState<OnlineRoomView | null>(null);
  const [loading, setLoading] = useState(true);
  const [connStatus, setConnStatus] = useState<'live' | 'reconnecting'>('live');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [optimisticPlay, setOptimisticPlay] = useState<OptimisticPlay | null>(null);
  const [replayFrame, setReplayFrame] = useState<OnlineReplayFrame | null>(null);

  const [selectedBuryIds, setSelectedBuryIds] = useState<CardId[]>([]);
  const [pendingPickConfirm, setPendingPickConfirm] = useState(false);
  const [pendingUnknownOption, setPendingUnknownOption] = useState<CallOption | null>(null);
  const [selectedUnderCardId, setSelectedUnderCardId] = useState<CardId | null>(null);
  const [suspectSeats, setSuspectSeats] = useState<number[]>([]);
  const [lastTrickVisible, setLastTrickVisible] = useState(false);
  const [rulesVisible, setRulesVisible] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [leaveConfirmVisible, setLeaveConfirmVisible] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [hoveredHandCardId, setHoveredHandCardId] = useState<CardId | null>(null);
  const [humanZoneLayout, setHumanZoneLayout] = useState<RectLayout | null>(null);
  const [handFanLayout, setHandFanLayout] = useState<RectLayout | null>(null);
  const [handSlotLayouts, setHandSlotLayouts] = useState<Partial<Record<CardId, RectLayout>>>({});
  const [reactOpen, setReactOpen] = useState(false);
  const [activeReaction, setActiveReaction] = useState<OnlineReactionEvent | null>(null);
  const [activeTableNotice, setActiveTableNotice] = useState<OnlineTableNotice | null>(null);
  const [reclaiming, setReclaiming] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  const versionRef = useRef<number | undefined>(undefined);
  const phaseRef = useRef<string | null>(null);
  const isExitingRef = useRef(false);
  const handResultBackRef = useRef<(() => boolean) | null>(null);
  const disablePreventionRef = useRef<() => void>(() => {});
  const exitNavTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitPopCleanupRef = useRef<(() => void) | null>(null);
  const exitToRoute = useCallback(
    (target: '/multiplayer' | `/room?code=${string}`) => {
      isExitingRef.current = true;
      setIsExiting(true);
      disablePreventionRef.current();
      const guardKey = `sheepshead-online-guard-${roomCode}`;
      if (
        Platform.OS === 'web' &&
        typeof window !== 'undefined' &&
        window.history.state &&
        typeof window.history.state === 'object' &&
        window.history.state[guardKey]
      ) {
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
          router.dismissTo(target);
        };
        const onPop = () => finish();
        exitPopCleanupRef.current?.();
        window.addEventListener('popstate', onPop, { once: true });
        exitPopCleanupRef.current = () => window.removeEventListener('popstate', onPop);
        window.history.back();
        exitNavTimerRef.current = setTimeout(finish, 250);
        return;
      }
      router.dismissTo(target);
    },
    [roomCode],
  );
  const isFocusedRef = useRef(isFocused);
  useEffect(() => {
    isFocusedRef.current = isFocused;
  }, [isFocused]);
  const lastSeenReactionIdRef = useRef<string | null>(null);
  const lastSeenNoticeIdRef = useRef<string | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const lastSeenEventSeqRef = useRef<number | null>(null);
  const lastHandNumberRef = useRef<number>(0);
  const replaySnapshotRef = useRef<{
    trickNumber: number;
    plays: PlayedCard[];
    phase: string;
    winnerSeat: number | null;
    partnerRevealed: boolean;
  }>({ trickNumber: 1, plays: [], phase: 'picking', winnerSeat: null, partnerRevealed: false });
  const replayQueueRef = useRef<OnlineReplayFrame[]>([]);
  const replayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionBusyRef = useRef(false);
  const optimisticSentAtRef = useRef<number>(0);
  const lastSoundKeyRef = useRef<string>('');
  const recordedHandRef = useRef<number>(0);
  const suspectHandRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollInFlightRef = useRef(false);
  const failCountRef = useRef(0);
  const roomRef = useRef<OnlineRoomView | null>(null);
  const replayFrameRef = useRef<OnlineReplayFrame | null>(null);
  const pendingUnknownOptionRef = useRef<CallOption | null>(null);

  useEffect(() => {
    roomRef.current = room;
  }, [room]);

  useEffect(() => {
    replayFrameRef.current = replayFrame;
  }, [replayFrame]);

  useEffect(() => {
    pendingUnknownOptionRef.current = pendingUnknownOption;
  }, [pendingUnknownOption]);

  const stopReplay = useCallback(() => {
    if (replayTimerRef.current) {
      clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    replayQueueRef.current = [];
    if (mountedRef.current) setReplayFrame(null);
  }, []);

  const pumpReplayQueueRef = useRef<() => void>(() => {});
  const pumpReplayQueue = useCallback(() => {
    if (!mountedRef.current) return;
    if (replayTimerRef.current) return;
    const nextFrame = replayQueueRef.current.shift();
    if (!nextFrame) {
      replayFrameRef.current = null;
      setReplayFrame(null);
      return;
    }
    if (nextFrame.sound === 'sweep') {
      playSound('sweep', { volumeScale: 0.65 });
    } else if (nextFrame.sound === 'trumpSlam') {
      playSound('trumpSlam');
    } else if (nextFrame.sound === 'play') {
      playSound('play', { pitchJitter: 0.05 });
    } else if (nextFrame.sound === 'bury') {
      playSound('bury');
    } else if (nextFrame.sound === 'select') {
      playSound('select', { pitchJitter: 0.05, volumeScale: 0.55 });
    }
    // Eliminate trailing 480–640ms lock after the final bot action when it is already the viewer's turn
    const curRoom = roomRef.current;
    if (
      shouldYieldTrailingReplayFrame(
        nextFrame,
        replayQueueRef.current.length,
        curRoom?.game ?? null,
        curRoom?.viewerSeat ?? 0,
      )
    ) {
      replayFrameRef.current = null;
      setReplayFrame(null);
      return;
    }
    replayFrameRef.current = nextFrame;
    setReplayFrame(nextFrame);
    replayTimerRef.current = setTimeout(() => {
      replayTimerRef.current = null;
      pumpReplayQueueRef.current();
    }, nextFrame.durationMs);
  }, []);

  useEffect(() => {
    pumpReplayQueueRef.current = pumpReplayQueue;
  }, [pumpReplayQueue]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      if (replayTimerRef.current) clearTimeout(replayTimerRef.current);
      if (exitNavTimerRef.current) clearTimeout(exitNavTimerRef.current);
      exitPopCleanupRef.current?.();
      exitPopCleanupRef.current = null;
      pollAbortRef.current?.abort();
    };
  }, []);

  const hasActiveCountdown = Boolean(
    room?.game &&
      ((room.turnDeadlineAt &&
        room.game.phase !== 'trick-over' &&
        room.game.phase !== 'hand-over') ||
        room.seats.some(
          (s) =>
            !s.isYou &&
            s.seatType === 'remote-human' &&
            s.connectionStatus === 'disconnected' &&
            typeof s.disconnectDeadlineAt === 'number',
        )),
  );

  useEffect(() => {
    if (!hasActiveCountdown) return;
    const id = setInterval(() => {
      setClockNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [hasActiveCountdown]);

  const showReaction = useCallback((rx: OnlineReactionEvent | null) => {
    if (!rx || rx.id === lastSeenReactionIdRef.current) return;
    lastSeenReactionIdRef.current = rx.id;
    setActiveReaction(rx);
    setTimeout(() => {
      if (mountedRef.current) {
        setActiveReaction((prev) => (prev?.id === rx.id ? null : prev));
      }
    }, 2800);
  }, []);

  const showTableNotice = useCallback((notice: OnlineTableNotice | null | undefined) => {
    if (!notice || notice.id === lastSeenNoticeIdRef.current) return;
    lastSeenNoticeIdRef.current = notice.id;
    setActiveTableNotice(notice);
    setTimeout(() => {
      if (mountedRef.current) {
        setActiveTableNotice((prev) => (prev?.id === notice.id ? null : prev));
      }
    }, 3500);
  }, []);

  const flashInfo = useCallback((msg: string) => {
    setInfoNotice(msg);
    setTimeout(() => {
      if (mountedRef.current) setInfoNotice((prev) => (prev === msg ? null : prev));
    }, 2200);
  }, []);

  const applyRoomUpdate = useCallback(
    (next: OnlineRoomView, options?: { fromLocalAction?: boolean }) => {
      if (versionRef.current !== undefined && next.version < versionRef.current) {
        return;
      }
      versionRef.current = next.version;
      phaseRef.current = next.game?.phase ?? null;
      failCountRef.current = 0;
      setServerOffsetMs(next.serverNow - Date.now());
      roomRef.current = next;
      setRoom(next);
      setOptimisticPlay((prev) => {
        if (!prev) return null;
        if (options?.fromLocalAction || !actionBusyRef.current) return null;
        const g = next.game;
        if (!g) return null;
        const absorbed =
          g.phase !== 'playing' ||
          g.currentTrick.number !== prev.trickNumber ||
          g.turnSeat !== next.viewerSeat ||
          g.currentTrick.plays.some((p) => p.seat === prev.seat && p.card.id === prev.cardId);
        return absorbed ? null : prev;
      });
      setLoading(false);
      setConnStatus('live');
      setFatalError(null);
      if (next.lastReaction) {
        showReaction(next.lastReaction);
      }
      if (next.lastTableNotice) {
        showTableNotice(next.lastTableNotice);
      }

      if (next.status === 'waiting') {
        stopReplay();
        exitToRoute(`/room?code=${encodeURIComponent(roomCode)}`);
        return;
      }

      const gs = next.game;
      if (!gs) return;

      const isInitialLoad = lastSeenEventSeqRef.current === null;
      const isNewHand = lastHandNumberRef.current !== 0 && gs.handNumber !== lastHandNumberRef.current;

      if (isNewHand) {
        lastSeenEventSeqRef.current = 0;
        replaySnapshotRef.current = {
          trickNumber: 1,
          plays: [],
          phase: 'picking',
          winnerSeat: null,
          partnerRevealed: false,
        };
        stopReplay();
      }
      lastHandNumberRef.current = gs.handNumber;

      if (gs.handNumber !== suspectHandRef.current) {
        suspectHandRef.current = gs.handNumber;
        setSuspectSeats([]);
        setSelectedBuryIds([]);
        setPendingUnknownOption(null);
        setSelectedUnderCardId(null);
        playSound('shuffle', { volumeScale: 0.7 });
      }

      const events = Array.isArray(next.recentEvents) ? next.recentEvents : [];
      const eventSeq = next.eventSeq ?? (events.length > 0 ? events[events.length - 1].seq : 0);

      let enqueuedReplay = false;
      const shouldReplayFreshInitial =
        isInitialLoad &&
        events.length > 0 &&
        events[0].seq === 1 &&
        gs.completedTricks.length === 0;

      if (shouldReplayFreshInitial) {
        const frames = buildOnlineReplayFrames(
          events,
          { trickNumber: 1, plays: [], phase: 'picking', winnerSeat: null, partnerRevealed: false },
          next.viewerSeat,
          { isFreshHandStart: true },
        );
        if (frames.length > 0) {
          replayQueueRef.current.push(...frames);
          pumpReplayQueue();
          enqueuedReplay = true;
        }
        lastSeenEventSeqRef.current = eventSeq;
      } else if (isInitialLoad) {
        lastSeenEventSeqRef.current = eventSeq;
      } else {
        const lastSeq = lastSeenEventSeqRef.current ?? 0;
        const freshEvents = events.filter((ev) => ev.seq > lastSeq && ev.handNumber === gs.handNumber);
        if (freshEvents.length > 0) {
          const snap = replaySnapshotRef.current;
          const elapsedMs = options?.fromLocalAction && optimisticSentAtRef.current > 0
            ? Date.now() - optimisticSentAtRef.current
            : undefined;
          const frames = buildOnlineReplayFrames(
            freshEvents,
            snap,
            next.viewerSeat,
            { isFreshHandStart: isNewHand, elapsedMs },
          );
          if (frames.length > 0) {
            replayQueueRef.current.push(...frames);
            pumpReplayQueue();
            enqueuedReplay = true;
          }
          lastSeenEventSeqRef.current = Math.max(lastSeq, eventSeq);
        } else if (eventSeq > lastSeq) {
          lastSeenEventSeqRef.current = eventSeq;
        }
      }

      // Update baseline snapshot to the latest authoritative state for the NEXT delta
      replaySnapshotRef.current = {
        trickNumber: gs.currentTrick.number,
        plays: gs.currentTrick.plays,
        phase: gs.phase,
        winnerSeat: gs.currentTrick.winnerSeat,
        partnerRevealed: gs.partnerRevealed,
      };

      const soundKey = `${gs.handNumber}-${gs.phase}-${gs.completedTricks.length}-${gs.currentTrick.plays.length}`;
      if (soundKey !== lastSoundKeyRef.current) {
        const prevKey = lastSoundKeyRef.current;
        lastSoundKeyRef.current = soundKey;
        if (prevKey && !enqueuedReplay && !options?.fromLocalAction) {
          if (gs.phase === 'trick-over') {
            playSound('sweep', { volumeScale: 0.65 });
          } else if (gs.phase === 'playing' && gs.currentTrick.plays.length > 0) {
            const lastPlay = gs.currentTrick.plays[gs.currentTrick.plays.length - 1];
            if (lastPlay.card.isTrump && lastPlay.card.trumpOrder >= 11) {
              playSound('trumpSlam');
            } else {
              playSound('play', { pitchJitter: 0.05 });
            }
          } else if (gs.phase === 'hand-over' && gs.lastHandResult) {
            const delta = gs.lastHandResult.seatDeltas[next.viewerSeat] ?? 0;
            playSound(delta >= 0 ? 'handWin' : 'handLose');
          }
        }
      }

      if (gs.phase === 'hand-over' && gs.lastHandResult && recordedHandRef.current !== gs.handNumber) {
        recordedHandRef.current = gs.handNumber;
        const delta = gs.lastHandResult.seatDeltas[next.viewerSeat] ?? 0;
        recordProfileHandResult(delta, {
          isPicker: gs.pickerSeat === next.viewerSeat,
          isSolo: gs.pickerSeat === next.viewerSeat && gs.goingAlone,
          isLeaster: gs.lastHandResult.isLeaster,
          trickPoints: gs.trickPoints[next.viewerSeat] ?? 0,
        });
      }
    },
    [roomCode, showReaction, showTableNotice, stopReplay, exitToRoute, pumpReplayQueue, recordProfileHandResult],
  );

  const pollOnceRef = useRef<() => void>(() => {});
  const scheduleNextPollRef = useRef<
    (nextTickAt: number | null, serverNow: number, phase: string | null) => void
  >(() => {});

  const scheduleNextPoll = useCallback(
    (_nextTickAt: number | null, _serverNow: number, _phase: string | null) => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      if (!mountedRef.current || !isAppVisible()) return;

      const delayMs =
        failCountRef.current > 0
          ? Math.min(4000, 900 + failCountRef.current * 500)
          : 150;

      pollTimerRef.current = setTimeout(() => {
        if (!mountedRef.current || !isAppVisible()) return;
        pollOnceRef.current();
      }, delayMs);
    },
    [],
  );

  const pollOnce = useCallback(async () => {
    if (!validCode || !isAuthenticated || pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    pollAbortRef.current = ac;
    const hasVersion = versionRef.current !== undefined;
    const res = await fetchOnlineRoomState(roomCode, versionRef.current, {
      waitMs: hasVersion ? 8000 : 0,
      signal: ac?.signal,
    });
    if (pollAbortRef.current === ac) pollAbortRef.current = null;
    pollInFlightRef.current = false;
    if (!mountedRef.current) return;
    if (ac?.signal.aborted) return;

    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        setFatalError(res.error);
        setLoading(false);
        return;
      }
      failCountRef.current += 1;
      setConnStatus('reconnecting');
      scheduleNextPoll(null, Date.now(), phaseRef.current);
      return;
    }

    failCountRef.current = 0;
    setConnStatus('live');
    if ('unchanged' in res.data && res.data.unchanged) {
      if (versionRef.current !== undefined && res.data.version < versionRef.current) {
        scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, phaseRef.current);
        return;
      }
      setServerOffsetMs(res.data.serverNow - Date.now());
      if (res.data.lastReaction) showReaction(res.data.lastReaction);
      if (res.data.lastTableNotice) showTableNotice(res.data.lastTableNotice);
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              seats: res.data.seats,
              turnDeadlineAt: res.data.turnDeadlineAt,
              trickAdvanceAt: res.data.trickAdvanceAt,
              nextTickAt: res.data.nextTickAt,
              serverNow: res.data.serverNow,
            }
          : prev,
      );
      scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, phaseRef.current);
      return;
    }

    const view = res.data as OnlineRoomView;
    applyRoomUpdate(view);
    scheduleNextPoll(view.nextTickAt, view.serverNow, view.game?.phase ?? null);
  }, [validCode, isAuthenticated, roomCode, applyRoomUpdate, showReaction, showTableNotice, scheduleNextPoll]);

  useEffect(() => {
    pollOnceRef.current = pollOnce;
    scheduleNextPollRef.current = scheduleNextPoll;
  }, [pollOnce, scheduleNextPoll]);

  useEffect(() => {
    if (!validCode || !isAuthenticated) return;
    const initTimer = setTimeout(() => {
      pollOnceRef.current();
    }, 0);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        pollOnceRef.current();
      }
    });
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        pollOnceRef.current();
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      clearTimeout(initTimer);
      sub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      pollAbortRef.current?.abort();
    };
  }, [validCode, isAuthenticated, roomCode]);

  const errorBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (errorBannerTimerRef.current) clearTimeout(errorBannerTimerRef.current);
      if (copiedFlashTimerRef.current) clearTimeout(copiedFlashTimerRef.current);
    };
  }, []);

  const flashError = useCallback((msg: string) => {
    setErrorBanner(msg);
    if (errorBannerTimerRef.current) clearTimeout(errorBannerTimerRef.current);
    errorBannerTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setErrorBanner((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  const sendAction = useCallback(
    async (action: ClientOnlineAction, allowRetry = true) => {
      if (!room || actionBusyRef.current) return;
      actionBusyRef.current = true;
      optimisticSentAtRef.current = Date.now();
      setActionBusy(true);
      setErrorBanner(null);
      pollAbortRef.current?.abort();
      const clientActionId = `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      let nextPollArgs: { nextTickAt: number | null; serverNow: number; phase: string | null } = {
        nextTickAt: null,
        serverNow: Date.now(),
        phase: phaseRef.current,
      };
      try {
        let res = await submitOnlineAction(
          room.roomCode,
          action,
          versionRef.current ?? room.version,
          clientActionId,
        );
        // Idempotent retry on transient network failure reusing the same clientActionId
        if (!res.ok && allowRetry && (res.status === 0 || res.status >= 502)) {
          for (const backoffMs of [350, 900]) {
            await new Promise((r) => setTimeout(r, backoffMs));
            if (!mountedRef.current) return;
            res = await submitOnlineAction(
              room.roomCode,
              action,
              versionRef.current ?? room.version,
              clientActionId,
            );
            if (res.ok || (res.status !== 0 && res.status < 502)) break;
          }
        }
        if (!res.ok && allowRetry && (res.status === 0 || res.status === 409)) {
          setOptimisticPlay(null);
          if (res.room) {
            applyRoomUpdate(res.room);
            nextPollArgs = {
              nextTickAt: res.room.nextTickAt,
              serverNow: res.room.serverNow,
              phase: res.room.game?.phase ?? null,
            };
            if (res.status === 409) {
              flashInfo('Table updated');
            } else {
              flashError(res.error);
            }
            return;
          }
          const refreshed = await fetchOnlineRoomState(room.roomCode);
          if (refreshed.ok && !('unchanged' in refreshed.data)) {
            applyRoomUpdate(refreshed.data as OnlineRoomView);
            const retry = await submitOnlineAction(
              room.roomCode,
              action,
              (refreshed.data as OnlineRoomView).version,
              clientActionId,
            );
            if (retry.ok) {
              setSelectedBuryIds([]);
              setPendingUnknownOption(null);
              setSelectedUnderCardId(null);
              applyRoomUpdate(retry.data, { fromLocalAction: true });
              nextPollArgs = {
                nextTickAt: retry.data.nextTickAt,
                serverNow: retry.data.serverNow,
                phase: retry.data.game?.phase ?? null,
              };
              return;
            }
            if (retry.status === 409) {
              if (retry.room) {
                applyRoomUpdate(retry.room);
                nextPollArgs = {
                  nextTickAt: retry.room.nextTickAt,
                  serverNow: retry.room.serverNow,
                  phase: retry.room.game?.phase ?? null,
                };
              }
              flashInfo('Table updated');
            } else {
              flashError(retry.error);
            }
            return;
          }
        }
        if (!res.ok) {
          setOptimisticPlay(null);
          if (res.room) {
            applyRoomUpdate(res.room);
            nextPollArgs = {
              nextTickAt: res.room.nextTickAt,
              serverNow: res.room.serverNow,
              phase: res.room.game?.phase ?? null,
            };
          }
          if (res.status === 409) {
            flashInfo('Table updated');
          } else {
            flashError(res.error);
          }
          return;
        }
        setSelectedBuryIds([]);
        setPendingUnknownOption(null);
        setSelectedUnderCardId(null);
        applyRoomUpdate(res.data, { fromLocalAction: true });
        nextPollArgs = {
          nextTickAt: res.data.nextTickAt,
          serverNow: res.data.serverNow,
          phase: res.data.game?.phase ?? null,
        };
      } finally {
        actionBusyRef.current = false;
        if (mountedRef.current) {
          setActionBusy(false);
          scheduleNextPoll(nextPollArgs.nextTickAt, nextPollArgs.serverNow, nextPollArgs.phase);
        }
      }
    },
    [room, applyRoomUpdate, flashError, flashInfo, scheduleNextPoll],
  );

  const handleReclaimSeat = useCallback(async () => {
    if (!room || reclaiming) return;
    triggerMediumHaptic();
    setReclaiming(true);
    setErrorBanner(null);
    pollAbortRef.current?.abort();
    const res = await reclaimOnlineSeat(room.roomCode);
    if (!mountedRef.current) return;
    setReclaiming(false);
    if (res.ok) {
      applyRoomUpdate(res.data);
      flashInfo('You took back your seat');
      scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, res.data.game?.phase ?? null);
    } else {
      flashError(res.error);
    }
  }, [room, reclaiming, applyRoomUpdate, flashInfo, flashError, scheduleNextPoll]);

  const handleConfirmBury = () => {
    if (selectedBuryIds.length !== 2) return;
    triggerMediumHaptic();
    playSound('bury');
    sendAction({ type: 'bury', cardIds: [selectedBuryIds[0], selectedBuryIds[1]] });
  };

  const handleCallOption = (opt: CallOption) => {
    if (opt.type === 'call' && opt.isUnknown) {
      triggerLightHaptic();
      playSound('select', { pitchJitter: 0.06 });
      const hand = roomRef.current?.game?.hands[roomRef.current.viewerSeat] ?? [];
      setPendingUnknownOption(opt);
      setSelectedUnderCardId(chooseDefaultUnderCard(hand));
      return;
    }
    triggerMediumHaptic();
    playSound(opt.type === 'alone' ? 'trumpSlam' : 'select', { volumeScale: 0.75 });
    sendAction({ type: 'call', option: opt });
  };

  const handleConfirmUnknownCall = () => {
    if (!pendingUnknownOption || pendingUnknownOption.type !== 'call' || !selectedUnderCardId) return;
    triggerMediumHaptic();
    playSound('select', { volumeScale: 0.75 });
    sendAction({
      type: 'call',
      option: { ...pendingUnknownOption, underCardId: selectedUnderCardId },
    });
  };

  const handleCardPress = useCallback(
    (cardId: CardId) => {
      const curRoom = roomRef.current;
      if (!curRoom?.game) return;
      const gs = curRoom.game;
      const isMyTurn = gs.turnSeat === curRoom.viewerSeat;

      if (gs.phase === 'burying' && isMyTurn) {
        triggerLightHaptic();
        playSound('select', { pitchJitter: 0.06 });
        setSelectedBuryIds((prev) => {
          if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
          if (prev.length >= 2) return [prev[1], cardId];
          return [...prev, cardId];
        });
        return;
      }

      if (gs.phase === 'calling' && isMyTurn && pendingUnknownOptionRef.current) {
        const tapped = (gs.hands[curRoom.viewerSeat] ?? []).find((c) => c.id === cardId);
        if (!tapped || tapped.isTrump) {
          flashError('Only fail cards (non-trump) can be placed as Card Under.');
          return;
        }
        triggerLightHaptic();
        playSound('select', { pitchJitter: 0.06 });
        setSelectedUnderCardId((prev) => (prev === cardId ? null : cardId));
        return;
      }

      if (gs.phase === 'playing' && isMyTurn && !replayFrameRef.current) {
        if (actionBusyRef.current) return;
        const legalSet = new Set(curRoom.viewerPrivate?.legalPlayIds ?? []);
        if (!legalSet.has(cardId)) {
          const reason = curRoom.viewerPrivate?.illegalPlayReasons?.[cardId];
          flashError(reason || 'You cannot play that card right now.');
          return;
        }
        const playedCard = (gs.hands[curRoom.viewerSeat] ?? []).find((c) => c.id === cardId);
        if (playedCard) {
          setOptimisticPlay({
            cardId,
            card: playedCard,
            seat: curRoom.viewerSeat,
            trickNumber: gs.currentTrick.number,
          });
          if (playedCard.isTrump && playedCard.trumpOrder >= 11) {
            playSound('trumpSlam');
          } else {
            playSound('play', { pitchJitter: 0.05 });
          }
        }
        triggerLightHaptic();
        sendAction({ type: 'play-card', cardId });
      }
    },
    [flashError, sendAction],
  );

  const handleToggleReadyNextHand = async (forceDeal = false) => {
    if (!room || actionBusyRef.current) return;
    actionBusyRef.current = true;
    triggerLightHaptic();
    setActionBusy(true);
    pollAbortRef.current?.abort();
    try {
      const res = await toggleOnlineReady(
        room.roomCode,
        forceDeal ? { forceDeal: true } : undefined,
      );
      if (!mountedRef.current) return;
      if (res.ok) {
        applyRoomUpdate(res.data);
        scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, res.data.game?.phase ?? null);
      } else {
        flashError(res.error);
      }
    } finally {
      actionBusyRef.current = false;
      if (mountedRef.current) setActionBusy(false);
    }
  };

  const handleCycleDeck = useCallback(() => {
    triggerLightHaptic();
    const order = DECK_STYLES.map((d) => d.id) as DeckStyleId[];
    const nextIdx = (order.indexOf(settings.deckStyle) + 1) % order.length;
    setDeckStyle(order[nextIdx]);
  }, [settings.deckStyle, setDeckStyle]);

  const handleCardPointerEnter = useCallback((cardId: CardId) => {
    setHoveredHandCardId(cardId);
  }, []);

  const handleCardPointerLeave = useCallback((cardId: CardId) => {
    setHoveredHandCardId((cur) => (cur === cardId ? null : cur));
  }, []);

  const handleSendReaction = async (reactionId: OnlineReactionId) => {
    if (!room) return;
    triggerLightHaptic();
    setReactOpen(false);
    const res = await sendOnlineReaction(room.roomCode, reactionId);
    if (mountedRef.current && res.ok) applyRoomUpdate(res.data);
  };

  const handleCopyInvite = async () => {
    if (!room?.inviteToken) return;
    const url = buildInviteUrl(getAppShareOrigin(), room.roomCode, room.inviteToken);
    const ok = await copyTextToClipboard(url);
    if (ok && mountedRef.current) {
      triggerSuccessHaptic();
      setCopiedFlash(true);
      if (copiedFlashTimerRef.current) clearTimeout(copiedFlashTimerRef.current);
      copiedFlashTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedFlash(false);
      }, 2000);
    }
  };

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

  const legalPlayIdsArray = room?.viewerPrivate?.legalPlayIds;
  const legalPlaySet = useMemo(
    () => new Set(legalPlayIdsArray ?? []),
    [legalPlayIdsArray],
  );
  const suspectSet = useMemo(() => new Set(suspectSeats), [suspectSeats]);
  const selectedOnlineCardIds = useMemo(
    () =>
      room?.game?.phase === 'calling' && pendingUnknownOption?.type === 'call'
        ? selectedUnderCardId
          ? [selectedUnderCardId]
          : []
        : selectedBuryIds,
    [room?.game?.phase, pendingUnknownOption, selectedUnderCardId, selectedBuryIds],
  );

  const handleOpenLeaveModal = useCallback(() => {
    triggerLightHaptic();
    setRulesVisible(false);
    setLastTrickVisible(false);
    setShowMobileMenu(false);
    setLeaveConfirmVisible(true);
  }, []);

  const handlePreventRemove = useCallback(() => {
    if (isExitingRef.current || leaveConfirmVisible) return;
    if (handResultBackRef.current?.()) {
      return;
    }
    if (showMobileMenu) {
      setShowMobileMenu(false);
      return;
    }
    if (rulesVisible) {
      setRulesVisible(false);
      return;
    }
    if (lastTrickVisible) {
      setLastTrickVisible(false);
      return;
    }
    triggerLightHaptic();
    setLeaveConfirmVisible(true);
  }, [leaveConfirmVisible, showMobileMenu, rulesVisible, lastTrickVisible]);

  // Intercept native Android/iOS hardware back & swipe-back gestures.
  const disablePrevention = usePreventRemove(
    Platform.OS !== 'web' && !isExiting,
    handlePreventRemove,
  );
  useEffect(() => {
    disablePreventionRef.current = disablePrevention;
  }, [disablePrevention]);

  const modalStateRef = useRef({
    showMobileMenu,
    rulesVisible,
    lastTrickVisible,
    leaveConfirmVisible,
  });
  useEffect(() => {
    modalStateRef.current = {
      showMobileMenu,
      rulesVisible,
      lastTrickVisible,
      leaveConfirmVisible,
    };
  }, [showMobileMenu, rulesVisible, lastTrickVisible, leaveConfirmVisible]);

  // Web back button (popstate) and Escape key trigger the same leave dialog.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !isFocused || isExiting) return;
    const guardKey = `sheepshead-online-guard-${roomCode}`;
    const isAtOnlineTableUrl = () => {
      if (window.location.pathname !== '/play') return false;
      const params = new URLSearchParams(window.location.search);
      return (
        params.get('mode') === 'online-multiplayer' &&
        normalizeRoomCode(params.get('code') ?? '') === roomCode
      );
    };

    let cancelled = false;
    let guardTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const ensureGuard = () => {
      if (cancelled || isExitingRef.current || !isFocusedRef.current) return;
      if (!isAtOnlineTableUrl()) {
        if (attempts < 20) {
          attempts += 1;
          guardTimer = setTimeout(ensureGuard, 25);
        }
        return;
      }
      const currentState =
        window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : {};
      if (!currentState[guardKey]) {
        window.history.pushState({ ...currentState, [guardKey]: true }, '', window.location.href);
      }
    };

    // Defer past Expo Router's queued microtask replaceState so the guard entry
    // is pushed onto the settled /play entry instead of being overwritten by it.
    guardTimer = setTimeout(ensureGuard, 0);

    const onPopState = () => {
      if (isExitingRef.current || !isFocusedRef.current) return;
      const st =
        window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : {};
      // Returning forward/back onto the guard entry (e.g. closing /settings via router.back())
      // should not be treated as pressing Back to leave the table.
      if (st[guardKey]) return;
      // History already popped past /play (e.g. rapid double-back); do not overwrite the new URL.
      if (!isAtOnlineTableUrl()) return;
      window.history.pushState({ ...st, [guardKey]: true }, '', window.location.href);
      const modals = modalStateRef.current;
      if (modals.showMobileMenu) {
        setShowMobileMenu(false);
      } else if (modals.rulesVisible) {
        setRulesVisible(false);
      } else if (modals.lastTrickVisible) {
        setLastTrickVisible(false);
      } else if (modals.leaveConfirmVisible) {
        setLeaveConfirmVisible(false);
      } else {
        triggerLightHaptic();
        setLeaveConfirmVisible(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposingEvent(e)) return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const modals = modalStateRef.current;
      if (modals.showMobileMenu) {
        setShowMobileMenu(false);
      } else if (modals.rulesVisible) {
        setRulesVisible(false);
      } else if (modals.lastTrickVisible) {
        setLastTrickVisible(false);
      } else if (modals.leaveConfirmVisible) {
        setLeaveConfirmVisible(false);
      } else if (!isExitingRef.current) {
        triggerLightHaptic();
        setLeaveConfirmVisible(true);
      }
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      if (guardTimer) clearTimeout(guardTimer);
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFocused, isExiting, roomCode]);

  const handleLeaveConfirm = async () => {
    if (leaving) return;
    isExitingRef.current = true;
    setIsExiting(true);
    setLeaving(true);
    setLeaveConfirmVisible(false);
    disablePrevention();
    try {
      await leaveOnlineRoom(roomCode);
    } finally {
      exitToRoute('/multiplayer');
    }
  };

  const gs = room?.game ?? null;
  const viewerSeat = room?.viewerSeat ?? 0;

  const opponentSeats = useMemo(() => {
    if (!gs) return [];
    const cnt = gs.rules.playerCount;
    const out: number[] = [];
    for (let offset = 1; offset < cnt; offset++) {
      out.push((viewerSeat + offset) % cnt);
    }
    return out;
  }, [gs, viewerSeat]);

  const handSlots = useMemo(() => {
    if (!gs) return [];
    return getPlayerHandSlots(gs, viewerSeat);
  }, [gs, viewerSeat]);

  const playerCount = gs?.rules.playerCount ?? 5;
  const handSlotCount = Math.max(handSlots.length, playerCount === 5 ? 6 : 10);
  const hasReclaimBanner = Boolean(room?.seats[viewerSeat]?.canReclaim);
  const hasDcBanner = Boolean(
    room?.seats.some(
      (s) =>
        !s.isYou &&
        s.seatType === 'remote-human' &&
        s.connectionStatus === 'disconnected' &&
        typeof s.disconnectDeadlineAt === 'number',
    ),
  );
  const extraChromeHeight =
    (reactOpen ? 38 : 0) +
    (connStatus === 'reconnecting' ? 36 : 0) +
    (hasReclaimBanner ? 36 : 0) +
    (hasDcBanner ? 36 : 0);
  const layout = useMemo(
    () =>
      computeTableLayout({
        width,
        height,
        insetTop: insets.top,
        insetBottom: insets.bottom,
        playerCount,
        handSlotCount,
        opponentCount: opponentSeats.length,
        showCoachSlot: false,
        extraChromeHeight,
      }),
    [
      width,
      height,
      insets.top,
      insets.bottom,
      playerCount,
      handSlotCount,
      opponentSeats.length,
      extraChromeHeight,
    ],
  );
  const {
    isMobile,
    isWide,
    isShort,
    isVeryShort,
    isLandscapeShort,
    useTwoRowHand,
    handCardWidth,
    handCardHeight,
    handOverlap,
    useLeftAlignedHandIndices,
    useTwoRowTrick,
    trickCardWidth,
    trickRowHeight,
    trickRowGap,
    trickCardsAreaHeight,
    trickHeaderHeight,
    trickFooterHeight,
    feltOvalFixedHeight,
    nonTrickFeltMinHeight,
    compactNonTrickFeltMinHeight,
    opponentBadgeWidth,
  } = layout;

  const selectedBuryCards = useMemo(() => {
    if (!gs) return [];
    return sortHand(gs.hands[viewerSeat] ?? []).filter((c) => selectedBuryIds.includes(c.id));
  }, [gs, viewerSeat, selectedBuryIds]);
  const selectedBuryPoints = countPoints(selectedBuryCards);
  const selectedBuryWarning = useMemo(() => {
    if (!gs || gs.phase !== 'burying' || selectedBuryIds.length !== 2) return null;
    return analyzeBuryGoAloneWarning(gs.hands[viewerSeat] ?? [], selectedBuryIds, gs.rules);
  }, [gs, viewerSeat, selectedBuryIds]);
  const prePickGoAloneWarning = useMemo(() => {
    if (!gs || gs.phase !== 'picking' || gs.turnSeat !== viewerSeat) return null;
    return analyzePrePickGoAloneWarning(gs.hands[viewerSeat] ?? [], gs.rules);
  }, [gs, viewerSeat]);

  const derivedFatal = !validCode
    ? 'Invalid room code.'
    : !isAuthenticated
      ? 'Sign in with Google to enter this online table.'
      : fatalError;

  if (loading && !derivedFatal) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={THEME.gold} />
          <Text style={styles.centerText}>Connecting to online table…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (derivedFatal || !room || !gs) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.centerBox}>
          <Text style={styles.errorTitle}>Table Unavailable</Text>
          <Text style={styles.centerText}>{derivedFatal || 'Unable to load this table.'}</Text>
          <ChessButton
            title="Back to Play Online"
            variant="primary"
            size="md"
            onPress={() => exitToRoute('/multiplayer')}
          />
        </View>
      </SafeAreaView>
    );
  }

  const isReplaying = replayFrame !== null;
  const displayPhase = replayFrame ? replayFrame.phase : gs.phase;
  const displayState = buildOnlineDisplayGameState(gs, replayFrame, viewerSeat);
  const activeOptimistic =
    !replayFrame &&
    optimisticPlay &&
    optimisticPlay.trickNumber === gs.currentTrick.number &&
    !gs.currentTrick.plays.some((p) => p.seat === optimisticPlay.seat && p.card.id === optimisticPlay.cardId)
      ? optimisticPlay
      : null;

  const isMyTurn =
    !isReplaying &&
    !activeOptimistic &&
    gs.turnSeat === viewerSeat &&
    gs.phase !== 'trick-over' &&
    gs.phase !== 'hand-over';
  const callOptions = room.viewerPrivate?.callableOptions ?? [];
  const totalTricks = gs.rules.playerCount === 5 ? 6 : 10;
  const currentTrickNum = replayFrame
    ? replayFrame.trickNumber
    : gs.phase === 'hand-over'
      ? totalTricks
      : Math.min(totalTricks, gs.completedTricks.length + 1);
  const displayPlays = replayFrame
    ? replayFrame.plays
    : activeOptimistic
      ? [
          ...gs.currentTrick.plays,
          { seat: activeOptimistic.seat, card: activeOptimistic.card },
        ]
      : gs.currentTrick.plays;
  const displayTrickPoints = replayFrame
    ? replayFrame.trickPoints
    : activeOptimistic
      ? gs.currentTrick.points + activeOptimistic.card.points
      : gs.currentTrick.points;
  const currentWinningPlay = replayFrame
    ? replayFrame.winnerSeat !== null
      ? displayPlays.find((p) => p.seat === replayFrame.winnerSeat) ?? null
      : null
    : getTrickWinningPlay(gs.currentTrick);
  const displayActiveSeat = replayFrame
    ? replayFrame.activeSeat
    : activeOptimistic
      ? null
      : gs.turnSeat;
  const serverNowEst = clockNow + serverOffsetMs;
  const turnSecondsLeft =
    room.turnDeadlineAt && gs.phase !== 'trick-over' && gs.phase !== 'hand-over'
      ? Math.max(0, Math.ceil((room.turnDeadlineAt - serverNowEst) / 1000))
      : null;

  const contractStatus = formatContractStatus(displayState, {
    maskPicking: displayPhase === 'picking',
    viewerSeat,
  });
  const compactContractStatus = formatCompactContractStatus(displayState, {
    maskPicking: displayPhase === 'picking',
    viewerSeat,
  });

  const lastLog = replayFrame
    ? replayFrame.logText
      ? { text: replayFrame.logText, emphasis: replayFrame.logEmphasis }
      : null
    : gs.actionLog[gs.actionLog.length - 1];
  const lastTrick =
    displayState.completedTricks.length > 0
      ? displayState.completedTricks[displayState.completedTricks.length - 1]
      : null;
  const canToggleSuspects = canUsePartnerSuspects(displayState, viewerSeat);
  const isHost = viewerSeat === room.hostSeat;
  const mySeatSummary = room.seats[viewerSeat];
  const reactionDef = activeReaction ? getReactionById(activeReaction.reactionId) : undefined;
  const isTrickPhase = displayPhase === 'playing' || displayPhase === 'trick-over';
  const isCompactNonTrickPhase =
    displayPhase === 'calling' || displayPhase === 'burying' || displayPhase === 'cracking';
  const activePendingUnknown =
    gs.phase === 'calling' && isMyTurn && pendingUnknownOption?.type === 'call'
      ? pendingUnknownOption
      : null;
  const activeSelectedUnderCardId =
    activePendingUnknown &&
    selectedUnderCardId &&
    (gs.hands[viewerSeat] ?? []).some((c) => c.id === selectedUnderCardId && !c.isTrump)
      ? selectedUnderCardId
      : null;
  const seatReadyMap: Record<number, boolean> = {};
  for (const s of room.seats) {
    if (s.seatType === 'remote-human' && s.readyForNextHand) {
      seatReadyMap[s.seat] = true;
    }
  }
  const underCardIllegalReasons: Partial<Record<CardId, string>> = activePendingUnknown
    ? Object.fromEntries(
        (gs.hands[viewerSeat] ?? [])
          .filter((c) => c.isTrump)
          .map((c) => [c.id, 'Only fail cards (non-trump) can be placed as Card Under.']),
      )
    : {};
  const underCardLegalSet = activePendingUnknown
    ? new Set(
        (gs.hands[viewerSeat] ?? [])
          .filter((c) => !c.isTrump)
          .map((c) => c.id),
      )
    : null;
  const illegalPlayReasons = activePendingUnknown
    ? underCardIllegalReasons
    : (room.viewerPrivate?.illegalPlayReasons ?? {});
  const activeIllegalTooltip = (() => {
    if (
      !hoveredHandCardId ||
      !isMyTurn ||
      (gs.phase !== 'playing' && !activePendingUnknown) ||
      rulesVisible ||
      showMobileMenu ||
      lastTrickVisible ||
      leaveConfirmVisible
    ) {
      return null;
    }
    const reason = illegalPlayReasons[hoveredHandCardId];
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
  })();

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
      {/* Top Bar — mirrors Play vs. Bots */}
      <View testID="play-top-bar" role="banner" style={[styles.topBar, isMobile && styles.topBarMobile]}>
        <View style={[styles.topLeft, isMobile && styles.topLeftMobile]}>
          <Pressable
            onPress={handleOpenLeaveModal}
            style={[styles.topBtn, isMobile && styles.topBtnMobile]}
            accessibilityRole="button"
            accessibilityLabel="Leave table"
          >
            <Text style={styles.topBtnText}>{isMobile ? '←' : '← Leave'}</Text>
          </Pressable>
          <View style={[styles.handPill, isMobile && styles.handPillCompact]}>
            <Text style={styles.handPillText}>#{gs.handNumber}</Text>
          </View>
          {isWide ? (
            <View style={styles.contractPill}>
              <SuitText
                text={contractStatus}
                colorMode={settings.deckColorMode}
                style={styles.contractText}
                numberOfLines={1}
              />
            </View>
          ) : isMobile ? (
            <View style={styles.mobileInlineContractPill}>
              <SuitText
                text={compactContractStatus}
                colorMode={settings.deckColorMode}
                style={[styles.contractText, styles.mobileInlineContractText]}
                numberOfLines={1}
              />
            </View>
          ) : null}
          <View style={[styles.connDot, connStatus === 'reconnecting' && styles.connDotWarn]} />
          {turnSecondsLeft !== null && (
            <View style={[styles.timerPill, turnSecondsLeft <= 10 && styles.timerPillUrgent]}>
              <Text style={styles.timerText}>{turnSecondsLeft}s</Text>
            </View>
          )}
        </View>

        <View style={[styles.topRight, isMobile && styles.topRightMobile]}>
          {isHost && room.inviteToken && !isMobile && (
            <Pressable
              onPress={handleCopyInvite}
              style={styles.topBtn}
              accessibilityRole="button"
              accessibilityLabel="Copy invite link"
            >
              <SheepsheadIcon
                name={copiedFlash ? 'verified' : 'invite-link'}
                size={14}
                color={copiedFlash ? THEME.accentEmeraldText : THEME.textPrimary}
                decorative
              />
              <Text style={styles.topBtnText}>{copiedFlash ? 'Copied!' : 'Invite'}</Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => setReactOpen((v) => !v)}
            style={[styles.topBtn, reactOpen && styles.topBtnActive, isMobile && styles.topBtnMobile]}
            accessibilityRole="button"
            accessibilityLabel="Table reactions"
          >
            <SheepsheadIcon
              name="table-talk"
              size={isMobile ? 16 : 14}
              color={reactOpen ? THEME.accentEmeraldText : THEME.textPrimary}
              decorative
            />
            {!isMobile && <Text style={styles.topBtnText}>React</Text>}
          </Pressable>
          <Pressable
            onPress={() => {
              triggerLightHaptic();
              toggleSound();
            }}
            style={[styles.topBtn, settings.soundEnabled && styles.topBtnActive, isMobile && styles.topBtnMobile]}
            accessibilityRole="switch"
            accessibilityLabel="Card sound effects"
            accessibilityState={{ checked: settings.soundEnabled }}
            aria-checked={settings.soundEnabled}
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
                onPress={() => setRulesVisible(true)}
                style={styles.topBtn}
                accessibilityRole="button"
                accessibilityLabel="Quick rules reference"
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
              accessibilityLabel="Open table menu for deck, rules, and settings"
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

      {connStatus === 'reconnecting' && (
        <Pressable
          onPress={() => {
            failCountRef.current = 0;
            pollOnce();
          }}
          style={styles.reconnBanner}
          accessibilityRole="button"
          accessibilityLabel="Reconnect to table now"
        >
          <Text style={styles.reconnText}>Reconnecting to table… Tap to retry now</Text>
        </Pressable>
      )}

      {mySeatSummary?.canReclaim && (
        <View style={styles.reconnBanner}>
          <Text style={styles.reconnText}>
            A bot stepped in while you were away. Tap below to take back your seat.
          </Text>
          <ChessButton
            title={reclaiming ? 'Taking Seat…' : 'Take Over Seat'}
            size="sm"
            variant="gold"
            disabled={reclaiming}
            onPress={handleReclaimSeat}
          />
        </View>
      )}

      {(() => {
        const dcSeat = room.seats.find(
          (s) =>
            !s.isYou &&
            s.seatType === 'remote-human' &&
            s.connectionStatus === 'disconnected' &&
            typeof s.disconnectDeadlineAt === 'number',
        );
        if (!dcSeat || typeof dcSeat.disconnectDeadlineAt !== 'number') return null;
        const secs = Math.max(0, Math.ceil((dcSeat.disconnectDeadlineAt - serverNowEst) / 1000));
        return (
          <View style={styles.reconnBanner}>
            <Text style={styles.reconnText}>
              {dcSeat.displayName} lost connection · Paused · Bot steps in after {secs}s
            </Text>
          </View>
        );
      })()}

      {reactOpen && (
        <View style={styles.reactBar}>
          <ScrollView
            horizontal
            bounces={false}
            overScrollMode="never"
            showsHorizontalScrollIndicator={false}
            style={
              Platform.OS === 'web'
                ? ({ touchAction: 'pan-x', overscrollBehavior: 'none' } as any)
                : undefined
            }
            contentContainerStyle={styles.reactScroll}
          >
            {ONLINE_REACTIONS.map((rx) => (
              <Pressable
                key={rx.id}
                onPress={() => handleSendReaction(rx.id)}
                style={styles.reactChip}
                accessibilityRole="button"
                accessibilityLabel={`Send reaction ${rx.label}`}
              >
                <SheepsheadIcon
                  name={getReactionIconName(rx.id)}
                  size={16}
                  tone={getReactionIconTone(rx.id)}
                  decorative
                />
                <Text style={styles.reactLabel}>{rx.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Full Tournament Felt Arena — matches Play vs. Bots */}
      <View
        testID="play-arena"
        role="main"
        style={[
          styles.arena,
          isShort && styles.arenaShort,
          isMobile && styles.arenaMobile,
        ]}
      >
        <Heading level={1} visuallyHidden>Online Sheepshead Table</Heading>
        {/* Opponents Row */}
        <View style={[styles.opponentsRow, isMobile && styles.opponentsRowMobile]}>
          {opponentSeats.map((seat) => {
            const p = gs.players[seat];
            if (!p) return null;
            const canToggleOppSuspect = canMarkSeatAsSuspect(displayState, viewerSeat, seat);
            const isSuspect = canToggleOppSuspect && suspectSet.has(seat);
            const seatSummary = room.seats[seat];
            const dcSecondsLeft =
              seatSummary &&
              seatSummary.seatType === 'remote-human' &&
              seatSummary.connectionStatus === 'disconnected' &&
              typeof seatSummary.disconnectDeadlineAt === 'number'
                ? Math.max(0, Math.ceil((seatSummary.disconnectDeadlineAt - serverNowEst) / 1000))
                : null;
            return (
              <PlayerSeatBadge
                key={seat}
                player={p}
                state={displayState}
                viewerSeat={viewerSeat}
                ultraCompact={isMobile}
                slim={isLandscapeShort}
                compact={!isMobile && !isWide}
                width={opponentBadgeWidth}
                cardsLeftOverride={displayState.handCounts[seat]}
                disconnectSecondsLeft={dcSecondsLeft}
                botReplacedHuman={Boolean(seatSummary?.botReplacedHuman)}
                isThinking={!isMyTurn && displayActiveSeat === seat && p.seatType === 'bot' && isTrickPhase}
                isPartnerSuspect={isSuspect}
                canToggleSuspect={canToggleOppSuspect}
                onToggleSuspect={(targetSeat) => {
                  triggerLightHaptic();
                  setSuspectSeats((prev) => togglePartnerSuspect(prev, displayState, viewerSeat, targetSeat));
                }}
              />
            );
          })}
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
                displayPhase === 'trick-over' && styles.feltOvalTrickOver,
              ]}
            >
              {activeReaction && reactionDef && (
                <View style={styles.reactionToast}>
                  <SheepsheadIcon
                    name={getReactionIconName(reactionDef.id)}
                    size={15}
                    color={THEME.goldLight}
                    decorative
                  />
                  <Text style={styles.reactionToastText}>
                    {gs.players[activeReaction.seat]?.name ?? 'Player'}: {reactionDef.label}
                  </Text>
                </View>
              )}

              {/* Phase: Picking / Burying / Calling / Cracking (shared with Play vs. Bots) */}
              <FeltPhasePrompt
                phase={displayPhase}
                state={displayState}
                deckStyle={settings.deckStyle}
                colorMode={settings.deckColorMode}
                trickCardWidth={trickCardWidth}
                isMyTurn={isMyTurn}
                selectedBuryCards={selectedBuryCards}
                selectedBuryCount={selectedBuryIds.length}
                selectedBuryPoints={selectedBuryPoints}
                selectedBuryWarning={selectedBuryWarning}
                activePendingUnknownOption={activePendingUnknown}
                callOptions={callOptions}
                waitingSeat={displayActiveSeat ?? gs.turnSeat}
              />

              {/* Phase: Playing / Trick Over / Hand Over -> Exact Trick Arena */}
              {(isTrickPhase || displayPhase === 'hand-over') && (
                <View style={styles.trickBox}>
                  <View
                    style={[
                      styles.trickHeader,
                      isMobile && styles.trickHeaderMobile,
                      { height: trickHeaderHeight },
                    ]}
                  >
                    <Text style={styles.feltLabel}>
                      TRICK {currentTrickNum}/{totalTricks}
                    </Text>
                    <View style={[styles.trickPtsPill, isMobile && styles.headerPillCompact]}>
                      <Text style={styles.trickPtsText}>
                        {displayTrickPoints} pts
                      </Text>
                    </View>
                    <Text style={styles.roomCodeChip}>
                      {formatRoomCodeDisplay(room.roomCode)}
                    </Text>
                    {lastTrick && (
                      <Pressable
                        onPress={() => setLastTrickVisible(true)}
                        style={[styles.lastTrickPill, isMobile && styles.headerPillCompact]}
                        accessibilityRole="button"
                        accessibilityLabel="Inspect previous trick"
                      >
                        <SheepsheadIcon name="replay" size={11} color={THEME.goldLight} decorative />
                        <Text style={styles.lastTrickPillText}>Last</Text>
                      </Pressable>
                    )}
                  </View>

                  <View
                    style={[
                      styles.trickCardsArea,
                      useTwoRowTrick && styles.trickCardsAreaTwoRow,
                      { height: trickCardsAreaHeight },
                    ]}
                  >
                    <TrickCardsGrid
                      plays={displayPlays}
                      phase={displayPhase}
                      winnerSeat={currentWinningPlay?.seat ?? null}
                      players={gs.players}
                      state={displayState}
                      viewerSeat={viewerSeat}
                      viewerSuspectSeats={suspectSet}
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
                      canToggleSuspects={canToggleSuspects}
                      onToggleSuspect={(targetSeat) => {
                        triggerLightHaptic();
                        setSuspectSeats((prev) =>
                          togglePartnerSuspect(prev, displayState, viewerSeat, targetSeat),
                        );
                      }}
                      reduceMotion={reduceMotion}
                      getPlayerLabel={(seat) =>
                        seat === viewerSeat
                          ? 'You'
                          : (gs.players[seat]?.name ?? `Seat ${seat + 1}`)
                      }
                      emptyText={
                        displayPhase === 'hand-over'
                          ? 'Hand complete'
                          : isMyTurn
                            ? 'Your lead — tap a highlighted card!'
                            : activeOptimistic
                              ? 'Playing…'
                              : gs.players[displayActiveSeat ?? gs.turnSeat]?.seatType === 'bot'
                                ? `${gs.players[displayActiveSeat ?? gs.turnSeat]?.name ?? 'Bot'} is thinking…`
                                : `Waiting on ${objectName(gs.players[displayActiveSeat ?? gs.turnSeat]?.name ?? 'player')}…`
                      }
                    />
                  </View>

                  <View style={[styles.trickFooterSlot, { height: trickFooterHeight }]}>
                    {displayPhase === 'trick-over' && currentWinningPlay ? (
                      <View style={styles.tapAdvanceBtn}>
                        <Text style={styles.tapAdvanceText}>
                          {currentWinningPlay.seat === viewerSeat
                            ? 'You won'
                            : `${gs.players[currentWinningPlay.seat]?.name} won`}{' '}
                          (+{displayTrickPoints} pts) · Next trick…
                        </Text>
                      </View>
                    ) : (
                      <Text style={[styles.turnStatusText, isMyTurn && styles.turnStatusActive]}>
                        {isMyTurn
                          ? 'YOUR TURN — tap a highlighted card'
                          : displayPhase === 'hand-over'
                            ? 'Scores updated'
                            : activeOptimistic
                              ? 'Playing…'
                              : gs.players[displayActiveSeat ?? gs.turnSeat]?.seatType === 'bot'
                                ? `${gs.players[displayActiveSeat ?? gs.turnSeat]?.name ?? 'Bot'} is playing…`
                                : `Waiting for ${gs.players[displayActiveSeat ?? gs.turnSeat]?.name ?? 'player'}…`}
                      </Text>
                    )}
                  </View>
                </View>
              )}
            </View>

            {/* Live Action Log Ticker (matches Play vs. Bots) */}
            {!isLandscapeShort && (
              <View style={[styles.tickerSlot, isMobile && styles.tickerSlotMobile]} />
            )}
            {!isLandscapeShort && lastLog && !(isMobile && displayPhase === 'trick-over') ? (
              <View style={styles.tickerAnchor} pointerEvents="none">
                <View
                  testID="play-action-ticker"
                  style={[styles.tickerBar, isMobile && styles.tickerBarMobile]}
                >
                  <SuitText
                    text={lastLog.text}
                    colorMode={settings.deckColorMode}
                    style={[
                      styles.tickerText,
                      isMobile && styles.tickerTextMobile,
                      lastLog.emphasis === 'highlight' && styles.tickerHighlight,
                      lastLog.emphasis === 'warn' && styles.tickerWarn,
                    ]}
                  />
                </View>
              </View>
            ) : null}
          </View>
        </View>

        {errorBanner && (
          <View style={styles.errorToast} accessibilityRole="alert" aria-live="assertive">
            <Text style={styles.errorToastText}>{errorBanner}</Text>
          </View>
        )}

        {!errorBanner && !infoNotice && activeTableNotice && (
          <View style={styles.infoToast} role="status" aria-live="polite" accessibilityLiveRegion="polite">
            <Text style={styles.infoToastText}>{activeTableNotice.message}</Text>
          </View>
        )}

        {!errorBanner && infoNotice && (
          <View style={styles.infoToast} role="status" aria-live="polite" accessibilityLiveRegion="polite">
            <Text style={styles.infoToastText}>{infoNotice}</Text>
          </View>
        )}

        {/* Contextual Action Controls — shared with Play vs. Bots */}
        <TableActionDock
          phase={gs.phase}
          isMyTurn={isMyTurn}
          isPickerCracking={gs.turnSeat === gs.pickerSeat}
          canCrack={room.viewerPrivate?.canCrack ?? true}
          isShort={isShort}
          isMobile={isMobile}
          isCompactSize={isVeryShort || isLandscapeShort}
          disabled={actionBusy}
          selectedBuryCount={selectedBuryIds.length}
          selectedBuryPoints={selectedBuryPoints}
          selectedBuryWarning={selectedBuryWarning}
          activePendingUnknownOption={activePendingUnknown}
          activeSelectedUnderCardId={activeSelectedUnderCardId}
          callOptions={callOptions}
          onPick={(pick) => {
            if (pick && settings.confirmSoloBury && prePickGoAloneWarning?.forcesGoAlone) {
              triggerLightHaptic();
              playSound('select', { pitchJitter: 0.05 });
              setPendingPickConfirm(true);
              return;
            }
            setPendingPickConfirm(false);
            sendAction({ type: 'pick', pick });
          }}
          onConfirmBury={handleConfirmBury}
          onClearBury={() => setSelectedBuryIds([])}
          onConfirmUnknownCall={handleConfirmUnknownCall}
          onCancelUnknownCall={() => {
            setPendingUnknownOption(null);
            setSelectedUnderCardId(null);
          }}
          onCallOption={handleCallOption}
          onCrack={(crack) => sendAction({ type: 'crack', crack })}
        />

        {/* Viewer Seat Header Row + Hand Fan (shared with Play vs. Bots) */}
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
          <View style={[styles.humanHeaderRow, (isVeryShort || isMobile) && styles.humanHeaderRowTight]}>
            <PlayerSeatBadge
              player={gs.players[viewerSeat]}
              state={displayState}
              viewerSeat={viewerSeat}
              compact
              slim={isMobile || isVeryShort}
              showPillsInSlim={isMobile}
              width={isMobile ? Math.min(242, Math.max(196, width - 126)) : 176}
              cardsLeftOverride={
                activeOptimistic && activeOptimistic.seat === viewerSeat
                  ? Math.max(0, (displayState.handCounts[viewerSeat] ?? 0) - 1)
                  : displayState.handCounts[viewerSeat]
              }
            />
            {isMyTurn ? (
              <View style={[styles.yourTurnPill, isMobile && styles.yourTurnPillMobile]}>
                <Text style={styles.yourTurnText}>
                  {isMobile
                    ? gs.phase === 'burying'
                      ? 'BURY 2'
                      : gs.phase === 'calling'
                        ? 'CALL'
                        : 'YOUR TURN'
                    : gs.phase === 'playing'
                      ? 'YOUR TURN · Play a card'
                      : gs.phase === 'burying'
                        ? 'YOUR TURN · Bury 2 cards'
                        : gs.phase === 'calling'
                          ? 'YOUR TURN · Call partner'
                          : 'YOUR TURN'}
                </Text>
              </View>
            ) : (
              <Text style={styles.handHint} numberOfLines={1}>
                {displayPhase === 'trick-over'
                  ? 'Auto-advancing…'
                  : isMobile
                    ? 'Trumps ← Fail →'
                    : 'Trumps left → Fail right'}
              </Text>
            )}
          </View>

          <PlayerHandFan
            handSlots={handSlots}
            state={displayState}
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
            canInteract={Boolean(
              isMyTurn &&
                (gs.phase === 'burying' ||
                  gs.phase === 'playing' ||
                  (gs.phase === 'calling' && activePendingUnknown !== null)),
            )}
            onCardPress={handleCardPress}
            selectedCardIds={selectedOnlineCardIds}
            legalPlayIds={underCardLegalSet ?? legalPlaySet}
            illegalPlayReasons={illegalPlayReasons}
            isPlayDisabledActive={
              Boolean(isMyTurn && (gs.phase === 'playing' || activePendingUnknown !== null))
            }
            optimisticallyPlayedCardId={activeOptimistic?.cardId ?? null}
            onHandFanLayout={handleHandFanLayout}
            onCardSlotLayout={handleCardSlotLayout}
            onCardPointerEnter={handleCardPointerEnter}
            onCardPointerLeave={handleCardPointerLeave}
          />
        </View>

        {activeIllegalTooltip && (
          <IllegalPlayTooltip
            reason={activeIllegalTooltip.reason}
            colorMode={settings.deckColorMode}
            containerWidth={width}
            horizontalPad={isMobile || isLandscapeShort ? 6 : 10}
            anchorCenterX={activeIllegalTooltip.anchorCenterX}
            anchorBottomOffset={activeIllegalTooltip.anchorBottomOffset}
            isWide={isWide}
          />
        )}
      </View>

      {/* Hand-Over Result Modal (shared with Play vs. Bots; waits for final trick replay!) */}
      <HandResultModal
        visible={
          gs.phase === 'hand-over' &&
          !isReplaying &&
          Boolean(gs.lastHandResult) &&
          !leaveConfirmVisible &&
          !isExiting
        }
        state={gs}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        viewerSeat={viewerSeat}
        kickerSuffix="ONLINE TABLE"
        seatReadyMap={seatReadyMap}
        reviewSummary={room.completedHandReview ?? null}
        backHandlerRef={handResultBackRef}
        primaryActionTitle={
          mySeatSummary?.readyForNextHand
            ? `Waiting (${room.readyNextHandCount}/${room.humanCount} Ready)`
            : `Ready for Next Hand (${room.readyNextHandCount}/${room.humanCount})`
        }
        primaryActionVariant={mySeatSummary?.readyForNextHand ? 'secondary' : 'primary'}
        primaryActionDisabled={actionBusy}
        onNextHand={() => handleToggleReadyNextHand(false)}
        secondaryFooterAction={
          isHost && room.humanCount > 1
            ? {
                title: 'Deal Next Hand Now (Host)',
                onPress: () => handleToggleReadyNextHand(true),
                disabled: actionBusy,
              }
            : room.completedHandId
              ? {
                  title: 'Full Replay',
                  icon: 'history',
                  onPress: () =>
                    router.push(`/history?hand=${encodeURIComponent(room.completedHandId!)}`),
                }
              : undefined
        }
        onRequestLeave={handleOpenLeaveModal}
      />

      {/* Mobile Overflow Table Options Sheet (shared with Play vs. Bots) */}
      <MobileTableMenuModal
        visible={showMobileMenu}
        handNumber={gs.handNumber}
        contractStatus={contractStatus}
        colorMode={settings.deckColorMode}
        deckStyle={settings.deckStyle}
        soundEnabled={settings.soundEnabled}
        showBotBanter={false}
        supportsBotBanter={false}
        supportsAutoSim={false}
        autoPlay={false}
        supportsCoachLive={false}
        coachMode="challenge"
        canCustomizeProgression={false}
        autoAdvanceTricks
        animationSpeed="normal"
        onClose={() => setShowMobileMenu(false)}
        onToggleSound={toggleSound}
        onToggleBotBanter={() => {}}
        onToggleAutoPlay={() => {}}
        onCycleCoachMode={() => {}}
        onToggleAutoAdvance={() => {}}
        onCycleAnimationSpeed={() => {}}
        onCycleDeckStyle={handleCycleDeck}
        onOpenRules={() => setRulesVisible(true)}
        onOpenSettings={() => router.push('/settings?from=play')}
      />

      {/* Leave Confirmation Modal */}
      <AppModal
        visible={leaveConfirmVisible}
        title="Leave Online Table?"
        transparent
        animationType="fade"
        onRequestClose={() => setLeaveConfirmVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setLeaveConfirmVisible(false)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss and return to table"
          />
          <View testID="leave-online-modal" style={styles.confirmSheet}>
            <Heading level={1} style={styles.resultTitle}>Leave Online Table?</Heading>
            <Text style={styles.confirmBody}>
              A bot substitute will seamlessly take your seat so the other players can finish the game.
            </Text>
            <View style={styles.confirmRow}>
              <ChessButton
                title="Keep Playing"
                variant="primary"
                size="sm"
                onPress={() => setLeaveConfirmVisible(false)}
                disabled={leaving}
                style={{ flex: 1 }}
              />
              <ChessButton
                title="Leave Table"
                variant="danger"
                size="sm"
                onPress={handleLeaveConfirm}
                disabled={leaving}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </View>
      </AppModal>

      <LastTrickModal
        visible={lastTrickVisible}
        trick={lastTrick}
        state={displayState}
        viewerSeat={viewerSeat}
        viewerSuspectSeats={suspectSet}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        canToggleSuspects={canToggleSuspects}
        onToggleSuspect={(targetSeat) =>
          setSuspectSeats((prev) => togglePartnerSuspect(prev, displayState, viewerSeat, targetSeat))
        }
        onClose={() => setLastTrickVisible(false)}
      />

      <SoloPickConfirmModal
        visible={Boolean(
          pendingPickConfirm &&
            prePickGoAloneWarning?.forcesGoAlone &&
            gs.phase === 'picking' &&
            isMyTurn,
        )}
        warning={prePickGoAloneWarning}
        onCancel={() => {
          triggerLightHaptic();
          setPendingPickConfirm(false);
        }}
        onPass={() => {
          setPendingPickConfirm(false);
          sendAction({ type: 'pick', pick: false });
        }}
        onConfirm={(dontShowAgain) => {
          if (dontShowAgain) {
            setConfirmSoloBury(false);
          }
          setPendingPickConfirm(false);
          sendAction({ type: 'pick', pick: true });
        }}
      />

      <QuickRulesModal
        visible={rulesVisible}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        onClose={() => setRulesVisible(false)}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: THEME.bgDeep },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 20,
    backgroundColor: THEME.bgFelt,
  },
  centerText: { color: THEME.textSecondary, fontSize: 14, textAlign: 'center' },
  errorTitle: { color: THEME.textPrimary, fontSize: 20, fontWeight: '900' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: THEME.bgInset,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    gap: 6,
  },
  topBarMobile: { paddingHorizontal: 6, paddingVertical: 5 },
  topLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 },
  topLeftMobile: { gap: 4 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  topRightMobile: { gap: 3 },
  topBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  topBtnMobile: { paddingHorizontal: 7, paddingVertical: 4 },
  topBtnActive: {
    backgroundColor: THEME.accentEmeraldSubtleStrong,
    borderColor: THEME.accentEmerald,
  },
  topBtnText: { color: THEME.textPrimary, fontSize: 13, fontWeight: '700' },
  handPill: {
    backgroundColor: THEME.bgCard,
    borderColor: THEME.borderStrong,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  handPillCompact: { paddingHorizontal: 7, paddingVertical: 4 },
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
  mobileInlineContractText: { fontSize: 12.5 },
  mobileContractStrip: {
    backgroundColor: THEME.bgInset,
    paddingVertical: 4,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  contractText: { color: THEME.goldLight, fontSize: 13, fontWeight: '700' },
  connDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: THEME.accentEmerald },
  connDotWarn: { backgroundColor: THEME.gold },
  timerPill: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  timerPillUrgent: {
    borderColor: THEME.dangerAction,
    backgroundColor: THEME.dangerSubtleStrong,
  },
  timerText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  reconnBanner: {
    backgroundColor: THEME.warningSubtle,
    borderBottomWidth: 1,
    borderBottomColor: THEME.gold,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  reconnText: { color: THEME.goldLight, fontSize: 12, fontWeight: '800', textAlign: 'center' },
  reactBar: {
    backgroundColor: THEME.bgCard,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    paddingVertical: 6,
  },
  reactScroll: { paddingHorizontal: 10, gap: 6 },
  reactChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  reactLabel: { color: THEME.textPrimary, fontSize: 12.5, fontWeight: '700' },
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
  arenaShort: { paddingTop: 5, paddingBottom: 5 },
  arenaMobile: { paddingTop: 3, paddingBottom: 3 },
  opponentsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 10,
    zIndex: 20,
  },
  opponentsRowMobile: { flexWrap: 'nowrap', gap: 4, paddingHorizontal: 5 },
  feltCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  feltCenterShort: { paddingHorizontal: 8, paddingVertical: 3 },
  feltCenterMobile: { paddingHorizontal: 4, paddingVertical: 2 },
  feltCenterInner: { width: '100%', alignItems: 'center', position: 'relative' },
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
  feltOvalShort: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 16 },
  feltOvalMobile: { paddingHorizontal: 6, paddingVertical: 4, borderRadius: 14 },
  feltOvalLandscape: { paddingVertical: 6 },
  feltOvalCompactPrompt: { paddingVertical: 10 },
  feltOvalCompactPromptMobile: { paddingVertical: 8 },
  feltOvalTrickOver: { borderColor: THEME.borderGold },
  blindBox: { alignItems: 'center', gap: 8 },
  blindCards: { flexDirection: 'row', gap: 12 },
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
  buryCardChipText: { color: THEME.goldLight, fontSize: 11, fontWeight: '800' },
  buryTotalPillActive: { borderWidth: 1, borderColor: THEME.accentEmerald },
  buryTotalText: { color: THEME.textSecondary, fontSize: 11, fontWeight: '800' },
  soloBuryWarnPill: {
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  soloBuryWarnText: { color: THEME.goldLight, fontSize: 11.5, fontWeight: '800', textAlign: 'center' },
  feltLabel: { color: THEME.goldLight, fontSize: 12.5, fontWeight: '900', letterSpacing: 1.0 },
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
    gap: 8,
  },
  trickHeaderMobile: { gap: 5 },
  headerPillCompact: { paddingHorizontal: 6, paddingVertical: 2 },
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
  roomCodeChip: {
    color: THEME.textSecondary,
    fontSize: 11.5,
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
  lastTrickPillText: { color: THEME.goldLight, fontSize: 12, fontWeight: '800' },
  reactionToast: {
    position: 'absolute',
    top: 32,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    zIndex: 20,
    backgroundColor: THEME.overlaySurface,
    borderWidth: 1,
    borderColor: THEME.gold,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  reactionToastText: { color: THEME.goldLight, fontSize: 12, fontWeight: '800' },
  trickCardsArea: { width: '100%', justifyContent: 'center', alignItems: 'center', paddingTop: 8 },
  trickCardsAreaTwoRow: { paddingTop: 0 },
  trickTwoRowWrap: { width: '100%', alignItems: 'center', justifyContent: 'center' },
  trickTwoRowLine: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-end', gap: 8, paddingTop: 6 },
  trickCardsRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-start', gap: 10 },
  trickCardsRowMobile: { gap: 4 },
  trickCardsNoWrap: { flexWrap: 'nowrap' },
  trickCardSlot: { alignItems: 'center', gap: 3 },
  trickPlayerTag: { color: THEME.textSecondary, fontSize: 11, fontWeight: '700', maxWidth: 78 },
  trickPlayerTagCompact: { fontSize: 11, maxWidth: 66 },
  trickWinnerTag: { color: THEME.goldLight, fontWeight: '900' },
  trickRoleSlot: { minHeight: 20, justifyContent: 'center', alignItems: 'center' },
  trickRoleSlotCompact: { minHeight: 19 },
  cardUnderBadge: {
    backgroundColor: THEME.goldSubtleStrong,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  cardUnderBadgeText: { color: THEME.goldLight, fontSize: 9, fontWeight: '900', letterSpacing: 0.4 },
  trickFooterSlot: { width: '100%', justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  tapAdvanceBtn: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  tapAdvanceText: { color: THEME.goldLight, fontSize: 13, fontWeight: '800' },
  turnStatusText: { color: THEME.textSecondary, fontSize: 12.5, fontWeight: '800' },
  turnStatusActive: { color: THEME.turnActiveText },
  tickerSlot: { height: 28, width: '100%', maxWidth: 740, justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  tickerSlotMobile: { height: 26 },
  tickerAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  tickerBar: {
    backgroundColor: THEME.overlaySurfaceSoft,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 3.5,
    maxWidth: '96%',
    alignSelf: 'center',
  },
  tickerBarMobile: {
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  tickerText: { color: THEME.textSecondary, fontSize: 12.5, lineHeight: 17, fontWeight: '700', textAlign: 'center' },
  tickerTextMobile: { fontSize: 12, lineHeight: 16 },
  tickerHighlight: { color: THEME.goldLight },
  tickerWarn: { color: THEME.dangerText },
  errorToast: {
    marginHorizontal: 12,
    marginVertical: 4,
    backgroundColor: THEME.dangerSubtleStrong,
    borderWidth: 1,
    borderColor: THEME.dangerAction,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  errorToastText: { color: THEME.dangerText, fontSize: 12, fontWeight: '800', textAlign: 'center' },
  infoToast: {
    alignSelf: 'center',
    marginVertical: 4,
    backgroundColor: THEME.overlaySurface,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  infoToastText: { color: THEME.textSecondary, fontSize: 11.5, fontWeight: '700', textAlign: 'center' },
  actionDock: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  actionDockShort: { paddingVertical: 4 },
  callDock: {
    flexGrow: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  humanZone: { alignItems: 'center', gap: 4, paddingHorizontal: 6 },
  humanZoneShort: { paddingHorizontal: 8, paddingTop: 0 },
  humanZoneMobile: { gap: 2, paddingHorizontal: 4 },
  humanZoneLandscape: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingBottom: 2,
  },
  humanHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 740,
  },
  humanHeaderRowTight: { gap: 6 },
  yourTurnPill: {
    backgroundColor: THEME.turnActiveSubtle,
    borderWidth: 1,
    borderColor: THEME.turnActiveBorder,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  yourTurnPillMobile: { paddingHorizontal: 8, paddingVertical: 4 },
  yourTurnText: { color: THEME.turnActiveText, fontSize: 12.5, fontWeight: '900', letterSpacing: 0.4 },
  handHint: { color: THEME.textSecondary, fontSize: 12.5, fontWeight: '700' },
  handArea: { paddingHorizontal: 6, alignItems: 'center', justifyContent: 'flex-end' },
  handRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center' },
  playedHalo: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: THEME.neutralTintBorder,
    borderRadius: 8,
    backgroundColor: THEME.neutralTintBg,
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
  handUnderPillText: { color: THEME.bgDeep, fontSize: 8.5, fontWeight: '900', letterSpacing: 0.4 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: THEME.backdropSoft,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  resultSheet: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  confirmSheet: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    padding: 18,
    gap: 12,
  },
  confirmBody: { color: THEME.textSecondary, fontSize: 13.5, lineHeight: 20 },
  confirmRow: { flexDirection: 'row', gap: 10 },
  resultKicker: { color: THEME.gold, fontSize: 10.5, fontWeight: '900', letterSpacing: 0.9 },
  resultTitle: { color: THEME.textPrimary, fontSize: 20, fontWeight: '900' },
  scoreSummaryBox: { backgroundColor: THEME.bgInset, borderRadius: 10, padding: 10, gap: 4 },
  scoreSummaryLine: { color: THEME.textPrimary, fontSize: 13.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  scoreReasonText: { color: THEME.textSecondary, fontSize: 12 },
  buriedRevealRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  buriedRevealLabel: { color: THEME.textMuted, fontSize: 12, fontWeight: '800' },
  deltasList: { gap: 6 },
  deltaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: THEME.bgInset,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  deltaName: { color: THEME.textPrimary, fontSize: 13, fontWeight: '700' },
  deltaValue: { color: THEME.textSecondary, fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  pos: { color: THEME.accentEmeraldText },
  neg: { color: THEME.dangerText },
  resultActions: { gap: 8, marginTop: 4 },
  hostDealBtn: { alignSelf: 'center', paddingVertical: 5, paddingHorizontal: 10 },
  hostDealText: { color: THEME.goldLight, fontSize: 12.5, fontWeight: '800' },
  leaveLinkText: { color: THEME.textMuted, fontSize: 12.5, fontWeight: '700' },
});
