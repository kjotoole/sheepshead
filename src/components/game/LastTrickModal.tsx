import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { getPlayerAvatarId } from '../../engine/bots';
import { formatCardShort, formatSuitWithSymbol } from '../../engine/cards';
import { objectName, subjectName } from '../../engine/grammar';
import { canSeatSeeGoingAlone, getTrickWinningPlay } from '../../engine/rules';
import { canMarkSeatAsSuspect, getSeatRoleIndicator } from '../../engine/tableRoles';
import { DeckColorMode, DeckStyleId, GameState, Trick } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { SvgCard } from '../cards/SvgCard';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';
import { RoleBadge } from './RoleBadge';

interface LastTrickModalProps {
  visible: boolean;
  trick: Trick | null;
  state: GameState;
  viewerSeat: number;
  viewerSuspectSeats: ReadonlySet<number>;
  deckStyle: DeckStyleId;
  colorMode?: DeckColorMode;
  showTrumpBadges: boolean;
  showPointBadges?: boolean;
  canToggleSuspects: boolean;
  onToggleSuspect?: (seat: number) => void;
  onClose: () => void;
}

export const LastTrickModal = React.memo(function LastTrickModal({
  visible,
  trick,
  state,
  viewerSeat,
  viewerSuspectSeats,
  deckStyle,
  colorMode = '4-color',
  showTrumpBadges,
  showPointBadges = true,
  canToggleSuspects,
  onToggleSuspect,
  onClose,
}: LastTrickModalProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const isMobile = width < 600;

  if (!visible || !trick) return null;

  const totalTricks = state.rules.playerCount === 5 ? 6 : 10;
  const fallbackWinningPlay = getTrickWinningPlay(trick);
  const winnerSeat = trick.winnerSeat ?? fallbackWinningPlay?.seat ?? 0;
  const winningPlay =
    trick.plays.find((p) => p.seat === winnerSeat) ?? fallbackWinningPlay;
  const winner = state.players[winnerSeat];
  const leadPlayer = state.players[trick.leadSeat];

  const leadSuitLabel =
    trick.leadEffectiveSuit === 'trump'
      ? 'Trump'
      : trick.leadEffectiveSuit
        ? formatSuitWithSymbol(trick.leadEffectiveSuit)
        : '—';

  const cardWidth = isMobile ? 58 : 74;

  return (
    <AppModal visible={visible} title="Previous Trick" transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close previous trick"
        />

        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View>
              <Text style={styles.kicker}>
                TRICK {trick.number}/{totalTricks}
              </Text>
              <Heading level={1} style={styles.title}>Previous Trick</Heading>
            </View>
            <ChessButton title="Done" onPress={onClose} size="sm" variant="primary" />
          </View>

          <ScrollView contentContainerStyle={styles.content} bounces={false}>
            {/* Winner & Lead Summary */}
            <View style={styles.summaryCard}>
              {winner && (
                <PlayerAvatar
                  avatarId={getPlayerAvatarId(winner)}
                  size={36}
                  active
                />
              )}
              <View style={styles.summaryTextCol}>
                <View style={styles.summaryTitleRow}>
                  <SheepsheadIcon name="trick-winner" size={12} color={THEME.goldLight} decorative />
                  <SuitText
                    text={`${subjectName(winner?.name)} won with ${winningPlay ? formatCardShort(winningPlay.card) : '—'}`}
                    colorMode={colorMode}
                    style={[styles.summaryTitle, { flexShrink: 1 }]}
                    numberOfLines={1}
                  />
                </View>
                <SuitText
                  text={`Led by ${objectName(leadPlayer?.name)} · ${leadSuitLabel}`}
                  colorMode={colorMode}
                  style={styles.summarySub}
                  numberOfLines={1}
                />
              </View>
              <View
                style={[
                  styles.ptsPill,
                  trick.points > 0 ? styles.ptsPillActive : styles.ptsPillMuted,
                ]}
              >
                <Text
                  style={[
                    styles.ptsPillText,
                    trick.points > 0 ? styles.ptsPillTextActive : styles.ptsPillTextMuted,
                  ]}
                >
                  +{trick.points} pts
                </Text>
              </View>
            </View>

            {/* Cards Played in Order */}
            <Text style={styles.sectionLabel}>CARDS PLAYED (IN ORDER)</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.cardsScrollRow}
            >
              {trick.plays.map((play, idx) => {
                const isWinner = play.seat === winnerSeat;
                const player = state.players[play.seat];
                const playerName = player?.name ?? `Seat ${play.seat + 1}`;
                const roleIndicator = getSeatRoleIndicator(
                  state,
                  viewerSeat,
                  play.seat,
                  viewerSuspectSeats,
                );
                const canToggleThis =
                  canToggleSuspects &&
                  Boolean(onToggleSuspect) &&
                  canMarkSeatAsSuspect(state, viewerSeat, play.seat);

                const roleBadge =
                  roleIndicator === 'picker' ? (
                    <RoleBadge
                      role="picker"
                      label={canSeatSeeGoingAlone(state, viewerSeat) ? 'SOLO' : 'PICK'}
                      compact={isMobile}
                    />
                  ) : roleIndicator === 'partner' ? (
                    <RoleBadge
                      role="partner"
                      label={
                        isMobile ? 'PART' : state.partnerRevealed ? 'PARTNER' : 'SECRET'
                      }
                      compact={isMobile}
                    />
                  ) : roleIndicator === 'suspect' ? (
                    <RoleBadge role="suspect" compact />
                  ) : null;

                const cardSlot = (
                  <View style={styles.cardSlotInner}>
                    <View
                      style={[
                        styles.orderPill,
                        play.isCardUnder
                          ? { backgroundColor: THEME.goldSubtleStrong, borderColor: THEME.borderGold }
                          : idx === 0 && styles.orderPillLead,
                      ]}
                    >
                      <Text
                        style={[
                          styles.orderText,
                          play.isCardUnder
                            ? { color: THEME.goldLight }
                            : idx === 0 && styles.orderTextLead,
                        ]}
                      >
                        {play.isCardUnder ? 'UNDER' : idx === 0 ? 'LEAD' : `#${idx + 1}`}
                      </Text>
                    </View>

                    <SvgCard
                      card={play.card}
                      deckStyle={deckStyle}
                      colorMode={colorMode}
                      width={cardWidth}
                      selected={isWinner}
                      selectedLift={0}
                      showTrumpBadge={showTrumpBadges}
                      showPointBadge={showPointBadges}
                    />

                    <View style={styles.playerNameRow}>
                      {isWinner ? (
                        <SheepsheadIcon name="trick-winner" size={10} color={THEME.goldLight} decorative />
                      ) : null}
                      <Text
                        style={[
                          styles.playerName,
                          { maxWidth: Math.max(cardWidth + (isWinner ? -2 : 8), 58) },
                          isWinner && styles.playerNameWinner,
                        ]}
                        numberOfLines={1}
                      >
                        {playerName}
                      </Text>
                    </View>

                    <Text
                      style={[
                        styles.cardPts,
                        play.card.points > 0 ? styles.cardPtsPositive : styles.cardPtsZero,
                      ]}
                    >
                      {play.card.points > 0 ? `+${play.card.points}p` : '0p'}
                    </Text>

                    <View style={styles.roleSlot}>{roleBadge}</View>
                  </View>
                );

                return canToggleThis ? (
                  <Pressable
                    key={`${play.seat}-${play.card.id}`}
                    onPress={() => onToggleSuspect?.(play.seat)}
                    style={({ pressed }) => [
                      styles.cardSlotPressable,
                      pressed && styles.cardSlotPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={
                      roleIndicator === 'suspect'
                        ? `Remove partner suspect mark from ${objectName(playerName)}`
                        : `Mark ${objectName(playerName)} as a partner suspect`
                    }
                    aria-pressed={roleIndicator === 'suspect'}
                  >
                    {cardSlot}
                  </Pressable>
                ) : (
                  <View key={`${play.seat}-${play.card.id}`} style={styles.cardSlotPressable}>
                    {cardSlot}
                  </View>
                );
              })}
            </ScrollView>

            <Text style={styles.footerHint}>
              Tap outside or Done to return to the table.
            </Text>
          </ScrollView>
        </View>
      </View>
    </AppModal>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 620,
    maxHeight: '88%',
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  kicker: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.0,
    marginBottom: 2,
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
  },
  content: {
    padding: 16,
    gap: 12,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  summaryTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  summaryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  summaryTitle: {
    color: THEME.goldLight,
    fontSize: 14,
    fontWeight: '900',
  },
  summarySub: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  ptsPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  ptsPillActive: {
    backgroundColor: THEME.accentEmeraldSubtleStrong,
    borderColor: THEME.accentEmerald,
  },
  ptsPillMuted: {
    backgroundColor: THEME.bgCard,
    borderColor: THEME.borderStrong,
  },
  ptsPillText: {
    fontSize: 13,
    fontWeight: '800',
  },
  ptsPillTextActive: {
    color: THEME.accentEmeraldText,
  },
  ptsPillTextMuted: {
    color: THEME.textSecondary,
  },
  sectionLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  cardsScrollRow: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 4,
  },
  cardSlotPressable: {
    alignItems: 'center',
  },
  cardSlotPressed: {
    opacity: 0.82,
  },
  cardSlotInner: {
    alignItems: 'center',
    gap: 4,
  },
  orderPill: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  orderPillLead: {
    borderColor: THEME.borderGold,
    backgroundColor: THEME.goldSubtle,
  },
  orderText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  orderTextLead: {
    color: THEME.goldLight,
  },
  playerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  playerName: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  playerNameWinner: {
    color: THEME.goldLight,
    fontWeight: '900',
  },
  cardPts: {
    fontSize: 12,
    fontWeight: '800',
  },
  cardPtsPositive: {
    color: THEME.accentEmeraldText,
  },
  cardPtsZero: {
    color: THEME.textMuted,
  },
  roleSlot: {
    minHeight: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerHint: {
    color: THEME.textMuted,
    fontSize: 12.5,
    textAlign: 'center',
    marginTop: 2,
  },
});
