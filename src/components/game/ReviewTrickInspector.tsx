import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { formatCardShort } from '../../engine/cards';
import { TrickReviewSnapshot } from '../../engine/coachReview';
import { objectName, pluralize } from '../../engine/grammar';
import { SeatSuspicionSummary, SuspicionTell } from '../../engine/suspicion';
import {
  DeckColorMode,
  DeckStyleId,
  GameState,
  MoveReviewEntry,
} from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { SvgCard } from '../cards/SvgCard';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';
import { MoveBadge } from './MoveBadge';
import { RoleBadge } from './RoleBadge';

interface ReviewTrickInspectorProps {
  snapshot: TrickReviewSnapshot;
  state: GameState;
  reviewEntries: readonly MoveReviewEntry[];
  deckStyle: DeckStyleId;
  colorMode?: DeckColorMode;
  showTrumpBadges: boolean;
  showPointBadges?: boolean;
  onBack: () => void;
  onSelectTrick: (trickNumber: number) => void;
}

export const ReviewTrickInspector = React.memo(function ReviewTrickInspector({
  snapshot,
  state,
  reviewEntries,
  deckStyle,
  colorMode = '4-color',
  showTrumpBadges,
  showPointBadges = true,
  onBack,
  onSelectTrick,
}: ReviewTrickInspectorProps) {
  const { theme: THEME, moveClassStyle: MOVE_CLASS_STYLE } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const isMobile = width < 600;
  const trickCardWidth = isMobile ? 54 : 68;
  const handCardWidth = isMobile ? 48 : 58;

  const { trick, entry, trickNumber, totalTricks } = snapshot;
  const canPrev = trickNumber > 1;
  const canNext = trickNumber < totalTricks && trickNumber < state.completedTricks.length;

  const reviewByTrick = new Map<number, MoveReviewEntry>();
  for (const r of reviewEntries) {
    if (r.phase === 'playing' && !reviewByTrick.has(r.trickNumber)) {
      reviewByTrick.set(r.trickNumber, r);
    }
  }

  const eqIds = entry?.playContext?.equivalentBestCardIds ?? [];
  const suspicion = snapshot.suspicion;
  const currentTells = suspicion?.currentTrickTells ?? [];
  const priorNotableSeats: SeatSuspicionSummary[] =
    suspicion && suspicion.partnerUnrevealedAtStart
      ? Object.values(suspicion.priorBySeat).filter(
          (s) =>
            s.level === 'high' ||
            s.level === 'moderate' ||
            s.level === 'cleared' ||
            s.level === 'low',
        )
      : [];
  const hasSuspicionPanel = currentTells.length > 0 || priorNotableSeats.length > 0;
  const timingBySeat = new Map<number, (typeof snapshot.plays)[number]['timing']>();
  for (const p of snapshot.plays) {
    timingBySeat.set(p.seat, p.timing);
  }

  const getTellPillStyle = (tell: SuspicionTell) => {
    if (tell.kind === 'eliminated-by-defenders') {
      if (tell.level === 'high') {
        return {
          label: 'LIKELY PART',
          badge: 'HIGH',
          bg: THEME.warningSubtle,
          border: THEME.goldAction,
          text: THEME.goldLight,
        };
      }
      return {
        label: 'LIKELY PART',
        badge: 'MOD',
        bg: THEME.goldSubtle,
        border: THEME.borderGold,
        text: THEME.goldLight,
      };
    }
    if (tell.level === 'high') {
      return {
        label: 'HIGH TELL',
        badge: 'HIGH',
        bg: THEME.warningSubtle,
        border: THEME.goldAction,
        text: THEME.goldLight,
      };
    }
    if (tell.level === 'moderate') {
      return {
        label: 'SUSPECT',
        badge: 'MOD',
        bg: THEME.goldSubtle,
        border: THEME.borderGold,
        text: THEME.goldLight,
      };
    }
    if (tell.level === 'cleared') {
      return {
        label: 'NOT PART',
        badge: 'DEF',
        bg: THEME.coachSubtle,
        border: THEME.coachBorder,
        text: THEME.coachTealText,
      };
    }
    return {
      label: 'LIKELY DEF',
      badge: 'DEF',
      bg: THEME.neutralTintBg,
      border: THEME.neutralTintBorder,
      text: THEME.textSecondary,
    };
  };

  const getPriorBadgeStyle = (level: SeatSuspicionSummary['level']) => {
    if (level === 'high') {
      return {
        badge: 'HIGH',
        bg: THEME.warningSubtle,
        border: THEME.goldAction,
        text: THEME.goldLight,
      };
    }
    if (level === 'moderate') {
      return {
        badge: 'MOD',
        bg: THEME.goldSubtle,
        border: THEME.borderGold,
        text: THEME.goldLight,
      };
    }
    if (level === 'cleared') {
      return {
        badge: 'DEF',
        bg: THEME.coachSubtle,
        border: THEME.coachBorder,
        text: THEME.coachTealText,
      };
    }
    return {
      badge: 'LIKELY DEF',
      bg: THEME.neutralTintBg,
      border: THEME.neutralTintBorder,
      text: THEME.textSecondary,
    };
  };

  return (
    <View testID="review-trick-inspector" style={styles.container}>
      {/* Top Navigation Bar */}
      <View style={styles.navBar}>
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Back to move list"
        >
          <Text style={styles.backBtnText}>← Review</Text>
        </Pressable>

        <View style={styles.navCenter}>
          <Text style={styles.navKicker}>
            TRICK {trickNumber}/{totalTricks}
          </Text>
          <SuitText
            text={`Led by ${objectName(snapshot.leadPlayerName)} · ${snapshot.leadSuitLabel}`}
            colorMode={colorMode}
            style={styles.navSub}
          />
        </View>

        <View style={styles.stepperRow}>
          <Pressable
            onPress={() => canPrev && onSelectTrick(trickNumber - 1)}
            disabled={!canPrev}
            style={({ pressed }) => [
              styles.stepBtn,
              !canPrev && styles.stepBtnDisabled,
              pressed && canPrev && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Previous trick"
          >
            <SheepsheadIcon
              name="chevron-left"
              size={14}
              color={canPrev ? THEME.textPrimary : THEME.textMuted}
              decorative
            />
          </Pressable>
          <Pressable
            onPress={() => canNext && onSelectTrick(trickNumber + 1)}
            disabled={!canNext}
            style={({ pressed }) => [
              styles.stepBtn,
              !canNext && styles.stepBtnDisabled,
              pressed && canNext && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Next trick"
          >
            <SheepsheadIcon
              name="chevron-right"
              size={14}
              color={canNext ? THEME.textPrimary : THEME.textMuted}
              decorative
            />
          </Pressable>
        </View>
      </View>

      {/* Quick-Jump Trick Pill Row */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.trickPillsRow}
      >
        {state.completedTricks.map((t) => {
          const isActive = t.number === trickNumber;
          const rEntry = reviewByTrick.get(t.number);
          const dotColor = rEntry ? MOVE_CLASS_STYLE[rEntry.classification].bg : null;
          return (
            <Pressable
              key={t.number}
              onPress={() => onSelectTrick(t.number)}
              style={({ pressed }) => [
                styles.trickPill,
                isActive && styles.trickPillActive,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Inspect Trick ${t.number}`}
              aria-pressed={isActive}
            >
              {dotColor && <View style={[styles.trickPillDot, { backgroundColor: dotColor }]} />}
              <Text style={[styles.trickPillText, isActive && styles.trickPillTextActive]}>
                T{t.number}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Trick Replay Card Row */}
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionLabel}>TRICK PLAY ORDER</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.cardsRow}
        >
          {snapshot.plays.map((play) => {
            let timingLabel: string | null = null;
            let timingBg: string = THEME.bgInset;
            let timingBorder: string = THEME.borderSubtle;
            let timingText: string = THEME.textMuted;

            if (play.timing === 'player') {
              const clsStyle = entry
                ? MOVE_CLASS_STYLE[entry.classification]
                : { bg: THEME.accentEmerald, text: THEME.textOnAccent };
              timingLabel = 'YOUR PLAY';
              timingBg = clsStyle.bg;
              timingBorder = clsStyle.bg;
              timingText = clsStyle.text;
            } else if (play.wasWinningBeforePlayer) {
              timingLabel = 'WINNING';
              timingBg = THEME.goldSubtle;
              timingBorder = THEME.borderGold;
              timingText = THEME.goldLight;
            } else if (play.timing === 'before') {
              timingLabel = 'BEFORE YOU';
              timingBg = THEME.neutralTintBg;
              timingBorder = THEME.neutralTintBorder;
              timingText = THEME.textSecondary;
            } else if (play.isFinalWinner && play.timing === 'after') {
              timingLabel = 'WON';
              timingBg = THEME.goldSubtle;
              timingBorder = THEME.borderGold;
              timingText = THEME.goldLight;
            } else if (play.timing === 'after') {
              timingLabel = 'AFTER';
            } else if (play.isFinalWinner) {
              timingLabel = 'WON';
              timingBg = THEME.goldSubtle;
              timingBorder = THEME.borderGold;
              timingText = THEME.goldLight;
            }

            const roleBadge =
              play.role === 'picker' ? (
                <RoleBadge
                  role="picker"
                  label={state.goingAlone ? 'SOLO' : 'PICK'}
                  compact={isMobile}
                />
              ) : play.role === 'partner' ? (
                <RoleBadge
                  role="partner"
                  label={isMobile ? 'PART' : 'PARTNER'}
                  compact={isMobile}
                  muted={play.wasPartnerHiddenAtDecision}
                />
              ) : null;

            return (
              <View key={`${play.seat}-${play.card.id}`} testID="review-trick-col" style={styles.playCol}>
                <View style={styles.timingSlot}>
                  {timingLabel ? (
                    <View
                      testID="review-trick-timing-badge"
                      style={[
                        styles.timingBadge,
                        { backgroundColor: timingBg, borderColor: timingBorder },
                      ]}
                    >
                      <Text style={[styles.timingText, { color: timingText }]}>
                        {timingLabel}
                      </Text>
                      {timingLabel === 'WON' ? (
                        <SheepsheadIcon name="trick-winner" size={9.5} color={timingText} decorative />
                      ) : null}
                    </View>
                  ) : null}
                </View>

                <Text
                  testID="review-trick-order-tag"
                  style={[
                    styles.orderTag,
                    play.isCardUnder && { color: THEME.goldLight },
                  ]}
                >
                  {play.isCardUnder
                    ? play.orderIndex === 0
                      ? 'LEAD · UNDER'
                      : 'UNDER'
                    : play.orderIndex === 0
                      ? 'LEAD'
                      : `#${play.orderIndex + 1}`}
                </Text>

                <SvgCard
                  card={play.card}
                  deckStyle={deckStyle}
                  colorMode={colorMode}
                  width={trickCardWidth}
                  selected={play.timing === 'player' || play.isFinalWinner}
                  selectedLift={0}
                  showTrumpBadge={showTrumpBadges}
                  showPointBadge={showPointBadges}
                />

                <View style={styles.playerTagRow}>
                  {play.isFinalWinner ? (
                    <SheepsheadIcon name="trick-winner" size={10} color={THEME.goldLight} decorative />
                  ) : null}
                  <Text
                    style={[
                      styles.playerTag,
                      { maxWidth: Math.max(trickCardWidth + (play.isFinalWinner ? 4 : 14), 64) },
                      play.isFinalWinner && styles.playerTagWinner,
                    ]}
                  >
                    {play.playerName}
                  </Text>
                </View>

                <Text
                  style={[
                    styles.ptsTag,
                    play.card.points > 0 ? styles.ptsTagPos : styles.ptsTagZero,
                  ]}
                >
                  {play.card.points > 0 ? `+${play.card.points}p` : '0p'}
                </Text>

                <View style={styles.roleSlot}>
                  {roleBadge}
                  {play.wasPartnerHiddenAtDecision ? (
                    <Text style={styles.hiddenThenText}>HIDDEN THEN</Text>
                  ) : play.revealedPartnerHere ? (
                    <Text style={styles.revealedHereText}>REVEALED</Text>
                  ) : null}
                  {play.suspicionTell
                    ? (() => {
                        const sStyle = getTellPillStyle(play.suspicionTell);
                        return (
                          <View
                            style={[
                              styles.tellCardPill,
                              { backgroundColor: sStyle.bg, borderColor: sStyle.border },
                            ]}
                          >
                            <Text style={[styles.tellCardPillText, { color: sStyle.text }]}>
                              {sStyle.label}
                            </Text>
                          </View>
                        );
                      })()
                    : null}
                </View>
              </View>
            );
          })}
        </ScrollView>
      </View>

      {/* Prior-Play Context Box */}
      <View style={styles.contextBox}>
        <Text style={styles.sectionLabel}>
          {entry ? 'ON THE TABLE BEFORE YOUR PLAY' : 'TRICK BREAKDOWN'}
        </Text>

        {entry && snapshot.playerWasLeading ? (
          <Text style={styles.contextLeadText}>
            You led Trick {trickNumber} (0 pts on the table when you acted).
          </Text>
        ) : snapshot.playsBefore.length > 0 ? (
          <View style={styles.priorList}>
            {snapshot.playsBefore.map((p) => {
              const roleStr =
                p.role === 'picker'
                  ? state.goingAlone
                    ? 'Solo Picker'
                    : 'Picker'
                  : p.role === 'partner'
                    ? p.wasPartnerHiddenAtDecision
                      ? 'Hidden Partner'
                      : 'Partner'
                    : p.role === 'defender'
                      ? 'Defender'
                      : null;

              const prefix = p.orderIndex === 0 ? 'Lead' : `#${p.orderIndex + 1}`;
              const roleLabel = roleStr ? ` (${roleStr})` : '';
              const ptsStr = p.card.points > 0 ? `+${pluralize(p.card.points, 'pt')}` : '0 pts';
              const underTag = p.isCardUnder ? ' [Card Under]' : '';
              const winTag = p.wasWinningBeforePlayer ? ' · Winning before you' : '';

              return (
                <SuitText
                  key={`${p.seat}-${p.card.id}`}
                  text={`${prefix} · ${p.playerName}${roleLabel} played ${formatCardShort(p.card)} (${ptsStr})${underTag}${winTag}`}
                  colorMode={colorMode}
                  style={[
                    styles.priorLine,
                    p.wasWinningBeforePlayer && styles.priorLineWinning,
                  ]}
                />
              );
            })}
            <Text style={styles.priorTotal}>
              Total on table before your turn: {pluralize(snapshot.trickPointsBefore, 'pt')}
            </Text>
          </View>
        ) : null}

        {snapshot.partnerRevealedBefore === false &&
          !state.goingAlone &&
          !state.isLeaster &&
          state.rules.playerCount === 5 && (
            <Text style={styles.hiddenPartnerNote}>
              Note: The secret partner was still unrevealed when you played.
            </Text>
          )}

        <View style={styles.outcomeBar}>
          <SuitText
            text={`Trick result: ${snapshot.winnerName} won with ${snapshot.winningCard ? formatCardShort(snapshot.winningCard) : '—'} (+${pluralize(trick.points, 'pt')}).`}
            colorMode={colorMode}
            style={styles.outcomeText}
          />
        </View>
      </View>

      {/* Reasonable Suspicion / Partner Tells Box */}
      {hasSuspicionPanel && (
        <View style={styles.suspicionBox}>
          <View style={styles.suspicionHeader}>
            <Text style={styles.sectionLabel}>REASONABLE SUSPICION</Text>
            <Text style={styles.suspicionSub}>Based on public play before reveal</Text>
          </View>

          {priorNotableSeats.length > 0 && (
            <View style={styles.suspicionGroup}>
              <Text style={styles.suspicionGroupLabel}>
                ALREADY KNOWN BEFORE TRICK {trickNumber}
              </Text>
              {priorNotableSeats.map((s) => {
                const pStyle = getPriorBadgeStyle(s.level);
                const primary = s.primaryTell;
                const refSuffix =
                  primary && primary.trickNumber > 0
                    ? ` (T${primary.trickNumber})`
                    : '';
                return (
                  <View key={`prior-${s.seat}`} style={styles.suspicionRow}>
                    <View
                      style={[
                        styles.suspicionLevelChip,
                        { backgroundColor: pStyle.bg, borderColor: pStyle.border },
                      ]}
                    >
                      <Text style={[styles.suspicionLevelText, { color: pStyle.text }]}>
                        {pStyle.badge}
                      </Text>
                    </View>
                    <SuitText
                      text={
                        primary
                          ? `${s.playerName}: ${primary.shortLabel}${refSuffix}`
                          : `${s.playerName}: ${s.level}`
                      }
                      colorMode={colorMode}
                      style={styles.suspicionPriorText}
                    />
                  </View>
                );
              })}
            </View>
          )}

          {currentTells.length > 0 && (
            <View style={styles.suspicionGroup}>
              {priorNotableSeats.length > 0 && (
                <Text style={styles.suspicionGroupLabel}>
                  IN TRICK {trickNumber}
                </Text>
              )}
              {currentTells.map((tell) => {
                const tStyle = getTellPillStyle(tell);
                const timing = timingBySeat.get(tell.seat);
                const timingTag =
                  tell.kind === 'eliminated-by-defenders'
                    ? 'BY ELIMINATION'
                    : timing === 'before'
                      ? 'BEFORE YOU'
                      : timing === 'after'
                        ? 'AFTER YOU'
                        : timing === 'player'
                          ? 'YOUR PLAY'
                          : null;
                return (
                  <View
                    key={`tell-${tell.seat}-${tell.orderIndex}-${tell.kind}`}
                    style={[
                      styles.tellItemCard,
                      { borderColor: tStyle.border },
                    ]}
                  >
                    <View style={styles.tellItemTop}>
                      <View
                        style={[
                          styles.suspicionLevelChip,
                          { backgroundColor: tStyle.bg, borderColor: tStyle.border },
                        ]}
                      >
                        <Text style={[styles.suspicionLevelText, { color: tStyle.text }]}>
                          {tStyle.label}
                        </Text>
                      </View>
                      {timingTag ? (
                        <Text style={styles.tellTimingTag}>{timingTag}</Text>
                      ) : null}
                    </View>
                    <SuitText
                      text={tell.reason}
                      colorMode={colorMode}
                      style={styles.tellReasonText}
                    />
                  </View>
                );
              })}
            </View>
          )}
        </View>
      )}

      {/* Coach Analysis Box */}
      {entry ? (
        <View style={styles.coachBox}>
          <View style={styles.coachHeader}>
            <MoveBadge classification={entry.classification} showLabel size="sm" />
            <SuitText
              text={entry.playerActionLabel}
              colorMode={colorMode}
              style={styles.coachActionTitle}
            />
          </View>

          {entry.classification !== 'best' &&
            entry.playerActionLabel !== entry.bestActionLabel && (
              <SuitText
                text={`Best: ${entry.bestActionLabel}`}
                colorMode={colorMode}
                style={styles.coachBestLine}
              />
            )}

          {eqIds.length > 1 && (
            <View style={styles.equivChip}>
              <SuitText
                text={`Equivalent best plays: ${eqIds.map(formatCardShort).join(', ')}`}
                colorMode={colorMode}
                style={styles.equivChipText}
              />
            </View>
          )}

          <SuitText
            text={entry.coachComment}
            colorMode={colorMode}
            style={styles.coachCommentText}
          />
        </View>
      ) : (
        <View style={styles.coachBoxMuted}>
          <Text style={styles.noReviewText}>
            No Coach review recorded for this trick.
          </Text>
        </View>
      )}

      {/* Your Hand at That Moment */}
      {snapshot.handAtDecision && snapshot.handAtDecision.length > 0 && (
        <View style={styles.sectionBlock}>
          <View style={styles.handHeaderRow}>
            <Text style={styles.sectionLabel}>YOUR HAND ON TRICK {trickNumber}</Text>
            <Text style={styles.handLegend}>Dimmed = illegal</Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.handCardsRow}
          >
            {snapshot.handAtDecision.map((item) => {
              const isBestOrEquiv = item.isBest || item.isEquivalentBest;
              const tagLabel = item.isPlayed
                ? 'PLAYED'
                : isBestOrEquiv
                  ? 'BEST'
                  : null;
              const showTagStar = item.isPlayed && isBestOrEquiv;
              return (
                <View key={item.card.id} testID="review-hand-col" style={styles.handCardCol}>
                  <View style={styles.handTagSlot}>
                    {tagLabel ? (
                      <View
                        testID="review-hand-tag"
                        style={[
                          styles.handTagPill,
                          isBestOrEquiv ? styles.handTagBest : styles.handTagPlayed,
                        ]}
                      >
                        <Text style={styles.handTagText}>{tagLabel}</Text>
                        {showTagStar ? (
                          <SheepsheadIcon name="trick-winner" size={9.5} color={THEME.textOnAccent} decorative />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                  <SvgCard
                    card={item.card}
                    deckStyle={deckStyle}
                    colorMode={colorMode}
                    width={handCardWidth}
                    disabled={!item.isLegal}
                    highlighted={isBestOrEquiv}
                    highlightedLift={0}
                    selected={item.isPlayed}
                    selectedLift={0}
                    showTrumpBadge={showTrumpBadges}
                    showPointBadge={showPointBadges}
                  />
                </View>
              );
            })}
          </ScrollView>
        </View>
      )}
    </View>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  container: {
    gap: 11,
    marginBottom: 12,
  },
  pressed: {
    opacity: 0.78,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: THEME.bgInset,
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
  },
  backBtn: {
    backgroundColor: THEME.secondaryBtn,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
  },
  backBtnText: {
    color: THEME.textPrimary,
    fontSize: 12.5,
    fontWeight: '800',
  },
  navCenter: {
    flex: 1,
    alignItems: 'center',
    minWidth: 0,
  },
  navKicker: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  navSub: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '600',
    marginTop: 1,
    textAlign: 'center',
  },
  stepperRow: {
    flexDirection: 'row',
    gap: 5,
  },
  stepBtn: {
    backgroundColor: THEME.secondaryBtn,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 7,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnDisabled: {
    opacity: 0.35,
  },
  stepBtnText: {
    color: THEME.textPrimary,
    fontSize: 11,
    fontWeight: '900',
  },
  stepBtnTextDisabled: {
    color: THEME.textMuted,
  },
  trickPillsRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 1,
  },
  trickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  trickPillActive: {
    backgroundColor: THEME.actionPrimary,
    borderColor: THEME.accentEmeraldText,
  },
  trickPillDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  trickPillText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '800',
  },
  trickPillTextActive: {
    color: THEME.textOnAccent,
  },
  sectionBlock: {
    backgroundColor: THEME.bgInset,
    borderRadius: 11,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    gap: 8,
  },
  sectionLabel: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  cardsRow: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'flex-start',
    gap: 8,
    paddingVertical: 4,
  },
  playCol: {
    alignItems: 'center',
    gap: 4,
  },
  timingSlot: {
    minHeight: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  timingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  timingText: {
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  orderTag: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '800',
  },
  playerTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  playerTag: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  playerTagWinner: {
    color: THEME.goldLight,
    fontWeight: '900',
  },
  ptsTag: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  ptsTagPos: {
    color: THEME.accentEmeraldText,
  },
  ptsTagZero: {
    color: THEME.textMuted,
  },
  roleSlot: {
    minHeight: 26,
    alignItems: 'center',
    gap: 2,
  },
  hiddenThenText: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  revealedHereText: {
    color: THEME.accentEmeraldText,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  tellCardPill: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    marginTop: 1,
  },
  tellCardPillText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.25,
  },
  suspicionBox: {
    backgroundColor: THEME.bgInset,
    borderRadius: 11,
    padding: 11,
    borderWidth: 1,
    borderColor: THEME.warningBorder,
    gap: 8,
  },
  suspicionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  suspicionSub: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  suspicionGroup: {
    gap: 5,
  },
  suspicionGroupLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  suspicionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  suspicionLevelChip: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
  },
  suspicionLevelText: {
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  suspicionPriorText: {
    flex: 1,
    minWidth: 0,
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17.5,
  },
  tellItemCard: {
    backgroundColor: THEME.bgCardElevated,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 4,
  },
  tellItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  tellTimingTag: {
    color: THEME.textMuted,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  tellReasonText: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  contextBox: {
    backgroundColor: THEME.bgInset,
    borderRadius: 11,
    padding: 11,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    gap: 6,
  },
  contextLeadText: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  priorList: {
    gap: 4,
  },
  priorLine: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  priorLineWinning: {
    color: THEME.goldLight,
    fontWeight: '700',
  },
  priorTotal: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  hiddenPartnerNote: {
    color: THEME.coachTealText,
    fontSize: 12,
    fontWeight: '700',
  },
  outcomeBar: {
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    paddingTop: 6,
    marginTop: 2,
  },
  outcomeText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  coachBox: {
    backgroundColor: THEME.bgCardElevated,
    borderRadius: 11,
    padding: 11,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    gap: 5,
  },
  coachBoxMuted: {
    backgroundColor: THEME.bgInset,
    borderRadius: 11,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  noReviewText: {
    color: THEME.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
  coachHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  coachActionTitle: {
    flex: 1,
    minWidth: 0,
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '900',
  },
  coachBestLine: {
    color: THEME.accentEmeraldText,
    fontSize: 12,
    fontWeight: '800',
  },
  equivChip: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: THEME.accentEmeraldSubtle,
    borderWidth: 1,
    borderColor: THEME.accentEmeraldBorder,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  equivChipText: {
    color: THEME.accentEmeraldText,
    fontSize: 12,
    fontWeight: '800',
  },
  coachCommentText: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  handHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  handLegend: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  handCardsRow: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'flex-start',
    gap: 6,
    paddingVertical: 4,
  },
  handCardCol: {
    alignItems: 'center',
    gap: 4,
  },
  handTagSlot: {
    minHeight: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  handTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2.5,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  handTagBest: {
    backgroundColor: THEME.accentEmerald,
  },
  handTagPlayed: {
    backgroundColor: THEME.coachBlue,
  },
  handTagText: {
    color: THEME.textOnAccent,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.2,
  },
});
