import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getPlayerAvatarId, getPlayerRating, getSeatType } from '../../engine/bots';
import { objectName } from '../../engine/grammar';
import { GameState, PlayerConfig } from '../../engine/types';
import { THEME } from '../../theme/colors';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { RoleBadge, RoleIcon } from './RoleBadge';

interface PlayerSeatBadgeProps {
  player: PlayerConfig;
  state: GameState;
  viewerSeat?: number;
  compact?: boolean;
  ultraCompact?: boolean;
  slim?: boolean;
  showPillsInSlim?: boolean;
  isThinking?: boolean;
  isPartnerSuspect?: boolean;
  canToggleSuspect?: boolean;
  onToggleSuspect?: (seat: number) => void;
  onHoverChange?: (seat: number, hovered: boolean) => void;
  width?: number;
}

function areBadgePropsEqual(prev: PlayerSeatBadgeProps, next: PlayerSeatBadgeProps): boolean {
  if (
    prev.player !== next.player ||
    prev.viewerSeat !== next.viewerSeat ||
    prev.compact !== next.compact ||
    prev.ultraCompact !== next.ultraCompact ||
    prev.slim !== next.slim ||
    Boolean(prev.showPillsInSlim) !== Boolean(next.showPillsInSlim) ||
    prev.isThinking !== next.isThinking ||
    Boolean(prev.isPartnerSuspect) !== Boolean(next.isPartnerSuspect) ||
    Boolean(prev.canToggleSuspect) !== Boolean(next.canToggleSuspect) ||
    prev.onToggleSuspect !== next.onToggleSuspect ||
    prev.onHoverChange !== next.onHoverChange ||
    prev.width !== next.width
  ) {
    return false;
  }
  const seat = prev.player.seat;
  const a = prev.state;
  const b = next.state;
  return (
    a.phase === b.phase &&
    (a.turnSeat === seat) === (b.turnSeat === seat) &&
    (a.dealerSeat === seat) === (b.dealerSeat === seat) &&
    (a.pickerSeat === seat) === (b.pickerSeat === seat) &&
    (a.partnerSeat === seat) === (b.partnerSeat === seat) &&
    a.partnerRevealed === b.partnerRevealed &&
    a.goingAlone === b.goingAlone &&
    (a.crackedBySeat === seat) === (b.crackedBySeat === seat) &&
    a.scores[seat] === b.scores[seat] &&
    a.trickPoints[seat] === b.trickPoints[seat] &&
    a.trickCounts[seat] === b.trickCounts[seat] &&
    (a.hands[seat]?.length ?? 0) === (b.hands[seat]?.length ?? 0)
  );
}

