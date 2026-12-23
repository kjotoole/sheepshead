import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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

export function OnlineTableView({ roomCode: rawRoomCode }: OnlineTableViewProps) {
  const roomCode = normalizeRoomCode(rawRoomCode);
  const validCode = isValidRoomCode(roomCode);

  const { settings, toggleSound, recordHumanHandResult } = useGameSettings();
  const { isAuthenticated, recordProfileHandResult } = useAuth();
  const { width } = useWindowDimensions();
  const isMobile = width < 600;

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
  const lastSeenReactionIdRef = useRef<string | null>(null);
  const lastSoundKeyRef = useRef<string>('');
  const recordedHandRef = useRef<number>(0);
  const suspectHandRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      versionRef.current = next.version;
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

      // Reset per-hand UI state when a new hand starts
      if (gs.handNumber !== suspectHandRef.current) {
        suspectHandRef.current = gs.handNumber;
        setSuspectSeats([]);
        setSelectedBuryIds([]);
        setPendingUnknownOption(null);
        playSound('shuffle', { volumeScale: 0.7 });
      }

      // Trigger subtle audio cues on key transitions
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

      // Record career stats ONCE per completed hand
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

      let delayMs = 1500;
      if (typeof nextTickAt === 'number') {
        const untilTick = nextTickAt - serverNow;
        delayMs = Math.max(250, Math.min(1800, untilTick + 60));
      } else if (phase === 'hand-over') {
        delayMs = 2200;
      }

      pollTimerRef.current = setTimeout(() => {
        if (mountedRef.current && AppState.currentState === 'active') {
          pollOnceRef.current();
        } else if (mountedRef.current) {
          scheduleNextPollRef.current(null, Date.now(), phase);
        }
      }, delayMs);
    },
    [],
  );

  const pollOnce = useCallback(async () => {
    if (!validCode || !isAuthenticated) return;
    const res = await fetchOnlineRoomState(roomCode, versionRef.current);
    if (!mountedRef.current) return;
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        setFatalError(res.error);
        setLoading(false);
        return;
      }
      setConnStatus('reconnecting');
      scheduleNextPoll(null, Date.now(), null);
      return;
    }

    setConnStatus('live');
    if ('unchanged' in res.data && res.data.unchanged) {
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
      scheduleNextPoll(res.data.nextTickAt, res.data.serverNow, room?.game?.phase ?? null);
      return;
    }

    const view = res.data as OnlineRoomView;
    applyRoomUpdate(view);
    scheduleNextPoll(view.nextTickAt, view.serverNow, view.game?.phase ?? null);
  }, [validCode, isAuthenticated, roomCode, applyRoomUpdate, showReaction, scheduleNextPoll, room?.game?.phase]);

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
    return () => {
      clearTimeout(initTimer);
      sub.remove();
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, [validCode, isAuthenticated, roomCode]);

  const flashError = useCallback((msg: string) => {
    setErrorBanner(msg);
    setTimeout(() => {
      if (mountedRef.current) setErrorBanner((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const sendAction = useCallback(
    async (action: ClientOnlineAction) => {
      if (!room || actionBusy) return;
      setActionBusy(true);
      setErrorBanner(null);
      const res = await submitOnlineAction(room.roomCode, action, room.version);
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
  const cardWidth = isMobile
    ? Math.max(54, Math.min(76, Math.floor((width - 36) / Math.min(6, Math.max(5, handSlots.length)))))
    : Math.min(92, Math.max(72, Math.floor((width - 140) / 6)));
  const handOverlap = isMobile && handSlots.length > 5 ? -10 : 4;
  const trickCardWidth = isMobile ? Math.min(72, Math.max(56, Math.floor((width - 64) / 3))) : 80;
  const reactionDef = activeReaction ? getReactionById(activeReaction.reactionId) : undefined;
  const buryPoints = sortHand(gs.hands[viewerSeat] ?? [])
    .filter((c) => selectedBuryIds.includes(c.id));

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
            ? Math.max(76, Math.floor((width - 24 - (opponentSeats.length - 1) * 5) / opponentSeats.length))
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

      {/* Felt Center Arena */}
      <View style={styles.feltOuter}>
        <View style={styles.feltOval}>
          {/* Trick Header */}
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

          {/* Floating Reaction Toast */}
          {activeReaction && reactionDef && (
            <View style={styles.reactionToast}>
              <Text style={styles.reactionToastText}>
                {reactionDef.emoji} {gs.players[activeReaction.seat]?.name ?? 'Player'}: {reactionDef.label}
              </Text>
            </View>
          )}

          {/* Trick Cards */}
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
            ) : (
              <View style={styles.trickCardsRow}>
                {gs.currentTrick.plays.map((play) => {
                  const isWinner =
                    gs.phase === 'trick-over' &&
                    currentWinningPlay?.seat === play.seat &&
                    currentWinningPlay?.card.id === play.card.id;
                  const role = getSeatRoleIndicator(gs, viewerSeat, play.seat, suspectSet);
                  return (
                    <View key={`${play.seat}-${play.card.id}`} style={styles.trickCardSlot}>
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
                })}
              </View>
            )}
          </View>

          {/* Status Footer */}
          <View style={styles.trickFooter}>
            {gs.phase === 'trick-over' && currentWinningPlay ? (
              <Text style={styles.winnerBanner}>
                {currentWinningPlay.seat === viewerSeat
                  ? 'You won'
                  : `${gs.players[currentWinningPlay.seat]?.name} won`}{' '}
                trick (+{gs.currentTrick.points} pts) · advancing…
              </Text>
            ) : (
              <Text style={styles.turnStatusText}>
                {isMyTurn
                  ? 'YOUR TURN'
                  : gs.phase === 'hand-over'
                    ? 'Scores updated'
                    : `${gs.players[gs.turnSeat]?.name ?? 'Player'}’s turn`}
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
          width={Math.min(width - 24, 520)}
          cardsLeftOverride={gs.handCounts[viewerSeat]}
        />
      </View>

      {/* Player Hand */}
      <View style={styles.handArea}>
        <View style={styles.handRow}>
          {handSlots.map((slot, idx) => {
            if (slot.played) {
              return (
                <View
                  key={slot.card.id}
                  style={[
                    styles.playedHalo,
                    {
                      width: cardWidth,
                      height: Math.round(cardWidth * 1.4),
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
                  width={cardWidth}
                  selected={isSelected}
                  highlighted={isMyTurn && gs.phase === 'playing' && legalPlaySet.has(slot.card.id)}
                  disabled={isPlayDisabled}
                  showTrumpBadge={settings.showTrumpBadges}
                  showPointBadge={settings.showPointBadges}
                  leftAlignedIndices={handOverlap < -6}
                  onPress={() => handleCardPress(slot.card.id)}
                />
              </View>
            );
          })}
        </View>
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
    paddingVertical: 7,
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
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  feltOuter: {
    flex: 1,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  feltOval: {
    backgroundColor: THEME.bgFelt,
    borderWidth: 2,
    borderColor: THEME.feltBorder,
    borderRadius: 24,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 240,
    justifyContent: 'space-between',
  },
  trickHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 24,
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
    alignSelf: 'center',
    backgroundColor: 'rgba(24, 24, 21, 0.92)',
    borderWidth: 1,
    borderColor: THEME.gold,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginVertical: 2,
  },
  reactionToastText: { color: THEME.goldLight, fontSize: 12, fontWeight: '800' },
  trickCardsWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 150,
  },
  emptyTrickBox: { alignItems: 'center', gap: 6, paddingHorizontal: 12 },
  emptyTrickText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '800',
    textAlign: 'center',
  },
  blindHint: { color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: '700' },
  trickCardsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'flex-end',
    gap: 8,
  },
  trickCardSlot: { alignItems: 'center', gap: 3 },
  trickPlayerLabel: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
    maxWidth: 82,
  },
  trickRoleTag: { fontSize: 9, fontWeight: '900', letterSpacing: 0.4 },
  roleGold: { color: THEME.goldLight },
  roleGreen: { color: '#4ADE80' },
  trickFooter: { minHeight: 22, alignItems: 'center', justifyContent: 'center' },
  winnerBanner: { color: THEME.goldLight, fontSize: 12.5, fontWeight: '900' },
  turnStatusText: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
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
  viewerStrip: { alignItems: 'center', paddingTop: 6, paddingBottom: 4 },
  handArea: {
    paddingHorizontal: 8,
    paddingBottom: 10,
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
