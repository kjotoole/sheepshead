import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
  formatRoomCodeDisplay,
  isValidInviteToken,
  isValidRoomCode,
  normalizeRoomCode,
  OnlineLobbyPreview,
} from '../engine/online';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { dismissToRoute, replaceRoute, useWarmRoutes } from '../utils/appNavigation';
import { FONT_FAMILY } from '../theme/typography';
import { triggerLightHaptic } from '../utils/haptics';
import { joinOnlineRoom, previewOnlineRoom } from '../utils/onlineApi';
import { preloadCardSounds } from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';

export default function JoinRoomScreen() {
  usePageTitle('Join Table | The Sheepshead Fold');
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  useWarmRoutes(['join'], ['play', 'room', 'multiplayer']);
  const params = useLocalSearchParams<{ code?: string; t?: string }>();
  const roomCode = normalizeRoomCode(typeof params.code === 'string' ? params.code : '');
  const inviteToken = typeof params.t === 'string' ? params.t.trim() : '';
  const validCode = isValidRoomCode(roomCode);
  const validToken = isValidInviteToken(inviteToken);

  const { hydrated: authHydrated, isAuthenticated, authBusy, openAuthSheet } = useAuth();
  const { settings } = useGameSettings();
  const [preview, setPreview] = useState<OnlineLobbyPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSeat, setSelectedSeat] = useState<number | undefined>(undefined);

  const mountedRef = useRef(true);
  const previewReqIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPreview = useCallback(async () => {
    const reqId = ++previewReqIdRef.current;
    if (!validCode) {
      setError('This invite link is missing a valid room code.');
      setLoading(false);
      return;
    }
    if (!isAuthenticated) {
      setPreview(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await previewOnlineRoom(roomCode, validToken ? inviteToken : undefined);
    if (!mountedRef.current || reqId !== previewReqIdRef.current) return;
    if (!res.ok) {
      setError(res.error);
      setPreview(null);
      setLoading(false);
      return;
    }
    setPreview(res.data);
    setLoading(false);
    if (res.data.isMember) {
      if (res.data.status === 'playing') {
        preloadCardSounds();
        replaceRoute(`/play?mode=online-multiplayer&code=${encodeURIComponent(roomCode)}`);
      } else if (res.data.status === 'waiting') {
        replaceRoute(`/room?code=${encodeURIComponent(roomCode)}`);
      }
    }
  }, [roomCode, inviteToken, validCode, validToken, isAuthenticated]);

  useEffect(() => {
    if (!authHydrated) return;
    const t = setTimeout(() => {
      loadPreview();
    }, 0);
    return () => clearTimeout(t);
  }, [authHydrated, loadPreview]);

  const handleJoin = async () => {
    if (!validCode) return;
    triggerLightHaptic();
    setJoining(true);
    setError(null);
    const res = await joinOnlineRoom(
      roomCode,
      validToken ? inviteToken : undefined,
      selectedSeat,
    );
    setJoining(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.data.status === 'playing') {
      preloadCardSounds();
      replaceRoute(`/play?mode=online-multiplayer&code=${encodeURIComponent(roomCode)}`);
    } else {
      replaceRoute(`/room?code=${encodeURIComponent(roomCode)}`);
    }
  };

  const handleSignIn = () => {
    triggerLightHaptic();
    const returnTo = validToken
      ? `/join?code=${roomCode}&t=${inviteToken}`
      : `/join?code=${roomCode}`;
    openAuthSheet(returnTo, { allowGuest: false });
  };

  const ruleLine = preview
    ? [
        `${preview.rules.playerCount}-Player`,
        preview.rules.playerCount === 5
          ? preview.rules.partnerRule === 'called-ace'
            ? 'Called Ace'
            : 'Jack of Diamonds'
          : '1 vs. 2',
        preview.rules.allPassRule === 'leasters' ? 'Leasters' : 'Doublers',
        preview.rules.allowCracking ? 'Cracking' : null,
        preview.rules.blitzRule === 'high-queens'
          ? 'Blitz (Q♣ Q♠)'
          : preview.rules.blitzRule === 'both-queens'
            ? 'Blitz (High/Low)'
            : null,
        preview.rules.allowNoAceNoFaceNoTrump ? 'Misdeal Rule' : null,
        preview.rules.doubleOnTheBump ? 'Bump 2x' : null,
        preview.turnTimerSeconds > 0 ? `${preview.turnTimerSeconds}s Timer` : 'No Timer',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="banner" style={styles.header}>
        <Pressable
          onPress={() => dismissToRoute('/multiplayer')}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Play Online"
        >
          <Text style={styles.backText}>← Tables</Text>
        </Pressable>
        <Heading level={1} style={styles.headerTitle}>Table Invite</Heading>
        <View style={{ width: 64 }} />
      </View>

      <View role="main" style={{ flex: 1 }}>
      <ScrollView
        bounces={false}
        overScrollMode="never"
        contentContainerStyle={styles.scroll}
      >
        <View style={styles.container}>
          {loading ? (
            <View style={styles.card}>
              <ActivityIndicator size="large" color={THEME.gold} />
              <Text style={styles.loadingText}>Checking table invite…</Text>
            </View>
          ) : validCode && !isAuthenticated ? (
            <View style={styles.card}>
              <Text style={styles.kicker}>PRIVATE TABLE INVITE</Text>
              <Heading level={2} style={styles.title}>Sign in to view this table</Heading>
              <Text style={styles.roomBadge}>ROOM {formatRoomCodeDisplay(roomCode)}</Text>
              <Text style={styles.sub}>
                Online tables and player details are private. Sign in to view open seats and join the game.
              </Text>
              {error && (
                <View style={styles.errorBox} accessibilityRole="alert" aria-live="assertive">
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}
              <View style={styles.ctaWrap}>
                <ChessButton
                  title={authBusy ? 'Signing in…' : 'Sign in to Join'}
                  subtitle="Reserves your seat and keeps every hand private"
                  variant="primary"
                  size="lg"
                  disabled={authBusy}
                  onPress={handleSignIn}
                />
                <Text style={styles.privacyHint}>
                  Your email is never shared with other players — only your display name and portrait.
                </Text>
              </View>
            </View>
          ) : error && !preview ? (
            <View style={styles.card}>
              <Text style={styles.kickerWarn}>INVITE UNAVAILABLE</Text>
              <Heading level={2} style={styles.title}>Couldn’t open this table</Heading>
              <Text accessibilityRole="alert" aria-live="assertive" style={styles.sub}>{error}</Text>
              <View style={styles.actionsRow}>
                <ChessButton
                  title="Go to Lobby"
                  variant="primary"
                  size="md"
                  onPress={() => dismissToRoute('/multiplayer')}
                />
                <ChessButton
                  title="Play vs. Bots"
                  variant="secondary"
                  size="md"
                  onPress={() => dismissToRoute('/')}
                />
              </View>
            </View>
          ) : preview ? (
            <View style={styles.card}>
              <Text style={styles.kicker}>PRIVATE TABLE INVITE</Text>
              <Heading level={2} style={styles.title}>{preview.hostName} invited you to play</Heading>
              <Text style={styles.roomBadge}>ROOM {formatRoomCodeDisplay(preview.roomCode)}</Text>
              <SuitText
                text={ruleLine}
                colorMode={settings.deckColorMode}
                style={styles.ruleText}
              />

              <View style={styles.seatsGrid}>
                {preview.seats.map((seat) => {
                  const isOpen = !seat.occupied;
                  const isSelected = selectedSeat === seat.seat;
                  return (
                    <Pressable
                      key={seat.seat}
                      disabled={!isOpen || !isAuthenticated || preview.status !== 'waiting'}
                      onPress={() => {
                        triggerLightHaptic();
                        setSelectedSeat(isSelected ? undefined : seat.seat);
                      }}
                      style={[
                        styles.seatRow,
                        isSelected && styles.seatRowSelected,
                        isOpen && styles.seatRowOpen,
                      ]}
                    >
                      <PlayerAvatar
                        avatarId={seat.occupied ? seat.avatarId : 'human-classic'}
                        size={36}
                        badge={seat.isHost ? 'HOST' : seat.hasPlayBadge ? 'PLAY' : undefined}
                      />
                      <View style={styles.seatMeta}>
                        <Text style={[styles.seatName, isOpen && styles.seatNameOpen]}>
                          Seat {seat.seat + 1} · {seat.occupied ? seat.displayName : 'Open Seat'}
                        </Text>
                        <Text style={styles.seatSub}>
                          {seat.occupied
                            ? `${seat.seatType === 'bot' && seat.playStyleLabel ? seat.playStyleLabel : seat.isHost ? 'Host' : 'Seated'}${seat.hasPlayBadge ? ' · Google Play' : ''}`
                            : isSelected
                              ? 'Selected for you ✓'
                              : 'Tap to claim this seat (optional)'}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              {error && (
                <View style={styles.errorBox} accessibilityRole="alert" aria-live="assertive">
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}

              {preview.status !== 'waiting' ? (
                <View style={styles.noticeBox}>
                  <Text style={styles.noticeText}>
                    {preview.status === 'playing'
                      ? 'This game has already started. Ask the host for a new table link after the hand.'
                      : 'This table has closed.'}
                  </Text>
                </View>
              ) : preview.openSeatCount === 0 ? (
                <View style={styles.noticeBox}>
                  <Text style={styles.noticeText}>This table is currently full.</Text>
                </View>
              ) : !isAuthenticated ? (
                <View style={styles.ctaWrap}>
                  <ChessButton
                    title={authBusy ? 'Signing in…' : 'Sign in to Join'}
                    subtitle="Reserves your seat and keeps every hand private"
                    variant="primary"
                    size="lg"
                    disabled={authBusy}
                    onPress={handleSignIn}
                  />
                  <Text style={styles.privacyHint}>
                    Your email is never shared with other players — only your display name and portrait.
                  </Text>
                </View>
              ) : (
                <View style={styles.ctaWrap}>
                  <ChessButton
                    title={joining ? 'Joining Table…' : 'Join Table →'}
                    subtitle={`${preview.openSeatCount} open seat${preview.openSeatCount === 1 ? '' : 's'} remaining`}
                    variant="primary"
                    size="lg"
                    disabled={joining}
                    onPress={handleJoin}
                  />
                </View>
              )}
            </View>
          ) : null}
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
  scroll: { alignItems: 'center', padding: 16, paddingBottom: 40 },
  container: { width: '100%', maxWidth: 560 },
  card: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    padding: 20,
    gap: 10,
  },
  loadingText: {
    color: THEME.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    marginTop: 10,
  },
  kicker: {
    color: THEME.accentEmeraldText,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
  },
  kickerWarn: {
    color: THEME.gold,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
  },
  title: { color: THEME.textPrimary, fontSize: 22, fontWeight: '900' },
  sub: { color: THEME.textSecondary, fontSize: 14, lineHeight: 20 },
  roomBadge: {
    alignSelf: 'flex-start',
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.gold,
    borderRadius: 8,
    color: THEME.goldLight,
    fontSize: 13,
    fontFamily: FONT_FAMILY.mono,
    fontWeight: '900',
    letterSpacing: 1.2,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontVariant: ['tabular-nums'],
  },
  ruleText: { color: THEME.textSecondary, fontSize: 13, fontWeight: '700' },
  seatsGrid: { gap: 8, marginTop: 6 },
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
  seatRowOpen: {
    borderStyle: 'dashed',
    borderColor: THEME.borderStrong,
  },
  seatRowSelected: {
    borderColor: THEME.accentEmerald,
    borderStyle: 'solid',
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  seatMeta: { flex: 1, minWidth: 0 },
  seatName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
  seatNameOpen: { color: THEME.textSecondary },
  seatSub: { color: THEME.textMuted, fontSize: 12, fontWeight: '600' },
  ctaWrap: { gap: 8, marginTop: 8 },
  privacyHint: {
    color: THEME.textMuted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  errorBox: {
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerAction,
    borderRadius: 10,
    padding: 10,
  },
  errorText: { color: THEME.dangerText, fontSize: 13, fontWeight: '700' },
  noticeBox: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 10,
    padding: 12,
    marginTop: 4,
  },
  noticeText: { color: THEME.textSecondary, fontSize: 13, textAlign: 'center' },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
});