export const PlayerSeatBadge = React.memo(function PlayerSeatBadge({
  player,
  state,
  viewerSeat = 0,
  compact = false,
  ultraCompact = false,
  slim = false,
  showPillsInSlim = false,
  isThinking = false,
  isPartnerSuspect = false,
  canToggleSuspect = false,
  onToggleSuspect,
  onHoverChange,
  width,
}: PlayerSeatBadgeProps) {
  const seat = player.seat;
  const isTurn =
    state.turnSeat === seat &&
    state.phase !== 'hand-over' &&
    state.phase !== 'trick-over';
  const isDealer = state.dealerSeat === seat;
  const isPicker = state.pickerSeat === seat;
  const isKnownPartner =
    !state.goingAlone &&
    state.partnerSeat === seat &&
    (state.partnerRevealed || seat === viewerSeat);
  const isCracker = state.crackedBySeat === seat;
  const score = state.scores[seat] ?? 0;
  const trickPts = state.trickPoints[seat] ?? 0;
  const trickCnt = state.trickCounts[seat] ?? 0;
  const cardsLeft = state.hands[seat]?.length ?? 0;

  const avatarId = getPlayerAvatarId(player);
  const rating = getPlayerRating(player);
  const seatType = getSeatType(player);
  const avatarSize = ultraCompact ? 18 : slim ? (showPillsInSlim ? 24 : 26) : compact ? 32 : 40;
  const isInteractive = Boolean(canToggleSuspect && onToggleSuspect);
  const avatarConnectionStatus = seatType === 'bot' ? undefined : player.connectionStatus;

  const badgeCardStyle = [
    styles.badge,
    compact && styles.badgeCompact,
    slim && styles.badgeSlim,
    ultraCompact && styles.badgeUltraCompact,
    width !== undefined && { width },
    isTurn && styles.activeTurn,
    isPicker && !isTurn && styles.pickerBorder,
    isPartnerSuspect && !isTurn && styles.suspectBorder,
  ];

  const rolePills = (
    <View style={[styles.pillRow, (ultraCompact || slim) && styles.pillRowCompact]}>
      {isDealer && (
        <View style={[styles.pill, styles.pillDealer]}>
          <Text style={styles.pillTextDark}>D</Text>
        </View>
      )}
      {isPicker && (
        <View style={[styles.pill, styles.pillPicker]}>
          <RoleIcon role="picker" size={ultraCompact ? 8 : 9} color="#1F1E1C" />
          <Text style={styles.pillTextDark}>
            {ultraCompact || slim
              ? state.goingAlone
                ? 'SOLO'
                : 'PICK'
              : state.goingAlone
                ? 'ALONE'
                : 'PICKER'}
          </Text>
        </View>
      )}
      {isKnownPartner && (
        <View style={[styles.pill, styles.pillPartner]}>
          <RoleIcon role="partner" size={ultraCompact ? 8 : 9} color="#FFFFFF" />
          <Text style={styles.pillTextLight}>
            {ultraCompact || slim
              ? 'PART'
              : state.partnerRevealed
                ? 'PARTNER'
                : 'SECRET'}
          </Text>
        </View>
      )}
      {isPartnerSuspect ? (
        <RoleBadge
          role="suspect"
          label={ultraCompact || slim ? undefined : 'Partner?'}
          compact={ultraCompact || slim}
        />
      ) : canToggleSuspect ? (
        <RoleBadge role="suspect" compact muted />
      ) : null}
      {isCracker && (
        <View style={[styles.pill, styles.pillCrack]}>
          <Text style={styles.pillTextLight}>2x</Text>
        </View>
      )}
    </View>
  );

  // Compact 3-row layout for narrow phones: avatar + name + score on top, stats below, reserved role pills
  const badgeContent = ultraCompact ? (
    <View style={styles.stackedCol}>
      <View style={styles.stackedTopRow}>
        <PlayerAvatar
          avatarId={avatarId}
          size={avatarSize}
          active={isTurn}
          connectionStatus={avatarConnectionStatus}
        />
        <Text style={styles.nameStacked} numberOfLines={1}>
          {player.name}
        </Text>
        <Text
          style={[
            styles.score,
            styles.scoreStacked,
            score > 0 ? styles.scorePos : score < 0 ? styles.scoreNeg : null,
          ]}
          numberOfLines={1}
        >
          {score > 0 ? `+${score}` : score}
        </Text>
      </View>

      <View style={styles.stackedStatsRow}>
        <Text style={styles.statsStacked} numberOfLines={1}>
          {isThinking ? '…' : `${trickCnt}T·${trickPts}p`}
        </Text>
        {!player.isHuman && (
          <Text style={styles.cardsStacked} numberOfLines={1}>
            {cardsLeft}🂠
          </Text>
        )}
      </View>

      {rolePills}
    </View>
  ) : (
    <View style={[styles.plateRow, slim && styles.plateRowSlim]}>
      <PlayerAvatar
        avatarId={avatarId}
        size={avatarSize}
        active={isTurn}
        badge={
          slim
            ? undefined
            : seatType === 'bot'
              ? 'BOT'
              : seat === viewerSeat
                ? 'YOU'
                : 'HUMAN'
        }
        connectionStatus={avatarConnectionStatus}
      />

      <View style={styles.infoCol}>
        <View style={[styles.topRow, slim && styles.topRowSlim]}>
          <Text style={[styles.name, slim && styles.nameSlim]} numberOfLines={1}>
            {player.name}
          </Text>
          {slim && showPillsInSlim && (
            <View style={styles.inlinePillsWrap}>
              {isDealer && (
                <View style={[styles.pill, styles.pillDealer]}>
                  <Text style={styles.pillTextDark}>D</Text>
                </View>
              )}
              {isPicker && (
                <View style={[styles.pill, styles.pillPicker]}>
                  <RoleIcon role="picker" size={8} color="#1F1E1C" />
                  <Text style={styles.pillTextDark}>
                    {state.goingAlone ? 'SOLO' : 'PICK'}
                  </Text>
                </View>
              )}
              {isKnownPartner && (
                <View style={[styles.pill, styles.pillPartner]}>
                  <RoleIcon role="partner" size={8} color="#FFFFFF" />
                  <Text style={styles.pillTextLight}>PART</Text>
                </View>
              )}
              {isCracker && (
                <View style={[styles.pill, styles.pillCrack]}>
                  <Text style={styles.pillTextLight}>2x</Text>
                </View>
              )}
            </View>
          )}
          <Text
            style={[
              styles.score,
              slim && styles.scoreSlim,
              score > 0 ? styles.scorePos : score < 0 ? styles.scoreNeg : null,
            ]}
            numberOfLines={1}
          >
            {score > 0 ? `+${score}` : score}
          </Text>
        </View>

        <View style={[styles.subRow, slim && styles.subRowSlim]}>
          {!slim && (
            <Text style={styles.ratingText} numberOfLines={1}>
              ({rating})
            </Text>
          )}
          {isThinking && !slim ? (
            <Text style={styles.thinkingText} numberOfLines={1}>
              thinking…
            </Text>
          ) : (
            <Text
              style={[styles.metaText, slim && styles.metaTextSlim]}
              numberOfLines={1}
            >
              {slim ? `${trickCnt}T·${trickPts}p` : `${trickCnt}T · ${trickPts}p`}
            </Text>
          )}
          {!player.isHuman && (
            <Text style={[styles.cardsLeft, slim && styles.metaTextSlim]} numberOfLines={1}>
              {cardsLeft}🂠
            </Text>
          )}
        </View>

        {!slim && rolePills}
      </View>
    </View>
  );

  return (
    <View
      style={styles.outerWrap}
      onPointerEnter={onHoverChange ? () => onHoverChange(seat, true) : undefined}
      onPointerLeave={onHoverChange ? () => onHoverChange(seat, false) : undefined}
    >
      {isInteractive ? (
        <Pressable
          onPress={() => onToggleSuspect?.(seat)}
          style={({ pressed }) => [badgeCardStyle, pressed && styles.badgePressed]}
          accessibilityRole="button"
          accessibilityLabel={
            isPartnerSuspect
              ? `Remove partner suspect mark from ${objectName(player.name)}`
              : `Mark ${objectName(player.name)} as a partner suspect`
          }
          accessibilityState={{ selected: Boolean(isPartnerSuspect) }}
        >
          {badgeContent}
        </Pressable>
      ) : (
        <View style={badgeCardStyle}>{badgeContent}</View>
      )}
    </View>
  );
}, areBadgePropsEqual);

