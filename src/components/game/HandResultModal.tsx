import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getPlayerAvatarId } from '../../engine/bots';
import { buildTrickReviewSnapshot } from '../../engine/coachReview';
import { isSecondPerson, pluralize } from '../../engine/grammar';
import {
  computeHandResultLayout,
  formatHandResultReasons,
} from '../../engine/handResultLayout';
import {
  DeckColorMode,
  DeckStyleId,
  GameState,
  HandReviewSummary,
  MoveClassification,
} from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { FONT_FAMILY } from '../../theme/typography';
import { createTabListKeyDownHandler } from '../../utils/webA11y';
import type { SheepsheadIconName } from '../../utils/sheepsheadIcons';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { SvgCard } from '../cards/SvgCard';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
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
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
  reviewSummary?: HandReviewSummary | null;
  ratingChange?: { before: number; after: number; delta: number } | null;
  viewerSeat?: number;
  kickerSuffix?: string;
  seatReadyMap?: Record<number, boolean>;
  primaryActionTitle?: string;
  primaryActionVariant?: 'primary' | 'secondary';
  primaryActionDisabled?: boolean;
  secondaryFooterAction?: {
    title: string;
    icon?: SheepsheadIconName;
    onPress: () => void;
    disabled?: boolean;
  };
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
  backHandlerRef,
  reviewSummary = null,
  ratingChange: _ratingChange = null,
  viewerSeat = 0,
  kickerSuffix,
  seatReadyMap,
  primaryActionTitle,
  primaryActionVariant = 'primary',
  primaryActionDisabled = false,
  secondaryFooterAction,
}: HandResultModalProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [tab, setTab] = useState<'summary' | 'review'>('summary');
  const [inspectedTrickNumber, setInspectedTrickNumber] = useState<number | null>(null);
  const [measuredBackdropHeight, setMeasuredBackdropHeight] = useState(0);
  const [scrollMetrics, setScrollMetrics] = useState({ viewportH: 0, contentH: 0 });
  const [densityStepDown, setDensityStepDown] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const visibleRef = useRef(visible);
  const tabRef = useRef<'summary' | 'review'>(tab);
  const inspectedTrickRef = useRef<number | null>(inspectedTrickNumber);
  const reviewScrollYRef = useRef(0);
  const pendingRestoreScrollYRef = useRef<number | null>(null);
  const lastHandKeyRef = useRef<string | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const result = state.lastHandResult;
  const effectiveHeight = measuredBackdropHeight > 0 ? measuredBackdropHeight : height;
  const handKey = state.phase === 'hand-over' ? String(state.handNumber) : null;

  const readCurrentWebScrollTop = useCallback((): number | null => {
    if (Platform.OS !== 'web') return null;
    const node = (
      scrollRef.current as unknown as {
        getScrollableNode?: () => { scrollTop?: number } | null;
      } | null
    )?.getScrollableNode?.();
    if (node && typeof node.scrollTop === 'number' && Number.isFinite(node.scrollTop)) {
      return Math.max(0, node.scrollTop);
    }
    return null;
  }, []);

  const handleCloseTrickInspector = useCallback(() => {
    pendingRestoreScrollYRef.current = reviewScrollYRef.current;
    inspectedTrickRef.current = null;
    setInspectedTrickNumber(null);
  }, []);

  const handleInspectTrick = useCallback(
    (trickNumber: number) => {
      if (tabRef.current === 'review' && inspectedTrickRef.current === null) {
        const liveTop = readCurrentWebScrollTop();
        if (liveTop !== null) {
          reviewScrollYRef.current = liveTop;
        }
      }
      inspectedTrickRef.current = trickNumber;
      setInspectedTrickNumber(trickNumber);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          scrollRef.current?.scrollTo({ y: 0, animated: false });
        });
      }
    },
    [readCurrentWebScrollTop],
  );

  const handleScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number } } }) => {
    if (!visibleRef.current || tabRef.current !== 'review' || inspectedTrickRef.current !== null) {
      return;
    }
    const y = e.nativeEvent?.contentOffset?.y;
    if (typeof y === 'number' && Number.isFinite(y)) {
      reviewScrollYRef.current = Math.max(0, y);
    }
  }, []);

  const tryRestorePendingReviewScroll = useCallback(
    (forceClear = false) => {
      const targetY = pendingRestoreScrollYRef.current;
      if (targetY === null) return;
      if (!visibleRef.current || tabRef.current !== 'review' || inspectedTrickRef.current !== null) {
        return;
      }
      scrollRef.current?.scrollTo({ y: targetY, animated: false });
      const appliedTop = readCurrentWebScrollTop();
      if (
        forceClear ||
        targetY === 0 ||
        Platform.OS !== 'web' ||
        (appliedTop !== null && Math.abs(appliedTop - targetY) <= 2)
      ) {
        pendingRestoreScrollYRef.current = null;
      }
    },
    [readCurrentWebScrollTop],
  );

  useEffect(() => {
    visibleRef.current = visible;
    tabRef.current = tab;
    inspectedTrickRef.current = inspectedTrickNumber;
  }, [visible, tab, inspectedTrickNumber]);

  useEffect(() => {
    if (lastHandKeyRef.current !== handKey) {
      lastHandKeyRef.current = handKey;
      tabRef.current = 'summary';
      inspectedTrickRef.current = null;
      reviewScrollYRef.current = 0;
      pendingRestoreScrollYRef.current = null;
      setTab('summary');
      setInspectedTrickNumber(null);
      setScrollMetrics({ viewportH: 0, contentH: 0 });
      setDensityStepDown(0);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    if (visible) {
      setScrollMetrics({ viewportH: 0, contentH: 0 });
      setDensityStepDown(0);
      if (tabRef.current === 'summary') {
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      }
    } else {
      if (handKey !== null && tabRef.current === 'review' && inspectedTrickRef.current === null) {
        pendingRestoreScrollYRef.current = reviewScrollYRef.current;
      }
      setMeasuredBackdropHeight(0);
      setScrollMetrics({ viewportH: 0, contentH: 0 });
      setDensityStepDown(0);
    }
  }, [visible, handKey]);

  useEffect(() => {
    if (!visible || tab !== 'review' || inspectedTrickNumber !== null) return;
    if (pendingRestoreScrollYRef.current === null) return;
    if (typeof requestAnimationFrame !== 'function') {
      tryRestorePendingReviewScroll(true);
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      tryRestorePendingReviewScroll(false);
      if (pendingRestoreScrollYRef.current !== null) {
        raf2 = requestAnimationFrame(() => {
          tryRestorePendingReviewScroll(true);
        });
      }
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [visible, tab, inspectedTrickNumber, tryRestorePendingReviewScroll]);

  useEffect(() => {
    if (!backHandlerRef) return;
    const handler = () => {
      if (!visibleRef.current) return false;
      if (inspectedTrickRef.current !== null) {
        handleCloseTrickInspector();
        return true;
      }
      return false;
    };
    backHandlerRef.current = handler;
    return () => {
      if (backHandlerRef.current === handler) {
        backHandlerRef.current = null;
      }
    };
  }, [backHandlerRef, handleCloseTrickInspector]);

  useEffect(() => {
    setDensityStepDown(0);
    setScrollMetrics((prev) => (prev.contentH === 0 ? prev : { ...prev, contentH: 0 }));
  }, [width, effectiveHeight]);

  const handleBackdropLayout = useCallback((e: LayoutChangeEvent) => {
    const nextH = Math.round(e.nativeEvent.layout.height);
    if (nextH > 0) {
      setMeasuredBackdropHeight((prev) => (prev === nextH ? prev : nextH));
    }
  }, []);

  const handleScrollLayout = useCallback((e: LayoutChangeEvent) => {
    const nextH = Math.round(e.nativeEvent.layout.height);
    setScrollMetrics((prev) => (prev.viewportH === nextH ? prev : { ...prev, viewportH: nextH }));
  }, []);

  const handleScrollContentSizeChange = useCallback(
    (_w: number, h: number) => {
      const nextH = Math.round(h);
      setScrollMetrics((prev) => (prev.contentH === nextH ? prev : { ...prev, contentH: nextH }));
      if (
        visibleRef.current &&
        tabRef.current === 'review' &&
        inspectedTrickRef.current === null &&
        pendingRestoreScrollYRef.current !== null &&
        nextH > 0
      ) {
        tryRestorePendingReviewScroll(false);
      }
    },
    [tryRestorePendingReviewScroll],
  );

  const handleSwitchTab = useCallback((nextTab: 'summary' | 'review') => {
    tabRef.current = nextTab;
    setTab(nextTab);
    reviewScrollYRef.current = 0;
    pendingRestoreScrollYRef.current = null;
    if (nextTab === 'summary') {
      inspectedTrickRef.current = null;
      setInspectedTrickNumber(null);
    }
    setScrollMetrics((prev) => (prev.contentH === 0 ? prev : { ...prev, contentH: 0 }));
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, []);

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

  const hasReviewSummary = Boolean(reviewSummary && reviewSummary.entries.length > 0);
  const hasScoreSplit = Boolean(result && !result.isDoublerRedeal && !result.isLeaster);
  const hasBuryCards = Boolean(
    result && (state.buried.length > 0 || (result.isLeaster && state.blind.length > 0)),
  );
  const hasSecondaryActions = Boolean(secondaryFooterAction || onRequestLeave);

  const layout = computeHandResultLayout({
    availableHeight: effectiveHeight,
    width,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    playerCount: state.players.length,
    hasReviewSummary,
    hasRatingChange: false,
    hasPromotion: false,
    hasScoreSplit,
    hasBuryCards,
    reasonCount: result ? result.reasons.length : 0,
    hasSecondaryFooterAction: Boolean(secondaryFooterAction),
    hasLeaveAction: Boolean(onRequestLeave),
    densityStepDown,
  });

  // 3px tolerance avoids Gecko subpixel phantom scrollbars while immediately unlocking
  // vertical scrolling on genuine overflow (e.g., 200% zoom or tiny landscape viewports).
  const summaryNeedsScroll =
    scrollMetrics.viewportH > 0 && scrollMetrics.contentH > scrollMetrics.viewportH + 3;

  // Monotonically step down density when measured content still overflows (e.g. Firefox
  // Mobile Automatic Font Sizing or OS text scale 110-140%). Clamped at 'ultra', so it
  // can never loop and still unlocks vertical scrolling if even 'ultra' overflows.
  useEffect(() => {
    if (visible && tab === 'summary' && summaryNeedsScroll && layout.density !== 'ultra') {
      setDensityStepDown((prev) => Math.min(3, prev + 1));
      setScrollMetrics((prev) => (prev.contentH === 0 ? prev : { ...prev, contentH: 0 }));
    }
  }, [visible, tab, summaryNeedsScroll, layout.density]);

  if (!visible || !result) return null;

  const title = result.isDoublerRedeal
    ? `All Passed — ${result.multiplier}x Doubler!`
    : result.isLeaster
      ? 'Leaster Complete'
      : result.pickerWon
        ? 'Picker Side Wins!'
        : 'Defenders Win!';

  const viewerDelta = result.seatDeltas[viewerSeat] ?? 0;
  const headerAccent = result.isDoublerRedeal
    ? THEME.gold
    : viewerDelta > 0
      ? THEME.accentEmerald
      : viewerDelta < 0
        ? THEME.dangerAction
        : THEME.gold;

  const { density } = layout;
  const isCompact = density === 'compact';
  const isTight = density === 'tight';
  const isUltra = density === 'ultra';
  const isDense = isCompact || isTight || isUltra;

  const formattedReasons = formatHandResultReasons(result.reasons, layout.inlineReasons);
  const primaryLabel =
    primaryActionTitle ?? (result.isDoublerRedeal ? 'Deal Doubler Hand' : 'Deal Next Hand');

  // On web, CSS percentages resolve directly against ModalContent's `position: fixed; inset: 0`,
  // avoiding Firefox Mobile `visualViewport` vs layout-viewport drift during toolbar animations.
  const maxCardHeight =
    Platform.OS === 'web'
      ? density === 'comfortable'
        ? '92%'
        : '100%'
      : density === 'comfortable'
        ? '92%'
        : layout.availableCardHeight;

  const canScroll = tab === 'review' || summaryNeedsScroll;

  const buryLabel = result.isLeaster
    ? layout.horizontalBury
      ? `Blind (${pluralize(result.buryPoints, 'pt')})`
      : `Blind Cards (${pluralize(result.buryPoints, 'pt')} to the last trick winner)`
    : state.pickerSeat !== null && isSecondPerson(state.players[state.pickerSeat]?.name)
      ? `Your Buried Cards (${pluralize(result.buryPoints, 'pt')})`
      : `Picker's Buried Cards (${pluralize(result.buryPoints, 'pt')})`;

  const burySubLabel =
    result.isLeaster && layout.horizontalBury ? 'To last trick winner' : null;

  return (
    <AppModal
      visible={visible}
      title={title}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (inspectedTrickNumber !== null) {
          handleCloseTrickInspector();
          return;
        }
        onRequestLeave?.();
      }}
    >
      <View
        onLayout={handleBackdropLayout}
        style={[
          styles.backdrop,
          Platform.OS === 'web' ? ({ overscrollBehavior: 'contain' } as object) : null,
          {
            paddingTop: layout.padTop,
            paddingBottom: layout.padBottom,
            paddingHorizontal: layout.padHorizontal,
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
              isTight && styles.bannerTight,
              isUltra && styles.bannerUltra,
            ]}
          >
            <Text
              style={[
                styles.kicker,
                isCompact && styles.kickerCompact,
                (isTight || isUltra) && styles.kickerTight,
              ]}
            >
              HAND #{state.handNumber} COMPLETE{kickerSuffix ? ` · ${kickerSuffix}` : ''}
            </Text>
            <Heading
              level={1}
              style={[
                styles.title,
                isCompact && styles.titleCompact,
                isTight && styles.titleTight,
                isUltra && styles.titleUltra,
              ]}
            >
              {title}
            </Heading>

            {/* Summary / Coach Review Switcher */}
            {hasReviewSummary && reviewSummary && (
              <View
                style={[
                  styles.tabRow,
                  isCompact && styles.tabRowCompact,
                  isTight && styles.tabRowTight,
                  isUltra && styles.tabRowUltra,
                ]}
                accessibilityRole="tablist"
                {...({
                  onKeyDown: createTabListKeyDownHandler(
                    ['summary', 'review'] as const,
                    tab,
                    handleSwitchTab,
                  ),
                } as Record<string, unknown>)}
              >
                <Pressable
                  onPress={() => handleSwitchTab('summary')}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === 'summary' }}
                  aria-selected={tab === 'summary'}
                  style={[
                    styles.tabBtn,
                    isDense && styles.tabBtnDense,
                    tab === 'summary' && styles.tabBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.tabText,
                      isDense && styles.tabTextDense,
                      tab === 'summary' && styles.tabTextActive,
                    ]}
                  >
                    Summary
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleSwitchTab('review')}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === 'review' }}
                  aria-selected={tab === 'review'}
                  style={[
                    styles.tabBtn,
                    isDense && styles.tabBtnDense,
                    tab === 'review' && styles.tabBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.tabText,
                      isDense && styles.tabTextDense,
                      tab === 'review' && styles.tabTextActive,
                    ]}
                  >
                    Coach Review · {reviewSummary.accuracy}%
                  </Text>
                </Pressable>
              </View>
            )}
          </View>

          <ScrollView
            ref={scrollRef}
            testID="hand-result-scroll"
            scrollEnabled={canScroll}
            showsVerticalScrollIndicator={canScroll}
            bounces={false}
            overScrollMode="never"
            scrollEventThrottle={16}
            onScroll={handleScroll}
            onLayout={handleScrollLayout}
            onContentSizeChange={handleScrollContentSizeChange}
            style={[
              styles.scroll,
              Platform.OS === 'web' ? ({ overscrollBehavior: 'contain' } as object) : null,
            ]}
            contentContainerStyle={[
              styles.scrollContent,
              isCompact && styles.scrollContentCompact,
              isTight && styles.scrollContentTight,
              isUltra && styles.scrollContentUltra,
            ]}
          >
            {tab === 'summary' ? (
              <>
                {hasScoreSplit && (
                  <View
                    style={[
                      styles.scoreSplit,
                      isCompact && styles.scoreSplitCompact,
                      isTight && styles.scoreSplitTight,
                      isUltra && styles.scoreSplitUltra,
                    ]}
                  >
                    <View style={styles.splitBox}>
                      <Text
                        style={[
                          styles.splitLabel,
                          isDense && styles.splitLabelDense,
                        ]}
                      >
                        Picker Side
                      </Text>
                      <Text
                        style={[
                          styles.splitValue,
                          isCompact && styles.splitValueCompact,
                          isTight && styles.splitValueTight,
                          isUltra && styles.splitValueUltra,
                        ]}
                      >
                        {result.pickerPoints} pts
                      </Text>
                      <Text
                        style={[
                          styles.splitSub,
                          isDense && styles.splitSubDense,
                        ]}
                      >
                        {pluralize(result.pickerTricks, 'trick')} (incl. {result.buryPoints} buried)
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.splitDivider,
                        isCompact && styles.splitDividerCompact,
                        (isTight || isUltra) && styles.splitDividerTight,
                      ]}
                    />
                    <View style={styles.splitBox}>
                      <Text
                        style={[
                          styles.splitLabel,
                          isDense && styles.splitLabelDense,
                        ]}
                      >
                        Defenders
                      </Text>
                      <Text
                        style={[
                          styles.splitValue,
                          isCompact && styles.splitValueCompact,
                          isTight && styles.splitValueTight,
                          isUltra && styles.splitValueUltra,
                        ]}
                      >
                        {result.defenderPoints} pts
                      </Text>
                      <Text
                        style={[
                          styles.splitSub,
                          isDense && styles.splitSubDense,
                        ]}
                      >
                        {pluralize(result.defenderTricks, 'trick')}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Accuracy Preview: full card (desktop), compact strip (mobile), or hidden (ultra — shown in tab) */}
                {hasReviewSummary &&
                  reviewSummary &&
                  layout.accuracyDisplay === 'full' && (
                    <Pressable
                      onPress={() => handleSwitchTab('review')}
                      accessibilityRole="button"
                      accessibilityLabel="Inspect move-by-move Coach Review"
                      style={styles.accuracyPreview}
                    >
                      <PlayerAvatar avatarId="coach" size={38} />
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
                        <Text style={styles.accuracyHint}>
                          Tap to inspect move-by-move Coach Review →
                        </Text>
                      </View>
                    </Pressable>
                  )}

                {hasReviewSummary &&
                  reviewSummary &&
                  layout.accuracyDisplay === 'strip' && (
                    <Pressable
                      onPress={() => handleSwitchTab('review')}
                      accessibilityRole="button"
                      accessibilityLabel="Inspect move-by-move Coach Review"
                      style={[
                        styles.accuracyStrip,
                        isTight && styles.accuracyStripTight,
                      ]}
                    >
                      {layout.showAccuracyAvatar ? (
                        <PlayerAvatar avatarId="coach" size={22} />
                      ) : null}
                      <Text style={styles.accuracyStripLabel}>Hand Accuracy</Text>
                      <View style={styles.accuracyStripTrack}>
                        <View
                          style={[
                            styles.progressFill,
                            { width: `${Math.max(4, reviewSummary.accuracy)}%` },
                          ]}
                        />
                      </View>
                      <Text style={styles.accuracyStripPct}>{reviewSummary.accuracy}%</Text>
                      <Text style={styles.accuracyStripArrow}>→</Text>
                    </Pressable>
                  )}

                {/* Revealed Bury / Blind */}
                {hasBuryCards &&
                  (layout.horizontalBury ? (
                    <View
                      style={[
                        styles.buryRowCard,
                        isCompact && styles.buryRowCardCompact,
                        isTight && styles.buryRowCardTight,
                        isUltra && styles.buryRowCardUltra,
                      ]}
                    >
                      <View style={styles.buryRowText}>
                        <Text style={styles.buryRowLabel}>{buryLabel}</Text>
                        {burySubLabel ? (
                          <Text style={styles.buryRowSubLabel}>{burySubLabel}</Text>
                        ) : null}
                      </View>
                      <View style={styles.buryRowCards}>
                        {(result.isLeaster ? state.blind : state.buried).map((c) => (
                          <SvgCard
                            key={c.id}
                            card={c}
                            deckStyle={deckStyle}
                            colorMode={colorMode}
                            width={layout.buryCardWidth}
                            showTrumpBadge
                            showPointBadge={showPointBadges}
                          />
                        ))}
                      </View>
                    </View>
                  ) : (
                    <View style={styles.burySection}>
                      <Text style={styles.sectionLabel}>{buryLabel}</Text>
                      <View style={styles.buryCards}>
                        {(result.isLeaster ? state.blind : state.buried).map((c) => (
                          <SvgCard
                            key={c.id}
                            card={c}
                            deckStyle={deckStyle}
                            colorMode={colorMode}
                            width={layout.buryCardWidth}
                            showTrumpBadge
                            showPointBadge={showPointBadges}
                          />
                        ))}
                      </View>
                    </View>
                  ))}

                <View
                  style={[
                    styles.reasonsBox,
                    isCompact && styles.reasonsBoxCompact,
                    isTight && styles.reasonsBoxTight,
                    isUltra && styles.reasonsBoxUltra,
                  ]}
                >
                  {formattedReasons.map((r, i) => (
                    <SuitText
                      key={i}
                      text={layout.inlineReasons && formattedReasons.length === 1 ? r : `• ${r}`}
                      colorMode={colorMode}
                      style={[
                        styles.reasonText,
                        isCompact && styles.reasonTextCompact,
                        isTight && styles.reasonTextTight,
                        isUltra && styles.reasonTextUltra,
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
                      isTight && styles.tableHeaderTight,
                      isUltra && styles.tableHeaderUltra,
                    ]}
                  >
                    <Text
                      style={[
                        styles.th,
                        (isTight || isUltra) && styles.thTight,
                        { flex: 2.3 },
                      ]}
                    >
                      Player
                    </Text>
                    <Text
                      style={[
                        styles.th,
                        (isTight || isUltra) && styles.thTight,
                        { flex: 1, textAlign: 'center' },
                      ]}
                    >
                      Role
                    </Text>
                    <Text
                      style={[
                        styles.th,
                        (isTight || isUltra) && styles.thTight,
                        { flex: 0.8, textAlign: 'right' },
                      ]}
                    >
                      Hand
                    </Text>
                    <Text
                      style={[
                        styles.th,
                        (isTight || isUltra) && styles.thTight,
                        { flex: 0.8, textAlign: 'right' },
                      ]}
                    >
                      Total
                    </Text>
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
                          isTight && styles.tableRowTight,
                          isUltra && styles.tableRowUltra,
                          p.seat === viewerSeat && styles.tableRowHighlight,
                        ]}
                      >
                        <View style={[styles.playerCell, { flex: 2.3 }]}>
                          <PlayerAvatar
                            avatarId={getPlayerAvatarId(p)}
                            size={layout.avatarSize}
                          />
                          <Text
                            style={[
                              styles.td,
                              isDense && styles.tdDense,
                              { fontWeight: p.isHuman ? '800' : '600' },
                            ]}
                            numberOfLines={1}
                          >
                            {p.name}
                          </Text>
                          {seatReadyMap?.[p.seat] ? (
                            <SheepsheadIcon
                              name="check"
                              size={12}
                              color={THEME.accentEmeraldText}
                              decorative
                            />
                          ) : null}
                        </View>
                        <Text
                          style={[
                            styles.tdMuted,
                            isDense && styles.tdMutedDense,
                            { flex: 1, textAlign: 'center' },
                          ]}
                        >
                          {role}
                        </Text>
                        <Text
                          style={[
                            styles.td,
                            isDense && styles.tdDense,
                            { flex: 0.8, textAlign: 'right', fontWeight: '800' },
                            delta > 0 ? styles.pos : delta < 0 ? styles.neg : null,
                          ]}
                        >
                          {delta > 0 ? `+${delta}` : delta}
                        </Text>
                        <Text
                          style={[
                            styles.td,
                            isDense && styles.tdDense,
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
                          onBack={handleCloseTrickInspector}
                          onSelectTrick={(n) => handleInspectTrick(n)}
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
                    <View testID="coach-review-panel" style={styles.reviewWrap}>
                      <View style={styles.reviewHero}>
                        <PlayerAvatar avatarId="coach" size={46} badge="COACH" />
                        <View style={styles.reviewHeroBody}>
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
                          const label =
                            cls === 'best'
                              ? 'Best'
                              : cls === 'good'
                                ? 'Good'
                                : cls === 'mistake'
                                  ? 'Mistake'
                                  : 'Blunder';
                          return (
                            <View key={cls} style={styles.countChip}>
                              <View style={styles.countBadgeWrap}>
                                <MoveBadge classification={cls} size="md" />
                              </View>
                              <Text style={styles.countNum}>{count}</Text>
                              <Text style={styles.countLabel}>{label}</Text>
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
                              <View style={styles.reviewRowBody}>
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
                              onPress={() => handleInspectTrick(entry.trickNumber)}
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
              isTight && styles.footerTight,
              isUltra && styles.footerUltra,
            ]}
          >
            {layout.sideBySideFooter && onRequestLeave ? (
              <View style={styles.footerSideRow}>
                <ChessButton
                  title="Leave Table"
                  onPress={onRequestLeave}
                  variant="secondary"
                  size="sm"
                  style={styles.footerSideLeave}
                />
                <ChessButton
                  title={primaryLabel}
                  onPress={onNextHand}
                  variant={primaryActionVariant}
                  disabled={primaryActionDisabled}
                  size="sm"
                  style={styles.footerSidePrimary}
                />
              </View>
            ) : (
              <>
                <ChessButton
                  title={primaryLabel}
                  onPress={onNextHand}
                  variant={primaryActionVariant}
                  disabled={primaryActionDisabled}
                  size={layout.primaryButtonSize}
                  style={isTight ? styles.primaryBtnTight : undefined}
                />
                {hasSecondaryActions ? (
                  <View
                    style={[
                      styles.footerSecondaryRow,
                      isTight && styles.footerSecondaryRowTight,
                      isUltra && styles.footerSecondaryRowUltra,
                    ]}
                  >
                    {secondaryFooterAction ? (
                      <ChessButton
                        icon={secondaryFooterAction.icon}
                        title={secondaryFooterAction.title}
                        onPress={secondaryFooterAction.onPress}
                        disabled={secondaryFooterAction.disabled}
                        variant="secondary"
                        size="sm"
                        style={[
                          styles.footerSecondaryBtn,
                          (isTight || isUltra) && styles.secondaryBtnTight,
                        ]}
                      />
                    ) : null}
                    {onRequestLeave ? (
                      <ChessButton
                        title="Leave Table"
                        onPress={onRequestLeave}
                        variant="secondary"
                        size="sm"
                        style={[
                          styles.footerSecondaryBtn,
                          (isTight || isUltra) && styles.secondaryBtnTight,
                        ]}
                      />
                    ) : null}
                  </View>
                ) : null}
              </>
            )}
          </View>
        </View>
      </View>
    </AppModal>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  backdrop: {
    flex: 1,
    height: '100%',
    overflow: 'hidden',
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
    paddingTop: 9,
    paddingHorizontal: 14,
    paddingBottom: 7,
  },
  bannerTight: {
    paddingTop: 7,
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  bannerUltra: {
    paddingTop: 5,
    paddingHorizontal: 10,
    paddingBottom: 4,
  },
  kicker: {
    color: THEME.textMuted,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '900',
    letterSpacing: 1,
  },
  kickerCompact: {
    fontSize: 10,
    lineHeight: 13,
  },
  kickerTight: {
    fontSize: 10,
    lineHeight: 12,
  },
  title: {
    color: THEME.textPrimary,
    fontFamily: FONT_FAMILY.display,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    letterSpacing: 0,
    textAlign: 'center',
    marginTop: 2,
  },
  titleCompact: {
    fontSize: 19,
    lineHeight: 24,
    marginTop: 1,
  },
  titleTight: {
    fontSize: 17,
    lineHeight: 22,
    marginTop: 1,
  },
  titleUltra: {
    fontSize: 16,
    lineHeight: 20,
    marginTop: 0,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  ratingRowCompact: {
    marginTop: 4,
  },
  ratingRowTight: {
    marginTop: 3,
  },
  ratingRowUltra: {
    marginTop: 2,
  },
  ratingLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  ratingLabelTight: {
    fontSize: 11,
    lineHeight: 14,
  },
  ratingNum: {
    color: THEME.textPrimary,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  ratingNumTight: {
    fontSize: 12,
    lineHeight: 16,
  },
  deltaChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  deltaChipDense: {
    paddingHorizontal: 6,
    paddingVertical: 1,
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
    lineHeight: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  promotedText: {
    color: THEME.gold,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
    marginTop: 4,
    textAlign: 'center',
  },
  promotedTextCompact: {
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  promotedTextTight: {
    fontSize: 11,
    lineHeight: 14,
    marginTop: 1,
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
  tabRowCompact: {
    padding: 2,
    marginTop: 7,
  },
  tabRowTight: {
    padding: 2,
    marginTop: 6,
  },
  tabRowUltra: {
    padding: 2,
    marginTop: 5,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnDense: {
    paddingVertical: 5,
    minHeight: 26,
  },
  tabBtnActive: {
    backgroundColor: THEME.actionPrimary,
  },
  tabText: {
    color: THEME.textSecondary,
    fontFamily: FONT_FAMILY.display,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  tabTextDense: {
    fontSize: 11,
    lineHeight: 16,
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
    paddingVertical: 9,
  },
  scrollContentTight: {
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  scrollContentUltra: {
    paddingHorizontal: 8,
    paddingVertical: 5,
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
    paddingVertical: 8,
  },
  footerTight: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  footerUltra: {
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  primaryBtnTight: {
    paddingVertical: 8,
  },
  secondaryBtnTight: {
    paddingVertical: 6,
  },
  footerSideRow: {
    flexDirection: 'row',
    gap: 8,
  },
  footerSideLeave: {
    flex: 1,
  },
  footerSidePrimary: {
    flex: 2,
  },
  footerSecondaryRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  footerSecondaryRowTight: {
    marginTop: 5,
  },
  footerSecondaryRowUltra: {
    marginTop: 4,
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
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginBottom: 7,
  },
  scoreSplitTight: {
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginBottom: 6,
  },
  scoreSplitUltra: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginBottom: 5,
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
    height: 36,
  },
  splitDividerTight: {
    height: 30,
  },
  splitLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  splitLabelDense: {
    fontSize: 11,
    lineHeight: 13,
  },
  splitValue: {
    color: THEME.gold,
    fontFamily: FONT_FAMILY.display,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  splitValueCompact: {
    fontSize: 19,
    lineHeight: 24,
    marginTop: 1,
  },
  splitValueTight: {
    fontSize: 17,
    lineHeight: 22,
    marginTop: 1,
  },
  splitValueUltra: {
    fontSize: 16,
    lineHeight: 21,
    marginTop: 0,
  },
  splitSub: {
    color: THEME.textMuted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  splitSubDense: {
    fontSize: 10,
    lineHeight: 13,
    marginTop: 1,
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
    lineHeight: 18,
    fontWeight: '800',
  },
  accuracyPct: {
    color: THEME.accentEmeraldText,
    fontFamily: FONT_FAMILY.display,
    fontSize: 16,
    lineHeight: 22,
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
    lineHeight: 15,
    marginTop: 4,
    fontWeight: '600',
  },
  accuracyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 34,
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 7,
  },
  accuracyStripTight: {
    minHeight: 28,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginBottom: 6,
  },
  accuracyStripLabel: {
    color: THEME.textPrimary,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
  },
  accuracyStripTrack: {
    flex: 1,
    height: 6,
    backgroundColor: THEME.bgInset,
    borderRadius: 3,
    overflow: 'hidden',
  },
  accuracyStripPct: {
    color: THEME.accentEmeraldText,
    fontFamily: FONT_FAMILY.display,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  accuracyStripArrow: {
    color: THEME.textMuted,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '800',
  },
  burySection: {
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    marginBottom: 8,
  },
  buryCards: {
    flexDirection: 'row',
    gap: 10,
  },
  buryRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingHorizontal: 10,
  },
  buryRowCardCompact: {
    paddingVertical: 5,
    marginBottom: 7,
  },
  buryRowCardTight: {
    paddingVertical: 4,
    marginBottom: 6,
  },
  buryRowCardUltra: {
    paddingVertical: 3,
    marginBottom: 5,
  },
  buryRowText: {
    flex: 1,
    paddingRight: 8,
  },
  buryRowLabel: {
    color: THEME.textSecondary,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
  },
  buryRowSubLabel: {
    color: THEME.textMuted,
    fontSize: 10,
    lineHeight: 13,
    marginTop: 1,
  },
  buryRowCards: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reasonsBox: {
    backgroundColor: THEME.bgInset,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
    gap: 4,
  },
  reasonsBoxCompact: {
    paddingVertical: 5,
    paddingHorizontal: 9,
    marginBottom: 7,
    gap: 2,
  },
  reasonsBoxTight: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginBottom: 6,
    gap: 1,
  },
  reasonsBoxUltra: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginBottom: 5,
    gap: 1,
  },
  reasonText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  reasonTextCompact: {
    fontSize: 11,
    lineHeight: 16,
  },
  reasonTextTight: {
    fontSize: 11,
    lineHeight: 15,
  },
  reasonTextUltra: {
    fontSize: 10,
    lineHeight: 14,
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
  tableHeaderTight: {
    paddingVertical: 4,
  },
  tableHeaderUltra: {
    paddingVertical: 3,
  },
  th: {
    color: THEME.textMuted,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  thTight: {
    fontSize: 10,
    lineHeight: 12,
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
    paddingVertical: 4,
  },
  tableRowTight: {
    paddingVertical: 3,
  },
  tableRowUltra: {
    paddingVertical: 2,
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
    fontSize: 12,
    lineHeight: 18,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  tdDense: {
    fontSize: 12,
    lineHeight: 16,
  },
  tdRating: {
    color: THEME.textMuted,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  tdRatingDense: {
    fontSize: 10,
    lineHeight: 14,
  },
  readyTag: {
    color: THEME.accentEmeraldText,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '900',
  },
  tdMuted: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  tdMutedDense: {
    fontSize: 11,
    lineHeight: 14,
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
    lineHeight: 20,
    fontWeight: '900',
  },
  reviewHeroBody: {
    flex: 1,
    minWidth: 0,
  },
  reviewRowBody: {
    flex: 1,
    minWidth: 0,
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
  countBadgeWrap: {
    marginBottom: 3,
  },
  countNum: {
    color: THEME.textPrimary,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '900',
  },
  countLabel: {
    color: THEME.textMuted,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '700',
  },
  reviewList: {
    gap: 8,
  },
  inspectHint: {
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 16,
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
    flexShrink: 1,
    color: THEME.textPrimary,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '800',
  },
  reviewPhaseTag: {
    flexShrink: 0,
    color: THEME.textMuted,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '800',
  },
  inspectPill: {
    flexShrink: 0,
    backgroundColor: THEME.accentEmeraldSubtle,
    borderWidth: 1,
    borderColor: THEME.accentEmeraldBorder,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  inspectPillText: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '800',
  },
  reviewContextLine: {
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    marginTop: 2,
  },
  suspicionMiniPill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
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
    fontSize: 11.5,
    lineHeight: 16,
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
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
    marginTop: 2,
  },
  reviewComment: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 3,
  },
});
