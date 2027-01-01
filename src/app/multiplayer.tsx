import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { getOnlineExpertBotProfiles } from '../engine/bots';
import { describeActiveMatch } from '../engine/matchSession';
import {
  DEFAULT_TURN_TIMER_SECONDS,
  extractInviteFromInput,
  formatRoomCodeDisplay,
  OnlineMyRoomSummary,
  TURN_TIMER_OPTIONS,
  TurnTimerSeconds,
} from '../engine/online';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import {
  getPrefetchPressProps,
  pushRoute,
  replaceRoute,
  useWarmRoutes,
} from '../utils/appNavigation';
import { armSoloBackGuard } from '../utils/soloBackGuard';
import { triggerLightHaptic } from '../utils/haptics';
import { createOnlineRoom, fetchMyOnlineRooms } from '../utils/onlineApi';
import { preloadCardSounds } from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';

const EXPERT_ONLINE_BOTS = getOnlineExpertBotProfiles();

export default function MultiplayerScreen() {
  usePageTitle('Play Online | The Sheepshead Fold');
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  useWarmRoutes(['multiplayer'], ['room', 'join', 'play', 'home']);
  const { settings, setPlayerCount } = useGameSettings();
  const { activeMatch } = useActiveMatch();
  const { isAuthenticated, authBusy, openAuthSheet } = useAuth();

  const [turnTimer, setTurnTimer] = useState<TurnTimerSeconds>(DEFAULT_TURN_TIMER_SECONDS);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [joinInput, setJoinInput] = useState('');
  const [myRooms, setMyRooms] = useState<OnlineMyRoomSummary[]>([]);

  const loadMyRooms = useCallback(async () => {
    if (!isAuthenticated) {
      setMyRooms([]);
      return;
    }
    const res = await fetchMyOnlineRooms();
    if (res.ok) {
      setMyRooms(res.data.rooms);
    }
  }, [isAuthenticated]);

  useFocusEffect(
    useCallback(() => {
      loadMyRooms();
    }, [loadMyRooms]),
  );

  const handleCreateOnlineRoom = async () => {
    triggerLightHaptic();
    setCreatingRoom(true);
    setOnlineError(null);
    const res = await createOnlineRoom({
      rules: settings.rules,
      turnTimerSeconds: turnTimer,
    });
    setCreatingRoom(false);
    if (!res.ok) {
      setOnlineError(res.error);
      return;
    }
    pushRoute(`/room?code=${encodeURIComponent(res.data.roomCode)}`);
  };

  const handleJoinFromInput = () => {
    triggerLightHaptic();
    setOnlineError(null);
    const parsed = extractInviteFromInput(joinInput);
    if (!parsed) {
      setOnlineError('Paste a valid table invite link or 10-character room code.');
      return;
    }
    const qs = parsed.inviteToken
      ? `/join?code=${encodeURIComponent(parsed.code)}&t=${encodeURIComponent(parsed.inviteToken)}`
      : `/join?code=${encodeURIComponent(parsed.code)}`;
    pushRoute(qs);
  };

  const activeSummary = activeMatch ? describeActiveMatch(activeMatch) : null;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="banner" style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : replaceRoute('/'))}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Lobby"
        >
          <Text style={styles.backText}>← Lobby</Text>
        </Pressable>
        <Heading level={1} style={styles.headerTitle} numberOfLines={1}>
          Play Online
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
          {activeMatch && activeSummary && (
            <View style={styles.resumeBanner}>
              <View style={styles.resumeBannerInfo}>
                <Text style={styles.resumeBannerKicker}>
                  SOLO MATCH IN PROGRESS
                </Text>
                <Text style={styles.resumeBannerTitle}>
                  {activeSummary.handLabel} · {activeSummary.phaseLabel} · {activeSummary.scoreSummary}
                </Text>
              </View>
              <ChessButton
                title="Resume →"
                size="sm"
                variant="secondary"
                {...getPrefetchPressProps(`/play?mode=${activeMatch.mode}&resume=1`)}
                onPress={() => {
                  triggerLightHaptic();
                  preloadCardSounds();
                  const target = `/play?mode=${activeMatch.mode}&resume=1`;
                  pushRoute(target, {
                    onAfterNavigate:
                      activeMatch.mode === 'solo-bots'
                        ? () => armSoloBackGuard(target)
                        : undefined,
                  });
                }}
              />
            </View>
          )}

          {/* Online Invite-by-Link Table */}
          <View style={[styles.card, styles.onlineHeroCard]}>
            <View style={styles.onlineTitleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.kicker}>ONLINE MULTIPLAYER · INVITE BY LINK</Text>
                <Heading level={2} style={styles.cardTitle}>Private Online Table</Heading>
              </View>
              <View style={styles.antiCheatBadge}>
                <Text style={styles.antiCheatBadgeText}>Fair Play</Text>
              </View>
            </View>
            <Text style={styles.cardSub}>
              Create a private table and share the invite link with friends. Open seats fill with top-level play-style bots, and every player’s hand stays completely private.
            </Text>

            {isAuthenticated ? (
              <>
                <Text style={styles.subLabel}>Table Size & Turn Timer</Text>
                <View style={styles.chipRow}>
                  {([5, 3] as const).map((cnt) => {
                    const active = settings.rules.playerCount === cnt;
                    return (
                      <Pressable
                        key={`online-${cnt}`}
                        onPress={() => {
                          triggerLightHaptic();
                          setPlayerCount(cnt);
                        }}
                        accessibilityRole="button"
                        aria-pressed={active}
                        style={[styles.pillBtn, active && styles.pillBtnActive]}
                      >
                        <Text style={[styles.pillText, active && styles.pillTextActive]}>
                          {cnt}P
                        </Text>
                      </Pressable>
                    );
                  })}
                  {TURN_TIMER_OPTIONS.map((sec) => {
                    const active = turnTimer === sec;
                    return (
                      <Pressable
                        key={`timer-${sec}`}
                        onPress={() => {
                          triggerLightHaptic();
                          setTurnTimer(sec);
                        }}
                        accessibilityRole="button"
                        aria-pressed={active}
                        style={[styles.pillBtn, active && styles.pillBtnActive]}
                      >
                        <Text style={[styles.pillText, active && styles.pillTextActive]}>
                          {sec === 0 ? 'No Timer' : `${sec}s`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <ChessButton
                  title={creatingRoom ? 'Creating Table…' : 'Create Table & Get Invite Link →'}
                  subtitle={`${settings.rules.playerCount}-Player · ${
                    settings.rules.playerCount === 5
                      ? settings.rules.partnerRule === 'called-ace'
                        ? 'Called Ace'
                        : 'J♦'
                      : '1 vs. 2'
                  } · ${settings.rules.allPassRule === 'leasters' ? 'Leasters' : 'Doublers'}${
                    settings.rules.allowCracking ? ' · Cracking' : ''
                  }${
                    settings.rules.blitzRule === 'high-queens'
                      ? ' · Blitz (Q♣ Q♠)'
                      : settings.rules.blitzRule === 'both-queens'
                        ? ' · Blitz (High/Low)'
                        : ''
                  }${settings.rules.allowNoAceNoFaceNoTrump ? ' · Misdeal Rule' : ''}${
                    settings.rules.doubleOnTheBump ? ' · Bump 2x' : ''
                  }`}
                  variant="primary"
                  size="lg"
                  disabled={creatingRoom}
                  onPress={handleCreateOnlineRoom}
                  style={{ marginTop: 12 }}
                />

                {myRooms.length > 0 && (
                  <View style={styles.myRoomsWrap}>
                    <Text style={styles.subLabel}>Your Active Tables</Text>
                    {myRooms.map((r) => (
                      <Pressable
                        key={r.roomCode}
                        onPress={() => {
                          triggerLightHaptic();
                          if (r.status === 'playing') {
                            preloadCardSounds();
                            pushRoute(`/play?mode=online-multiplayer&code=${encodeURIComponent(r.roomCode)}`);
                          } else {
                            pushRoute(`/room?code=${encodeURIComponent(r.roomCode)}`);
                          }
                        }}
                        style={styles.myRoomRow}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.myRoomTitle}>
                            Room {formatRoomCodeDisplay(r.roomCode)} · {r.playerCount}P
                            {r.status === 'playing' ? ` · Hand #${r.handNumber}` : ' · Waiting'}
                          </Text>
                          <Text style={styles.myRoomMeta}>
                            Host: {r.hostName} · {r.humanCount} human{r.humanCount === 1 ? '' : 's'}
                          </Text>
                        </View>
                        <View style={[styles.myRoomBadge, (r.isYourTurn || r.replacedByBot) && styles.myRoomBadgeTurn]}>
                          <Text style={[styles.myRoomBadgeText, (r.isYourTurn || r.replacedByBot) && styles.myRoomBadgeTextTurn]}>
                            {r.replacedByBot
                              ? 'Bot Subbing · Reclaim'
                              : r.isYourTurn
                                ? 'YOUR TURN'
                                : r.status === 'playing'
                                  ? 'REJOIN →'
                                  : 'OPEN →'}
                          </Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                )}
              </>
            ) : (
              <ChessButton
                title={authBusy ? 'Signing in…' : 'Sign in to Play Online'}
                subtitle="Reserves your seat, keeps hands private & saves your stats"
                variant="primary"
                size="lg"
                disabled={authBusy}
                onPress={() => {
                  triggerLightHaptic();
                  openAuthSheet('/multiplayer', { allowGuest: false });
                }}
                style={{ marginTop: 12 }}
              />
            )}

            <View style={styles.joinRowWrap}>
              <Text style={styles.subLabel}>Have an Invite Link?</Text>
              <View style={styles.joinInputRow}>
                <TextInput
                  id="join-room-input"
                  value={joinInput}
                  onChangeText={setJoinInput}
                  placeholder="Paste invite link or room code…"
                  placeholderTextColor={THEME.textMuted}
                  accessibilityLabel="Invite link or room code"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="go"
                  aria-invalid={Boolean(onlineError)}
                  style={styles.joinInput}
                  onSubmitEditing={handleJoinFromInput}
                />
                <ChessButton
                  title="Join"
                  variant="secondary"
                  size="sm"
                  onPress={handleJoinFromInput}
                />
              </View>
            </View>

            {onlineError && (
              <View style={styles.onlineErrorBox} accessibilityRole="alert" aria-live="assertive">
                <Text style={styles.onlineErrorText}>{onlineError}</Text>
              </View>
            )}

            <ChessButton
              title="Review Online Game History →"
              subtitle="Replay past online hands with Coach accuracy & mistake jumps"
              variant="secondary"
              size="md"
              icon="history"
              {...getPrefetchPressProps('/history?mode=online')}
              onPress={() => {
                triggerLightHaptic();
                pushRoute('/history?mode=online');
              }}
              style={{ marginTop: 12 }}
            />
          </View>

          {/* Online Table Bots Info Card */}
          <View style={styles.card}>
            <View style={styles.onlineTitleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.kicker}>PLAY-STYLE ROSTER</Text>
                <Heading level={2} style={styles.cardTitle}>Table Bots</Heading>
              </View>
              <View style={styles.expertBadge}>
                <Text style={styles.expertBadgeText}>7 Styles</Text>
              </View>
            </View>
            <Text style={styles.cardSub}>
              Empty seats and substitute players are randomly assigned from the same 7 strong bots as Solo play—each playing at the highest level with a slight signature style.
            </Text>

            <View style={styles.expertGrid}>
              {EXPERT_ONLINE_BOTS.map((bot) => (
                <View key={bot.id} style={styles.expertBotChip}>
                  <PlayerAvatar avatarId={bot.avatarId} size={34} />
                  <View style={{ minWidth: 0 }}>
                    <Text style={styles.expertBotName} numberOfLines={1}>
                      {bot.name}
                    </Text>
                    <Text style={styles.expertBotMeta}>
                      {bot.playstyleLabel}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </View>

          <View style={styles.onlineNote}>
            <Text style={styles.onlineNoteText}>
              Tip: Share the invite link directly from the table lobby — no room list is public, so only your invited friends can join.
            </Text>
          </View>
        </View>
      </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
  },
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
  backText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  headerTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '900',
    flex: 1,
    textAlign: 'center',
  },
  scroll: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 16,
    paddingBottom: 36,
  },
  container: {
    width: '100%',
    maxWidth: 760,
    gap: 14,
  },
  card: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 15,
    padding: 16,
  },
  kicker: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 1.0,
    marginBottom: 3,
  },
  cardTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
  },
  cardSub: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  subLabel: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '800',
    marginTop: 14,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillBtn: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 9,
  },
  pillBtnActive: {
    backgroundColor: THEME.actionPrimary,
    borderColor: THEME.accentEmerald,
  },
  pillText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  pillTextActive: {
    color: THEME.textOnAccent,
    fontWeight: '900',
  },
  onlineNote: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
  },
  onlineNoteText: {
    color: THEME.textMuted,
    fontSize: 12.5,
    textAlign: 'center',
  },
  onlineHeroCard: {
    borderColor: THEME.accentEmerald,
  },
  onlineTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  antiCheatBadge: {
    backgroundColor: THEME.accentEmeraldSubtle,
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  antiCheatBadgeText: {
    color: THEME.accentEmeraldText,
    fontSize: 11,
    fontWeight: '900',
  },
  expertBadge: {
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.gold,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  expertBadgeText: {
    color: THEME.goldLight,
    fontSize: 11,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  expertGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  expertBotChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  expertBotName: {
    color: THEME.textPrimary,
    fontSize: 12.5,
    fontWeight: '800',
  },
  expertBotMeta: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  myRoomsWrap: {
    marginTop: 6,
    gap: 6,
  },
  myRoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 10,
    padding: 10,
  },
  myRoomTitle: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  myRoomMeta: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '600',
  },
  myRoomBadge: {
    backgroundColor: THEME.secondaryBtn,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  myRoomBadgeTurn: {
    backgroundColor: THEME.goldSubtleStrong,
    borderColor: THEME.gold,
  },
  myRoomBadgeText: {
    color: THEME.textPrimary,
    fontSize: 11,
    fontWeight: '900',
  },
  myRoomBadgeTextTurn: {
    color: THEME.goldLight,
  },
  joinRowWrap: {
    marginTop: 4,
  },
  joinInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  joinInput: {
    flex: 1,
    color: THEME.textPrimary,
    fontSize: 16,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderInteractive,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  onlineErrorBox: {
    marginTop: 10,
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerAction,
    borderRadius: 9,
    padding: 9,
  },
  onlineErrorText: {
    color: THEME.dangerText,
    fontSize: 12.5,
    fontWeight: '700',
  },
  resumeBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.accentEmerald,
    borderRadius: 13,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  resumeBannerInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  resumeBannerKicker: {
    color: THEME.accentEmeraldText,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  resumeBannerTitle: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
  },
});
