import React, { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getPlayerAvatarId, getPlayerRating, getTierForRating } from '../../engine/bots';
import { buildTrickReviewSnapshot } from '../../engine/coachReview';
import { isSecondPerson, pluralize } from '../../engine/grammar';
import {
  DeckColorMode,
  DeckStyleId,
  GameState,
  HandReviewSummary,
  MoveClassification,
} from '../../engine/types';
import { MOVE_CLASS_STYLE, THEME } from '../../theme/colors';
import { FONT_FAMILY } from '../../theme/typography';
import { createTabListKeyDownHandler } from '../../utils/webA11y';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { SvgCard } from '../cards/SvgCard';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SuitText } from '../ui/SuitText';
import { MoveBadge } from './MoveBadge';
import { ReviewTrickInspector } from './ReviewTrickInspector';

interface HandResultModalProps {
  visible: boolean;
  state: GameState;
  deckStyle: DeckStyleId;
  colorMode?: DeckColorMode;
  showTrumpBadges?: boolean;
  showPointBadges?: boolean;
  onNextHand: () => void;
  onRequestLeave?: () => void;
  reviewSummary?: HandReviewSummary | null;
  ratingChange?: { before: number; after: number; delta: number } | null;
  viewerSeat?: number;
  kickerSuffix?: string;
  seatReadyMap?: Record<number, boolean>;
  primaryActionTitle?: string;
  primaryActionVariant?: 'primary' | 'secondary';
  primaryActionDisabled?: boolean;
  secondaryFooterAction?: { title: string; onPress: () => void; disabled?: boolean };
}

const REVIEW_ORDER: MoveClassification[] = ['best', 'good', 'mistake', 'blunder'];

