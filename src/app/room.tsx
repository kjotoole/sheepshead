import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { SuitText } from '../components/ui/SuitText';
import {
  buildInviteUrl,
  formatRoomCodeDisplay,
  isValidRoomCode,
  normalizeRoomCode,
  OnlineRoomView,
} from '../engine/online';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { dismissToRoute, replaceRoute, useWarmRoutes } from '../utils/appNavigation';
import { FONT_FAMILY } from '../theme/typography';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/haptics';
import {
  fetchOnlineRoomState,
  getAppShareOrigin,
  kickOnlineSeat,
  leaveOnlineRoom,
  rotateOnlineInvite,
  startOnlineRoom,
  toggleOnlineReady,
} from '../utils/onlineApi';
import { copyTextToClipboard, shareRoomInvite } from '../utils/shareInvite';
import { preloadCardSounds } from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';

export default function OnlineRoomLobbyScreen() {
  usePageTitle('Online Room | The Sheepshead Fold');
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  useWarmRoutes(['room'], ['play', 'multiplayer']);
  const params = useLocalSearchParams<{ code?: string }>();
  const roomCode = normalizeRoomCode(typeof params.code === 'string' ? params.code : '');
  const validCode = isValidRoomCode(roomCode);

  const { hydrated: authHydrated, isAuthenticated } = useAuth();
  const { settings } = useGameSettings();
  const [room, setRoom] = useState<OnlineRoomView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const versionRef = useRef<number | undefined>(undefined);
  const navigatedRef = useRef(false);
  const pollInFlightRef = useRef(false);
  const pollAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pollAbortRef.current?.abort();
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const [lastRoomCode, setLastRoomCode] = useState(roomCode);
  if (lastRoomCode !== roomCode) {
    setLastRoomCode(roomCode);
    setRoom(null);
    setLoading(true);
    setError(null);
  }

  useEffect(() => {
    versionRef.current = undefined;
    navigatedRef.current = false;
    pollAbortRef.current?.abort();
  }, [roomCode]);

  const applyRoom = useCallback(
    (next: OnlineRoomView) => {
      if (!mountedRef.current) return;
      if (versionRef.current !== undefined && next.version < versionRef.current) {
        return;
      }
      versionRef.current = next.version;
      setRoom(next);
      setLoading(false);
      setError(null);
      if (next.status === 'playing' && !navigatedRef.current) {
        navigatedRef.current = true;
        preloadCardSounds();
        replaceRoute(`/play?mode=online-multiplayer&code=${encodeURIComponent(roomCode)}`);
      }
    },
    [roomCode],
  );

  const pollOnce = useCallback(async () => {
    if (!validCode || !isAuthenticated || navigatedRef.current || pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    pollAbortRef.current = ac;
    try {
      const res = await fetchOnlineRoomState(roomCode, versionRef.current, {
        signal: ac?.signal,
      });
      if (!mountedRef.current || ac?.signal.aborted) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          setError(res.error);
          setLoading(false);
        }
        return;
      }
      if ('unchanged' in res.data && res.data.unchanged) {
        setRoom((prev) => (prev ? { ...prev, seats: res.data.seats } : prev));
        return;
      }
      applyRoom(res.data as OnlineRoomView);
    } finally {
      pollInFlightRef.current = false;
      if (pollAbortRef.current === ac) pollAbortRef.current = null;
    }
  }, [roomCode, validCode, isAuthenticated, applyRoom]);

  useEffect(() => {
    if (!authHydrated || !validCode || !isAuthenticated) return;
    const initTimer = setTimeout(() => {
      pollOnce();
    }, 0);
    const isVisible = () =>
      typeof document !== 'undefined'
        ? document.visibilityState !== 'hidden'
        : AppState.currentState === 'active';
    const timer = setInterval(() => {
      if (isVisible()) {
        pollOnce();
      }
    }, 2000);
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        pollOnce();
      }
    };
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        pollOnce();
      }
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
      appSub.remove();
      pollAbortRef.current?.abort();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, [authHydrated, validCode, isAuthenticated, pollOnce]);

  const inviteUrl =
    room?.inviteToken
      ? buildInviteUrl(getAppShareOrigin(), room.roomCode, room.inviteToken)
      : null;

  const isHost = Boolean(room && room.viewerSeat === room.hostSeat);
  const mySeat = room ? room.seats[room.viewerSeat] : null;
  const openSeats = room ? room.seats.filter((s) => !s.occupied).length : 0;
  const humanCount = room ? room.seats.filter((s) => s.seatType === 'remote-human').length : 0;

  const partnerLabel =
    room?.rules.playerCount === 5
      ? room.rules.partnerRule === 'called-ace'
        ? 'Called Ace'
        : 'J♦'
      : '3-Player';

  const flashCopied = (label: string) => {
    setCopiedLabel(label);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCopiedLabel(null);
    }, 2200);
  };

  const handleCopyInvite = async () => {
    if (!inviteUrl) return;
    triggerLightHaptic();
    const ok = await copyTextToClipboard(inviteUrl);
    if (ok) {
      triggerSuccessHaptic();
      flashCopied('Invite Link Copied! ✓');
    } else {
      flashCopied('Tap Share to send link');
    }
  };

  const handleShareInvite = async () => {
    if (!inviteUrl || !room) return;
    triggerLightHaptic();
    const outcome = await shareRoomInvite({
      roomCode: room.roomCode,
      inviteUrl,
      playerCount: room.rules.playerCount,
      partnerLabel,
    });
    if (outcome === 'copied') flashCopied('Invite Link Copied! ✓');
    if (outcome === 'shared') flashCopied('Shared! ✓');
  };

  const handleStart = async () => {
    if (!room) return;
    triggerLightHaptic();
    setBusy(true);
    const res = await startOnlineRoom(room.roomCode);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    applyRoom(res.data);
  };

  const handleToggleReady = async () => {
    if (!room || !mySeat) return;
    triggerLightHaptic();
    setBusy(true);
    const res = await toggleOnlineReady(room.roomCode, { ready: !mySeat.isReady });
    setBusy(false);
    if (res.ok) applyRoom(res.data);
    else setError(res.error);
  };

  const handleRotate = async () => {
    if (!room) return;
    triggerLightHaptic();
    setBusy(true);
    const res = await rotateOnlineInvite(room.roomCode);
    setBusy(false);
    if (res.ok) {
      applyRoom(res.data);
      flashCopied('New Invite Link Generated');
    } else {
      setError(res.error);
    }
  };

  const handleKick = async (seat: number) => {
    if (!room || busy) return;
    triggerLightHaptic();
    setBusy(true);
    try {
      const res = await kickOnlineSeat(room.roomCode, seat);
      if (!mountedRef.current) return;
      if (res.ok) applyRoom(res.data);
      else setError(res.error);
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleLeave = async () => {
    triggerLightHaptic();
    setBusy(true);
    await leaveOnlineRoom(roomCode);
    setBusy(false);
    dismissToRoute('/multiplayer');
  };

  const derivedError = !authHydrated
    ? null
    : !validCode
      ? 'Invalid room code.'
      : !isAuthenticated
        ? 'Sign in to enter this table.'
        : error;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="banner" style={styles.header}>
        <Pressable
          onPress={() => dismissToRoute('/multiplayer')}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Tables"
        >
          <Text style={styles.backText}>← Tables</Text>
        </Pressable>
        <Heading level={1} style={styles.headerTitle}>
          {room ? `Room ${formatRoomCodeDisplay(room.roomCode)}` : 'Waiting Room'}
        </Heading>
        <View style={{ width: 64 }} />
      </View>

      <View role="main" style={{ flex: 1 }}>
      <ScrollView
        bounces={false}
        overScrollMode="never"
        contentContainerStyle={styles.scroll}
      >
        <View style={styles.container}>
          {(!authHydrated || loading) && !derivedError ? (
            <View style={styles.card}>
              <ActivityIndicator size="large" color={THEME.gold} />
              <Text style={styles.subCenter}>Loading table…</Text>
            </View>
          ) : !room ? (
            <View style={styles.card}>
              <Text style={styles.kickerWarn}>TABLE UNAVAILABLE</Text>
              <Heading level={2} style={styles.title}>{derivedError || 'Room not found'}</Heading>
              <ChessButton
                title="Back to Play Online"
                variant="primary"
                size="md"
                onPress={() => dismissToRoute('/multiplayer')}
              />
            </View>
          ) : (
            <>
              {/* Invite Link Card (Host receives secret link; non-hosts see room code & status) */}
              <View style={styles.card}>
                <View style={styles.topRow}>
                  <View>
                    <Text style={styles.kicker}>
                      {isHost ? 'HOST LOBBY · INVITE FRIENDS' : 'WAITING FOR HOST'}
                    </Text>
                    <Heading level={2} style={styles.title}>
                      <SuitText
                        text={`${room.rules.playerCount}-Player ${partnerLabel}`}
                        style={styles.title}
                      />
                    </Heading>
                  </View>
                  <View style={styles.codePill}>
                    <Text style={styles.codePillText}>
                      {formatRoomCodeDisplay(room.roomCode)}
                    </Text>
                  </View>
                </View>

                <SuitText
                  colorMode={settings.deckColorMode}
                  style={styles.ruleLine}
                  text={[
                    room.rules.allPassRule === 'leasters' ? 'Leasters' : 'Doublers',
                    room.rules.allowCracking ? 'Cracking ON' : 'No Cracking',
                    room.rules.blitzRule === 'high-queens'
                      ? 'Blitz (Q♣ Q♠)'
                      : room.rules.blitzRule === 'both-queens'
                        ? 'Blitz (High/Low)'
                        : null,
                    room.rules.allowNoAceNoFaceNoTrump ? 'Misdeal Rule' : null,
                    room.rules.doubleOnTheBump ? 'Bump 2x' : null,
                    room.turnTimerSeconds > 0 ? `${room.turnTimerSeconds}s Turn Timer` : 'No Timer',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />

                {isHost && inviteUrl && (
                  <View style={styles.inviteBox}>
                    <Text style={styles.inviteLabel}>
                      Private Invite Link (only people with this link can join)
                    </Text>
                    <Text style={styles.inviteUrlText} numberOfLines={2} selectable>
                      {inviteUrl}
                    </Text>
                    <View style={styles.inviteBtnRow}>
                      <ChessButton
                        title={copiedLabel ?? 'Copy Invite Link'}
                        variant="primary"
                        size="sm"
                        onPress={handleCopyInvite}
                        style={{ flex: 1 }}
                      />
                      <ChessButton
                        title="Share Link"
                        variant="secondary"
                        size="sm"
                        onPress={handleShareInvite}
                      />
                    </View>
                    {copiedLabel ? (
                      <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.rotateText}>
                        {copiedLabel}
                      </Text>
                    ) : null}
                    <Pressable onPress={handleRotate} style={styles.rotateBtn}>
                      <Text style={styles.rotateText}>
                        Reset link (old invite link will stop working)
                      </Text>
                    </Pressable>
                  </View>
                )}

                {!isHost && (
                  <View style={styles.guestWaitBanner}>
                    <Text style={styles.guestWaitText}>
                      You’re seated! The game starts automatically when the host deals.
                    </Text>
                  </View>
                )}
              </View>

              {/* Seat Lineup Card */}
              <View style={styles.card}>
                <Text style={styles.kicker}>
                  SEATS · {humanCount}/{room.rules.playerCount} HUMANS
                  {openSeats > 0 ? ` (${openSeats} will fill with play-style bots)` : ''}
                </Text>

                <View style={styles.seatsList}>
                  {room.seats.map((seat) => (
                    <View key={seat.seat} style={styles.seatRow}>
                      <PlayerAvatar
                        avatarId={seat.occupied ? seat.avatarId : 'human-classic'}
                        size={40}
                        badge={
                          seat.isHost
                            ? 'HOST'
                            : seat.hasPlayBadge
                              ? 'PLAY'
                              : seat.isYou
                                ? 'YOU'
                                : undefined
                        }
                        connectionStatus={seat.occupied ? seat.connectionStatus : undefined}
                      />
                      <View style={styles.seatInfo}>
                        <Text style={styles.seatName}>
                          {seat.occupied ? seat.displayName : 'Open Seat (Table Bot)'}
                          {seat.isYou ? ' (You)' : ''}
                        </Text>
                        <Text style={styles.seatMeta}>
                          {seat.occupied
                            ? `Seat ${seat.seat + 1}${
                                seat.seatType === 'bot' && seat.playStyleLabel
                                  ? ` · ${seat.playStyleLabel}`
                                  : seat.isHost
                                    ? ' · Host'
                                    : seat.isReady
                                      ? ' · Ready ✓'
                                      : ' · Waiting…'
                              }`
                            : `Seat ${seat.seat + 1} · Share link to invite a friend`}
                        </Text>
                      </View>
                      {seat.occupied && seat.isReady && !seat.isHost && (
                        <View style={styles.readyBadge}>
                          <Text style={styles.readyBadgeText}>READY</Text>
                        </View>
                      )}
                      {isHost && seat.occupied && !seat.isYou && (
                        <Pressable
                          onPress={() => handleKick(seat.seat)}
                          style={styles.kickBtn}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${seat.displayName}`}
                        >
                          <Text style={styles.kickText}>Remove</Text>
                        </Pressable>
                      )}
                    </View>
                  ))}
                </View>

                {error && (
                  <View style={styles.errorBox} accessibilityRole="alert" aria-live="assertive">
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                )}

                <View style={styles.bottomActions}>
                  {isHost ? (
                    <ChessButton
                      title={
                        busy
                          ? 'Starting…'
                          : openSeats > 0
                            ? `Start Game (${humanCount} Human${humanCount === 1 ? '' : 's'} + ${openSeats} Bot${openSeats === 1 ? '' : 's'})`
                            : 'Start Game →'
                      }
                      subtitle="Fair shuffles · Private hands for every seat"
                      variant="primary"
                      size="lg"
                      disabled={busy}
                      onPress={handleStart}
                    />
                  ) : (
                    <ChessButton
                      title={mySeat?.isReady ? 'Ready ✓ (Tap to Unready)' : 'Mark Ready'}
                      variant={mySeat?.isReady ? 'secondary' : 'primary'}
                      size="lg"
                      disabled={busy}
                      onPress={handleToggleReady}
                    />
                  )}
                  <Pressable onPress={handleLeave} style={styles.leaveBtn} disabled={busy}>
                    <Text style={styles.leaveText}>Leave Table</Text>
                  </Pressable>
                </View>
              </View>
            </>
          )}
        </View>
      </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: THEME.bgDeep },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: THEME.bgCard,
  },
  backText: { color: THEME.textPrimary, fontSize: 13, fontWeight: '700' },
  headerTitle: { color: THEME.textPrimary, fontSize: 16, fontWeight: '900' },
  scroll: { alignItems: 'center', padding: 14, paddingBottom: 40 },
  container: { width: '100%', maxWidth: 680, gap: 14 },
  card: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 15,
    padding: 16,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
    flexWrap: 'wrap',
  },
  kicker: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.9,
  },
  kickerWarn: { color: THEME.gold, fontSize: 12, fontWeight: '900', letterSpacing: 0.9 },
  title: { color: THEME.textPrimary, fontSize: 19, fontWeight: '900', marginTop: 2 },
  subCenter: { color: THEME.textSecondary, fontSize: 14, textAlign: 'center' },
  codePill: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1.5,
    borderColor: THEME.gold,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  codePillText: {
    color: THEME.goldLight,
    fontSize: 13,
    fontFamily: FONT_FAMILY.mono,
    fontWeight: '900',
    letterSpacing: 1.1,
    fontVariant: ['tabular-nums'],
  },
  ruleLine: { color: THEME.textSecondary, fontSize: 13, fontWeight: '700' },
  inviteBox: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  inviteLabel: { color: THEME.goldLight, fontSize: 11.5, fontWeight: '800' },
  inviteUrlText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontFamily: FONT_FAMILY.mono,
    backgroundColor: THEME.bgDeep,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  inviteBtnRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  rotateBtn: { alignSelf: 'flex-start', paddingVertical: 2 },
  rotateText: { color: THEME.textMuted, fontSize: 11.5, textDecorationLine: 'underline' },
  guestWaitBanner: {
    backgroundColor: THEME.accentEmeraldSubtle,
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
    borderRadius: 10,
    padding: 10,
  },
  guestWaitText: { color: THEME.accentEmeraldText, fontSize: 13, fontWeight: '700' },
  seatsList: { gap: 8 },
  seatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 11,
    padding: 10,
  },
  seatInfo: { flex: 1, minWidth: 0 },
  seatName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
  seatMeta: { color: THEME.textMuted, fontSize: 12, fontWeight: '600' },
  readyBadge: {
    backgroundColor: THEME.accentEmeraldSubtleStrong,
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  readyBadgeText: { color: THEME.accentEmeraldText, fontSize: 11, fontWeight: '900' },
  kickBtn: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerAction,
  },
  kickText: { color: THEME.dangerText, fontSize: 11.5, fontWeight: '800' },
  errorBox: {
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerAction,
    borderRadius: 10,
    padding: 10,
  },
  errorText: { color: THEME.dangerText, fontSize: 13, fontWeight: '700' },
  bottomActions: { gap: 10, marginTop: 4 },
  leaveBtn: {
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  leaveText: { color: THEME.textMuted, fontSize: 13, fontWeight: '700' },
});
