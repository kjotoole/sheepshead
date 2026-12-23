import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  countPoints,
  formatCardShort,
  sortHand,
  SUIT_NAMES,
} from '../../engine/cards';
import {
  formatContractStatusAction,
  formatSubjectVerb,
  objectName,
  pluralize,
} from '../../engine/grammar';
import {
  buildInviteUrl,
  ClientOnlineAction,
  formatRoomCodeDisplay,
  getReactionById,
  isValidRoomCode,
  normalizeRoomCode,
  ONLINE_REACTIONS,
  OnlineReactionEvent,
  OnlineReactionId,
  OnlineActionEvent,
  OnlineRoomView,
  OnlineTableNotice,
} from '../../engine/online';
import { getPlayerHandSlots } from '../../engine/protocol';
import { analyzeBuryGoAloneWarning, getTrickWinningPlay } from '../../engine/rules';
import {
  canMarkSeatAsSuspect,
  canUsePartnerSuspects,
  getSeatRoleIndicator,
  togglePartnerSuspect,
} from '../../engine/tableRoles';
import { CallOption, Card, CardId, PlayedCard } from '../../engine/types';
import { useAuth } from '../../state/AuthContext';
import { useGameSettings } from '../../state/GameSettingsContext';
import { THEME } from '../../theme/colors';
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
import { playSound } from '../../utils/sounds';
import { SvgCard } from '../cards/SvgCard';
import { ChessButton } from '../ui/ChessButton';
import { SuitText } from '../ui/SuitText';
import { LastTrickModal } from './LastTrickModal';
import { PlayerSeatBadge } from './PlayerSeatBadge';
import { QuickRulesModal } from './QuickRulesModal';
import { RoleBadge } from './RoleBadge';

interface OnlineTableViewProps {
  roomCode: string;
}

interface ReplayFrame {
  trickNumber: number;
  plays: PlayedCard[];
  phase: 'picking' | 'burying' | 'calling' | 'cracking' | 'playing' | 'trick-over';
  winnerSeat: number | null;
  trickPoints: number;
  activeSeat: number | null;
  logText?: string;
  logEmphasis?: 'normal' | 'highlight' | 'warn';
  durationMs: number;
  sound?: 'play' | 'trumpSlam' | 'sweep' | 'bury' | 'select';
}

interface OptimisticPlay {
  cardId: CardId;
  card: Card;
  seat: number;
  trickNumber: number;
}

function buildReplayFrames(
  events: OnlineActionEvent[],
  baseTrickNumber: number,
  basePlays: PlayedCard[],
  basePhase: string,
  baseWinnerSeat: number | null,
  viewerSeat: number,
): ReplayFrame[] {
  const frames: ReplayFrame[] = [];
  let curTrickNum = baseTrickNumber;
  let curPlays = [...basePlays];
  let curPhase: ReplayFrame['phase'] =
    basePhase === 'trick-over'
      ? 'trick-over'
      : basePhase === 'picking' ||
          basePhase === 'burying' ||
          basePhase === 'calling' ||
          basePhase === 'cracking'
        ? basePhase
        : 'playing';
  let curWinner: number | null = baseWinnerSeat;
  let curPoints = curPlays.reduce((sum, p) => sum + (p.card?.points ?? 0), 0);

  for (const ev of events) {
    const isSelf = ev.seat === viewerSeat;

    if (ev.type === 'play-card' && ev.card && typeof ev.seat === 'number') {
      const evTrickNum = ev.trickNumber ?? curTrickNum;
      if (evTrickNum !== curTrickNum) {
        curTrickNum = evTrickNum;
        curPlays = [];
        curWinner = null;
        curPhase = 'playing';
      }
      if (!curPlays.some((p) => p.seat === ev.seat && p.card.id === ev.card!.id)) {
        curPlays = [
          ...curPlays,
          {
            seat: ev.seat,
            card: ev.card,
            ...(ev.isCardUnder ? { isCardUnder: true } : {}),
          },
        ];
      }
      curPoints = curPlays.reduce((sum, p) => sum + (p.card?.points ?? 0), 0);
      if (ev.phase === 'trick-over') {
        curPhase = 'trick-over';
        curWinner = ev.winnerSeat ?? null;
      } else {
        curPhase = 'playing';
        curWinner = null;
      }
      if (!isSelf && ev.delayMs > 0) {
        const isBigTrump = ev.card.isTrump && ev.card.trumpOrder >= 11;
        frames.push({
          trickNumber: curTrickNum,
          plays: curPlays,
          phase: curPhase,
          winnerSeat: curWinner,
          trickPoints: ev.trickPoints ?? curPoints,
          activeSeat: ev.seat,
          logText: ev.logText,
          logEmphasis: ev.logEmphasis,
          durationMs: ev.delayMs,
          sound: isBigTrump ? 'trumpSlam' : 'play',
        });
      }
      continue;
    }

    if (ev.type === 'advance-trick') {
      if (curPlays.length > 0 && ev.delayMs > 0) {
        frames.push({
          trickNumber: ev.trickNumber ?? curTrickNum,
          plays: curPlays,
          phase: 'trick-over',
          winnerSeat: curWinner,
          trickPoints: curPoints,
          activeSeat: null,
          logText: ev.logText,
          logEmphasis: ev.logEmphasis,
          durationMs: ev.delayMs,
          sound: 'sweep',
        });
      }
      curTrickNum = (ev.trickNumber ?? curTrickNum) + 1;
      curPlays = [];
      curPhase = 'playing';
      curWinner = null;
      curPoints = 0;
      continue;
    }

    if (!isSelf && ev.delayMs > 0) {
      curPhase =
        ev.phase === 'picking' ||
        ev.phase === 'burying' ||
        ev.phase === 'calling' ||
        ev.phase === 'cracking'
          ? ev.phase
          : curPhase;
      frames.push({
        trickNumber: ev.trickNumber ?? curTrickNum,
        plays: curPlays,
        phase: curPhase,
        winnerSeat: curWinner,
        trickPoints: curPoints,
        activeSeat: ev.seat ?? null,
        logText: ev.logText,
        logEmphasis: ev.logEmphasis,
        durationMs: ev.delayMs,
        sound: ev.type === 'bury' ? 'bury' : 'select',
      });
    }
  }

  return frames;
}

function isAppVisible(): boolean {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return document.visibilityState !== 'hidden';
  }
  return AppState.currentState === 'active';
}

