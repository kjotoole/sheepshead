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
  formatSuitWithSymbol,
  sortHand,
} from '../../engine/cards';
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
  OnlineRoomView,
} from '../../engine/online';
import { getPlayerHandSlots } from '../../engine/protocol';
import { getTrickWinningPlay } from '../../engine/rules';
import {
  canMarkSeatAsSuspect,
  canUsePartnerSuspects,
  getSeatRoleIndicator,
  togglePartnerSuspect,
} from '../../engine/tableRoles';
import { CallOption, CardId } from '../../engine/types';
import { useAuth } from '../../state/AuthContext';
import { useGameSettings } from '../../state/GameSettingsContext';
import { THEME } from '../../theme/colors';
import { triggerLightHaptic, triggerMediumHaptic, triggerSuccessHaptic } from '../../utils/haptics';
import {
  fetchOnlineRoomState,
  getAppShareOrigin,
  leaveOnlineRoom,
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

interface OnlineTableViewProps {
  roomCode: string;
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
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const [selectedBuryIds, setSelectedBuryIds] = useState<CardId[]>([]);
  const [pendingUnknownOption, setPendingUnknownOption] = useState<CallOption | null>(null);
  const [suspectSeats, setSuspectSeats] = useState<number[]>([]);
  const [lastTrickVisible, setLastTrickVisible] = useState(false);
  const [rulesVisible, setRulesVisible] = useState(false);
  const [leaveConfirmVisible, setLeaveConfirmVisible] = useState(false);
  const [reactOpen, setReactOpen] = useState(false);
  const [activeReaction, setActiveReaction] = useState<OnlineReactionEvent | null>(null);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  const versionRef = useRef<number | undefined>(undefined);
  const phaseRef = useRef<string | null>(null);
  const lastSeenReactionIdRef = useRef<string | null>(null);
  const lastSoundKeyRef = useRef<string>('');
  const recordedHandRef = useRef<number>(0);
  const suspectHandRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollInFlightRef = useRef(false);
  const failCountRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  // 1-second local ticker for smooth turn countdown display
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

  const applyRoomUpdate = useCallback(
    (next: OnlineRoomView) => {
      // Strictly monotonic version guard: never let a stale in-flight poll overwrite newer state
      if (versionRef.current !== undefined && next.version < versionRef.current) {
        return;
      }
      versionRef.current = next.version;
      phaseRef.current = next.game?.phase ?? null;
      failCountRef.current = 0;
      setServerOffsetMs(next.serverNow - Date.now());
      setRoom(next);
      setLoading(false);
      setConnStatus('live');
      setFatalError(null);
      if (next.lastReaction) {
        showReaction(next.lastReaction);
      }

      if (next.status === 'waiting') {
        router.replace(`/room?code=${encodeURIComponent(roomCode)}`);
        return;
      }

      const gs = next.game;
      if (!gs) return;

      if (gs.handNumber !== suspectHandRef.current) {
        suspectHandRef.current = gs.handNumber;
        setSuspectSeats([]);
        setSelectedBuryIds([]);
        setPendingUnknownOption(null);
        playSound('shuffle', { volumeScale: 0.7 });
      }

      const soundKey = `${gs.handNumber}-${gs.phase}-${gs.completedTricks.length}-${gs.currentTrick.plays.length}`;
      if (soundKey !== lastSoundKeyRef.current) {
        const prevKey = lastSoundKeyRef.current;
        lastSoundKeyRef.current = soundKey;
        if (prevKey) {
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
    [roomCode, showReaction, recordHumanHandResult, recordProfileHandResult],
  );

  const pollOnceRef = useRef<() => void>(() => {});
  const scheduleNextPollRef = useRef<
    (nextTickAt: number | null, serverNow: number, phase: string | null) => void
  >(() => {});

  const scheduleNextPoll = useCallback(
    (nextTickAt: number | null, serverNow: number, phase: string | null) => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      if (!mountedRef.current) return;

      let delayMs = 1350;
      if (failCountRef.current > 0) {
        delayMs = Math.min(4000, 900 + failCountRef.current * 500);
      } else if (typeof nextTickAt === 'number') {
        const untilTick = nextTickAt - serverNow;
        delayMs = untilTick <= 0 ? 550 : Math.max(250, Math.min(1500, untilTick + 60));
      } else if (phase === 'hand-over') {
        delayMs = 2000;
      }

      pollTimerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        if (isAppVisible()) {
          pollOnceRef.current();
        } else {
          scheduleNextPollRef.current(null, Date.now(), phase);
        }
      }, delayMs);
    },
    [],
  );

  const pollOnce = useCallback(async () => {
    if (!validCode || !isAuthenticated || pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    const res = await fetchOnlineRoomState(roomCode, versionRef.current);
    pollInFlightRef.current = false;
    if (!mountedRef.current) return;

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
  }, [validCode, isAuthenticated, roomCode, applyRoomUpdate, showReaction, scheduleNextPoll]);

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
      const res = await submitOnlineAction(room.roomCode, action, versionRef.current ?? room.version);
      if (!res.ok && allowRetry && (res.status === 0 || res.status === 409)) {
        // Refresh room version cleanly once and retry network glitch automatically
        if (res.room) {
          applyRoomUpdate(res.room);
          setActionBusy(false);
          flashError(res.error);
          return;
        }
        const refreshed = await fetchOnlineRoomState(room.roomCode);
        if (refreshed.ok && !('unchanged' in refreshed.data)) {
          applyRoomUpdate(refreshed.data as OnlineRoomView);
          const retry = await submitOnlineAction(
            room.roomCode,
            action,
            (refreshed.data as OnlineRoomView).version,
          );
          setActionBusy(false);
          if (retry.ok) {
            setSelectedBuryIds([]);
            setPendingUnknownOption(null);
            applyRoomUpdate(retry.data);
            scheduleNextPoll(retry.data.nextTickAt, retry.data.serverNow, retry.data.game?.phase ?? null);
            return;
          }
          flashError(retry.error);
          return;
        }
      }
      setActionBusy(false);
      if (!res.ok) {
        if (res.room) applyRoomUpdate(res.room);
        flashError(res.error);
        return;
      }
      setSelectedBuryIds([]);
      setPendingUnknownOption(null);
      applyRoomUpdate(res.data);
      scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, res.data.game?.phase ?? null);
    },
    [room, actionBusy, applyRoomUpdate, flashError, scheduleNextPoll],
  );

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

  const handleCardPress = (cardId: CardId) => {
    if (!room?.game) return;
    const gs = room.game;
    const isMyTurn = gs.turnSeat === room.viewerSeat;

    if (gs.phase === 'burying' && isMyTurn) {
      handleToggleBuryCard(cardId);
      return;
    }

    if (gs.phase === 'calling' && isMyTurn && pendingUnknownOption) {
      if (pendingUnknownOption.type === 'call') {
        triggerMediumHaptic();
        sendAction({
          type: 'call',
          option: { ...pendingUnknownOption, underCardId: cardId },
        });
      }
      return;
    }

    if (gs.phase === 'playing' && isMyTurn) {
      const legalSet = new Set(room.viewerPrivate?.legalPlayIds ?? []);
      if (!legalSet.has(cardId)) {
        const reason = room.viewerPrivate?.illegalPlayReasons?.[cardId];
        flashError(reason || 'You cannot play that card right now.');
        return;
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

  // Mirror play.tsx's exact dynamic mobile-first card sizing & 2-row trick/hand grids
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

  const isMyTurnForLayout = Boolean(
    gs && gs.turnSeat === viewerSeat && gs.phase !== 'trick-over' && gs.phase !== 'hand-over',
  );
  const showActionBar = Boolean(
    isMyTurnForLayout &&
      gs &&
      (gs.phase === 'picking' || gs.phase === 'burying' || gs.phase === 'calling' || gs.phase === 'cracking'),
  );

  const mobileAvailableForFelt = useMemo(() => {
    if (!isMobile || isLandscapeShort) return 0;
    const topBarH = 44;
    const opponentsH = 78;
    const viewerH = 52;
    const actionH = showActionBar ? 54 : 0;
    const handAreaH = useTwoRowHand ? handCardHeight * 2 + 24 : handCardHeight + 16;
    const used = topBarH + opponentsH + viewerH + actionH + handAreaH + insets.top + insets.bottom + 14;
    return Math.max(200, height - used);
  }, [isMobile, isLandscapeShort, showActionBar, useTwoRowHand, handCardHeight, insets.top, insets.bottom, height]);

  const playerCount = gs?.rules.playerCount ?? 5;
  const useTwoRowTrick =
    isMobile && !isLandscapeShort && playerCount === 5 && mobileAvailableForFelt >= 300;

  const trickCardWidth = useMemo(() => {
    if (isLandscapeShort) return 44;
    if (isWide && isShort) return 70;
    if (isWide) return 86;
    if (isMobile) {
      if (useTwoRowTrick) {
        const gap = 8;
        const maxPerCol = Math.floor((width - 28 - gap * 2) / 3);
        const feltOverhead = 24 + 28 + 26 + 38 * 2;
        const maxCardH = Math.floor((mobileAvailableForFelt - feltOverhead) / 2);
        const maxByHeight = Math.floor(maxCardH / 1.4);
        const targetCap = Math.min(104, handCardWidth + 4);
        return Math.max(60, Math.min(maxByHeight, maxPerCol, targetCap));
      }
      const gap = 6;
      const slots = Math.max(3, playerCount);
      const maxPerSlot = Math.floor((width - 28 - gap * (slots - 1)) / slots);
      const ceiling = playerCount === 3 ? 110 : 78;
      return Math.max(54, Math.min(ceiling, maxPerSlot));
    }
    return 76;
  }, [isLandscapeShort, isWide, isShort, isMobile, useTwoRowTrick, width, mobileAvailableForFelt, handCardWidth, playerCount]);

  const trickCardHeight = Math.round(trickCardWidth * 1.4);
  const trickRowHeight = trickCardHeight + 34;
  const feltOvalFixedHeight = useMemo(() => {
    if (isLandscapeShort) return 180;
    if (useTwoRowTrick) {
      return Math.max(290, 28 + 24 + trickRowHeight * 2 + 8 + 28);
    }
    return Math.max(210, 28 + 24 + trickRowHeight + 28);
  }, [isLandscapeShort, useTwoRowTrick, trickRowHeight]);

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

  const isMyTurn =
    gs.turnSeat === viewerSeat && gs.phase !== 'trick-over' && gs.phase !== 'hand-over';
  const legalPlaySet = new Set(room.viewerPrivate?.legalPlayIds ?? []);
  const callableOptions = room.viewerPrivate?.callableOptions ?? [];
  const totalTricks = gs.rules.playerCount === 5 ? 6 : 10;
  const currentTrickNum = gs.phase === 'hand-over' ? totalTricks : Math.min(totalTricks, gs.completedTricks.length + 1);
  const currentWinningPlay = getTrickWinningPlay(gs.currentTrick);
  const serverNowEst = clockNow + serverOffsetMs;
  const turnSecondsLeft =
    room.turnDeadlineAt && gs.phase !== 'trick-over' && gs.phase !== 'hand-over'
      ? Math.max(0, Math.ceil((room.turnDeadlineAt - serverNowEst) / 1000))
      : null;

  const contractBadgeText = gs.isLeaster
    ? 'Leaster'
    : gs.goingAlone
      ? 'Going Alone'
      : gs.calledCard
        ? `Call ${formatCardShort(gs.calledCard.cardId)}${gs.calledCard.isUnknown ? '?' : ''}`
        : gs.calledPartnerCardId
          ? `Call ${formatCardShort(gs.calledPartnerCardId)}`
          : gs.rules.partnerRule === 'jack-of-diamonds' && gs.rules.playerCount === 5
            ? 'Partner: J♦'
            : gs.pickerSeat !== null
              ? 'Blind Picked'
              : `${gs.rules.playerCount}P Table`;

  const lastTrick = gs.completedTricks.length > 0 ? gs.completedTricks[gs.completedTricks.length - 1] : null;
  const canToggleSuspects = canUsePartnerSuspects(gs, viewerSeat);
  const suspectSet = new Set(suspectSeats);
  const isHost = viewerSeat === room.hostSeat;
  const mySeatSummary = room.seats[viewerSeat];
  const reactionDef = activeReaction ? getReactionById(activeReaction.reactionId) : undefined;
  const buryPoints = sortHand(gs.hands[viewerSeat] ?? []).filter((c) =>
    selectedBuryIds.includes(c.id),
  );

  const renderTrickCard = (play: (typeof gs.currentTrick.plays)[number]) => {
    const isWinner =
      gs.phase === 'trick-over' &&
      currentWinningPlay?.seat === play.seat &&
      currentWinningPlay?.card.id === play.card.id;
    const role = getSeatRoleIndicator(gs, viewerSeat, play.seat, suspectSet);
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
        <Text style={styles.trickPlayerLabel} numberOfLines={1}>
          {play.seat === viewerSeat ? 'You' : gs.players[play.seat]?.name}
          {play.isCardUnder ? ' · UNDER' : ''}
        </Text>
        {role && role !== 'suspect' && (
          <Text style={[styles.trickRoleTag, role === 'picker' ? styles.roleGold : styles.roleGreen]}>
            {role === 'picker' ? (gs.goingAlone ? 'ALONE' : 'PICKER') : 'PARTNER'}
          </Text>
        )}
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
      {/* Compact Online Top Bar */}
      <View style={styles.topBar}>
        <Pressable
          onPress={() => setLeaveConfirmVisible(true)}
          style={styles.topBtn}
          accessibilityRole="button"
          accessibilityLabel="Leave table"
        >
          <Text style={styles.topBtnText}>←</Text>
        </Pressable>

        <View style={styles.topCenter}>
          <Text style={styles.handPill}>#{gs.handNumber}</Text>
          <SuitText text={contractBadgeText} colorMode={settings.deckColorMode} style={styles.contractPillText} />
          {gs.crackedBySeat !== null && (
            <View style={styles.crackBadge}>
              <Text style={styles.crackBadgeText}>{gs.recracked ? '4x' : '2x'}</Text>
            </View>
          )}
          <View style={[styles.connDot, connStatus === 'reconnecting' && styles.connDotWarn]} />
          {turnSecondsLeft !== null && (
            <View style={[styles.timerPill, turnSecondsLeft <= 10 && styles.timerPillUrgent]}>
              <Text style={styles.timerText}>{turnSecondsLeft}s</Text>
            </View>
          )}
        </View>

        <View style={styles.topRight}>
          {isHost && room.inviteToken && !isMobile && (
            <Pressable onPress={handleCopyInvite} style={styles.topBtn}>
              <Text style={styles.topBtnText}>{copiedFlash ? 'Copied!' : 'Invite'}</Text>
            </Pressable>
          )}
          <Pressable onPress={() => setReactOpen((v) => !v)} style={styles.topBtn}>
            <Text style={styles.topBtnText}>💬</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              triggerLightHaptic();
              toggleSound();
            }}
            style={styles.topBtn}
          >
            <Text style={styles.topBtnText}>{settings.soundEnabled ? '🔊' : '🔇'}</Text>
          </Pressable>
          <Pressable onPress={() => setRulesVisible(true)} style={styles.topBtn}>
            <Text style={styles.topBtnText}>?</Text>
          </Pressable>
        </View>
      </View>

      {/* Reconnecting Banner */}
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

      {/* Reaction Picker Strip */}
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

      {/* Opponents Row */}
      <View style={styles.opponentsRow}>
        {opponentSeats.map((seat) => {
          const p = gs.players[seat];
          if (!p) return null;
          const isSuspect = suspectSet.has(seat);
          const oppWidth = isMobile
            ? Math.max(76, Math.floor((width - 22 - (opponentSeats.length - 1) * 5) / opponentSeats.length))
            : Math.min(184, Math.floor((width - 48) / opponentSeats.length));
          return (
            <PlayerSeatBadge
              key={seat}
              player={p}
              state={gs}
              viewerSeat={viewerSeat}
              ultraCompact={isMobile}
              compact={!isMobile && width < 900}
              width={oppWidth}
              cardsLeftOverride={gs.handCounts[seat]}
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

      {/* Felt Center Arena (Zero-Shift Fixed Height) */}
      <View style={styles.feltOuter}>
        <View style={[styles.feltOval, { height: feltOvalFixedHeight }]}>
          <View style={styles.trickHeader}>
            <Text style={styles.trickMeta}>
              TRICK {currentTrickNum}/{totalTricks} · {gs.currentTrick.points} pts
            </Text>
            <View style={styles.trickHeaderRight}>
              <Text style={styles.roomCodeChip}>
                {formatRoomCodeDisplay(room.roomCode)}
              </Text>
              {lastTrick && (
                <Pressable onPress={() => setLastTrickVisible(true)} style={styles.lastTrickBtn}>
                  <Text style={styles.lastTrickText}>↺ Last</Text>
                </Pressable>
              )}
            </View>
          </View>

          {activeReaction && reactionDef && (
            <View style={styles.reactionToast}>
              <Text style={styles.reactionToastText}>
                {reactionDef.emoji} {gs.players[activeReaction.seat]?.name ?? 'Player'}: {reactionDef.label}
              </Text>
            </View>
          )}

          <View style={styles.trickCardsWrap}>
            {gs.currentTrick.plays.length === 0 ? (
              <View style={styles.emptyTrickBox}>
                <Text style={styles.emptyTrickText}>
                  {gs.phase === 'picking'
                    ? isMyTurn
                      ? 'Your turn — Pick up the blind or Pass?'
                      : `Waiting for ${gs.players[gs.turnSeat]?.name ?? 'player'} to pick…`
                    : gs.phase === 'burying'
                      ? isMyTurn
                        ? 'Select 2 cards from your hand to bury'
                        : `${gs.players[gs.pickerSeat ?? 0]?.name ?? 'Picker'} is burying 2 cards…`
                      : gs.phase === 'calling'
                        ? isMyTurn
                          ? pendingUnknownOption
                            ? 'Tap 1 card in your hand as your face-down Card Under'
                            : 'Choose your partner card (or Go Alone)'
                          : `${gs.players[gs.pickerSeat ?? 0]?.name ?? 'Picker'} is calling a partner…`
                        : gs.phase === 'cracking'
                          ? isMyTurn
                            ? gs.crackedBySeat !== null
                              ? 'Recrack for 4x stakes?'
                              : 'Crack for 2x stakes?'
                            : `Waiting for ${gs.players[gs.turnSeat]?.name ?? 'player'} (crack)…`
                          : gs.phase === 'playing'
                            ? isMyTurn
                              ? 'Your lead — tap a card to play!'
                              : `Waiting for ${gs.players[gs.turnSeat]?.name ?? 'player'} to lead…`
                            : gs.phase === 'hand-over'
                              ? 'Hand complete'
                              : 'Ready'}
                </Text>
                {gs.phase === 'picking' && (
                  <Text style={styles.blindHint}>
                    {gs.blindCount} blind cards face-down
                  </Text>
                )}
              </View>
            ) : useTwoRowTrick ? (
              <View style={styles.trickTwoRowWrap}>
                <View style={styles.trickCardsRow}>
                  {gs.currentTrick.plays.slice(0, 3).map(renderTrickCard)}
                </View>
                {gs.currentTrick.plays.length > 3 && (
                  <View style={styles.trickCardsRow}>
                    {gs.currentTrick.plays.slice(3).map(renderTrickCard)}
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.trickCardsRow}>
                {gs.currentTrick.plays.map(renderTrickCard)}
              </View>
            )}
          </View>

          <View style={styles.trickFooter}>
            {gs.phase === 'trick-over' && currentWinningPlay ? (
              <Text style={styles.winnerBanner}>
                {currentWinningPlay.seat === viewerSeat
                  ? 'You won'
                  : `${gs.players[currentWinningPlay.seat]?.name} won`}{' '}
                trick (+{gs.currentTrick.points} pts) · advancing…
              </Text>
            ) : (
              <Text style={[styles.turnStatusText, isMyTurn && styles.turnStatusActive]}>
                {isMyTurn
                  ? gs.phase === 'playing'
                    ? 'YOUR TURN — tap a highlighted card'
                    : 'YOUR TURN'
                  : gs.phase === 'hand-over'
                    ? 'Scores updated'
                    : gs.players[gs.turnSeat]?.seatType === 'bot'
                      ? `${gs.players[gs.turnSeat]?.name ?? 'Bot'} is thinking…`
                      : `Waiting for ${gs.players[gs.turnSeat]?.name ?? 'Player'}…`}
              </Text>
            )}
          </View>
        </View>
      </View>

      {/* Error Toast */}
      {errorBanner && (
        <View style={styles.errorToast}>
          <Text style={styles.errorToastText}>{errorBanner}</Text>
        </View>
      )}

      {/* Action Controls Bar */}
      {isMyTurn && gs.phase === 'picking' && (
        <View style={styles.actionBar}>
          <ChessButton
            title="Pick Blind"
            variant="primary"
            size="md"
            disabled={actionBusy}
            onPress={() => sendAction({ type: 'pick', pick: true })}
            style={{ flex: 1 }}
          />
          <ChessButton
            title="Pass"
            variant="secondary"
            size="md"
            disabled={actionBusy}
            onPress={() => sendAction({ type: 'pick', pick: false })}
            style={{ flex: 1 }}
          />
        </View>
      )}

      {isMyTurn && gs.phase === 'burying' && (
        <View style={styles.actionBar}>
          <Text style={styles.buryCounter}>
            {selectedBuryIds.length}/2 selected · {countPoints(buryPoints)} pts
          </Text>
          <ChessButton
            title={actionBusy ? 'Burying…' : 'Bury 2 Cards'}
            variant="primary"
            size="md"
            disabled={selectedBuryIds.length !== 2 || actionBusy}
            onPress={handleConfirmBury}
          />
        </View>
      )}

      {isMyTurn && gs.phase === 'calling' && (
        <View style={styles.callBar}>
          {pendingUnknownOption ? (
            <View style={styles.unknownRow}>
              <Text style={styles.unknownText}>
                Tap 1 card in hand as your face-down Card Under for{' '}
                {pendingUnknownOption.type === 'call'
                  ? formatSuitWithSymbol(pendingUnknownOption.suit)
                  : ''}
              </Text>
              <ChessButton
                title="Cancel"
                variant="secondary"
                size="sm"
                onPress={() => setPendingUnknownOption(null)}
              />
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.callScroll}>
              {callableOptions.map((opt, idx) => (
                <ChessButton
                  key={`${opt.type}-${idx}`}
                  title={opt.label}
                  variant={opt.type === 'alone' ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={actionBusy}
                  onPress={() => {
                    if (opt.type === 'call' && opt.isUnknown) {
                      setPendingUnknownOption(opt);
                      return;
                    }
                    sendAction({ type: 'call', option: opt });
                  }}
                />
              ))}
            </ScrollView>
          )}
        </View>
      )}

      {isMyTurn && gs.phase === 'cracking' && (
        <View style={styles.actionBar}>
          <ChessButton
            title={gs.crackedBySeat !== null ? 'Recrack (4x)' : 'Crack (2x)'}
            variant="primary"
            size="md"
            disabled={actionBusy}
            onPress={() => sendAction({ type: 'crack', crack: true })}
            style={{ flex: 1 }}
          />
          <ChessButton
            title="No Crack"
            variant="secondary"
            size="md"
            disabled={actionBusy}
            onPress={() => sendAction({ type: 'crack', crack: false })}
            style={{ flex: 1 }}
          />
        </View>
      )}

      {/* Viewer Badge Strip */}
      <View style={styles.viewerStrip}>
        <PlayerSeatBadge
          player={gs.players[viewerSeat]}
          state={gs}
          viewerSeat={viewerSeat}
          slim
          showPillsInSlim
          width={Math.min(width - 18, isWide ? 620 : 520)}
          cardsLeftOverride={gs.handCounts[viewerSeat]}
        />
      </View>

      {/* Player Hand (Dynamic Mobile Jumbo Sizing + Left-Aligned Overlapped Indices) */}
      <View style={[styles.handArea, { paddingBottom: Math.max(8, insets.bottom ? 4 : 10) }]}>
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
              if (slot.played) {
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
              const isSelected = selectedBuryIds.includes(slot.card.id);
              const isPlayDisabled =
                gs.phase === 'playing' && isMyTurn && !legalPlaySet.has(slot.card.id);
              return (
                <View
                  key={slot.card.id}
                  style={{ marginLeft: idx === 0 ? 0 : handOverlap }}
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
                </View>
              );
            })}
          </View>
        ))}
      </View>

      {/* Hand-Over Result Modal (Online Ready-Sync) */}
      <Modal visible={gs.phase === 'hand-over' && Boolean(gs.lastHandResult)} transparent animationType="fade">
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
  },
  centerText: { color: THEME.textSecondary, fontSize: 14, textAlign: 'center' },
  errorTitle: { color: THEME.textPrimary, fontSize: 20, fontWeight: '900' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    gap: 6,
  },
  topCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 0,
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  topBtn: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  topBtnText: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
  handPill: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  contractPillText: {
    color: THEME.textPrimary,
    fontSize: 12.5,
    fontWeight: '800',
  },
  crackBadge: {
    backgroundColor: THEME.crimson,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  crackBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900' },
  connDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#4ADE80',
  },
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
  reconnText: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center',
  },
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
  opponentsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  feltOuter: {
    flex: 1,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  feltOval: {
    backgroundColor: THEME.bgFelt,
    borderWidth: 2,
    borderColor: THEME.feltBorder,
    borderRadius: 24,
    paddingHorizontal: 10,
    paddingVertical: 10,
    justifyContent: 'space-between',
  },
  trickHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 24,
  },
  trickHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  trickMeta: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.4,
    fontVariant: ['tabular-nums'],
  },
  roomCodeChip: {
    color: THEME.goldLight,
    fontSize: 10,
    fontWeight: '800',
    opacity: 0.85,
    fontVariant: ['tabular-nums'],
  },
  lastTrickBtn: {
    backgroundColor: 'rgba(20, 20, 18, 0.55)',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  lastTrickText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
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
  trickCardsWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  trickTwoRowWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyTrickBox: { alignItems: 'center', gap: 6, paddingHorizontal: 12 },
  emptyTrickText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  blindHint: { color: 'rgba(255,255,255,0.72)', fontSize: 12.5, fontWeight: '700' },
  trickCardsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    gap: 6,
  },
  trickCardSlot: { alignItems: 'center', gap: 2 },
  trickPlayerLabel: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
    textAlign: 'center',
  },
  trickRoleTag: { fontSize: 9, fontWeight: '900', letterSpacing: 0.4 },
  roleGold: { color: THEME.goldLight },
  roleGreen: { color: '#4ADE80' },
  trickFooter: { height: 24, alignItems: 'center', justifyContent: 'center' },
  winnerBanner: { color: THEME.goldLight, fontSize: 12.5, fontWeight: '900' },
  turnStatusText: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  turnStatusActive: { color: THEME.goldLight },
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
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  buryCounter: {
    color: THEME.goldLight,
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  callBar: { paddingHorizontal: 10, paddingVertical: 6 },
  callScroll: { gap: 8, alignItems: 'center' },
  unknownRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  unknownText: { flex: 1, color: THEME.goldLight, fontSize: 12.5, fontWeight: '800' },
  viewerStrip: { alignItems: 'center', paddingTop: 4, paddingBottom: 4 },
  handArea: {
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  handRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  playedHalo: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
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
  scoreSummaryBox: {
    backgroundColor: THEME.bgInset,
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  scoreSummaryLine: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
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
  deltaValue: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  pos: { color: THEME.chessGreenLight },
  neg: { color: '#F87171' },
  resultActions: { gap: 8, marginTop: 4 },
  hostDealBtn: { alignSelf: 'center', paddingVertical: 5, paddingHorizontal: 10 },
  hostDealText: { color: THEME.goldLight, fontSize: 12.5, fontWeight: '800' },
  leaveLinkText: { color: THEME.textMuted, fontSize: 12.5, fontWeight: '700' },
});
