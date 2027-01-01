import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getPlayerAvatarId, getSeatType } from '../../engine/bots';
import { objectName } from '../../engine/grammar';
import { canSeatSeeGoingAlone } from '../../engine/rules';
import { formatSeatActOrderLabel, getSeatActOrder } from '../../engine/tableRoles';
import { GameState, PlayerConfig } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { MiniCardIcon } from '../cards/SuitIcon';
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
  /** Override displayed remaining card count for online games where opponent hands are empty. */
  cardsLeftOverride?: number;
  /** Seconds remaining in disconnected player's 60s grace bank. */
  disconnectSecondsLeft?: number | null;
  /** True when a bot temporarily replaced a disconnected human. */
  botReplacedHuman?: boolean;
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
    prev.width !== next.width ||
    prev.cardsLeftOverride !== next.cardsLeftOverride ||
    prev.disconnectSecondsLeft !== next.disconnectSecondsLeft ||
    Boolean(prev.botReplacedHuman) !== Boolean(next.botReplacedHuman)
  ) {
    return false;
  }
  const seat = prev.player.seat;
  const a = prev.state;
  const b = next.state;
  const prevOrder = getSeatActOrder(a, seat);
  const nextOrder = getSeatActOrder(b, seat);
  return (
    a.phase === b.phase &&
    (a.turnSeat === seat) === (b.turnSeat === seat) &&
    (a.dealerSeat === seat) === (b.dealerSeat === seat) &&
    (a.pickerSeat === seat) === (b.pickerSeat === seat) &&
    (a.partnerSeat === seat) === (b.partnerSeat === seat) &&
    a.partnerRevealed === b.partnerRevealed &&
    a.goingAlone === b.goingAlone &&
    (a.crackedBySeat === seat) === (b.crackedBySeat === seat) &&
    (a.blitzedBySeat === seat) === (b.blitzedBySeat === seat) &&
    a.scores[seat] === b.scores[seat] &&
    a.trickPoints[seat] === b.trickPoints[seat] &&
    a.trickCounts[seat] === b.trickCounts[seat] &&
    (a.hands[seat]?.length ?? 0) === (b.hands[seat]?.length ?? 0) &&
    prevOrder?.position === nextOrder?.position &&
    prevOrder?.total === nextOrder?.total &&
    prevOrder?.status === nextOrder?.status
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
  cardsLeftOverride,
  disconnectSecondsLeft,
  botReplacedHuman,
}: PlayerSeatBadgeProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const seat = player.seat;
  const isTurn =
    state.turnSeat === seat &&
    state.phase !== 'hand-over' &&
    state.phase !== 'trick-over';
  const isDealer = state.dealerSeat === seat;
  const isPicker = state.pickerSeat === seat;
  const showsGoingAlone = canSeatSeeGoingAlone(state, viewerSeat);
  const isKnownPartner =
    !state.goingAlone &&
    state.partnerSeat === seat &&
    (state.partnerRevealed || seat === viewerSeat);
  const isCracker = state.crackedBySeat === seat;
  const isBlitzer = state.blitzedBySeat === seat;
  const score = state.scores[seat] ?? 0;
  const trickPts = state.trickPoints[seat] ?? 0;
  const trickCnt = state.trickCounts[seat] ?? 0;
  const cardsLeft = cardsLeftOverride ?? state.hands[seat]?.length ?? 0;
  const actOrder = getSeatActOrder(state, seat);

  const actOrderBadge = actOrder ? (
    <View
      testID={`act-order-${seat}`}
      role="img"
      accessibilityLabel={formatSeatActOrderLabel(actOrder)}
      style={[
        styles.actOrderBadge,
        ultraCompact && styles.actOrderBadgeUltra,
        actOrder.status === 'current'
          ? styles.actOrderCurrent
          : actOrder.status === 'acted'
            ? styles.actOrderActed
            : styles.actOrderUpcoming,
      ]}
    >
      <Text
        style={[
          styles.actOrderText,
          ultraCompact && styles.actOrderTextUltra,
          actOrder.status === 'current'
            ? styles.actOrderTextCurrent
            : actOrder.status === 'acted'
              ? styles.actOrderTextActed
              : styles.actOrderTextUpcoming,
        ]}
        numberOfLines={1}
      >
        {actOrder.position}
      </Text>
    </View>
  ) : null;

  const dealerButton = isDealer ? (
    <View
      testID={`dealer-button-${seat}`}
      role="img"
      accessibilityLabel="Dealer"
      pointerEvents="none"
      style={[
        styles.dealerButton,
        (ultraCompact || slim) && styles.dealerButtonCompact,
      ]}
    >
      <Text
        style={[
          styles.dealerButtonText,
          (ultraCompact || slim) && styles.dealerButtonTextCompact,
        ]}
      >
        D
      </Text>
    </View>
  ) : null;

  const avatarId = getPlayerAvatarId(player);
  const seatType = getSeatType(player);
  const avatarSize = ultraCompact ? 24 : slim ? 26 : compact ? 32 : 40;
  const isInteractive = Boolean(canToggleSuspect && onToggleSuspect);
  const avatarConnectionStatus = seatType === 'bot' ? undefined : player.connectionStatus;

  const badgeCardStyle = [
    styles.badge,
    compact && styles.badgeCompact,
    slim && styles.badgeSlim,
    ultraCompact && styles.badgeUltraCompact,
    width !== undefined && { width },
    isTurn && styles.activeTurn,
    isPicker && styles.pickerHighlight,
    isKnownPartner && styles.partnerHighlight,
    isPicker && !isTurn && styles.pickerBorder,
    isKnownPartner && !isTurn && styles.partnerBorder,
    isPartnerSuspect && !isTurn && !isPicker && !isKnownPartner && styles.suspectBorder,
  ];

  const rolePills = (
    <View style={[styles.pillRow, (ultraCompact || slim) && styles.pillRowCompact]}>
      {isPicker && (
        <View style={[styles.pill, styles.pillPicker]}>
          <RoleIcon role="picker" size={ultraCompact ? 8 : 9} color={THEME.textOnGold} />
          <Text style={styles.pillTextDark}>
            {ultraCompact || slim
              ? showsGoingAlone
                ? 'SOLO'
                : 'PICK'
              : showsGoingAlone
                ? 'ALONE'
                : 'PICKER'}
          </Text>
        </View>
      )}
      {isKnownPartner && (
        <View style={[styles.pill, styles.pillPartner]}>
          <RoleIcon role="partner" size={ultraCompact ? 8 : 9} color={THEME.textOnAccent} />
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
      {isBlitzer && (
        <View style={[styles.pill, styles.pillPicker]}>
          <Text style={styles.pillTextDark}>BLITZ 2x</Text>
        </View>
      )}
      {isCracker && (
        <View style={[styles.pill, styles.pillCrack]}>
          <Text style={styles.pillTextLight}>2x</Text>
        </View>
      )}
      {disconnectSecondsLeft !== null && disconnectSecondsLeft !== undefined && (
        <View style={[styles.pill, styles.pillDisconnect]}>
          <Text style={styles.pillTextLight}>Away {disconnectSecondsLeft}s</Text>
        </View>
      )}
      {botReplacedHuman && (
        <View style={[styles.pill, styles.pillBotSub]}>
          <Text style={styles.pillTextDark}>BOT SUB</Text>
        </View>
      )}
    </View>
  );

  // Full-width unmistakable role banner for mobile opponent badges
  const mobileRoleBanner = isPicker ? (
    <View style={[styles.mobileRoleBanner, styles.pillPicker]}>
      <RoleIcon role="picker" size={10.5} color={THEME.textOnGold} />
      <Text style={styles.mobileRoleTextDark} numberOfLines={1}>
        {showsGoingAlone ? 'ALONE' : 'PICKER'}
      </Text>
    </View>
  ) : isKnownPartner ? (
    <View style={[styles.mobileRoleBanner, styles.pillPartner]}>
      <RoleIcon role="partner" size={10.5} color={THEME.textOnAccent} />
      <Text style={styles.mobileRoleTextLight} numberOfLines={1}>
        {state.partnerRevealed ? 'PARTNER' : 'SECRET'}
      </Text>
    </View>
  ) : isCracker ? (
    <View
      style={[styles.mobileRoleBanner, styles.pillCrack]}
      testID={`opponent-crack-banner-${seat}`}
    >
      <Text style={styles.mobileRoleTextLight} numberOfLines={1}>
        CRACK 2x
      </Text>
    </View>
  ) : isPartnerSuspect ? (
    <View style={[styles.mobileRoleBanner, styles.pillSuspect]}>
      <RoleIcon role="suspect" size={10.5} color={THEME.coachTealText} />
      <Text style={styles.mobileRoleTextSuspect} numberOfLines={1}>
        Partner?
      </Text>
    </View>
  ) : canToggleSuspect ? (
    <View style={[styles.mobileRoleBanner, styles.pillSuspectMuted]}>
      <RoleIcon role="suspect" size={10} color={THEME.textMuted} />
      <Text style={styles.mobileRoleTextMuted} numberOfLines={1}>
        Suspect?
      </Text>
    </View>
  ) : (
    <View style={styles.mobileRoleSpacer} />
  );

  // Readable 3-row layout for narrow phones: avatar + stacked name/score, stats + D/2x chips, full-width role banner
  const badgeContent = ultraCompact ? (
    <View style={styles.stackedCol}>
      <View style={styles.stackedTopRow}>
        <PlayerAvatar
          avatarId={avatarId}
          size={avatarSize}
          active={isTurn}
          connectionStatus={avatarConnectionStatus}
        />
        <View style={styles.stackedIdentityCol}>
          <Text
            style={styles.nameStacked}
            numberOfLines={1}
            testID={`opponent-name-${seat}`}
          >
            {player.name}
          </Text>
          <View style={styles.stackedScoreRow}>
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
            {actOrderBadge}
          </View>
        </View>
      </View>

      <View style={styles.stackedStatsRow}>
        <Text
          style={[styles.statsStacked, isThinking && styles.thinkingStacked]}
          numberOfLines={1}
          testID={`opponent-stats-${seat}`}
        >
          {isThinking ? 'Thinking' : `${trickCnt}T·${trickPts}p`}
        </Text>
        <View style={styles.stackedRightChips}>
          {disconnectSecondsLeft !== null && disconnectSecondsLeft !== undefined && (
            <View style={[styles.miniChip, styles.pillDisconnect]}>
              <Text style={styles.miniChipTextLight}>Away {disconnectSecondsLeft}s</Text>
            </View>
          )}
          {botReplacedHuman && (
            <View style={[styles.miniChip, styles.pillBotSub]}>
              <Text style={styles.miniChipTextDark}>SUB</Text>
            </View>
          )}
          {(!player.isHuman || (cardsLeftOverride !== undefined && seat !== viewerSeat)) && (
            <View
              style={styles.cardsLeftRow}
              role="img"
              accessibilityLabel={`${cardsLeft} ${cardsLeft === 1 ? 'card' : 'cards'} left`}
            >
              <Text style={styles.cardsStacked} numberOfLines={1}>
                {cardsLeft}
              </Text>
              <MiniCardIcon size={11} color={THEME.textSecondary} />
            </View>
          )}
        </View>
      </View>

      {mobileRoleBanner}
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
              {isPicker && (
                <View style={[styles.pillLg, styles.pillPicker]}>
                  <RoleIcon role="picker" size={10.5} color={THEME.textOnGold} />
                  <Text style={styles.pillTextDarkLg}>
                    {showsGoingAlone ? 'ALONE' : 'PICKER'}
                  </Text>
                </View>
              )}
              {isKnownPartner && (
                <View style={[styles.pillLg, styles.pillPartner]}>
                  <RoleIcon role="partner" size={10.5} color={THEME.textOnAccent} />
                  <Text style={styles.pillTextLightLg}>PARTNER</Text>
                </View>
              )}
              {isBlitzer && (
        <View style={[styles.pill, styles.pillPicker]}>
          <Text style={styles.pillTextDark}>BLITZ 2x</Text>
        </View>
      )}
      {isCracker && (
                <View style={[styles.pillLg, styles.pillCrack]}>
                  <Text style={styles.pillTextLightLg}>2x</Text>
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
          {isThinking && !slim ? (
            <Text style={styles.thinkingText} numberOfLines={1}>
              thinking…
            </Text>
          ) : (
            <Text
              style={[styles.metaText, slim && styles.metaTextSlim]}
              numberOfLines={1}
            >
              {`${trickCnt}T·${trickPts}p`}
            </Text>
          )}
          <View style={styles.subRowRightGroup}>
            {(!player.isHuman || (cardsLeftOverride !== undefined && seat !== viewerSeat)) && (
              <View
                style={styles.cardsLeftRow}
                role="img"
                accessibilityLabel={`${cardsLeft} ${cardsLeft === 1 ? 'card' : 'cards'} left`}
              >
                <Text style={[styles.cardsLeft, slim && styles.metaTextSlim]} numberOfLines={1}>
                  {cardsLeft}
                </Text>
                <MiniCardIcon size={slim ? 10.5 : 12} color={THEME.textSecondary} />
              </View>
            )}
            {actOrderBadge}
          </View>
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
          aria-pressed={Boolean(isPartnerSuspect)}
        >
          {badgeContent}
        </Pressable>
      ) : (
        <View style={badgeCardStyle}>{badgeContent}</View>
      )}
      {dealerButton}
    </View>
  );
}, areBadgePropsEqual);

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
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
    height: 76,
    justifyContent: 'center',
  },
  badgeCompact: {
    width: 142,
    height: 68,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  badgeSlim: {
    height: 48,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  badgeUltraCompact: {
    height: 76,
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderRadius: 10,
  },
  activeTurn: {
    borderColor: THEME.turnActive,
    borderWidth: 2,
    backgroundColor: THEME.bgCardElevated,
    shadowColor: THEME.turnActive,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.55,
    shadowRadius: 8,
    elevation: 6,
  },
  pickerHighlight: {
    backgroundColor: THEME.goldSubtle,
  },
  partnerHighlight: {
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  pickerBorder: {
    borderColor: THEME.gold,
    borderWidth: 2,
  },
  partnerBorder: {
    borderColor: THEME.accentEmerald,
    borderWidth: 2,
  },
  suspectBorder: {
    borderColor: THEME.coachBorder,
  },
  badgePressed: {
    opacity: 0.85,
  },
  stackedCol: {
    flex: 1,
    justifyContent: 'space-between',
    gap: 1.5,
  },
  stackedTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
  },
  stackedIdentityCol: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  stackedScoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
    height: 14,
  },
  scoreStacked: {
    fontSize: 11.5,
    lineHeight: 13,
    fontVariant: ['tabular-nums'],
  },
  nameStacked: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 14,
  },
  stackedRightChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    flexShrink: 0,
  },
  miniChip: {
    paddingHorizontal: 4,
    paddingVertical: 0.5,
    borderRadius: 4,
    minWidth: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniChipTextDark: {
    color: THEME.textOnGold,
    fontSize: 10,
    fontWeight: '900',
    lineHeight: 13,
  },
  miniChipTextLight: {
    color: THEME.textOnAccent,
    fontSize: 10,
    fontWeight: '900',
    lineHeight: 13,
  },
  mobileRoleBanner: {
    height: 20,
    width: '100%',
    borderRadius: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 3,
  },
  mobileRoleSpacer: {
    height: 20,
    width: '100%',
  },
  mobileRoleTextDark: {
    color: THEME.textOnGold,
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  mobileRoleTextLight: {
    color: THEME.textOnAccent,
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  pillSuspect: {
    backgroundColor: THEME.coachSubtle,
    borderWidth: 1,
    borderColor: THEME.coachBorder,
  },
  pillSuspectMuted: {
    backgroundColor: THEME.neutralTintBg,
    borderWidth: 1,
    borderColor: THEME.neutralTintBorder,
  },
  mobileRoleTextSuspect: {
    color: THEME.coachTealText,
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '800',
  },
  mobileRoleTextMuted: {
    color: THEME.textSecondary,
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '700',
  },
  pillLg: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6.5,
    paddingVertical: 2,
    borderRadius: 6,
  },
  pillTextDarkLg: {
    color: THEME.textOnGold,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.25,
  },
  pillTextLightLg: {
    color: THEME.textOnAccent,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.25,
  },
  inlinePillsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  stackedStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
    height: 15,
  },
  statsStacked: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    lineHeight: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  thinkingStacked: {
    color: THEME.turnActiveText,
    fontSize: 10.5,
    fontStyle: 'italic',
  },
  subRowRightGroup: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  actOrderBadge: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actOrderBadgeUltra: {
    minWidth: 14,
    height: 14,
    paddingHorizontal: 2,
    borderRadius: 7,
  },
  actOrderCurrent: {
    backgroundColor: THEME.turnActiveSubtle,
    borderColor: THEME.turnActiveBorder,
  },
  actOrderUpcoming: {
    backgroundColor: THEME.bgInset,
    borderColor: THEME.borderDefault,
  },
  actOrderActed: {
    backgroundColor: THEME.bgCard,
    borderColor: THEME.borderSubtle,
  },
  actOrderText: {
    fontSize: 10,
    lineHeight: 12,
    fontVariant: ['tabular-nums'],
  },
  actOrderTextUltra: {
    fontSize: 9,
    lineHeight: 11,
  },
  actOrderTextCurrent: {
    color: THEME.turnActiveText,
    fontWeight: '900',
  },
  actOrderTextUpcoming: {
    color: THEME.textSecondary,
    fontWeight: '700',
  },
  actOrderTextActed: {
    color: THEME.textMuted,
    fontWeight: '600',
  },
  dealerButton: {
    position: 'absolute',
    top: -4,
    left: -4,
    width: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: THEME.badgeDealerBg,
    borderWidth: 1.5,
    borderColor: THEME.bgDeep,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  dealerButtonCompact: {
    top: -2,
    left: -2,
    width: 15,
    height: 15,
    borderRadius: 8,
  },
  dealerButtonText: {
    color: THEME.textOnGold,
    fontSize: 9.5,
    lineHeight: 11,
    fontWeight: '900',
  },
  dealerButtonTextCompact: {
    fontSize: 9,
    lineHeight: 10,
  },
  cardsLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  cardsStacked: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    lineHeight: 14,
    fontWeight: '700',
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
    height: 19,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
  },
  topRowSlim: {
    height: 19,
  },
  name: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '800',
    flexShrink: 1,
  },
  nameSlim: {
    fontSize: 13.5,
  },
  score: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  scoreSlim: {
    fontSize: 13,
  },
  scorePos: {
    color: THEME.accentEmeraldText,
  },
  scoreNeg: {
    color: THEME.dangerText,
  },
  subRow: {
    height: 17,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 1,
    overflow: 'hidden',
  },
  subRowSlim: {
    height: 16,
    marginTop: 1,
    gap: 3,
  },
  thinkingText: {
    color: THEME.turnActiveText,
    fontSize: 11.5,
    fontWeight: '700',
    fontStyle: 'italic',
    flexShrink: 1,
  },
  metaText: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  metaTextSlim: {
    fontSize: 12,
  },
  cardsLeft: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  pillRow: {
    height: 19,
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
  pillPicker: {
    backgroundColor: THEME.gold,
  },
  pillPartner: {
    backgroundColor: THEME.actionPrimary,
  },
  pillCrack: {
    backgroundColor: THEME.dangerAction,
  },
  pillDisconnect: {
    backgroundColor: THEME.dangerAction,
  },
  pillBotSub: {
    backgroundColor: THEME.gold,
  },
  pillTextDark: {
    color: THEME.textOnGold,
    fontSize: 9.5,
    fontWeight: '900',
  },
  pillTextLight: {
    color: THEME.textOnAccent,
    fontSize: 9.5,
    fontWeight: '900',
  },
});