export function OnlineTableView({ roomCode: rawRoomCode }: OnlineTableViewProps) {
  const roomCode = normalizeRoomCode(rawRoomCode);
  const validCode = isValidRoomCode(roomCode);

  const { settings, toggleSound, recordHumanHandResult } = useGameSettings();
  const { isAuthenticated, recordProfileHandResult } = useAuth();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isMobile = width < 600;
  const isWide = width >= 820;
  const isShort = height < 790;
  const isVeryShort = height < 680;
  const isLandscapeShort = height < 520;

  const [room, setRoom] = useState<OnlineRoomView | null>(null);
  const [loading, setLoading] = useState(true);
  const [connStatus, setConnStatus] = useState<'live' | 'reconnecting'>('live');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [optimisticPlay, setOptimisticPlay] = useState<OptimisticPlay | null>(null);
  const [replayFrame, setReplayFrame] = useState<ReplayFrame | null>(null);

  const [selectedBuryIds, setSelectedBuryIds] = useState<CardId[]>([]);
  const [pendingUnknownOption, setPendingUnknownOption] = useState<CallOption | null>(null);
  const [selectedUnderCardId, setSelectedUnderCardId] = useState<CardId | null>(null);
  const [suspectSeats, setSuspectSeats] = useState<number[]>([]);
  const [lastTrickVisible, setLastTrickVisible] = useState(false);
  const [rulesVisible, setRulesVisible] = useState(false);
  const [leaveConfirmVisible, setLeaveConfirmVisible] = useState(false);
  const [reactOpen, setReactOpen] = useState(false);
  const [activeReaction, setActiveReaction] = useState<OnlineReactionEvent | null>(null);
  const [activeTableNotice, setActiveTableNotice] = useState<OnlineTableNotice | null>(null);
  const [reclaiming, setReclaiming] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  const versionRef = useRef<number | undefined>(undefined);
  const phaseRef = useRef<string | null>(null);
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
  }>({ trickNumber: 1, plays: [], phase: 'picking', winnerSeat: null });
  const replayQueueRef = useRef<ReplayFrame[]>([]);
  const replayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSoundKeyRef = useRef<string>('');
  const recordedHandRef = useRef<number>(0);
  const suspectHandRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollInFlightRef = useRef(false);
  const failCountRef = useRef(0);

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
      setReplayFrame(null);
      return;
    }
    setReplayFrame(nextFrame);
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
    replayTimerRef.current = setTimeout(() => {
      replayTimerRef.current = null;
      pumpReplayQueueRef.current();
    }, replayQueueRef.current.length > 4
      ? Math.max(nextFrame.sound === 'sweep' ? 700 : 220, Math.round(nextFrame.durationMs * 0.6))
      : nextFrame.durationMs);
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
      pollAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      setClockNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, []);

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
      setRoom(next);
      setOptimisticPlay(null);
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
        router.replace(`/room?code=${encodeURIComponent(roomCode)}`);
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
      if (isInitialLoad) {
        lastSeenEventSeqRef.current = eventSeq;
      } else {
        const lastSeq = lastSeenEventSeqRef.current ?? 0;
        const freshEvents = events.filter((ev) => ev.seq > lastSeq && ev.handNumber === gs.handNumber);
        if (freshEvents.length > 0) {
          const snap = replaySnapshotRef.current;
          const frames = buildReplayFrames(
            freshEvents,
            snap.trickNumber,
            snap.plays,
            snap.phase,
            snap.winnerSeat,
            next.viewerSeat,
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
        const oppRatings = gs.players
          .filter((p) => p.seat !== next.viewerSeat)
          .map((p) => p.rating ?? 1200);
        const avgOpp =
          oppRatings.length > 0
            ? Math.round(oppRatings.reduce((a, b) => a + b, 0) / oppRatings.length)
            : 1200;
        recordHumanHandResult(delta, avgOpp);
        recordProfileHandResult(delta, {
          isPicker: gs.pickerSeat === next.viewerSeat,
          isSolo: gs.pickerSeat === next.viewerSeat && gs.goingAlone,
          isLeaster: gs.lastHandResult.isLeaster,
          trickPoints: gs.trickPoints[next.viewerSeat] ?? 0,
        });
      }
    },
    [roomCode, showReaction, showTableNotice, stopReplay, pumpReplayQueue, recordHumanHandResult, recordProfileHandResult],
  );

  const pollOnceRef = useRef<() => void>(() => {});
  const scheduleNextPollRef = useRef<
    (nextTickAt: number | null, serverNow: number, phase: string | null) => void
  >(() => {});

  const scheduleNextPoll = useCallback(
    (_nextTickAt: number | null, _serverNow: number, _phase: string | null) => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      if (!mountedRef.current) return;

      const delayMs =
        failCountRef.current > 0
          ? Math.min(4000, 900 + failCountRef.current * 500)
          : 150;

      pollTimerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        if (isAppVisible()) {
          pollOnceRef.current();
        } else {
          scheduleNextPollRef.current(null, Date.now(), _phase);
        }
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
    };
  }, [validCode, isAuthenticated, roomCode]);

  const flashError = useCallback((msg: string) => {
    setErrorBanner(msg);
    setTimeout(() => {
      if (mountedRef.current) setErrorBanner((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  const sendAction = useCallback(
    async (action: ClientOnlineAction, allowRetry = true) => {
      if (!room || actionBusy) return;
      setActionBusy(true);
      setErrorBanner(null);
      pollAbortRef.current?.abort();
      const clientActionId = `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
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
          setActionBusy(false);
          if (res.status === 409) {
            flashInfo('Table synced');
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
          setActionBusy(false);
          if (retry.ok) {
            setSelectedBuryIds([]);
            setPendingUnknownOption(null);
            setSelectedUnderCardId(null);
            applyRoomUpdate(retry.data, { fromLocalAction: true });
            scheduleNextPoll(retry.data.nextTickAt, retry.data.serverNow, retry.data.game?.phase ?? null);
            return;
          }
          if (retry.status === 409) {
            if (retry.room) applyRoomUpdate(retry.room);
            flashInfo('Table synced');
          } else {
            flashError(retry.error);
          }
          return;
        }
      }
      setActionBusy(false);
      if (!res.ok) {
        setOptimisticPlay(null);
        if (res.room) applyRoomUpdate(res.room);
        if (res.status === 409) {
          flashInfo('Table synced');
        } else {
          flashError(res.error);
        }
        return;
      }
      setSelectedBuryIds([]);
      setPendingUnknownOption(null);
      setSelectedUnderCardId(null);
      applyRoomUpdate(res.data, { fromLocalAction: true });
      scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, res.data.game?.phase ?? null);
    },
    [room, actionBusy, applyRoomUpdate, flashError, flashInfo, scheduleNextPoll],
  );

  const handleReclaimSeat = useCallback(async () => {
    if (!room || reclaiming) return;
    triggerMediumHaptic();
    setReclaiming(true);
    setErrorBanner(null);
    const res = await reclaimOnlineSeat(room.roomCode);
    setReclaiming(false);
    if (res.ok) {
      applyRoomUpdate(res.data);
      flashInfo('You took back your seat');
      scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, res.data.game?.phase ?? null);
    } else {
      flashError(res.error);
    }
  }, [room, reclaiming, applyRoomUpdate, flashInfo, flashError, scheduleNextPoll]);

  const handleToggleBuryCard = (cardId: CardId) => {
    triggerLightHaptic();
    playSound('select', { pitchJitter: 0.06 });
    setSelectedBuryIds((prev) => {
      if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
      if (prev.length >= 2) return [prev[1], cardId];
      return [...prev, cardId];
    });
  };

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
      setPendingUnknownOption(opt);
      setSelectedUnderCardId(null);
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

  const handleCardPress = (cardId: CardId) => {
    if (!room?.game) return;
    const gs = room.game;
    const isMyTurn = gs.turnSeat === room.viewerSeat;

    if (gs.phase === 'burying' && isMyTurn) {
      handleToggleBuryCard(cardId);
      return;
    }

    if (gs.phase === 'calling' && isMyTurn && pendingUnknownOption) {
      triggerLightHaptic();
      playSound('select', { pitchJitter: 0.06 });
      setSelectedUnderCardId((prev) => (prev === cardId ? null : cardId));
      return;
    }

    if (gs.phase === 'playing' && isMyTurn && !replayFrame) {
      const legalSet = new Set(room.viewerPrivate?.legalPlayIds ?? []);
      if (!legalSet.has(cardId)) {
        const reason = room.viewerPrivate?.illegalPlayReasons?.[cardId];
        flashError(reason || 'You cannot play that card right now.');
        return;
      }
      const playedCard = (gs.hands[room.viewerSeat] ?? []).find((c) => c.id === cardId);
      if (playedCard) {
        setOptimisticPlay({
          cardId,
          card: playedCard,
          seat: room.viewerSeat,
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
  };

  const handleToggleReadyNextHand = async (forceDeal = false) => {
    if (!room || actionBusy) return;
    triggerLightHaptic();
    setActionBusy(true);
    const res = await toggleOnlineReady(room.roomCode, forceDeal ? { forceDeal: true } : undefined);
    setActionBusy(false);
    if (res.ok) {
      applyRoomUpdate(res.data);
      scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, res.data.game?.phase ?? null);
    } else {
      flashError(res.error);
    }
  };

  const handleSendReaction = async (reactionId: OnlineReactionId) => {
    if (!room) return;
    triggerLightHaptic();
    setReactOpen(false);
    const res = await sendOnlineReaction(room.roomCode, reactionId);
    if (res.ok) applyRoomUpdate(res.data);
  };

  const handleCopyInvite = async () => {
    if (!room?.inviteToken) return;
    const url = buildInviteUrl(getAppShareOrigin(), room.roomCode, room.inviteToken);
    const ok = await copyTextToClipboard(url);
    if (ok) {
      triggerSuccessHaptic();
      setCopiedFlash(true);
      setTimeout(() => setCopiedFlash(false), 2000);
    }
  };

  const handleLeaveConfirm = async () => {
    setLeaveConfirmVisible(false);
    await leaveOnlineRoom(roomCode);
    router.replace('/multiplayer');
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

  const handSlotCount = Math.max(1, handSlots.length);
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
    if (isWide) {
      const gap = 8;
      const maxContainer = Math.min(width - 40, 1120);
      const byWidth = Math.floor((maxContainer - (handSlotCount - 1) * gap) / handSlotCount);
      const heightCap =
        handSlotCount > 8
          ? height >= 900
            ? 106
            : height >= 790
              ? 96
              : height >= 700
                ? 88
                : 78
          : height >= 900
            ? 122
            : height >= 790
              ? 110
              : height >= 700
                ? 100
                : 88;
      return Math.max(76, Math.min(heightCap, byWidth));
    }
    if (isMobile) {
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
        : Math.min(width - 16, isWide ? 1120 : width - 16);
    const gapTotal = (handSlotCount - 1) * 4;
    if (totalW + gapTotal <= maxW) return 4;
    if (totalW <= maxW) return Math.max(0, Math.floor((maxW - totalW) / (handSlotCount - 1)));
    const neededOverlap = Math.ceil((totalW - maxW) / (handSlotCount - 1));
    return -Math.min(neededOverlap, Math.floor(handCardWidth * 0.56));
  }, [useTwoRowHand, handSlotCount, handCardWidth, isLandscapeShort, isMobile, isWide, width]);

  const useLeftAlignedHandIndices = handOverlap < -6;

  const isMyTurnLayout = Boolean(
    gs && gs.turnSeat === viewerSeat && gs.phase !== 'trick-over' && gs.phase !== 'hand-over',
  );
  const showActionBar = Boolean(
    isMyTurnLayout &&
      gs &&
      (gs.phase === 'picking' || gs.phase === 'burying' || gs.phase === 'calling' || gs.phase === 'cracking'),
  );

  const mobileAvailableForFelt = useMemo(() => {
    if (!isMobile || isLandscapeShort) return 0;
    const topBarH = 44;
    const opponentsH = 74;
    const tickerH = 26;
    const viewerH = 48;
    const actionH = showActionBar ? 54 : 0;
    const handAreaH = useTwoRowHand ? handCardHeight * 2 + 24 : handCardHeight + 16;
    const used = topBarH + opponentsH + tickerH + viewerH + actionH + handAreaH + insets.top + insets.bottom + 12;
    return Math.max(200, height - used);
  }, [isMobile, isLandscapeShort, showActionBar, useTwoRowHand, handCardHeight, insets.top, insets.bottom, height]);

  const playerCount = gs?.rules.playerCount ?? 5;
  const useTwoRowTrick =
    isMobile && !isLandscapeShort && playerCount === 5 && mobileAvailableForFelt >= 300;

  const trickCardWidth = useMemo(() => {
    if (isLandscapeShort) return 44;
    if (isWide) {
      const gap = 12;
      const maxContainer = Math.min(width - 64, 960);
      const slots = Math.max(3, playerCount);
      const byWidth = Math.floor((maxContainer - (slots - 1) * gap) / slots);
      const heightCap = height >= 900 ? 114 : height >= 790 ? 104 : height >= 700 ? 94 : 82;
      return Math.max(76, Math.min(heightCap, byWidth));
    }
    if (isMobile) {
      if (useTwoRowTrick) {
        const gap = 8;
        const maxPerCol = Math.floor((width - 20 - gap * 2) / 3);
        const feltOverhead = 24 + 28 + 26 + 40 * 2;
        const maxCardH = Math.floor((mobileAvailableForFelt - feltOverhead) / 2);
        const maxByHeight = Math.floor(maxCardH / 1.4);
        const targetCap = Math.min(104, handCardWidth + 4);
        return Math.max(60, Math.min(maxByHeight, maxPerCol, targetCap));
      }
      const gap = 5;
      const slots = Math.max(3, playerCount);
      const maxPerSlot = Math.floor((width - 22 - gap * (slots - 1)) / slots);
      const ceiling = playerCount === 3 ? 110 : 76;
      return Math.max(52, Math.min(ceiling, maxPerSlot));
    }
    return 74;
  }, [isLandscapeShort, isWide, isMobile, useTwoRowTrick, width, height, mobileAvailableForFelt, handCardWidth, playerCount]);

  const trickCardHeight = Math.round(trickCardWidth * 1.4);
  const trickHeaderHeight = isLandscapeShort ? 22 : isMobile ? 24 : 26;
  const trickFooterHeight = isLandscapeShort ? 24 : isMobile ? 26 : 30;
  const trickRowHeight = trickCardHeight + 42;
  const trickCardsAreaHeight = useTwoRowTrick ? trickRowHeight * 2 + 6 : trickRowHeight;
  const feltOvalFixedHeight = useMemo(() => {
    const padV = isLandscapeShort ? 12 : isMobile ? 10 : 24;
    return Math.max(
      isLandscapeShort ? 168 : isMobile ? 210 : 236,
      padV + trickHeaderHeight + trickCardsAreaHeight + trickFooterHeight + 8,
    );
  }, [isLandscapeShort, isMobile, trickHeaderHeight, trickCardsAreaHeight, trickFooterHeight]);

  const selectedBuryCards = useMemo(() => {
    if (!gs) return [];
    return sortHand(gs.hands[viewerSeat] ?? []).filter((c) => selectedBuryIds.includes(c.id));
  }, [gs, viewerSeat, selectedBuryIds]);
  const selectedBuryPoints = countPoints(selectedBuryCards);
  const selectedBuryWarning = useMemo(() => {
    if (!gs || gs.phase !== 'burying' || selectedBuryIds.length !== 2) return null;
    return analyzeBuryGoAloneWarning(gs.hands[viewerSeat] ?? [], selectedBuryIds, gs.rules);
  }, [gs, viewerSeat, selectedBuryIds]);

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
          <Text style={styles.centerText}>{derivedFatal || 'Unable to load room state.'}</Text>
          <ChessButton
            title="Back to Play Humans"
            variant="primary"
            size="md"
            onPress={() => router.replace('/multiplayer')}
          />
        </View>
      </SafeAreaView>
    );
  }

  const isReplaying = replayFrame !== null;
  const displayPhase = replayFrame ? replayFrame.phase : gs.phase;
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
  const legalPlaySet = new Set(room.viewerPrivate?.legalPlayIds ?? []);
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

  // Match Play vs. Bots contract status line verbatim
  const contractStatus = (() => {
    const parts: string[] = [];
    if (gs.isLeaster) {
      parts.push('Leaster (Lowest Wins)');
    } else if (gs.pickerSeat === null) {
      parts.push(gs.rules.playerCount === 5 ? '5P · Pick/Pass' : '3P · Pick/Pass');
    } else {
      const pickerName =
        gs.pickerSeat === viewerSeat ? 'You' : gs.players[gs.pickerSeat]?.name ?? 'Picker';
      if (gs.phase === 'burying') {
        parts.push(formatContractStatusAction(pickerName, 'burying'));
      } else if (gs.phase === 'calling') {
        parts.push(formatContractStatusAction(pickerName, 'calling'));
      } else if (gs.goingAlone) {
        parts.push(`${pickerName} Alone`);
      } else if (gs.calledCard) {
        parts.push(`Call ${formatCardShort(gs.calledCard.cardId)}${gs.calledCard.isUnknown ? ' (Under)' : ''}`);
      } else if (gs.calledPartnerCardId) {
        parts.push(`Call ${formatCardShort(gs.calledPartnerCardId)}`);
      } else if (gs.rules.partnerRule === 'jack-of-diamonds' && gs.rules.playerCount === 5) {
        parts.push('Partner: J♦');
      } else {
        parts.push(`${pickerName} picked`);
      }
    }
    if (gs.doublerMultiplier > 1) parts.push(`${gs.doublerMultiplier}x Doubler`);
    if (gs.crackedBySeat !== null) parts.push(gs.recracked ? '4x Recrack' : '2x Crack');
    return parts.join(' · ');
  })();

  const compactContractStatus = gs.isLeaster
    ? 'Leaster'
    : gs.goingAlone
      ? 'Alone'
      : gs.calledCard
        ? `Call ${formatCardShort(gs.calledCard.cardId)}`
        : gs.calledPartnerCardId
          ? `Call ${formatCardShort(gs.calledPartnerCardId)}`
          : gs.phase === 'burying'
            ? 'Bury'
            : gs.phase === 'calling'
              ? 'Call'
              : gs.rules.partnerRule === 'jack-of-diamonds' && gs.rules.playerCount === 5
                ? 'J♦'
                : `${gs.rules.playerCount}P`;

  const lastLog = replayFrame?.logText
    ? { text: replayFrame.logText, emphasis: replayFrame.logEmphasis }
    : gs.actionLog[gs.actionLog.length - 1];
  const lastTrick = gs.completedTricks.length > 0 ? gs.completedTricks[gs.completedTricks.length - 1] : null;
  const canToggleSuspects = canUsePartnerSuspects(gs, viewerSeat);
  const suspectSet = new Set(suspectSeats);
  const isHost = viewerSeat === room.hostSeat;
  const mySeatSummary = room.seats[viewerSeat];
  const reactionDef = activeReaction ? getReactionById(activeReaction.reactionId) : undefined;
  const isTrickPhase = displayPhase === 'playing' || displayPhase === 'trick-over';
  const activePendingUnknown =
    gs.phase === 'calling' && isMyTurn && pendingUnknownOption?.type === 'call'
      ? pendingUnknownOption
      : null;

  const renderTrickCard = (play: (typeof gs.currentTrick.plays)[number]) => {
    const isWinner =
      displayPhase === 'trick-over' &&
      currentWinningPlay?.seat === play.seat &&
      currentWinningPlay?.card.id === play.card.id;
    const role = getSeatRoleIndicator(gs, viewerSeat, play.seat, suspectSet);
    const label =
      play.seat === viewerSeat
        ? 'You'
        : gs.players[play.seat]?.name ?? `Seat ${play.seat + 1}`;
    const showFullRole = trickCardWidth >= 72 || !isMobile;
    return (
      <View key={`${play.seat}-${play.card.id}`} style={[styles.trickCardSlot, { width: trickCardWidth + 8 }]}>
        <SvgCard
          card={play.card}
          deckStyle={settings.deckStyle}
          colorMode={settings.deckColorMode}
          width={trickCardWidth}
          selected={isWinner}
          selectedLift={-6}
          showTrumpBadge={settings.showTrumpBadges}
          showPointBadge={settings.showPointBadges}
        />
        <Text
          style={[
            styles.trickPlayerTag,
            isMobile && styles.trickPlayerTagCompact,
            isWinner && styles.trickWinnerTag,
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
        <View style={[styles.trickRoleSlot, isMobile && styles.trickRoleSlotCompact]}>
          {play.isCardUnder ? (
            <View style={styles.cardUnderBadge}>
              <Text style={styles.cardUnderBadgeText}>UNDER</Text>
            </View>
          ) : role ? (
            <RoleBadge
              role={role}
              label={
                role === 'picker'
                  ? gs.goingAlone
                    ? 'ALONE'
                    : showFullRole
                      ? 'PICKER'
                      : 'PICK'
                  : role === 'partner'
                    ? showFullRole
                      ? 'PARTNER'
                      : 'PART'
                    : undefined
              }
              compact={!showFullRole}
            />
          ) : null}
        </View>
      </View>
    );
  };

  const handRows = useTwoRowHand
    ? [
        handSlots.slice(0, Math.ceil(handSlots.length / 2)),
        handSlots.slice(Math.ceil(handSlots.length / 2)),
      ]
    : [handSlots];

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Top Bar — mirrors Play vs. Bots */}
      <View style={[styles.topBar, isMobile && styles.topBarMobile]}>
        <View style={[styles.topLeft, isMobile && styles.topLeftMobile]}>
          <Pressable
            onPress={() => setLeaveConfirmVisible(true)}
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
            <Pressable onPress={handleCopyInvite} style={styles.topBtn}>
              <Text style={styles.topBtnText}>{copiedFlash ? 'Copied!' : '🔗 Invite'}</Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => setReactOpen((v) => !v)}
            style={[styles.topBtn, reactOpen && styles.topBtnActive, isMobile && styles.topBtnMobile]}
            accessibilityRole="button"
            accessibilityLabel="Table reactions"
          >
            <Text style={styles.topBtnText}>{isMobile ? '💬' : '💬 React'}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              triggerLightHaptic();
              toggleSound();
            }}
            style={[styles.topBtn, settings.soundEnabled && styles.topBtnActive, isMobile && styles.topBtnMobile]}
            accessibilityRole="switch"
            accessibilityState={{ checked: settings.soundEnabled }}
          >
            <Text style={styles.topBtnText}>{settings.soundEnabled ? '🔊' : '🔇'}</Text>
          </Pressable>
          <Pressable
            onPress={() => setRulesVisible(true)}
            style={[styles.topBtn, isMobile && styles.topBtnMobile]}
            accessibilityRole="button"
            accessibilityLabel="Quick rules reference"
          >
            <Text style={styles.topBtnText}>{isMobile ? '📖' : '📖 Rules'}</Text>
          </Pressable>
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
        >
          <Text style={styles.reconnText}>Reconnecting to table… Tap to retry now</Text>
        </Pressable>
      )}

      {mySeatSummary?.canReclaim && (
        <View style={styles.reconnBanner}>
          <Text style={styles.reconnText}>
            A bot took over while you were disconnected. No extra disconnect time remains.
          </Text>
          <ChessButton
            title={reclaiming ? 'Reclaiming…' : 'Take Over Seat'}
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
              {dcSeat.displayName} disconnected · Turn paused · Bot takes over in {secs}s
            </Text>
          </View>
        );
      })()}

      {reactOpen && (
        <View style={styles.reactBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.reactScroll}>
            {ONLINE_REACTIONS.map((rx) => (
              <Pressable
                key={rx.id}
                onPress={() => handleSendReaction(rx.id)}
                style={styles.reactChip}
              >
                <Text style={styles.reactEmoji}>{rx.emoji}</Text>
                <Text style={styles.reactLabel}>{rx.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Full Tournament Felt Arena — matches Play vs. Bots */}
      <View
        style={[
          styles.arena,
          isShort && styles.arenaShort,
          isMobile && styles.arenaMobile,
        ]}
      >
        {/* Opponents Row */}
        <View style={[styles.opponentsRow, isMobile && styles.opponentsRowMobile]}>
          {opponentSeats.map((seat) => {
            const p = gs.players[seat];
            if (!p) return null;
            const isSuspect = suspectSet.has(seat);
            const oppWidth = isMobile
              ? Math.max(76, Math.floor((width - 22 - (opponentSeats.length - 1) * 4) / opponentSeats.length))
              : isWide
                ? Math.min(184, Math.floor((width - 48) / opponentSeats.length))
                : 142;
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
                state={gs}
                viewerSeat={viewerSeat}
                ultraCompact={isMobile}
                slim={isLandscapeShort}
                compact={!isMobile && !isWide}
                width={oppWidth}
                cardsLeftOverride={gs.handCounts[seat]}
                disconnectSecondsLeft={dcSecondsLeft}
                botReplacedHuman={Boolean(seatSummary?.botReplacedHuman)}
                isThinking={!isMyTurn && displayActiveSeat === seat && p.seatType === 'bot' && isTrickPhase}
                isPartnerSuspect={isSuspect}
                canToggleSuspect={canMarkSeatAsSuspect(gs, viewerSeat, seat)}
                onToggleSuspect={(targetSeat) => {
                  triggerLightHaptic();
                  setSuspectSeats((prev) => togglePartnerSuspect(prev, gs, viewerSeat, targetSeat));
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
              style={[
                styles.feltOval,
                isShort && styles.feltOvalShort,
                isMobile && styles.feltOvalMobile,
                isLandscapeShort && styles.feltOvalLandscape,
                displayPhase === 'trick-over' && styles.feltOvalTrickOver,
                { height: feltOvalFixedHeight },
              ]}
            >
              {activeReaction && reactionDef && (
                <View style={styles.reactionToast}>
                  <Text style={styles.reactionToastText}>
                    {reactionDef.emoji} {gs.players[activeReaction.seat]?.name ?? 'Player'}: {reactionDef.label}
                  </Text>
                </View>
              )}

              {/* Phase: Picking -> Show Real Face-Down Blind Cards */}
              {displayPhase === 'picking' && (
                <View style={styles.blindBox}>
                  <Text style={styles.feltLabel}>THE BLIND ({gs.blindCount} CARDS)</Text>
                  <View style={styles.blindCards}>
                    <SvgCard faceDown deckStyle={settings.deckStyle} width={trickCardWidth} />
                    <SvgCard faceDown deckStyle={settings.deckStyle} width={trickCardWidth} />
                  </View>
                  <Text style={styles.feltSub} numberOfLines={2}>
                    {isMyTurn
                      ? 'Your turn: Pick up the blind or Pass?'
                      : `Waiting on ${objectName(gs.players[displayActiveSeat ?? gs.turnSeat]?.name ?? 'player')}...`}
                  </Text>
                </View>
              )}

              {/* Phase: Burying / Calling / Cracking -> Exact Play vs. Bots guidance */}
              {(displayPhase === 'burying' || displayPhase === 'calling' || displayPhase === 'cracking') && (
                <View style={styles.blindBox}>
                  <Text style={styles.feltLabel}>
                    {displayPhase === 'burying'
                      ? 'BURY 2 CARDS'
                      : displayPhase === 'calling'
                        ? 'PARTNER CALL'
                        : 'CRACKING STAKES'}
                  </Text>
                  {displayPhase === 'burying' && isMyTurn && (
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
                  {gs.phase === 'burying' &&
                    isMyTurn &&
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
                    {isMyTurn
                      ? gs.phase === 'burying'
                        ? `Tap 2 cards in your hand to bury (${selectedBuryIds.length}/2 selected). Buried points count for you!`
                        : gs.phase === 'calling'
                          ? activePendingUnknown
                            ? `Tap 1 card in your hand as your face-down Card Under for ${formatCardShort(activePendingUnknown.cardId)} (loses when ${SUIT_NAMES[activePendingUnknown.suit]} is led).`
                            : callOptions.some((o) => o.type === 'call-jack-hearts')
                              ? 'Call up the Jack of Hearts (J♥) as your secret partner, or Go It Alone!'
                              : callOptions.some((o) => o.type === 'call' && o.rank === '10')
                                ? 'You hold all 3 fail Aces — call a fail 10 as your secret partner, or Go It Alone!'
                                : callOptions.some((o) => o.type === 'call' && o.isUnknown)
                                  ? 'Void in an unheld fail Ace — call an Unknown Ace (Card Under), or Go It Alone!'
                                  : callOptions.some((o) => o.type === 'call')
                                    ? 'Choose a fail Ace to call as your secret partner, or Go It Alone!'
                                    : 'No partner card is callable — Go It Alone for 4x stakes!'
                          : gs.turnSeat === gs.pickerSeat
                            ? 'A defender cracked! Recrack for 4x stakes or accept 2x?'
                            : 'Want to Crack (double stakes) against the Picker?'
                      : `${formatSubjectVerb(gs.players[gs.turnSeat]?.name, 'are', 'is')} deciding...`}
                  </Text>
                </View>
              )}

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
                        <Text style={styles.lastTrickPillText}>↺ Last</Text>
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
                    {displayPlays.length === 0 ? (
                      <Text style={styles.feltSub}>
                        {displayPhase === 'hand-over'
                          ? 'Hand complete'
                          : isMyTurn
                            ? 'Your lead — tap a highlighted card!'
                            : activeOptimistic
                              ? 'Playing…'
                              : gs.players[displayActiveSeat ?? gs.turnSeat]?.seatType === 'bot'
                                ? `${gs.players[displayActiveSeat ?? gs.turnSeat]?.name ?? 'Bot'} is thinking…`
                                : `Waiting on ${objectName(gs.players[displayActiveSeat ?? gs.turnSeat]?.name ?? 'player')}…`}
                      </Text>
                    ) : useTwoRowTrick ? (
                      <View style={styles.trickTwoRowWrap}>
                        <View style={styles.trickTwoRowLine}>
                          {displayPlays.slice(0, 3).map(renderTrickCard)}
                        </View>
                        {displayPlays.length > 3 && (
                          <View style={styles.trickTwoRowLine}>
                            {displayPlays.slice(3).map(renderTrickCard)}
                          </View>
                        )}
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.trickCardsRow,
                          isMobile && styles.trickCardsRowMobile,
                          styles.trickCardsNoWrap,
                        ]}
                      >
                        {displayPlays.map(renderTrickCard)}
                      </View>
                    )}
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
                              ? 'Sending move…'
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
            <View style={styles.tickerSlot}>
              {lastLog ? (
                <View style={styles.tickerBar}>
                  <SuitText
                    text={lastLog.text}
                    colorMode={settings.deckColorMode}
                    style={[
                      styles.tickerText,
                      lastLog.emphasis === 'highlight' && styles.tickerHighlight,
                      lastLog.emphasis === 'warn' && styles.tickerWarn,
                    ]}
                    numberOfLines={1}
                  />
                </View>
              ) : null}
            </View>
          </View>
        </View>

        {errorBanner && (
          <View style={styles.errorToast}>
            <Text style={styles.errorToastText}>{errorBanner}</Text>
          </View>
        )}

        {!errorBanner && !infoNotice && activeTableNotice && (
          <View style={styles.infoToast}>
            <Text style={styles.infoToastText}>{activeTableNotice.message}</Text>
          </View>
        )}

        {!errorBanner && infoNotice && (
          <View style={styles.infoToast}>
            <Text style={styles.infoToastText}>{infoNotice}</Text>
          </View>
        )}

        {/* Contextual Action Controls — exact Play vs. Bots dock & ChessButton variants */}
        {isMyTurn && gs.phase === 'picking' && (
          <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
            <ChessButton
              title="Pick Up Blind"
              size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
              disabled={actionBusy}
              onPress={() => sendAction({ type: 'pick', pick: true })}
              variant="primary"
            />
            <ChessButton
              title="Pass"
              size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
              disabled={actionBusy}
              onPress={() => sendAction({ type: 'pick', pick: false })}
              variant="secondary"
            />
          </View>
        )}

        {isMyTurn && gs.phase === 'burying' && (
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
              disabled={selectedBuryIds.length !== 2 || actionBusy}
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

        {isMyTurn && gs.phase === 'calling' && (
          activePendingUnknown ? (
            <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
              <ChessButton
                title={
                  selectedUnderCardId
                    ? `Confirm ${formatCardShort(activePendingUnknown.cardId)} (Under: ${formatCardShort(selectedUnderCardId)})`
                    : 'Select Card Under'
                }
                size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                onPress={handleConfirmUnknownCall}
                disabled={!selectedUnderCardId || actionBusy}
                variant="gold"
              />
              <ChessButton
                title="Back"
                size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
                onPress={() => {
                  setPendingUnknownOption(null);
                  setSelectedUnderCardId(null);
                }}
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
                  disabled={actionBusy}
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

        {isMyTurn && gs.phase === 'cracking' && (
          <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
            <ChessButton
              title={gs.turnSeat === gs.pickerSeat ? 'Recrack (4x)!' : 'Crack (2x)!'}
              size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
              disabled={actionBusy}
              onPress={() => sendAction({ type: 'crack', crack: true })}
              variant="danger"
            />
            <ChessButton
              title={gs.turnSeat === gs.pickerSeat ? 'Accept 2x' : 'No Crack'}
              size={isVeryShort || isLandscapeShort ? 'sm' : 'md'}
              disabled={actionBusy}
              onPress={() => sendAction({ type: 'crack', crack: false })}
              variant="secondary"
            />
          </View>
        )}

        {/* Viewer Seat Header Row + Hand Fan (matches Play vs. Bots) */}
        <View style={[styles.humanZone, isMobile && styles.humanZoneMobile]}>
          <View style={[styles.humanHeaderRow, isMobile && styles.humanHeaderRowTight]}>
            <PlayerSeatBadge
              player={gs.players[viewerSeat]}
              state={gs}
              viewerSeat={viewerSeat}
              compact
              slim={isMobile || isVeryShort}
              showPillsInSlim={isMobile}
              width={isMobile ? Math.min(242, Math.max(196, width - 126)) : 176}
              cardsLeftOverride={gs.handCounts[viewerSeat]}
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
                {gs.phase === 'trick-over'
                  ? 'Auto-advancing…'
                  : 'Trumps left → Fail right'}
              </Text>
            )}
          </View>

          <View style={[styles.handArea, { paddingBottom: Math.max(4, insets.bottom ? 2 : 6) }]}>
            {handRows.map((rowSlots, rowIdx) => (
              <View
                key={`row-${rowIdx}`}
                style={[
                  styles.handRow,
                  useTwoRowHand && rowIdx > 0 && { marginTop: 6 },
                  { minHeight: handCardHeight + 6 },
                ]}
              >
                {rowSlots.map((slot, idx) => {
                  const isOptimisticallyPlayed = activeOptimistic?.cardId === slot.card.id;
                  if (slot.played || isOptimisticallyPlayed) {
                    return (
                      <View
                        key={slot.card.id}
                        style={[
                          styles.playedHalo,
                          {
                            width: handCardWidth,
                            height: handCardHeight,
                            marginLeft: idx === 0 ? 0 : handOverlap,
                          },
                        ]}
                      />
                    );
                  }
                  const isSelected =
                    selectedBuryIds.includes(slot.card.id) ||
                    (activePendingUnknown !== null && selectedUnderCardId === slot.card.id);
                  const isPlayDisabled =
                    gs.phase === 'playing' && isMyTurn && !legalPlaySet.has(slot.card.id);
                  const isUnderCard =
                    gs.calledCard?.isUnknown &&
                    gs.calledCard.underCardId === slot.card.id &&
                    viewerSeat === gs.pickerSeat;
                  return (
                    <View
                      key={slot.card.id}
                      style={{ marginLeft: idx === 0 ? 0 : handOverlap, position: 'relative' }}
                    >
                      <SvgCard
                        card={slot.card}
                        deckStyle={settings.deckStyle}
                        colorMode={settings.deckColorMode}
                        width={handCardWidth}
                        selected={isSelected}
                        highlighted={isMyTurn && gs.phase === 'playing' && legalPlaySet.has(slot.card.id)}
                        disabled={isPlayDisabled}
                        showTrumpBadge={settings.showTrumpBadges}
                        showPointBadge={settings.showPointBadges}
                        leftAlignedIndices={!useTwoRowHand && useLeftAlignedHandIndices}
                        onPress={() => handleCardPress(slot.card.id)}
                      />
                      {isUnderCard && (
                        <View style={styles.handUnderPill} pointerEvents="none">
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
      </View>

      {/* Hand-Over Result Modal (Online Ready-Sync; waits for final trick replay!) */}
      <Modal
        visible={gs.phase === 'hand-over' && !isReplaying && Boolean(gs.lastHandResult)}
        transparent
        animationType="fade"
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.resultSheet}>
            <Text style={styles.resultKicker}>
              HAND #{gs.handNumber} COMPLETE · ONLINE TABLE
            </Text>
            <Text style={styles.resultTitle}>
              {gs.lastHandResult?.isDoublerRedeal
                ? `All Passed — ${gs.lastHandResult.multiplier}x Doubler!`
                : gs.lastHandResult?.isLeaster
                  ? 'Leaster Complete'
                  : gs.lastHandResult?.pickerWon
                    ? 'Picker Side Wins!'
                    : 'Defenders Win!'}
            </Text>

            {gs.lastHandResult && (
              <View style={styles.scoreSummaryBox}>
                <Text style={styles.scoreSummaryLine}>
                  Picker {gs.lastHandResult.pickerPoints} pts · Defenders{' '}
                  {gs.lastHandResult.defenderPoints} pts · {gs.lastHandResult.multiplier}x
                </Text>
                {gs.lastHandResult.reasons[0] && (
                  <Text style={styles.scoreReasonText}>{gs.lastHandResult.reasons[0]}</Text>
                )}
              </View>
            )}

            {gs.buried.length > 0 && (
              <View style={styles.buriedRevealRow}>
                <Text style={styles.buriedRevealLabel}>Buried:</Text>
                {gs.buried.map((c) => (
                  <SvgCard
                    key={c.id}
                    card={c}
                    deckStyle={settings.deckStyle}
                    colorMode={settings.deckColorMode}
                    width={46}
                    showTrumpBadge={settings.showTrumpBadges}
                    showPointBadge={settings.showPointBadges}
                  />
                ))}
              </View>
            )}

            <View style={styles.deltasList}>
              {gs.players.map((p) => {
                const delta = gs.lastHandResult?.seatDeltas[p.seat] ?? 0;
                const total = gs.scores[p.seat] ?? 0;
                const isReady = room.seats[p.seat]?.readyForNextHand;
                return (
                  <View key={p.seat} style={styles.deltaRow}>
                    <Text style={styles.deltaName}>
                      {p.seat === viewerSeat ? `${p.name} (You)` : p.name}
                      {gs.pickerSeat === p.seat
                        ? ' · Picker'
                        : gs.partnerSeat === p.seat
                          ? ' · Partner'
                          : ''}
                    </Text>
                    <Text
                      style={[
                        styles.deltaValue,
                        delta > 0 ? styles.pos : delta < 0 ? styles.neg : null,
                      ]}
                    >
                      {delta > 0 ? `+${delta}` : delta} (Total {total > 0 ? `+${total}` : total})
                      {room.seats[p.seat]?.seatType === 'remote-human' && isReady ? ' · Ready ✓' : ''}
                    </Text>
                  </View>
                );
              })}
            </View>

            <View style={styles.resultActions}>
              <ChessButton
                title={
                  mySeatSummary?.readyForNextHand
                    ? `Waiting (${room.readyNextHandCount}/${room.humanCount} Ready)`
                    : `Ready for Next Hand (${room.readyNextHandCount}/${room.humanCount})`
                }
                variant={mySeatSummary?.readyForNextHand ? 'secondary' : 'primary'}
                size="md"
                disabled={actionBusy}
                onPress={() => handleToggleReadyNextHand(false)}
              />
              {isHost && room.humanCount > 1 && (
                <Pressable
                  onPress={() => handleToggleReadyNextHand(true)}
                  style={styles.hostDealBtn}
                >
                  <Text style={styles.hostDealText}>Deal Next Hand Now (Host)</Text>
                </Pressable>
              )}
              <Pressable
                onPress={() => setLeaveConfirmVisible(true)}
                style={styles.hostDealBtn}
              >
                <Text style={styles.leaveLinkText}>Leave Table</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Leave Confirmation Modal */}
      <Modal visible={leaveConfirmVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.confirmSheet}>
            <Text style={styles.resultTitle}>Leave Online Table?</Text>
            <Text style={styles.confirmBody}>
              A bot substitute will seamlessly take your seat so the other players can finish the game.
            </Text>
            <View style={styles.confirmRow}>
              <ChessButton
                title="Keep Playing"
                variant="secondary"
                size="sm"
                onPress={() => setLeaveConfirmVisible(false)}
                style={{ flex: 1 }}
              />
              <ChessButton
                title="Leave Table"
                variant="primary"
                size="sm"
                onPress={handleLeaveConfirm}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <LastTrickModal
        visible={lastTrickVisible}
        trick={lastTrick}
        state={gs}
        viewerSeat={viewerSeat}
        viewerSuspectSeats={suspectSet}
        deckStyle={settings.deckStyle}
        colorMode={settings.deckColorMode}
        showTrumpBadges={settings.showTrumpBadges}
        showPointBadges={settings.showPointBadges}
        canToggleSuspects={canToggleSuspects}
        onToggleSuspect={(targetSeat) =>
          setSuspectSeats((prev) => togglePartnerSuspect(prev, gs, viewerSeat, targetSeat))
        }
        onClose={() => setLastTrickVisible(false)}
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

const styles = StyleSheet.create({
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
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  topBtnMobile: { paddingHorizontal: 7, paddingVertical: 4 },
  topBtnActive: {
    backgroundColor: 'rgba(129, 182, 76, 0.22)',
    borderColor: THEME.chessGreen,
  },
  topBtnText: { color: THEME.textPrimary, fontSize: 12, fontWeight: '700' },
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
  mobileInlineContractText: { fontSize: 11 },
  mobileContractStrip: {
    backgroundColor: THEME.bgInset,
    paddingVertical: 4,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  contractText: { color: THEME.goldLight, fontSize: 12, fontWeight: '700' },
  connDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#4ADE80' },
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
    borderColor: '#EF4444',
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
  },
  timerText: {
    color: THEME.textPrimary,
    fontSize: 11,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  reconnBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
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
  reactEmoji: { fontSize: 14 },
  reactLabel: { color: THEME.textPrimary, fontSize: 11.5, fontWeight: '700' },
  arena: {
    flex: 1,
    backgroundColor: THEME.bgFelt,
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 6,
  },
  arenaShort: { paddingTop: 5, paddingBottom: 4 },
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
  buryTotalPillActive: { borderWidth: 1, borderColor: THEME.chessGreen },
  buryTotalText: { color: THEME.textSecondary, fontSize: 11, fontWeight: '800' },
  soloBuryWarnPill: {
    backgroundColor: 'rgba(247, 198, 49, 0.16)',
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  soloBuryWarnText: { color: THEME.goldLight, fontSize: 11.5, fontWeight: '800', textAlign: 'center' },
  feltLabel: { color: THEME.goldLight, fontSize: 11, fontWeight: '900', letterSpacing: 1.0 },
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
    color: THEME.chessGreenLight,
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  roomCodeChip: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  lastTrickPill: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  lastTrickPillText: { color: THEME.goldLight, fontSize: 10.5, fontWeight: '800' },
  reactionToast: {
    position: 'absolute',
    top: 32,
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: 'rgba(24, 24, 21, 0.94)',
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
    backgroundColor: 'rgba(247, 198, 49, 0.22)',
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
  tapAdvanceText: { color: THEME.goldLight, fontSize: 11.5, fontWeight: '800' },
  turnStatusText: { color: THEME.textSecondary, fontSize: 11.5, fontWeight: '800' },
  turnStatusActive: { color: THEME.goldLight },
  tickerSlot: { height: 26, width: '100%', maxWidth: 740, justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  tickerBar: {
    backgroundColor: 'rgba(24, 24, 21, 0.6)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 3,
    maxWidth: '96%',
  },
  tickerText: { color: THEME.textSecondary, fontSize: 11.5, fontWeight: '700' },
  tickerHighlight: { color: THEME.goldLight },
  tickerWarn: { color: '#FCA5A5' },
  errorToast: {
    marginHorizontal: 12,
    marginVertical: 4,
    backgroundColor: 'rgba(220, 38, 38, 0.22)',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  errorToastText: { color: '#FCA5A5', fontSize: 12, fontWeight: '800', textAlign: 'center' },
  infoToast: {
    alignSelf: 'center',
    marginVertical: 4,
    backgroundColor: 'rgba(24, 24, 21, 0.85)',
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
  humanZoneMobile: { gap: 2, paddingHorizontal: 4 },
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
    backgroundColor: THEME.gold,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  yourTurnPillMobile: { paddingHorizontal: 8, paddingVertical: 4 },
  yourTurnText: { color: '#1F1E1C', fontSize: 11, fontWeight: '900', letterSpacing: 0.4 },
  handHint: { color: THEME.textMuted, fontSize: 11.5, fontWeight: '700' },
  handArea: { paddingHorizontal: 6, alignItems: 'center', justifyContent: 'flex-end' },
  handRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center' },
  playedHalo: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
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
  handUnderPillText: { color: THEME.bgDeep, fontSize: 8.5, fontWeight: '900', letterSpacing: 0.4 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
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
  pos: { color: THEME.chessGreenLight },
  neg: { color: '#F87171' },
  resultActions: { gap: 8, marginTop: 4 },
  hostDealBtn: { alignSelf: 'center', paddingVertical: 5, paddingHorizontal: 10 },
  hostDealText: { color: THEME.goldLight, fontSize: 12.5, fontWeight: '800' },
  leaveLinkText: { color: THEME.textMuted, fontSize: 12.5, fontWeight: '700' },
});