export const HandResultModal = React.memo(function HandResultModal({
  visible,
  state,
  deckStyle,
  colorMode = '4-color',
  showTrumpBadges = true,
  showPointBadges = true,
  onNextHand,
  onRequestLeave,
  reviewSummary = null,
  ratingChange = null,
  viewerSeat = 0,
  kickerSuffix,
  seatReadyMap,
  primaryActionTitle,
  primaryActionVariant = 'primary',
  primaryActionDisabled = false,
  secondaryFooterAction,
}: HandResultModalProps) {
  const [tab, setTab] = useState<'summary' | 'review'>('summary');
  const [inspectedTrickNumber, setInspectedTrickNumber] = useState<number | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompact = height < 820 || width < 600;
  const isVeryCompact = height < 700;
  const result = state.lastHandResult;

  useEffect(() => {
    if (visible) {
      setTab('summary');
      setInspectedTrickNumber(null);
    }
  }, [visible, state.handNumber]);

  const trickSnapshotMap = useMemo(() => {
    const map = new Map<number, ReturnType<typeof buildTrickReviewSnapshot>>();
    if (!visible || !reviewSummary) return map;
    for (const entry of reviewSummary.entries) {
      if (
        entry.phase === 'playing' &&
        !map.has(entry.trickNumber) &&
        state.completedTricks.some((t) => t.number === entry.trickNumber)
      ) {
        map.set(
          entry.trickNumber,
          buildTrickReviewSnapshot(state, entry.trickNumber, entry, viewerSeat),
        );
      }
    }
    return map;
  }, [visible, reviewSummary, state, viewerSeat]);

  if (!visible || !result) return null;

  const title = result.isDoublerRedeal
    ? `All Passed — ${result.multiplier}x Doubler!`
    : result.isLeaster
      ? 'Leaster Complete'
      : result.pickerWon
        ? 'Picker Side Wins!'
        : 'Defenders Win!';

  const viewerDelta = result.seatDeltas[viewerSeat] ?? 0;
  const beforeTier = ratingChange ? getTierForRating(ratingChange.before) : null;
  const afterTier = ratingChange ? getTierForRating(ratingChange.after) : null;
  const promoted =
    Boolean(ratingChange && beforeTier && afterTier && afterTier.id !== beforeTier.id && ratingChange.delta > 0);
  const headerAccent = result.isDoublerRedeal
    ? THEME.gold
    : viewerDelta > 0
      ? THEME.accentEmerald
      : viewerDelta < 0
        ? THEME.dangerAction
        : THEME.gold;

  const padTop = isCompact ? Math.max(8, insets.top + 4) : 14;
  const padBottom = isCompact ? Math.max(8, insets.bottom + 4) : 14;
  const padHorizontal = isCompact ? 10 : 14;
  const maxCardHeight = isCompact ? Math.max(320, height - padTop - padBottom) : '92%';
  const hasSecondaryActions = Boolean(secondaryFooterAction || onRequestLeave);

  return (
    <AppModal
      visible={visible}
      title={title}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (inspectedTrickNumber !== null) {
          setInspectedTrickNumber(null);
          return;
        }
        onRequestLeave?.();
      }}
    >
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: padTop,
            paddingBottom: padBottom,
            paddingHorizontal: padHorizontal,
          },
        ]}
      >
        <View
          testID="hand-result-modal"
          style={[
            styles.card,
            { maxHeight: maxCardHeight, borderTopColor: headerAccent },
          ]}
        >
          {/* Top Banner */}
          <View
            style={[
              styles.banner,
              isCompact && styles.bannerCompact,
              isVeryCompact && styles.bannerVeryCompact,
            ]}
          >
            <Text
              style={[
                styles.kicker,
                isCompact && styles.kickerCompact,
                isVeryCompact && styles.kickerVeryCompact,
              ]}
            >
              HAND #{state.handNumber} COMPLETE{kickerSuffix ? ` · ${kickerSuffix}` : ''}
            </Text>
            <Heading
              level={1}
              style={[
                styles.title,
                isCompact && styles.titleCompact,
                isVeryCompact && styles.titleVeryCompact,
              ]}
            >
              {title}
            </Heading>
            {ratingChange && ratingChange.delta !== 0 && afterTier ? (
              <>
                <View style={styles.ratingRow}>
                  <Text style={styles.ratingLabel}>{afterTier.label} Rating</Text>
                  <Text style={styles.ratingNum}>{ratingChange.after}</Text>
                  <View
                    style={[
                      styles.deltaChip,
                      ratingChange.delta > 0 ? styles.deltaPosBg : styles.deltaNegBg,
                    ]}
                  >
                    <Text style={styles.deltaChipText}>
                      {ratingChange.delta > 0 ? `+${ratingChange.delta}` : ratingChange.delta}
                    </Text>
                  </View>
                </View>
                {promoted ? (
                  <Text style={styles.promotedText}>
                    New Title: {afterTier.heritageTitle}!
                  </Text>
                ) : null}
              </>
            ) : null}

            {/* Summary / Coach Review Switcher */}
            {reviewSummary && reviewSummary.entries.length > 0 && (
              <View
                style={styles.tabRow}
                accessibilityRole="tablist"
                {...({
                  onKeyDown: createTabListKeyDownHandler(
                    ['summary', 'review'] as const,
                    tab,
                    (nextTab) => {
                      setTab(nextTab);
                      if (nextTab === 'summary') setInspectedTrickNumber(null);
                    },
                  ),
                } as Record<string, unknown>)}
              >
                <Pressable
                  onPress={() => {
                    setTab('summary');
                    setInspectedTrickNumber(null);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === 'summary' }}
                  aria-selected={tab === 'summary'}
                  style={[styles.tabBtn, tab === 'summary' && styles.tabBtnActive]}
                >
                  <Text style={[styles.tabText, tab === 'summary' && styles.tabTextActive]}>
                    Summary
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setTab('review')}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === 'review' }}
                  aria-selected={tab === 'review'}
                  style={[styles.tabBtn, tab === 'review' && styles.tabBtnActive]}
                >
                  <Text style={[styles.tabText, tab === 'review' && styles.tabTextActive]}>
                    Coach Review · {reviewSummary.accuracy}%
                  </Text>
                </Pressable>
              </View>
            )}
          </View>

          <ScrollView
            testID="hand-result-scroll"
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              isCompact && styles.scrollContentCompact,
              isVeryCompact && styles.scrollContentVeryCompact,
            ]}
          >
            {tab === 'summary' ? (
              <>
                {!result.isDoublerRedeal && !result.isLeaster && (
                  <View
                    style={[
                      styles.scoreSplit,
                      isCompact && styles.scoreSplitCompact,
                      isVeryCompact && styles.scoreSplitVeryCompact,
                    ]}
                  >
                    <View style={styles.splitBox}>
                      <Text style={[styles.splitLabel, isCompact && styles.splitLabelCompact]}>
                        Picker Side
                      </Text>
                      <Text
                        style={[
                          styles.splitValue,
                          isCompact && styles.splitValueCompact,
                          isVeryCompact && styles.splitValueVeryCompact,
                        ]}
                      >
                        {result.pickerPoints} pts
                      </Text>
                      <Text style={[styles.splitSub, isCompact && styles.splitSubCompact]}>
                        {pluralize(result.pickerTricks, 'trick')} (incl. {result.buryPoints} buried)
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.splitDivider,
                        isCompact && styles.splitDividerCompact,
                        isVeryCompact && styles.splitDividerVeryCompact,
                      ]}
                    />
                    <View style={styles.splitBox}>
                      <Text style={[styles.splitLabel, isCompact && styles.splitLabelCompact]}>
                        Defenders
                      </Text>
                      <Text
                        style={[
                          styles.splitValue,
                          isCompact && styles.splitValueCompact,
                          isVeryCompact && styles.splitValueVeryCompact,
                        ]}
                      >
                        {result.defenderPoints} pts
                      </Text>
                      <Text style={[styles.splitSub, isCompact && styles.splitSubCompact]}>
                        {pluralize(result.defenderTricks, 'trick')}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Chess.com Accuracy Preview Card */}
                {reviewSummary && reviewSummary.entries.length > 0 && (
                  <Pressable
                    onPress={() => setTab('review')}
                    accessibilityRole="button"
                    accessibilityLabel="Inspect move-by-move Coach Review"
                    style={[styles.accuracyPreview, isCompact && styles.accuracyPreviewCompact]}
                  >
                    <PlayerAvatar avatarId="coach" size={isCompact ? 32 : 38} />
                    <View style={styles.accuracyInfo}>
                      <View style={styles.accuracyTop}>
                        <Text style={styles.accuracyTitle}>Hand Accuracy</Text>
                        <Text style={styles.accuracyPct}>{reviewSummary.accuracy}%</Text>
                      </View>
                      <View style={styles.progressTrack}>
                        <View
                          style={[
                            styles.progressFill,
                            { width: `${Math.max(4, reviewSummary.accuracy)}%` },
                          ]}
                        />
                      </View>
                      <Text style={styles.accuracyHint}>Tap to inspect move-by-move Coach Review →</Text>
                    </View>
                  </Pressable>
                )}

                {/* Revealed Bury / Blind */}
                {(state.buried.length > 0 || (result.isLeaster && state.blind.length > 0)) && (
                  <View
                    style={[
                      styles.burySection,
                      isCompact && styles.burySectionCompact,
                      isVeryCompact && styles.burySectionVeryCompact,
                    ]}
                  >
                    <Text
                      style={[
                        styles.sectionLabel,
                        isCompact && styles.sectionLabelCompact,
                        isVeryCompact && styles.sectionLabelVeryCompact,
                      ]}
                    >
                      {result.isLeaster
                        ? `Blind Cards (${pluralize(result.buryPoints, 'pt')} to the last trick winner)`
                        : state.pickerSeat !== null && isSecondPerson(state.players[state.pickerSeat]?.name)
                          ? `Your Buried Cards (${pluralize(result.buryPoints, 'pt')})`
                          : `Picker's Buried Cards (${pluralize(result.buryPoints, 'pt')})`}
                    </Text>
                    <View style={styles.buryCards}>
                      {(result.isLeaster ? state.blind : state.buried).map((c) => (
                        <SvgCard
                          key={c.id}
                          card={c}
                          deckStyle={deckStyle}
                          colorMode={colorMode}
                          width={isVeryCompact ? 40 : isCompact ? 46 : 58}
                          showTrumpBadge
                          showPointBadge={showPointBadges}
                        />
                      ))}
                    </View>
                  </View>
                )}

                <View
                  style={[
                    styles.reasonsBox,
                    isCompact && styles.reasonsBoxCompact,
                    isVeryCompact && styles.reasonsBoxVeryCompact,
                  ]}
                >
                  {result.reasons.map((r, i) => (
                    <SuitText
                      key={i}
                      text={`• ${r}`}
                      colorMode={colorMode}
                      style={[
                        styles.reasonText,
                        isCompact && styles.reasonTextCompact,
                        isVeryCompact && styles.reasonTextVeryCompact,
                      ]}
                    />
                  ))}
                </View>

                {/* Scoreboard */}
                <View style={styles.table}>
                  <View
                    style={[
                      styles.tableHeader,
                      isCompact && styles.tableHeaderCompact,
                      isVeryCompact && styles.tableHeaderVeryCompact,
                    ]}
                  >
                    <Text style={[styles.th, { flex: 2.3 }]}>Player</Text>
                    <Text style={[styles.th, { flex: 1, textAlign: 'center' }]}>Role</Text>
                    <Text style={[styles.th, { flex: 0.8, textAlign: 'right' }]}>Hand</Text>
                    <Text style={[styles.th, { flex: 0.8, textAlign: 'right' }]}>Total</Text>
                  </View>
                  {state.players.map((p) => {
                    const delta = result.seatDeltas[p.seat] ?? 0;
                    const total = state.scores[p.seat] ?? 0;
                    const role = result.isDoublerRedeal
                      ? '—'
                      : result.isLeaster
                        ? `${result.leasterSeatPoints[p.seat]} pts`
                        : p.seat === state.pickerSeat
                          ? state.goingAlone
                            ? 'Alone'
                            : 'Picker'
                          : !state.goingAlone && p.seat === state.partnerSeat
                            ? 'Partner'
                            : 'Defender';
                    return (
                      <View
                        key={p.seat}
                        style={[
                          styles.tableRow,
                          isCompact && styles.tableRowCompact,
                          isVeryCompact && styles.tableRowVeryCompact,
                          p.seat === viewerSeat && styles.tableRowHighlight,
                        ]}
                      >
                        <View style={[styles.playerCell, { flex: 2.3 }]}>
                          <PlayerAvatar
                            avatarId={getPlayerAvatarId(p)}
                            size={isVeryCompact ? 18 : isCompact ? 20 : 24}
                          />
                          <Text
                            style={[styles.td, { fontWeight: p.isHuman ? '800' : '600' }]}
                            numberOfLines={1}
                          >
                            {p.name}
                          </Text>
                          <Text style={styles.tdRating}>({getPlayerRating(p)})</Text>
                          {seatReadyMap?.[p.seat] ? (
                            <Text style={styles.readyTag}>✓</Text>
                          ) : null}
                        </View>
                        <Text style={[styles.tdMuted, { flex: 1, textAlign: 'center' }]}>{role}</Text>
                        <Text
                          style={[
                            styles.td,
                            { flex: 0.8, textAlign: 'right', fontWeight: '800' },
                            delta > 0 ? styles.pos : delta < 0 ? styles.neg : null,
                          ]}
                        >
                          {delta > 0 ? `+${delta}` : delta}
                        </Text>
                        <Text
                          style={[
                            styles.td,
                            { flex: 0.8, textAlign: 'right', fontWeight: '800' },
                            total > 0 ? styles.pos : total < 0 ? styles.neg : null,
                          ]}
                        >
                          {total > 0 ? `+${total}` : total}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </>
            ) : (
              /* COACH REVIEW TAB */
              reviewSummary &&
                (() => {
                  if (inspectedTrickNumber !== null) {
                    const matchingEntry =
                      reviewSummary.entries.find(
                        (e) => e.phase === 'playing' && e.trickNumber === inspectedTrickNumber,
                      ) ?? null;
                    const inspectedSnapshot =
                      trickSnapshotMap.get(inspectedTrickNumber) ??
                      buildTrickReviewSnapshot(
                        state,
                        inspectedTrickNumber,
                        matchingEntry,
                        viewerSeat,
                      );
                    if (inspectedSnapshot) {
                      return (
                        <ReviewTrickInspector
                          snapshot={inspectedSnapshot}
                          state={state}
                          reviewEntries={reviewSummary.entries}
                          deckStyle={deckStyle}
                          colorMode={colorMode}
                          showTrumpBadges={showTrumpBadges}
                          showPointBadges={showPointBadges}
                          onBack={() => setInspectedTrickNumber(null)}
                          onSelectTrick={(n) => setInspectedTrickNumber(n)}
                        />
                      );
                    }
                  }

                  const hasInspectableTricks = reviewSummary.entries.some(
                    (e) =>
                      e.phase === 'playing' &&
                      state.completedTricks.some((t) => t.number === e.trickNumber),
                  );

                  return (
                    <View style={styles.reviewWrap}>
                      <View style={styles.reviewHero}>
                        <PlayerAvatar avatarId="coach" size={46} badge="COACH" />
                        <View style={{ flex: 1 }}>
                          <View style={styles.accuracyTop}>
                            <Text style={styles.reviewHeroTitle}>Coach Game Review</Text>
                            <Text style={styles.accuracyPct}>{reviewSummary.accuracy}%</Text>
                          </View>
                          <View style={styles.progressTrack}>
                            <View
                              style={[
                                styles.progressFill,
                                { width: `${Math.max(4, reviewSummary.accuracy)}%` },
                              ]}
                            />
                          </View>
                          <Text style={styles.reviewSummaryText}>{reviewSummary.coachSummary}</Text>
                        </View>
                      </View>

                      <View style={styles.countsRow}>
                        {REVIEW_ORDER.map((cls) => {
                          const count = reviewSummary.counts[cls];
                          const style = MOVE_CLASS_STYLE[cls];
                          return (
                            <View key={cls} style={styles.countChip}>
                              <View style={[styles.countDot, { backgroundColor: style.bg }]}>
                                <Text style={[styles.countSymbol, { color: style.text }]}>
                                  {style.symbol}
                                </Text>
                              </View>
                              <Text style={styles.countNum}>{count}</Text>
                              <Text style={styles.countLabel}>{style.label}</Text>
                            </View>
                          );
                        })}
                      </View>

                      {hasInspectableTricks && (
                        <Text style={styles.inspectHint}>
                          Tap any trick move to replay the exact trick and see what was played before you.
                        </Text>
                      )}

                      <View style={styles.reviewList}>
                        {reviewSummary.entries.map((entry) => {
                          const isTrickInspectable =
                            entry.phase === 'playing' &&
                            state.completedTricks.some((t) => t.number === entry.trickNumber);
                          const trickPreview = isTrickInspectable
                            ? (trickSnapshotMap.get(entry.trickNumber) ?? null)
                            : null;

                          const rowContent = (
                            <>
                              <MoveBadge classification={entry.classification} size="md" />
                              <View style={{ flex: 1 }}>
                                <View style={styles.reviewRowTop}>
                                  <SuitText
                                    text={entry.playerActionLabel}
                                    colorMode={colorMode}
                                    style={styles.reviewMoveText}
                                  />
                                  {isTrickInspectable ? (
                                    <View style={styles.inspectPill}>
                                      <Text style={styles.inspectPillText}>
                                        Trick {entry.trickNumber} →
                                      </Text>
                                    </View>
                                  ) : (
                                    <Text style={styles.reviewPhaseTag}>
                                      {entry.phase === 'playing'
                                        ? `Trick ${entry.trickNumber}`
                                        : entry.phase.toUpperCase()}
                                    </Text>
                                  )}
                                </View>
                                {trickPreview && (
                                  <SuitText
                                    text={trickPreview.playsBeforeSummary}
                                    colorMode={colorMode}
                                    style={styles.reviewContextLine}
                                    numberOfLines={1}
                                  />
                                )}
                                {trickPreview?.suspicion &&
                                  trickPreview.suspicion.currentTrickTells.length > 0 &&
                                  (() => {
                                    const tells = trickPreview.suspicion.currentTrickTells;
                                    const leadTell =
                                      tells.find((t) => t.level === 'high') ??
                                      tells.find((t) => t.level === 'moderate') ??
                                      tells[0];
                                    const isSuspicious = leadTell.polarity === 'suspicious';
                                    const moreCount = tells.length - 1;
                                    const labelPrefix =
                                      leadTell.kind === 'eliminated-by-defenders'
                                        ? 'Likely partner'
                                        : leadTell.level === 'high'
                                          ? 'High suspicion'
                                          : leadTell.level === 'moderate'
                                            ? 'Suspicious'
                                            : leadTell.level === 'cleared'
                                              ? 'Defender tell'
                                              : 'Unlikely partner';
                                    const moreSuffix =
                                      moreCount > 0 ? ` (+${moreCount} more)` : '';
                                    return (
                                      <View
                                        style={[
                                          styles.suspicionMiniPill,
                                          isSuspicious
                                            ? styles.suspicionMiniPillWarn
                                            : styles.suspicionMiniPillDef,
                                        ]}
                                      >
                                        <SuitText
                                          text={`${labelPrefix}: ${leadTell.playerName} — ${leadTell.shortLabel}${moreSuffix}`}
                                          colorMode={colorMode}
                                          style={[
                                            styles.suspicionMiniPillText,
                                            isSuspicious
                                              ? styles.suspicionMiniPillTextWarn
                                              : styles.suspicionMiniPillTextDef,
                                          ]}
                                          numberOfLines={1}
                                        />
                                      </View>
                                    );
                                  })()}
                                {entry.classification !== 'best' &&
                                  entry.playerActionLabel !== entry.bestActionLabel && (
                                    <SuitText
                                      text={`Best: ${entry.bestActionLabel}`}
                                      colorMode={colorMode}
                                      style={styles.reviewBestText}
                                    />
                                  )}
                                <SuitText
                                  text={entry.coachComment}
                                  colorMode={colorMode}
                                  style={styles.reviewComment}
                                />
                              </View>
                            </>
                          );

                          return isTrickInspectable ? (
                            <Pressable
                              key={entry.id}
                              onPress={() => setInspectedTrickNumber(entry.trickNumber)}
                              style={({ pressed }) => [
                                styles.reviewRow,
                                styles.reviewRowInspectable,
                                pressed && styles.reviewRowPressed,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`Inspect Trick ${entry.trickNumber}`}
                            >
                              {rowContent}
                            </Pressable>
                          ) : (
                            <View key={entry.id} style={styles.reviewRow}>
                              {rowContent}
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  );
                })()
            )}

          </ScrollView>

          <View
            testID="hand-result-footer"
            style={[
              styles.footer,
              isCompact && styles.footerCompact,
              isVeryCompact && styles.footerVeryCompact,
            ]}
          >
            <ChessButton
              title={
                primaryActionTitle ??
                (result.isDoublerRedeal ? 'Deal Doubler Hand' : 'Deal Next Hand')
              }
              onPress={onNextHand}
              variant={primaryActionVariant}
              disabled={primaryActionDisabled}
              size={isCompact ? 'md' : 'lg'}
            />
            {hasSecondaryActions ? (
              <View
                style={[
                  styles.footerSecondaryRow,
                  isVeryCompact && styles.footerSecondaryRowVeryCompact,
                ]}
              >
                {secondaryFooterAction ? (
                  <ChessButton
                    title={secondaryFooterAction.title}
                    onPress={secondaryFooterAction.onPress}
                    disabled={secondaryFooterAction.disabled}
                    variant="secondary"
                    size="sm"
                    style={styles.footerSecondaryBtn}
                  />
                ) : null}
                {onRequestLeave ? (
                  <ChessButton
                    title="Leave Table"
                    onPress={onRequestLeave}
                    variant="secondary"
                    size="sm"
                    style={styles.footerSecondaryBtn}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </AppModal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  card: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '92%',
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopWidth: 3,
    overflow: 'hidden',
  },
  banner: {
    flexShrink: 0,
    backgroundColor: THEME.bgInset,
    paddingTop: 14,
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    alignItems: 'center',
  },
  bannerCompact: {
    paddingTop: 10,
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  bannerVeryCompact: {
    paddingTop: 7,
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  kicker: {
    color: THEME.textMuted,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  kickerCompact: {
    fontSize: 10,
  },
  kickerVeryCompact: {
    fontSize: 9.5,
  },
  title: {
    color: THEME.textPrimary,
    fontFamily: FONT_FAMILY.display,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
    textAlign: 'center',
    marginTop: 2,
  },
  titleCompact: {
    fontSize: 19,
  },
  titleVeryCompact: {
    fontSize: 17,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  ratingLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  ratingNum: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  deltaChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  deltaPosBg: {
    backgroundColor: THEME.actionPrimary,
  },
  deltaNegBg: {
    backgroundColor: THEME.dangerAction,
  },
  deltaChipText: {
    color: THEME.textOnAccent,
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  promotedText: {
    color: THEME.gold,
    fontSize: 12,
    fontWeight: '800',
    marginTop: 4,
    textAlign: 'center',
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderDefault,
    borderRadius: 10,
    padding: 3,
    marginTop: 10,
    width: '100%',
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: THEME.actionPrimary,
  },
  tabText: {
    color: THEME.textSecondary,
    fontFamily: FONT_FAMILY.display,
    fontSize: 12,
    fontWeight: '700',
  },
  tabTextActive: {
    color: THEME.textOnAccent,
  },
  scroll: {
    flexShrink: 1,
  },
  scrollContent: {
    padding: 16,
  },
  scrollContentCompact: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  scrollContentVeryCompact: {
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  footer: {
    flexShrink: 0,
    backgroundColor: THEME.bgInset,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  footerCompact: {
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  footerVeryCompact: {
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  footerSecondaryRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  footerSecondaryRowVeryCompact: {
    marginTop: 5,
  },
  footerSecondaryBtn: {
    flex: 1,
  },
  scoreSplit: {
    flexDirection: 'row',
    backgroundColor: THEME.bgInset,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  scoreSplitCompact: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  scoreSplitVeryCompact: {
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginBottom: 6,
  },
  splitBox: {
    flex: 1,
    alignItems: 'center',
  },
  splitDivider: {
    width: 1,
    height: 44,
    backgroundColor: THEME.borderSubtle,
  },
  splitDividerCompact: {
    height: 34,
  },
  splitDividerVeryCompact: {
    height: 30,
  },
  splitLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  splitLabelCompact: {
    fontSize: 11,
  },
  splitValue: {
    color: THEME.gold,
    fontFamily: FONT_FAMILY.display,
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  splitValueCompact: {
    fontSize: 19,
  },
  splitValueVeryCompact: {
    fontSize: 17,
  },
  splitSub: {
    color: THEME.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  splitSubCompact: {
    fontSize: 10.5,
  },
  accuracyPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  accuracyPreviewCompact: {
    padding: 8,
    marginBottom: 8,
  },
  accuracyInfo: {
    flex: 1,
  },
  accuracyTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  accuracyTitle: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
  },
  accuracyPct: {
    color: THEME.accentEmeraldText,
    fontFamily: FONT_FAMILY.display,
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 7,
    backgroundColor: THEME.bgInset,
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 5,
  },
  progressFill: {
    height: '100%',
    backgroundColor: THEME.accentEmerald,
    borderRadius: 4,
  },
  accuracyHint: {
    color: THEME.textMuted,
    fontSize: 11,
    marginTop: 4,
    fontWeight: '600',
  },
  burySection: {
    alignItems: 'center',
    marginBottom: 12,
  },
  burySectionCompact: {
    marginBottom: 8,
  },
  burySectionVeryCompact: {
    marginBottom: 6,
  },
  sectionLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  sectionLabelCompact: {
    fontSize: 11,
    marginBottom: 5,
  },
  sectionLabelVeryCompact: {
    marginBottom: 4,
  },
  buryCards: {
    flexDirection: 'row',
    gap: 10,
  },
  reasonsBox: {
    backgroundColor: THEME.bgInset,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
    gap: 4,
  },
  reasonsBoxCompact: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  reasonsBoxVeryCompact: {
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginBottom: 6,
  },
  reasonText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  reasonTextCompact: {
    fontSize: 11.5,
    lineHeight: 15.5,
  },
  reasonTextVeryCompact: {
    fontSize: 11,
    lineHeight: 14.5,
  },
  table: {
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 10,
    overflow: 'hidden',
    marginBottom: 0,
    backgroundColor: THEME.bgInset,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: THEME.bgCardElevated,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  tableHeaderCompact: {
    paddingVertical: 5,
  },
  tableHeaderVeryCompact: {
    paddingVertical: 4,
  },
  th: {
    color: THEME.textMuted,
    fontSize: 10.5,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
  tableRowCompact: {
    paddingVertical: 5,
  },
  tableRowVeryCompact: {
    paddingVertical: 3.5,
  },
  tableRowHighlight: {
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  playerCell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  td: {
    color: THEME.textPrimary,
    fontSize: 12.5,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  tdRating: {
    color: THEME.textMuted,
    fontSize: 10.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  readyTag: {
    color: THEME.accentEmeraldText,
    fontSize: 11,
    fontWeight: '900',
  },
  tdMuted: {
    color: THEME.textSecondary,
    fontSize: 11.5,
  },
  pos: {
    color: THEME.accentEmeraldText,
  },
  neg: {
    color: THEME.dangerText,
  },
  reviewWrap: {
    gap: 12,
    marginBottom: 12,
  },
  reviewHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: THEME.bgInset,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
  },
  reviewHeroTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '900',
  },
  reviewSummaryText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 6,
  },
  countsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'space-between',
  },
  countChip: {
    flexBasis: '22%',
    flexGrow: 1,
    backgroundColor: THEME.bgInset,
    borderRadius: 9,
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  countDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  countSymbol: {
    fontSize: 10,
    fontWeight: '900',
  },
  countNum: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '900',
  },
  countLabel: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  reviewList: {
    gap: 8,
  },
  inspectHint: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  reviewRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: THEME.bgInset,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  reviewRowInspectable: {
    borderColor: THEME.borderStrong,
  },
  reviewRowPressed: {
    opacity: 0.8,
  },
  reviewRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  reviewMoveText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
  },
  reviewPhaseTag: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
  },
  inspectPill: {
    backgroundColor: THEME.accentEmeraldSubtle,
    borderWidth: 1,
    borderColor: THEME.accentEmeraldBorder,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  inspectPillText: {
    color: THEME.accentEmeraldText,
    fontSize: 10,
    fontWeight: '800',
  },
  reviewContextLine: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  suspicionMiniPill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 3,
    maxWidth: '100%',
  },
  suspicionMiniPillWarn: {
    backgroundColor: THEME.warningSubtle,
    borderColor: THEME.warningBorder,
  },
  suspicionMiniPillDef: {
    backgroundColor: THEME.coachSubtle,
    borderColor: THEME.coachBorder,
  },
  suspicionMiniPillText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  suspicionMiniPillTextWarn: {
    color: THEME.goldLight,
  },
  suspicionMiniPillTextDef: {
    color: THEME.coachTealText,
  },
  reviewBestText: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    fontWeight: '800',
    marginTop: 2,
  },
  reviewComment: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16.5,
    marginTop: 3,
  },
});
