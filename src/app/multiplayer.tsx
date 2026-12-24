import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { AbandonMatchModal } from '../components/game/AbandonMatchModal';
import { ChessButton } from '../components/ui/ChessButton';
import { getPlayerAvatarId, getPlayerRating, HUMAN_AVATAR_OPTIONS } from '../engine/bots';
import { pluralize } from '../engine/grammar';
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
import { THEME } from '../theme/colors';
import { triggerLightHaptic } from '../utils/haptics';
import { createOnlineRoom, fetchMyOnlineRooms } from '../utils/onlineApi';
import { preloadCardSounds } from '../utils/sounds';

export default function MultiplayerScreen() {
  const {
    settings,
    setPlayerCount,
    setPassAndPlayHumanSeats,
    setPassAndPlayHumanName,
    setPassAndPlayHumanAvatar,
  } = useGameSettings();
  const { activeMatch, clearActiveMatch } = useActiveMatch();
  const { isAuthenticated, authBusy, signInWithGoogle } = useAuth();
  const { width } = useWindowDimensions();
  const isMobile = width < 480;

  const [confirmStartNew, setConfirmStartNew] = useState(false);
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
    router.push(`/room?code=${encodeURIComponent(res.data.roomCode)}`);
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
    router.push(qs);
  };

  const activeSummary = activeMatch ? describeActiveMatch(activeMatch) : null;
  const humanSet = new Set(settings.passAndPlayHumanSeats);

  const toggleSeatType = (seat: number) => {
    triggerLightHaptic();
    const next = new Set(settings.passAndPlayHumanSeats);
    if (next.has(seat)) {
      if (next.size <= 1) return; // Always keep at least 1 human seat
      next.delete(seat);
    } else {
      next.add(seat);
    }
    setPassAndPlayHumanSeats(Array.from(next));
  };

  const getHumanAvatarForSeat = (seat: number, orderIdx: number) => {
    if (seat === 0) return settings.humanAvatarId;
    return (
      settings.passAndPlayHumanAvatars[seat] ??
      HUMAN_AVATAR_OPTIONS[orderIdx % HUMAN_AVATAR_OPTIONS.length].id
    );
  };

  const cycleHumanAvatar = (seat: number, orderIdx: number) => {
    triggerLightHaptic();
    const currentId = getHumanAvatarForSeat(seat, orderIdx);
    const idx = HUMAN_AVATAR_OPTIONS.findIndex((o) => o.id === currentId);
    const nextId = HUMAN_AVATAR_OPTIONS[(idx + 1) % HUMAN_AVATAR_OPTIONS.length].id;
    setPassAndPlayHumanAvatar(seat, nextId);
  };

  const humanCount = settings.players.filter((p) => humanSet.has(p.seat)).length;
  const botCount = settings.rules.playerCount - humanCount;

  let humanOrder = 0;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Lobby"
        >
          <Text style={styles.backText}>← Lobby</Text>
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {isMobile ? 'Pass & Play' : 'Play Humans'}
        </Text>
        <View style={{ width: 64 }} />
      </View>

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
                  MATCH IN PROGRESS · {activeSummary.modeLabel.toUpperCase()}
                </Text>
                <Text style={styles.resumeBannerTitle}>
                  {activeSummary.handLabel} · {activeSummary.phaseLabel} · {activeSummary.scoreSummary}
                </Text>
              </View>
              <ChessButton
                title="Resume →"
                size="sm"
                variant="primary"
                onPress={() => {
                  triggerLightHaptic();
                  preloadCardSounds();
                  router.push(`/play?mode=${activeMatch.mode}&resume=1`);
                }}
              />
            </View>
          )}

          {/* Online Invite-by-Link Table */}
          <View style={[styles.card, styles.onlineHeroCard]}>
            <View style={styles.onlineTitleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.kicker}>ONLINE MULTIPLAYER · INVITE BY LINK</Text>
                <Text style={styles.cardTitle}>Private Online Table</Text>
              </View>
              <View style={styles.antiCheatBadge}>
                <Text style={styles.antiCheatBadgeText}>Server-Verified</Text>
              </View>
            </View>
            <Text style={styles.cardSub}>
              Create a private table and text or share the invite link with friends. Empty seats can be filled with bots, and hands are strictly hidden on the server so no one can peek or cheat.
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
                            router.push(`/play?mode=online-multiplayer&code=${encodeURIComponent(r.roomCode)}`);
                          } else {
                            router.push(`/room?code=${encodeURIComponent(r.roomCode)}`);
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
                title={authBusy ? 'Signing in…' : 'Sign in with Google to Play Online'}
                subtitle="Protects seats & keeps card hands private · Bot play stays free"
                variant="primary"
                size="lg"
                disabled={authBusy}
                onPress={() => {
                  triggerLightHaptic();
                  signInWithGoogle('/multiplayer');
                }}
                style={{ marginTop: 12 }}
              />
            )}

            <View style={styles.joinRowWrap}>
              <Text style={styles.subLabel}>Have an Invite Link?</Text>
              <View style={styles.joinInputRow}>
                <TextInput
                  value={joinInput}
                  onChangeText={setJoinInput}
                  placeholder="Paste invite link or room code…"
                  placeholderTextColor={THEME.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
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
              <View style={styles.onlineErrorBox}>
                <Text style={styles.onlineErrorText}>{onlineError}</Text>
              </View>
            )}
          </View>

          {/* Local Pass & Play */}
          <View style={styles.card}>
            <Text style={styles.kicker}>LOCAL TABLE</Text>
            <Text style={styles.cardTitle}>Pass & Play</Text>
            <Text style={styles.cardSub}>
              Share one device with friends. A privacy screen hides cards between human turns, and bots fill any remaining seats.
            </Text>

            <Text style={styles.subLabel}>Table Size</Text>
            <View style={styles.chipRow}>
              {([5, 3] as const).map((cnt) => {
                const active = settings.rules.playerCount === cnt;
                return (
                  <Pressable
                    key={cnt}
                    onPress={() => {
                      triggerLightHaptic();
                      setPlayerCount(cnt);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.pillBtn, active && styles.pillBtnActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {cnt}-Player Table
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.subLabel}>
              Seat Lineup ({humanCount} Human{humanCount === 1 ? '' : 's'} · {botCount} Bot
              {botCount === 1 ? '' : 's'})
            </Text>

            <View style={styles.seatList}>
              {settings.players.map((p, idx) => {
                const isHumanSeat = humanSet.has(p.seat);
                const thisHumanOrder = isHumanSeat ? humanOrder++ : 0;
                const avatarId = isHumanSeat
                  ? getHumanAvatarForSeat(p.seat, thisHumanOrder)
                  : getPlayerAvatarId(p);
                const storedHumanName =
                  p.seat === 0
                    ? settings.passAndPlayHumanNames[0] ?? p.name
                    : settings.passAndPlayHumanNames[p.seat] ?? `Player ${thisHumanOrder + 1}`;

                return (
                  <View key={p.seat} style={styles.seatRow}>
                    <Pressable
                      onPress={() =>
                        isHumanSeat ? cycleHumanAvatar(p.seat, thisHumanOrder) : undefined
                      }
                      disabled={!isHumanSeat}
                      accessibilityRole={isHumanSeat ? 'button' : undefined}
                      accessibilityLabel={
                        isHumanSeat ? `Cycle avatar for seat ${idx + 1}` : undefined
                      }
                    >
                      <PlayerAvatar
                        avatarId={avatarId}
                        size={40}
                        badge={isHumanSeat ? 'HUMAN' : 'BOT'}
                      />
                    </Pressable>

                    <View style={styles.seatInfo}>
                      {isHumanSeat ? (
                        <TextInput
                          value={storedHumanName}
                          onChangeText={(txt) => setPassAndPlayHumanName(p.seat, txt)}
                          maxLength={16}
                          placeholder={`Player ${thisHumanOrder + 1}`}
                          placeholderTextColor={THEME.textMuted}
                          accessibilityLabel={`Name for human player in seat ${idx + 1}`}
                          style={styles.nameInput}
                        />
                      ) : (
                        <View>
                          <Text style={styles.botName}>{p.name}</Text>
                          <Text style={styles.botMeta}>Bot ({getPlayerRating(p)})</Text>
                        </View>
                      )}
                    </View>

                    <Pressable
                      onPress={() => toggleSeatType(p.seat)}
                      accessibilityRole="button"
                      accessibilityLabel={`Seat ${idx + 1}: ${isHumanSeat ? 'Human' : 'Bot'}. Tap to toggle`}
                      style={[
                        styles.roleToggle,
                        isHumanSeat ? styles.roleHuman : styles.roleBot,
                      ]}
                    >
                      <Text style={styles.roleToggleText}>
                        {isHumanSeat ? 'Human ✓' : 'Bot ⇄'}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>

            <ChessButton
              title={activeMatch ? 'Start New Pass & Play' : 'Start Pass & Play'}
              subtitle={`${pluralize(humanCount, 'Human')} · ${pluralize(botCount, 'Bot')} · Private Turn Handoff`}
              variant="primary"
              size="lg"
              onPress={() => {
                triggerLightHaptic();
                if (activeMatch) {
                  setConfirmStartNew(true);
                  return;
                }
                preloadCardSounds();
                router.push('/play?mode=pass-and-play');
              }}
              style={{ marginTop: 14 }}
            />
          </View>

          <View style={styles.onlineNote}>
            <Text style={styles.onlineNoteText}>
              Tip: Share the invite link directly from the table lobby — no room list is public, so only your invited friends can join.
            </Text>
          </View>
        </View>
      </ScrollView>

      <AbandonMatchModal
        visible={confirmStartNew && activeSummary !== null}
        intent="start-new"
        newMatchLabel="Pass & Play"
        summary={activeSummary}
        onCancel={() => setConfirmStartNew(false)}
        onResumeSaved={() => {
          if (!activeMatch) return;
          setConfirmStartNew(false);
          preloadCardSounds();
          router.push(`/play?mode=${activeMatch.mode}&resume=1`);
        }}
        onConfirmAbandon={() => {
          setConfirmStartNew(false);
          clearActiveMatch();
          preloadCardSounds();
          router.push(`/play?mode=pass-and-play&fresh=1&nonce=${Date.now()}`);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
    color: THEME.chessGreenLight,
    fontSize: 10.5,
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
    backgroundColor: THEME.chessGreen,
    borderColor: THEME.chessGreen,
  },
  pillText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  pillTextActive: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
  seatList: {
    gap: 8,
  },
  seatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 11,
    padding: 9,
  },
  seatInfo: {
    flex: 1,
    minWidth: 0,
  },
  nameInput: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  botName: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
  },
  botMeta: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  roleToggle: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  roleHuman: {
    backgroundColor: 'rgba(129, 182, 76, 0.2)',
    borderColor: THEME.chessGreen,
  },
  roleBot: {
    backgroundColor: THEME.secondaryBtn,
    borderColor: THEME.borderStrong,
  },
  roleToggleText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '800',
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
    borderColor: THEME.chessGreen,
  },
  onlineTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  antiCheatBadge: {
    backgroundColor: 'rgba(129, 182, 76, 0.16)',
    borderWidth: 1,
    borderColor: THEME.chessGreen,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  antiCheatBadgeText: {
    color: THEME.chessGreenLight,
    fontSize: 10,
    fontWeight: '900',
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
    backgroundColor: 'rgba(247, 198, 49, 0.2)',
    borderColor: THEME.gold,
  },
  myRoomBadgeText: {
    color: THEME.textPrimary,
    fontSize: 10,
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
    fontSize: 13,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  onlineErrorBox: {
    marginTop: 10,
    backgroundColor: 'rgba(220, 38, 38, 0.16)',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 9,
    padding: 9,
  },
  onlineErrorText: {
    color: '#FCA5A5',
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
    borderColor: THEME.chessGreen,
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
    color: THEME.chessGreenLight,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  resumeBannerTitle: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
  },
});