const styles = StyleSheet.create({
  outerWrap: {
    alignItems: 'center',
    position: 'relative',
  },
  badge: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 11,
    paddingHorizontal: 8,
    paddingVertical: 6,
    width: 184,
    height: 70,
    justifyContent: 'center',
  },
  badgeCompact: {
    width: 142,
    height: 62,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  badgeSlim: {
    height: 40,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 9,
  },
  badgeUltraCompact: {
    height: 56,
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderRadius: 9,
  },
  activeTurn: {
    borderColor: THEME.gold,
    backgroundColor: THEME.bgCardElevated,
    shadowColor: THEME.gold,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 7,
    elevation: 6,
  },
  pickerBorder: {
    borderColor: 'rgba(247, 198, 49, 0.55)',
  },
  suspectBorder: {
    borderColor: 'rgba(45, 212, 191, 0.42)',
  },
  badgePressed: {
    opacity: 0.85,
  },
  stackedCol: {
    flex: 1,
    justifyContent: 'space-between',
    gap: 1,
  },
  stackedTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
    height: 19,
  },
  scoreStacked: {
    fontSize: 10.5,
    flexShrink: 0,
    fontVariant: ['tabular-nums'],
  },
  nameStacked: {
    color: THEME.textPrimary,
    fontSize: 10.5,
    fontWeight: '800',
    lineHeight: 13,
    flex: 1,
    minWidth: 0,
  },
  inlinePillsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    flexShrink: 0,
  },
  stackedStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
    height: 13,
  },
  statsStacked: {
    color: THEME.textSecondary,
    fontSize: 9.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  cardsStacked: {
    color: THEME.textMuted,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
  },
  plateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  plateRowSlim: {
    gap: 5,
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
  },
  topRow: {
    height: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
  },
  topRowSlim: {
    height: 15,
  },
  name: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  nameSlim: {
    fontSize: 11.5,
  },
  score: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  scoreSlim: {
    fontSize: 11,
  },
  scorePos: {
    color: THEME.chessGreenLight,
  },
  scoreNeg: {
    color: '#F87171',
  },
  subRow: {
    height: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 1,
    overflow: 'hidden',
  },
  subRowSlim: {
    height: 13,
    marginTop: 1,
    gap: 3,
  },
  ratingText: {
    color: THEME.textMuted,
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  thinkingText: {
    color: THEME.goldLight,
    fontSize: 10,
    fontWeight: '700',
    fontStyle: 'italic',
    flexShrink: 1,
  },
  metaText: {
    color: THEME.textSecondary,
    fontSize: 10.5,
    fontWeight: '600',
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  metaTextSlim: {
    fontSize: 9.5,
  },
  cardsLeft: {
    color: THEME.textMuted,
    fontSize: 10.5,
    marginLeft: 'auto',
    fontVariant: ['tabular-nums'],
  },
  pillRow: {
    height: 17,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    overflow: 'hidden',
    gap: 3,
    marginTop: 2,
  },
  pillRowCompact: {
    height: 14,
    marginTop: 1,
    gap: 2,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    paddingHorizontal: 4.5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  pillDealer: {
    backgroundColor: '#E5E7EB',
  },
  pillPicker: {
    backgroundColor: THEME.gold,
  },
  pillPartner: {
    backgroundColor: THEME.chessGreenDark,
  },
  pillCrack: {
    backgroundColor: THEME.crimson,
  },
  pillTextDark: {
    color: '#1F1E1C',
    fontSize: 8,
    fontWeight: '900',
  },
  pillTextLight: {
    color: '#FFFFFF',
    fontSize: 8,
    fontWeight: '900',
  },
});
