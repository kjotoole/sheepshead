import { useIsFocused, usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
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
  getBlitzOptionsForHand,
  getTrickWinningPlay,
} from '../../engine/rules';
import {
  computeTableLayout,
  formatContractStatus,
  shouldYieldTrailingReplayFrame,
} from '../../engine/tableLayout';
import {
  canMarkSeatAsSuspect,
  canUsePartnerSuspects,
  togglePartnerSuspect,
} from '../../engine/tableRoles';
import { BlitzType, CallOption, Card, CardId, DeckStyleId, PlayedCard } from '../../engine/types';
import { useAuth } from '../../state/AuthContext';
import { useGameSettings } from '../../state/GameSettingsContext';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { dismissToRoute, useWarmRoutes } from '../../utils/appNavigation';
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
} from '../../utils/sheepsheadIcons';
import { playSound } from '../../utils/sounds';
import { useReduceMotion } from '../../utils/useReduceMotion';
import { isImeComposingEvent } from '../../utils/webA11y';
import { DECK_STYLES } from '../cards/deckStyles';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { FloatingTableChat } from './FloatingTableChat';
import { HandResultModal } from './HandResultModal';
import { IllegalPlayTooltip } from './IllegalPlayTooltip';
import { LastTrickModal } from './LastTrickModal';
import { MobileTableMenuModal } from './MobileTableMenuModal';
import { PlayerSeatBadge } from './PlayerSeatBadge';
import { SoloPickConfirmModal } from './SoloPickConfirmModal';
import { TableActionTicker } from './TableActionTicker';
import { createTableArenaStyles } from './tableArenaStyles';
import { TableFeltStatusBar } from './TableFeltStatusBar';
import { TableHumanZone } from './TableHumanZone';
import { FeltPhasePrompt, TableActionDock } from './TablePhaseControls';
import { TrickCardsGrid } from './TrickCardsGrid';
import { useIllegalPlayTooltip } from './useIllegalPlayTooltip';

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
  const arenaStyles = useThemedStyles(createTableArenaStyles);
  useWarmRoutes(['play'], ['settings', 'multiplayer', 'room']);
  const roomCode = normalizeRoomCode(rawRoomCode);
  const validCode = isValidRoomCode(roomCode);

  const { settings, toggleSound, setDeckStyle, setConfirmSoloBury } = useGameSettings();
  const { isAuthenticated, recordProfileHandResult } = useAuth();
  const isFocused = useIsFocused();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();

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
  const pendingPickBlitzRef = useRef<BlitzType | undefined>(undefined);
  const [pendingUnknownOption, setPendingUnknownOption] = useState<CallOption | null>(null);
  const [selectedUnderCardId, setSelectedUnderCardId] = useState<CardId | null>(null);
  const [suspectSeats, setSuspectSeats] = useState<number[]>([]);
  const [lastTrickVisible, setLastTrickVisible] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [leaveConfirmVisible, setLeaveConfirmVisible] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [leaving, setLeaving] = useState(false);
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
          dismissToRoute(target);
        };
        const onPop = () => finish();
        exitPopCleanupRef.current?.();
        window.addEventListener('popstate', onPop, { once: true });
        exitPopCleanupRef.current = () => window.removeEventListener('popstate', onPop);
        window.history.back();
        exitNavTimerRef.current = setTimeout(finish, 250);
        return;
      }
      dismissToRoute(target);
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
    setReactOpen(false);
    setLastTrickVisible(false);
    setShowMobileMenu(false);
    setLeaveConfirmVisible(true);
  }, []);

  const handlePreventRemove = useCallback(() => {
    if (isExitingRef.current || leaveConfirmVisible) return;
    if (reactOpen) {
      setReactOpen(false);
      return;
    }
    if (showMobileMenu) {
      setShowMobileMenu(false);
      return;
    }
    if (lastTrickVisible) {
      setLastTrickVisible(false);
      return;
    }
    triggerLightHaptic();
    setLeaveConfirmVisible(true);
  }, [leaveConfirmVisible, reactOpen, showMobileMenu, lastTrickVisible]);

  // Intercept native Android/iOS hardware back & swipe-back gestures.
  const disablePrevention = usePreventRemove(
    Platform.OS !== 'web' && !isExiting,
    handlePreventRemove,
  );
  useEffect(() => {
    disablePreventionRef.current = disablePrevention;
  }, [disablePrevention]);

  const modalStateRef = useRef({
    reactOpen,
    showMobileMenu,
    lastTrickVisible,
    leaveConfirmVisible,
  });
  useEffect(() => {
    modalStateRef.current = {
      reactOpen,
      showMobileMenu,
      lastTrickVisible,
      leaveConfirmVisible,
    };
  }, [reactOpen, showMobileMenu, lastTrickVisible, leaveConfirmVisible]);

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
      if (modals.reactOpen) {
        setReactOpen(false);
      } else if (modals.showMobileMenu) {
        setShowMobileMenu(false);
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
      if (modals.reactOpen) {
        setReactOpen(false);
      } else if (modals.showMobileMenu) {
        setShowMobileMenu(false);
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
    tableInfoBarHeight,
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

  const activeOptimistic =
    !replayFrame &&
    gs &&
    optimisticPlay &&
    optimisticPlay.trickNumber === gs.currentTrick.number &&
    !gs.currentTrick.plays.some((p) => p.seat === optimisticPlay.seat && p.card.id === optimisticPlay.cardId)
      ? optimisticPlay
      : null;

  const isMyTurn = Boolean(
    gs &&
      replayFrame === null &&
      !activeOptimistic &&
      gs.turnSeat === viewerSeat &&
      gs.phase !== 'trick-over' &&
      gs.phase !== 'hand-over',
  );

  const activePendingUnknown =
    gs && gs.phase === 'calling' && isMyTurn && pendingUnknownOption?.type === 'call'
      ? pendingUnknownOption
      : null;

  const illegalPlayReasons = useMemo<Partial<Record<CardId, string>>>(() => {
    if (activePendingUnknown && gs) {
      return Object.fromEntries(
        (gs.hands[viewerSeat] ?? [])
          .filter((c) => c.isTrump)
          .map((c) => [c.id, 'Only fail cards (non-trump) can be placed as Card Under.']),
      );
    }
    return room?.viewerPrivate?.illegalPlayReasons ?? {};
  }, [activePendingUnknown, gs, viewerSeat, room?.viewerPrivate?.illegalPlayReasons]);

  const {
    activeIllegalTooltip,
    handleHumanZoneLayout,
    handleHandFanLayout,
    handleCardSlotLayout,
    handleCardPointerEnter,
    handleCardPointerLeave,
  } = useIllegalPlayTooltip({
    enabled: Boolean(
      gs &&
        isMyTurn &&
        (gs.phase === 'playing' || activePendingUnknown !== null) &&
        !showMobileMenu &&
        !lastTrickVisible &&
        !leaveConfirmVisible,
    ),
    reasons: illegalPlayReasons,
    isShort,
  });

  const derivedFatal = !validCode
    ? 'Invalid room code.'
    : !isAuthenticated
      ? 'Sign in to enter this online table.'
      : fatalError;

  if (loading && !derivedFatal) {
    return (
      <SafeAreaView style={arenaStyles.safe} edges={['top', 'bottom']}>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={THEME.gold} />
          <Text style={styles.centerText}>Connecting to online table…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (derivedFatal || !room || !gs) {
    return (
      <SafeAreaView style={arenaStyles.safe} edges={['top', 'bottom']}>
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
  const underCardLegalSet = activePendingUnknown
    ? new Set(
        (gs.hands[viewerSeat] ?? [])
          .filter((c) => !c.isTrump)
          .map((c) => c.id),
      )
    : null;

  return (
    <SafeAreaView
      style={[
        arenaStyles.safe,
        Platform.OS === 'web'
          ? ({ touchAction: 'none', overscrollBehavior: 'none' } as any)
          : null,
      ]}
      edges={['top', 'bottom']}
    >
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

      {/* Full Tournament Felt Arena — matches Play vs. Bots */}
      <View
        testID="play-arena"
        role="main"
        style={[
          arenaStyles.arena,
          isShort && arenaStyles.arenaShort,
          isMobile && arenaStyles.arenaMobile,
        ]}
      >
        <Heading level={1} visuallyHidden>Online Sheepshead Table</Heading>
        {/* Opponents Row */}
        <View style={[arenaStyles.opponentsRow, isMobile && arenaStyles.opponentsRowMobile]}>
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
            arenaStyles.feltCenter,
            isShort && arenaStyles.feltCenterShort,
            isMobile && arenaStyles.feltCenterMobile,
          ]}
        >
          <View style={arenaStyles.feltCenterInner}>
            <View
              testID="play-felt-oval"
              style={[
                arenaStyles.feltOval,
                isShort && arenaStyles.feltOvalShort,
                isMobile && arenaStyles.feltOvalMobile,
                isLandscapeShort && arenaStyles.feltOvalLandscape,
                isCompactNonTrickPhase &&
                  (isMobile ? arenaStyles.feltOvalCompactPromptMobile : arenaStyles.feltOvalCompactPrompt),
                isTrickPhase
                  ? { height: feltOvalFixedHeight }
                  : {
                      minHeight: isCompactNonTrickPhase
                        ? compactNonTrickFeltMinHeight
                        : nonTrickFeltMinHeight,
                    },
                displayPhase === 'trick-over' && arenaStyles.feltOvalTrickOver,
              ]}
            >
              {/* Prominent In-Felt Status Bar (Called Suit, Hand/Round, Online Status, Menu) */}
              <TableFeltStatusBar
                state={displayState}
                viewerSeat={viewerSeat}
                colorMode={settings.deckColorMode}
                height={tableInfoBarHeight}
                isMobile={isMobile}
                isLandscapeShort={isLandscapeShort}
                maskPicking={displayPhase === 'picking'}
                onlineStatus={{ connStatus, turnSecondsLeft }}
                onOpenMenu={() => {
                  triggerLightHaptic();
                  setShowMobileMenu(true);
                }}
              />

              <View style={arenaStyles.feltBody} pointerEvents="box-none">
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
                blitzOption={
                  displayPhase === 'picking' && isMyTurn
                    ? (getBlitzOptionsForHand(gs.hands[room.viewerSeat] ?? [], gs.rules)[0] ?? null)
                    : null
                }
              />

              {/* Phase: Playing / Trick Over / Hand Over -> Exact Trick Arena */}
              {(isTrickPhase || displayPhase === 'hand-over') && (
                <View style={arenaStyles.trickBox}>
                  <View
                    style={[
                      arenaStyles.trickHeader,
                      isMobile && arenaStyles.trickHeaderMobile,
                      { height: trickHeaderHeight },
                    ]}
                  >
                    <Text style={arenaStyles.feltLabel}>
                      TRICK {currentTrickNum}/{totalTricks}
                    </Text>
                    <View style={[arenaStyles.trickPtsPill, isMobile && arenaStyles.headerPillCompact]}>
                      <Text style={arenaStyles.trickPtsText}>
                        {displayTrickPoints} pts
                      </Text>
                    </View>
                    <Text style={styles.roomCodeChip}>
                      {formatRoomCodeDisplay(room.roomCode)}
                    </Text>
                    {lastTrick && (
                      <Pressable
                        onPress={() => setLastTrickVisible(true)}
                        style={[arenaStyles.lastTrickPill, isMobile && arenaStyles.headerPillCompact]}
                        accessibilityRole="button"
                        accessibilityLabel="Inspect previous trick"
                      >
                        <SheepsheadIcon name="replay" size={11} color={THEME.goldLight} decorative />
                        <Text style={arenaStyles.lastTrickPillText}>Last</Text>
                      </Pressable>
                    )}
                  </View>

                  <View
                    style={[
                      arenaStyles.trickCardsArea,
                      useTwoRowTrick && arenaStyles.trickCardsAreaTwoRow,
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

                  <View style={[arenaStyles.trickFooterSlot, { height: trickFooterHeight }]}>
                    {displayPhase === 'trick-over' && currentWinningPlay ? (
                      <View style={arenaStyles.tapAdvanceBtn}>
                        <Text style={arenaStyles.tapAdvanceText}>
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
            </View>

            {/* Live Action Log Ticker (matches Play vs. Bots) */}
            <TableActionTicker
              text={lastLog?.text ?? null}
              emphasis={lastLog?.emphasis}
              colorMode={settings.deckColorMode}
              isMobile={isMobile}
              isLandscapeShort={isLandscapeShort}
              hideTicker={isMobile && displayPhase === 'trick-over'}
            />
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
          blitzOption={
            gs.phase === 'picking' && isMyTurn
              ? (getBlitzOptionsForHand(gs.hands[room.viewerSeat] ?? [], gs.rules)[0] ?? null)
              : null
          }
          onPick={(pick, blitz?: BlitzType) => {
            if (pick && settings.confirmSoloBury && prePickGoAloneWarning?.forcesGoAlone) {
              triggerLightHaptic();
              playSound('select', { pitchJitter: 0.05 });
              pendingPickBlitzRef.current = blitz;
              setPendingPickConfirm(true);
              return;
            }
            setPendingPickConfirm(false);
            pendingPickBlitzRef.current = undefined;
            sendAction({ type: 'pick', pick, ...(blitz ? { blitz } : {}) });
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
        <TableHumanZone
          width={width}
          isVeryShort={isVeryShort}
          isMyTurn={isMyTurn}
          turnLabel={
            isMobile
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
                    : 'YOUR TURN'
          }
          idleHint={
            displayPhase === 'trick-over'
              ? 'Auto-advancing…'
              : isMobile
                ? 'Trumps ← Fail →'
                : 'Trumps left → Fail right'
          }
          cardsLeftOverride={
            activeOptimistic && activeOptimistic.seat === viewerSeat
              ? Math.max(0, (displayState.handCounts[viewerSeat] ?? 0) - 1)
              : displayState.handCounts[viewerSeat]
          }
          onHumanZoneLayout={handleHumanZoneLayout}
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
          isPlayDisabledActive={Boolean(
            isMyTurn && (gs.phase === 'playing' || activePendingUnknown !== null),
          )}
          optimisticallyPlayedCardId={activeOptimistic?.cardId ?? null}
          onHandFanLayout={handleHandFanLayout}
          onCardSlotLayout={handleCardSlotLayout}
          onCardPointerEnter={handleCardPointerEnter}
          onCardPointerLeave={handleCardPointerLeave}
        />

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

        <FloatingTableChat
          open={reactOpen}
          isMobile={isMobile}
          onToggle={() => {
            triggerLightHaptic();
            setReactOpen((v) => !v);
          }}
          onClose={() => setReactOpen(false)}
          onSelectReaction={handleSendReaction}
        />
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
            : undefined
        }
        onRequestLeave={handleOpenLeaveModal}
      />

      {/* Table Options Overflow Menu (shared with Play vs. Bots) */}
      <MobileTableMenuModal
        visible={showMobileMenu}
        handNumber={gs.handNumber}
        playerCount={gs.rules.playerCount}
        contractStatus={contractStatus}
        colorMode={settings.deckColorMode}
        deckStyle={settings.deckStyle}
        soundEnabled={settings.soundEnabled}
        showBotBanter={false}
        supportsBotBanter={false}
        supportsCoachLive={false}
        coachMode="challenge"
        canCustomizeProgression={false}
        autoAdvanceTricks
        animationSpeed="normal"
        onClose={() => setShowMobileMenu(false)}
        onToggleSound={toggleSound}
        onToggleBotBanter={() => {}}
        onCycleCoachMode={() => {}}
        onToggleAutoAdvance={() => {}}
        onCycleAnimationSpeed={() => {}}
        onCycleDeckStyle={handleCycleDeck}
        onCopyInvite={isHost && room.inviteToken ? handleCopyInvite : undefined}
        inviteCopied={copiedFlash}
        onRequestLeave={handleOpenLeaveModal}
        leaveLabel="Leave Table"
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
          const blitz = pendingPickBlitzRef.current;
          pendingPickBlitzRef.current = undefined;
          setPendingPickConfirm(false);
          sendAction({ type: 'pick', pick: true, ...(blitz ? { blitz } : {}) });
        }}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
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
  reconnBanner: {
    backgroundColor: THEME.warningSubtle,
    borderBottomWidth: 1,
    borderBottomColor: THEME.gold,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  reconnText: { color: THEME.goldLight, fontSize: 12, fontWeight: '800', textAlign: 'center' },
  roomCodeChip: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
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
  turnStatusText: { color: THEME.textSecondary, fontSize: 12.5, fontWeight: '800' },
  turnStatusActive: { color: THEME.turnActiveText },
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: THEME.backdropSoft,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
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
  resultTitle: { color: THEME.textPrimary, fontSize: 20, fontWeight: '900' },
});
