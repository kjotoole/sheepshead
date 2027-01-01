import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Rect } from 'react-native-svg';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { SvgCard } from '../components/cards/SvgCard';
import { MoveBadge } from '../components/game/MoveBadge';
import {
  HandReplayBoard,
  ReplayStepMode,
} from '../components/history/HandReplayBoard';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { PrimaryBottomNav } from '../components/ui/PrimaryBottomNav';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import { SuitText } from '../components/ui/SuitText';
import { getCard, sortHand } from '../engine/cards';
import { replayHandTimeline } from '../engine/handHistory';
import {
  CompletedHandRecord,
  computeHandHistoryStats,
  filterHandHistorySummaries,
  getAdjacentMatchHands,
  HandHistoryMode,
  HandHistorySummary,
  HandViewerRole,
} from '../engine/handHistoryMeta';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import {
  getPrefetchPressProps,
  pushRoute,
  replaceRoute,
} from '../utils/appNavigation';
import { FONT_FAMILY } from '../theme/typography';
import { triggerLightHaptic } from '../utils/haptics';
import {
  loadHandDetailWithFallback,
  loadLocalHandHistorySummaries,
  removeHandHistoryRecord,
  syncHandHistoryWithServer,
} from '../utils/handHistoryStore';
import { preloadCardSounds } from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';
import {
  createTabListKeyDownHandler,
  isImeComposingEvent,
} from '../utils/webA11y';

type ModeFilter = 'all' | HandHistoryMode;
type OutcomeFilter = 'all' | 'wins' | 'losses';
type AnalysisTab = 'moves' | 'tricks' | 'details';

const MODE_TABS: readonly { id: ModeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'online-multiplayer', label: 'Online' },
  { id: 'solo-bots', label: 'Solo' },
];

const ANALYSIS_TABS: readonly { id: AnalysisTab; label: string }[] = [
  { id: 'moves', label: 'Move Review' },
  { id: 'tricks', label: 'All Tricks' },
  { id: 'details', label: 'Score & Deal' },
];

const ROLE_OPTIONS: readonly { id: 'all' | HandViewerRole; label: string }[] = [
  { id: 'all', label: 'All Roles' },
  { id: 'picker', label: 'Picker' },
  { id: 'solo', label: 'Solo' },
  { id: 'partner', label: 'Partner' },
  { id: 'defender', label: 'Defender' },
  { id: 'leaster', label: 'Leaster' },
];

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days < 14) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatSigned(val: number): string {
  return val > 0 ? `+${val}` : `${val}`;
}

function formatRoleLabel(role: HandViewerRole): string {
  switch (role) {
    case 'picker':
      return 'Picker';
    case 'solo':
      return 'Solo';
    case 'partner':
      return 'Partner';
    case 'defender':
      return 'Defender';
    case 'leaster':
      return 'Leaster';
  }
}

export default function HistoryScreen() {
  const params = useLocalSearchParams<{ hand?: string; mode?: string; match?: string }>();
  const selectedHandId =
    typeof params.hand === 'string' && params.hand.trim() ? params.hand.trim() : null;
  const initialModeParam: ModeFilter =
    params.mode === 'online' || params.mode === 'online-multiplayer'
      ? 'online-multiplayer'
      : params.mode === 'solo' || params.mode === 'solo-bots'
        ? 'solo-bots'
        : 'all';
  const matchFilter =
    typeof params.match === 'string' && params.match.trim() ? params.match.trim() : null;

  usePageTitle(
    selectedHandId
      ? 'Hand Review | The Sheepshead Fold'
      : 'Game History | The Sheepshead Fold',
  );

  const { theme: THEME, moveClassStyle: MOVE_CLASS_STYLE } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { settings } = useGameSettings();
  const { activeProfile, isAuthenticated, openAuthSheet } = useAuth();
  const { width } = useWindowDimensions();
  const isWide = width >= 920;
  const isMobile = width < 600;

  const [summaries, setSummaries] = useState<HandHistorySummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<number | null>(null);

  const [modeFilter, setModeFilter] = useState<ModeFilter>(initialModeParam);
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('all');
  const [mistakesOnly, setMistakesOnly] = useState(false);
  const [roleFilter, setRoleFilter] = useState<'all' | HandViewerRole>('all');

  const [loadedDetail, setLoadedDetail] = useState<{
    handId: string;
    record: CompletedHandRecord | null;
    error: string | null;
  } | null>(null);
  const detailRecord =
    selectedHandId && loadedDetail?.handId === selectedHandId ? loadedDetail.record : null;
  const detailError =
    selectedHandId && loadedDetail?.handId === selectedHandId ? loadedDetail.error : null;
  const loadingDetail = Boolean(selectedHandId && loadedDetail?.handId !== selectedHandId);

  const [frameState, setFrameState] = useState<{ handId: string; index: number } | null>(null);
  const [stepMode, setStepMode] = useState<ReplayStepMode>('decisions');
  const [showAllHands, setShowAllHands] = useState(false);
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>('moves');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const archiveScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const refreshArchive = useCallback(
    async (opts?: { appendBefore?: number }) => {
      if (opts?.appendBefore === undefined) {
        const local = await loadLocalHandHistorySummaries(activeProfile.id);
        setSummaries(local);
        setLoadingList(false);
      }
      if (!isAuthenticated) {
        setSyncNotice(null);
        setHasMore(false);
        setNextBefore(null);
        return;
      }
      setSyncing(true);
      try {
        const res = await syncHandHistoryWithServer(activeProfile.id, {
          limit: 50,
          before: opts?.appendBefore,
        });
        setSummaries(res.items);
        setHasMore(res.hasMore);
        setNextBefore(res.nextBefore);
        if (res.onlineError) {
          setSyncNotice(res.onlineError);
        } else if (res.syncedCount > 0) {
          setSyncNotice(`Synced ${res.syncedCount} offline hand${res.syncedCount === 1 ? '' : 's'} to cloud.`);
        } else {
          setSyncNotice(null);
        }
      } finally {
        setSyncing(false);
        setLoadingList(false);
      }
    },
    [activeProfile.id, isAuthenticated],
  );

  useFocusEffect(
    useCallback(() => {
      refreshArchive();
    }, [refreshArchive]),
  );

  // Load selected hand detail asynchronously without synchronous setState in effect
  useEffect(() => {
    if (!selectedHandId) return;
    let active = true;
    loadHandDetailWithFallback(activeProfile.id, selectedHandId, isAuthenticated)
      .then((rec) => {
        if (!active) return;
        if (!rec) {
          setLoadedDetail({
            handId: selectedHandId,
            record: null,
            error: 'This hand could not be found in your history.',
          });
          return;
        }
        setLoadedDetail({ handId: selectedHandId, record: rec, error: null });
        setAnalysisTab('moves');
        setConfirmDeleteId(null);
      })
      .catch(() => {
        if (active) {
          setLoadedDetail({
            handId: selectedHandId,
            record: null,
            error: 'Could not load this hand for review.',
          });
        }
      });
    return () => {
      active = false;
    };
  }, [activeProfile.id, selectedHandId, isAuthenticated]);

  const timeline = useMemo(
    () => (detailRecord ? replayHandTimeline(detailRecord) : null),
    [detailRecord],
  );

  const defaultFrameIndex = useMemo(() => {
    if (!timeline) return 0;
    if (timeline.keyMomentFrameIndices.length > 0) return timeline.keyMomentFrameIndices[0];
    if (timeline.decisionFrameIndices.length > 0) return timeline.decisionFrameIndices[0];
    return 0;
  }, [timeline]);

  const frameIndex =
    selectedHandId && frameState?.handId === selectedHandId
      ? frameState.index
      : defaultFrameIndex;

  const setFrameIndex = useCallback(
    (next: number | ((cur: number) => number)) => {
      if (!selectedHandId) return;
      setFrameState((prev) => {
        const current = prev?.handId === selectedHandId ? prev.index : defaultFrameIndex;
        const resolved = typeof next === 'function' ? next(current) : next;
        return { handId: selectedHandId, index: resolved };
      });
    },
    [selectedHandId, defaultFrameIndex],
  );

  const handleBackToArchive = useCallback(() => {
    triggerLightHaptic();
    replaceRoute('/history');
  }, []);

  const handleOpenHand = useCallback((handId: string) => {
    triggerLightHaptic();
    pushRoute(`/history?hand=${encodeURIComponent(handId)}`);
  }, []);

  const handleDeleteCurrentHand = useCallback(async () => {
    if (!detailRecord) return;
    triggerLightHaptic();
    const targetId = detailRecord.id;
    await removeHandHistoryRecord(activeProfile.id, targetId, {
      syncToServer: isAuthenticated,
    });
    setSummaries((prev) => prev.filter((item) => item.id !== targetId));
    setConfirmDeleteId(null);
    replaceRoute('/history');
  }, [activeProfile.id, detailRecord, isAuthenticated]);

  // Desktop web keyboard navigation inside Hand Review
  useEffect(() => {
    if (Platform.OS !== 'web' || !timeline || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposingEvent(e)) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const maxIdx = timeline.frames.length - 1;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFrameIndex((cur) => {
          if (stepMode === 'all') return Math.min(maxIdx, cur + 1);
          const stops = Array.from(new Set([0, ...timeline.decisionFrameIndices, maxIdx])).sort(
            (a, b) => a - b,
          );
          return stops.find((idx) => idx > cur) ?? maxIdx;
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFrameIndex((cur) => {
          if (stepMode === 'all') return Math.max(0, cur - 1);
          const stops = Array.from(new Set([0, ...timeline.decisionFrameIndices, maxIdx])).sort(
            (a, b) => a - b,
          );
          for (let i = stops.length - 1; i >= 0; i--) {
            if (stops[i] < cur) return stops[i];
          }
          return 0;
        });
      } else if (e.key === 'Home') {
        e.preventDefault();
        setFrameIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setFrameIndex(maxIdx);
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        setShowAllHands((v) => !v);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleBackToArchive();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [timeline, stepMode, handleBackToArchive, setFrameIndex]);

  const filteredSummaries = useMemo(
    () =>
      filterHandHistorySummaries(summaries, {
        mode: modeFilter,
        outcome: outcomeFilter,
        mistakesOnly,
        role: roleFilter,
        matchId: matchFilter,
      }),
    [summaries, modeFilter, outcomeFilter, mistakesOnly, roleFilter, matchFilter],
  );

  const stats = useMemo(
    () => computeHandHistoryStats(filteredSummaries),
    [filteredSummaries],
  );

  const adjacent = useMemo(
    () => (detailRecord ? getAdjacentMatchHands(summaries, detailRecord) : null),
    [summaries, detailRecord],
  );

  const modeTabKeyDown = useMemo(
    () =>
      createTabListKeyDownHandler(
        MODE_TABS.map((t) => t.id),
        modeFilter,
        (next) => setModeFilter(next),
      ),
    [modeFilter],
  );

  const analysisTabKeyDown = useMemo(
    () =>
      createTabListKeyDownHandler(
        ANALYSIS_TABS.map((t) => t.id),
        analysisTab,
        (next) => setAnalysisTab(next),
      ),
    [analysisTab],
  );

  const getAccuracyColor = (accuracy: number | null) => {
    if (accuracy === null) return { bg: THEME.bgInset, border: THEME.borderStrong, text: THEME.textSecondary };
    if (accuracy >= 88) return { bg: THEME.accentEmeraldSubtle, border: THEME.accentEmerald, text: THEME.accentEmeraldText };
    if (accuracy >= 72) return { bg: THEME.goldSubtle, border: THEME.borderGold, text: THEME.goldLight };
    return { bg: THEME.dangerSubtle, border: THEME.dangerAction, text: THEME.dangerText };
  };

  // =========================================================================
  // REVIEW VIEW (single hand selected)
  // =========================================================================
  if (selectedHandId) {
    const activeFrame = timeline ? timeline.frames[Math.max(0, Math.min(timeline.frames.length - 1, frameIndex))] : null;
    const activeReviewEntry = activeFrame?.reviewEntry ?? null;
    const activeSuspicionTells = activeFrame?.suspicion?.currentTrickTells ?? [];

    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View role="banner" style={styles.header}>
          <Pressable
            onPress={handleBackToArchive}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel="Back to Game History"
          >
            <Text style={styles.backText}>← History</Text>
          </Pressable>

          <Heading level={1} style={styles.reviewHeaderTitle} numberOfLines={1}>
            {detailRecord
              ? `${detailRecord.mode === 'online-multiplayer' ? 'Online' : 'Solo'} · Hand #${detailRecord.handNumber}`
              : 'Hand Review'}
          </Heading>

          {adjacent && adjacent.total > 1 ? (
            <View style={styles.matchStepper}>
              <Pressable
                onPress={() => adjacent.prev && handleOpenHand(adjacent.prev.id)}
                disabled={!adjacent.prev}
                style={[styles.stepNavBtn, !adjacent.prev && styles.stepNavBtnDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Previous hand in match"
              >
                <SheepsheadIcon
                  name="chevron-left"
                  size={15}
                  color={adjacent.prev ? THEME.textPrimary : THEME.textMuted}
                  decorative
                />
              </Pressable>
              <Text style={styles.matchStepText}>
                {adjacent.index + 1}/{adjacent.total}
              </Text>
              <Pressable
                onPress={() => adjacent.next && handleOpenHand(adjacent.next.id)}
                disabled={!adjacent.next}
                style={[styles.stepNavBtn, !adjacent.next && styles.stepNavBtnDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Next hand in match"
              >
                <SheepsheadIcon
                  name="chevron-right"
                  size={15}
                  color={adjacent.next ? THEME.textPrimary : THEME.textMuted}
                  decorative
                />
              </Pressable>
            </View>
          ) : (
            <View style={{ width: isMobile ? 48 : 80 }} />
          )}
        </View>

        <View role="main" style={{ flex: 1 }}>
          {loadingDetail ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={THEME.gold} />
              <Text style={styles.centerText}>Loading hand replay…</Text>
            </View>
          ) : detailError || !detailRecord || !timeline ? (
            <View style={styles.centerBox}>
              <Text style={styles.emptyTitle}>Hand Not Available</Text>
              <Text style={styles.centerText}>{detailError ?? 'Could not load replay data.'}</Text>
              <ChessButton
                title="Back to History"
                variant="secondary"
                size="md"
                onPress={handleBackToArchive}
              />
            </View>
          ) : (
            <ScrollView
              bounces={false}
              overScrollMode="never"
              contentContainerStyle={styles.scroll}
            >
              <View style={[styles.container, styles.reviewContainer]}>
                {/* Overview Summary Strip */}
                <View style={styles.overviewCard}>
                  <View style={styles.overviewTop}>
                    {(() => {
                      const accStyle = getAccuracyColor(detailRecord.accuracy);
                      return (
                        <View
                          style={[
                            styles.accBadgeLg,
                            { backgroundColor: accStyle.bg, borderColor: accStyle.border },
                          ]}
                        >
                          <Text style={[styles.accBadgeLgValue, { color: accStyle.text }]}>
                            {detailRecord.accuracy !== null ? `${detailRecord.accuracy}%` : '—'}
                          </Text>
                          <Text style={[styles.accBadgeLgLabel, { color: accStyle.text }]}>
                            ACC
                          </Text>
                        </View>
                      );
                    })()}

                    <View style={styles.overviewMeta}>
                      <View style={styles.badgeLine}>
                        <View
                          style={[
                            styles.modeChip,
                            detailRecord.mode === 'online-multiplayer' && styles.modeChipOnline,
                          ]}
                        >
                          <Text
                            style={[
                              styles.modeChipText,
                              detailRecord.mode === 'online-multiplayer' && styles.modeChipOnlineText,
                            ]}
                          >
                            {detailRecord.mode === 'online-multiplayer'
                              ? `ONLINE${detailRecord.roomCode ? ` · ${detailRecord.roomCode.slice(0, 5)}` : ''}`
                              : 'SOLO'}
                          </Text>
                        </View>
                        <View style={styles.roleChip}>
                          <Text style={styles.roleChipText}>
                            {formatRoleLabel(detailRecord.viewerRole).toUpperCase()}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.resultChip,
                            detailRecord.isDoublerRedeal || detailRecord.isMisdealRedeal
                              ? styles.resultChipDraw
                              : detailRecord.viewerWon
                                ? styles.resultChipWin
                                : styles.resultChipLoss,
                          ]}
                        >
                          <Text
                            style={[
                              styles.resultChipText,
                              detailRecord.isDoublerRedeal || detailRecord.isMisdealRedeal
                                ? styles.resultChipDrawText
                                : detailRecord.viewerWon
                                  ? styles.resultChipWinText
                                  : styles.resultChipLossText,
                            ]}
                          >
                            {detailRecord.isDoublerRedeal || detailRecord.isMisdealRedeal
                              ? 'REDEAL'
                              : `${detailRecord.viewerWon ? 'WIN' : 'LOSS'} ${formatSigned(detailRecord.viewerDelta)}`}
                          </Text>
                        </View>
                      </View>
                      <SuitText
                        text={detailRecord.contractSummary}
                        colorMode={settings.deckColorMode}
                        style={styles.overviewContract}
                      />
                      <Text style={styles.overviewSub}>
                        {detailRecord.review.coachSummary}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.moveCountsRow}>
                    {(['best', 'good', 'mistake', 'blunder'] as const).map((cls) => (
                      <View key={cls} style={styles.countPill}>
                        <View
                          style={[
                            styles.countDot,
                            { backgroundColor: MOVE_CLASS_STYLE[cls].bg },
                          ]}
                        />
                        <Text style={styles.countPillText}>
                          {detailRecord.moveCounts[cls]} {cls}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {timeline.keyMomentFrameIndices.length > 0 && (
                    <View style={styles.keyMomentsWrap}>
                      <View style={styles.keyMomentsTitleRow}>
                        <SheepsheadIcon name="target" size={13} color={THEME.goldLight} decorative />
                        <Text style={styles.keyMomentsTitle}>KEY MOMENTS</Text>
                      </View>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.keyMomentsRow}
                      >
                        {timeline.keyMomentFrameIndices.map((fIdx) => {
                          const fr = timeline.frames[fIdx];
                          const entry = fr.reviewEntry;
                          if (!entry) return null;
                          const isSelected = frameIndex === fIdx;
                          const clsStyle = MOVE_CLASS_STYLE[entry.classification];
                          const shortLabel =
                            entry.phase === 'playing'
                              ? `T${entry.trickNumber}`
                              : entry.phase.charAt(0).toUpperCase() + entry.phase.slice(1);
                          return (
                            <Pressable
                              key={entry.id}
                              onPress={() => {
                                triggerLightHaptic();
                                setFrameIndex(fIdx);
                              }}
                              style={[
                                styles.keyMomentPill,
                                { borderColor: isSelected ? clsStyle.bg : THEME.borderStrong },
                                isSelected && { backgroundColor: THEME.bgCardElevated },
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`Jump to ${shortLabel} ${entry.classification}`}
                              aria-pressed={isSelected}
                            >
                              <View
                                style={[
                                  styles.keyMomentDot,
                                  { backgroundColor: clsStyle.bg },
                                ]}
                              />
                              <Text style={styles.keyMomentText}>
                                {shortLabel} · {entry.playerActionLabel}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    </View>
                  )}
                </View>

                {/* Decision Timeline Ribbon */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.timelineRibbon}
                >
                  {timeline.frames
                    .filter(
                      (fr) =>
                        fr.kind === 'deal' ||
                        fr.kind === 'hand-over' ||
                        fr.isViewerDecision,
                    )
                    .map((fr) => {
                      const active = fr.index === frameIndex;
                      const dotColor = fr.reviewEntry
                        ? MOVE_CLASS_STYLE[fr.reviewEntry.classification].bg
                        : null;
                      const lbl =
                        fr.kind === 'deal'
                          ? 'Deal'
                          : fr.kind === 'hand-over'
                            ? 'Result'
                            : fr.phase === 'playing'
                              ? `T${fr.trickNumber}`
                              : fr.phase.charAt(0).toUpperCase() + fr.phase.slice(1);
                      return (
                        <Pressable
                          key={`rib-${fr.index}`}
                          onPress={() => {
                            triggerLightHaptic();
                            setFrameIndex(fr.index);
                          }}
                          style={[styles.ribbonPill, active && styles.ribbonPillActive]}
                          accessibilityRole="button"
                          aria-pressed={active}
                        >
                          {dotColor && (
                            <View style={[styles.ribbonDot, { backgroundColor: dotColor }]} />
                          )}
                          <Text style={[styles.ribbonText, active && styles.ribbonTextActive]}>
                            {lbl}
                          </Text>
                        </Pressable>
                      );
                    })}
                </ScrollView>

                {/* Main Split Review Workspace */}
                <View style={[styles.reviewGrid, isWide && styles.reviewGridWide]}>
                  <View style={[styles.boardCol, isWide && styles.boardColWide]}>
                    <HandReplayBoard
                      record={detailRecord}
                      timeline={timeline}
                      frameIndex={frameIndex}
                      stepMode={stepMode}
                      showAllHands={showAllHands}
                      deckStyle={settings.deckStyle}
                      colorMode={settings.deckColorMode}
                      showTrumpBadges={settings.showTrumpBadges}
                      showPointBadges={settings.showPointBadges}
                      onChangeFrame={setFrameIndex}
                      onChangeStepMode={setStepMode}
                      onToggleShowAllHands={() => setShowAllHands((v) => !v)}
                    />
                  </View>

                  <View style={[styles.analysisCol, isWide && styles.analysisColWide]}>
                    {/* Active Coach Insight Card */}
                    <View style={styles.coachCard}>
                      <View style={styles.coachCardTop}>
                        <PlayerAvatar avatarId="coach" size={32} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.coachKicker}>COACH INSIGHT</Text>
                          {activeReviewEntry ? (
                            <View style={styles.coachBadgeRow}>
                              <MoveBadge
                                classification={activeReviewEntry.classification}
                                size="sm"
                                showLabel
                              />
                              <Text style={styles.coachPhaseText}>
                                {activeReviewEntry.phase === 'playing'
                                  ? `Trick ${activeReviewEntry.trickNumber}`
                                  : activeReviewEntry.phase}
                              </Text>
                            </View>
                          ) : (
                            <Text style={styles.coachPhaseText}>
                              {activeFrame?.label ?? 'Step through your decisions'}
                            </Text>
                          )}
                        </View>
                      </View>

                      {activeReviewEntry ? (
                        <View style={styles.coachBody}>
                          <View style={styles.compareRow}>
                            <View style={styles.compareBox}>
                              <Text style={styles.compareLabel}>YOU PLAYED</Text>
                              <SuitText
                                text={activeReviewEntry.playerActionLabel}
                                colorMode={settings.deckColorMode}
                                style={styles.compareVal}
                              />
                            </View>
                            {activeReviewEntry.classification !== 'best' && (
                              <View style={[styles.compareBox, styles.compareBoxBest]}>
                                <Text style={styles.compareLabelBest}>COACH BEST</Text>
                                <SuitText
                                  text={activeReviewEntry.bestActionLabel}
                                  colorMode={settings.deckColorMode}
                                  style={styles.compareVal}
                                />
                              </View>
                            )}
                          </View>
                          <SuitText
                            text={activeReviewEntry.coachComment}
                            colorMode={settings.deckColorMode}
                            style={styles.coachComment}
                          />
                        </View>
                      ) : (
                        <Text style={styles.coachHintText}>
                          {timeline.decisionFrameIndices.length > 0
                            ? 'Use Next / Prev or click any move below to compare your play against the Coach recommendation.'
                            : 'No viewer decisions recorded for this hand.'}
                        </Text>
                      )}

                      {activeSuspicionTells.length > 0 && (
                        <View style={styles.tellBox}>
                          <Text style={styles.tellBoxTitle}>PARTNER TELLS ON THIS TRICK</Text>
                          {activeSuspicionTells.map((tell, idx) => (
                            <SuitText
                              key={`${tell.seat}-${idx}`}
                              text={`${tell.playerName}: ${tell.shortLabel} — ${tell.reason}`}
                              colorMode={settings.deckColorMode}
                              style={styles.tellLine}
                            />
                          ))}
                        </View>
                      )}
                    </View>

                    {/* 3-Tab Analysis Panel */}
                    <View style={styles.tabsCard}>
                      <View
                        role="tablist"
                        accessibilityRole="tablist"
                        style={styles.analysisTabBar}
                        {...(Platform.OS === 'web'
                          ? ({ onKeyDown: analysisTabKeyDown } as object)
                          : null)}
                      >
                        {ANALYSIS_TABS.map((t) => {
                          const active = analysisTab === t.id;
                          return (
                            <Pressable
                              key={t.id}
                              role="tab"
                              accessibilityRole="tab"
                              accessibilityState={{ selected: active }}
                              aria-selected={active}
                              onPress={() => {
                                triggerLightHaptic();
                                setAnalysisTab(t.id);
                              }}
                              style={[styles.analysisTab, active && styles.analysisTabActive]}
                            >
                              <Text
                                style={[
                                  styles.analysisTabText,
                                  active && styles.analysisTabTextActive,
                                ]}
                              >
                                {t.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>

                      {analysisTab === 'moves' && (
                        <View style={styles.tabBody}>
                          {detailRecord.review.entries.length === 0 ? (
                            <Text style={styles.mutedLine}>No evaluated moves for this hand.</Text>
                          ) : (
                            detailRecord.review.entries.map((entry) => {
                              const targetFrame = timeline.frames.find(
                                (fr) => fr.reviewEntry?.id === entry.id,
                              );
                              const isCurrent = targetFrame?.index === frameIndex;
                              return (
                                <Pressable
                                  key={entry.id}
                                  onPress={() => {
                                    triggerLightHaptic();
                                    if (targetFrame) setFrameIndex(targetFrame.index);
                                  }}
                                  style={[styles.moveRow, isCurrent && styles.moveRowActive]}
                                  accessibilityRole="button"
                                >
                                  <View style={styles.moveRowTop}>
                                    <MoveBadge classification={entry.classification} size="sm" showLabel />
                                    <Text style={styles.moveRowPhase}>
                                      {entry.phase === 'playing'
                                        ? `Trick ${entry.trickNumber}`
                                        : entry.phase.charAt(0).toUpperCase() +
                                          entry.phase.slice(1)}
                                    </Text>
                                    <SuitText
                                      text={entry.playerActionLabel}
                                      colorMode={settings.deckColorMode}
                                      style={styles.moveRowAction}
                                    />
                                  </View>
                                  {entry.classification !== 'best' && (
                                    <SuitText
                                      text={`Better: ${entry.bestActionLabel}`}
                                      colorMode={settings.deckColorMode}
                                      style={styles.moveRowBest}
                                    />
                                  )}
                                </Pressable>
                              );
                            })
                          )}
                        </View>
                      )}

                      {analysisTab === 'tricks' && (
                        <View style={styles.tabBody}>
                          {timeline.finalState.completedTricks.length === 0 ? (
                            <Text style={styles.mutedLine}>
                              {detailRecord.isMisdealRedeal
                                ? 'Misdeal (No Ace, No Face, No Trump) — no tricks played.'
                                : detailRecord.isDoublerRedeal
                                  ? 'All passed — no tricks played.'
                                  : 'No completed tricks recorded.'}
                            </Text>
                          ) : (
                            timeline.finalState.completedTricks.map((trick) => {
                              const winSeat = trick.winnerSeat ?? trick.leadSeat;
                              const trickFrame = timeline.frames.find(
                                (fr) =>
                                  fr.kind === 'trick-over' &&
                                  fr.trickNumber === trick.number,
                              );
                              return (
                                <Pressable
                                  key={trick.number}
                                  onPress={() => {
                                    triggerLightHaptic();
                                    if (trickFrame) setFrameIndex(trickFrame.index);
                                  }}
                                  style={[
                                    styles.trickListRow,
                                    trickFrame?.index === frameIndex && styles.moveRowActive,
                                  ]}
                                  accessibilityRole="button"
                                >
                                  <View style={styles.trickListTop}>
                                    <Text style={styles.trickListNum}>Trick {trick.number}</Text>
                                    <Text style={styles.trickListWinner}>
                                      Won by{' '}
                                      {winSeat === detailRecord.viewerSeat
                                        ? 'You'
                                        : detailRecord.players[winSeat]?.name}{' '}
                                      (+{trick.points}p)
                                    </Text>
                                  </View>
                                  <Text style={styles.trickListCards}>
                                    {trick.plays
                                      .map((pl) => {
                                        const name =
                                          pl.seat === detailRecord.viewerSeat
                                            ? 'You'
                                            : detailRecord.players[pl.seat]?.name;
                                        return `${name}: ${pl.card.rank}${
                                          pl.card.suit === 'clubs'
                                            ? '♣'
                                            : pl.card.suit === 'spades'
                                              ? '♠'
                                              : pl.card.suit === 'hearts'
                                                ? '♥'
                                                : '♦'
                                        }`;
                                      })
                                      .join(' · ')}
                                  </Text>
                                </Pressable>
                              );
                            })
                          )}
                        </View>
                      )}

                      {analysisTab === 'details' && (
                        <View style={styles.tabBody}>
                          <Text style={styles.detailSectionTitle}>SCORE BREAKDOWN</Text>
                          <View style={styles.scoreTable}>
                            {detailRecord.players.map((p) => {
                              const delta = detailRecord.result.seatDeltas[p.seat] ?? 0;
                              const isViewer = p.seat === detailRecord.viewerSeat;
                              return (
                                <View key={p.seat} style={styles.scoreRow}>
                                  <View style={styles.scorePlayerCell}>
                                    <PlayerAvatar avatarId={p.avatarId} size={22} />
                                    <Text
                                      style={[
                                        styles.scorePlayerName,
                                        isViewer && styles.scorePlayerNameViewer,
                                      ]}
                                      numberOfLines={1}
                                    >
                                      {isViewer ? `${p.name} (You)` : p.name}
                                    </Text>
                                  </View>
                                  <Text
                                    style={[
                                      styles.scoreDelta,
                                      delta > 0
                                        ? styles.scoreDeltaPos
                                        : delta < 0
                                          ? styles.scoreDeltaNeg
                                          : null,
                                    ]}
                                  >
                                    {formatSigned(delta)}
                                  </Text>
                                  <Text style={styles.scoreTotal}>
                                    {formatSigned(detailRecord.scoresAfter[p.seat] ?? 0)}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>

                          {detailRecord.result.reasons.length > 0 && (
                            <Text style={styles.reasonsText}>
                              {detailRecord.result.reasons.join(' · ')}
                            </Text>
                          )}

                          <Text style={styles.detailSectionTitle}>DEALT HANDS (ALL SEATS)</Text>
                          {detailRecord.players.map((p) => {
                            const dealt = sortHand(
                              (detailRecord.initialHands[p.seat] ?? []).map(getCard),
                            );
                            return (
                              <View key={`deal-${p.seat}`} style={styles.dealtRow}>
                                <Text style={styles.dealtSeatLabel}>
                                  {p.name}
                                  {p.seat === detailRecord.viewerSeat ? ' (You)' : ''}
                                </Text>
                                <ScrollView
                                  horizontal
                                  showsHorizontalScrollIndicator={false}
                                  contentContainerStyle={styles.dealtCardsRow}
                                >
                                  {dealt.map((card) => (
                                    <SvgCard
                                      key={card.id}
                                      card={card}
                                      deckStyle={settings.deckStyle}
                                      colorMode={settings.deckColorMode}
                                      width={38}
                                      showTrumpBadge={false}
                                      showPointBadge={false}
                                    />
                                  ))}
                                </ScrollView>
                              </View>
                            );
                          })}

                          <Text style={styles.detailSectionTitle}>RULES</Text>
                          <Text style={styles.mutedLine}>
                            {detailRecord.rules.playerCount}-Player ·{' '}
                            {detailRecord.rules.playerCount === 5
                              ? detailRecord.rules.partnerRule === 'called-ace'
                                ? 'Called Ace'
                                : 'Jack of Diamonds'
                              : '1 vs. 2'}{' '}
                            ·{' '}
                            {detailRecord.rules.allPassRule === 'leasters'
                              ? 'Leasters'
                              : 'Doublers'}
                            {detailRecord.rules.allowCracking ? ' · Cracking' : ''}
                            {detailRecord.rules.doubleOnTheBump ? ' · Double on Bump' : ''}
                          </Text>

                          <View style={styles.deleteZone}>
                            {confirmDeleteId === detailRecord.id ? (
                              <View style={styles.confirmDeleteRow}>
                                <Text style={styles.confirmDeleteText}>
                                  Remove this hand permanently?
                                </Text>
                                <View style={styles.confirmDeleteBtns}>
                                  <ChessButton
                                    title="Cancel"
                                    variant="secondary"
                                    size="sm"
                                    onPress={() => setConfirmDeleteId(null)}
                                  />
                                  <ChessButton
                                    title="Remove"
                                    variant="danger"
                                    size="sm"
                                    icon="trash"
                                    onPress={handleDeleteCurrentHand}
                                  />
                                </View>
                              </View>
                            ) : (
                              <Pressable
                                onPress={() => {
                                  triggerLightHaptic();
                                  setConfirmDeleteId(detailRecord.id);
                                }}
                                style={styles.deleteBtn}
                                accessibilityRole="button"
                                accessibilityLabel="Remove this hand from history"
                              >
                                <SheepsheadIcon
                                  name="trash"
                                  size={14}
                                  color={THEME.dangerText}
                                  decorative
                                />
                                <Text style={styles.deleteBtnText}>Remove from History</Text>
                              </Pressable>
                            )}
                          </View>
                        </View>
                      )}
                    </View>
                  </View>
                </View>
              </View>
            </ScrollView>
          )}
        </View>
        <PrimaryBottomNav
          activeTab="history"
          onActiveTabPress={() => replaceRoute('/history')}
        />
      </SafeAreaView>
    );
  }

  // =========================================================================
  // ARCHIVE VIEW (list of hands + stats dashboard)
  // =========================================================================
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="banner" style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <SheepsheadIcon
            name="history"
            size={20}
            color={THEME.accentEmeraldText}
            decorative
          />
          <Heading level={1} style={styles.headerTitle} numberOfLines={1}>
            Game History
          </Heading>
        </View>

        <Pressable
          onPress={() => {
            triggerLightHaptic();
            refreshArchive();
          }}
          style={styles.syncBtn}
          disabled={syncing}
          accessibilityRole="button"
          accessibilityLabel="Refresh game history"
        >
          {syncing ? (
            <ActivityIndicator size="small" color={THEME.goldLight} />
          ) : (
            <SheepsheadIcon name="replay" size={14} color={THEME.goldLight} decorative />
          )}
          {!isMobile && (
            <Text style={styles.syncBtnText}>{syncing ? 'Syncing…' : 'Sync'}</Text>
          )}
        </Pressable>
      </View>

      <View role="main" style={{ flex: 1 }}>
        <ScrollView
          ref={archiveScrollRef}
          bounces={false}
          overScrollMode="never"
          contentContainerStyle={styles.scroll}
        >
          <View style={styles.container}>
            {/* Guest Sync Prompt */}
            {!isAuthenticated && (
              <View style={styles.guestCard}>
                <View style={styles.guestTextCol}>
                  <Text style={styles.guestTitle}>Save Your History Across Devices</Text>
                  <Text style={styles.guestDesc}>
                    Solo hands are saved on this device. Sign in to archive every online and offline hand in the cloud.
                  </Text>
                </View>
                <ChessButton
                  title="Sign In"
                  variant="primary"
                  size="sm"
                  onPress={() => {
                    triggerLightHaptic();
                    openAuthSheet('/history');
                  }}
                />
              </View>
            )}

            {syncNotice && (
              <View style={styles.syncNoticeBar} role="status" aria-live="polite">
                <Text style={styles.syncNoticeText}>{syncNotice}</Text>
              </View>
            )}

            {/* Performance Dashboard */}
            <View style={styles.statsCard}>
              <View style={styles.statsGrid}>
                <View style={styles.statBox}>
                  <Text style={styles.statVal}>{stats.totalHands}</Text>
                  <Text style={styles.statLbl}>
                    HANDS ({stats.onlineHands} Online · {stats.soloHands} Solo)
                  </Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={[styles.statVal, { color: THEME.goldLight }]}>
                    {stats.avgAccuracy !== null ? `${stats.avgAccuracy}%` : '—'}
                  </Text>
                  <Text style={styles.statLbl}>AVG ACCURACY</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={[styles.statVal, { color: THEME.accentEmeraldText }]}>
                    {stats.winRate}%
                  </Text>
                  <Text style={styles.statLbl}>
                    WIN RATE ({stats.wins}W–{stats.losses}L)
                  </Text>
                </View>
                <View style={styles.statBox}>
                  <Text
                    style={[
                      styles.statVal,
                      stats.netScore > 0
                        ? { color: THEME.accentEmeraldText }
                        : stats.netScore < 0
                          ? { color: THEME.dangerText }
                          : null,
                    ]}
                  >
                    {formatSigned(stats.netScore)}
                  </Text>
                  <Text style={styles.statLbl}>NET SCORE</Text>
                </View>
              </View>

              {stats.recentAccuracies.length >= 2 && (
                <View style={styles.sparkRow}>
                  <Text style={styles.sparkLabel}>RECENT ACCURACY TREND</Text>
                  <Svg
                    width={stats.recentAccuracies.length * 16}
                    height={32}
                    viewBox={`0 0 ${stats.recentAccuracies.length * 16} 32`}
                    aria-hidden
                    accessible={false}
                    focusable={false}
                  >
                    {stats.recentAccuracies.map((pt, idx) => {
                      const barH = Math.max(4, Math.round((pt.accuracy / 100) * 28));
                      const fill =
                        pt.accuracy >= 88
                          ? THEME.accentEmerald
                          : pt.accuracy >= 72
                            ? THEME.gold
                            : THEME.dangerAction;
                      return (
                        <Rect
                          key={pt.id}
                          x={idx * 16 + 2}
                          y={30 - barH}
                          width={12}
                          height={barH}
                          rx={3}
                          fill={fill}
                        />
                      );
                    })}
                  </Svg>
                </View>
              )}
            </View>

            {/* Filters Bar */}
            <View style={styles.filterCard}>
              <View
                role="tablist"
                accessibilityRole="tablist"
                style={styles.modeTabRow}
                {...(Platform.OS === 'web'
                  ? ({ onKeyDown: modeTabKeyDown } as object)
                  : null)}
              >
                {MODE_TABS.map((t) => {
                  const active = modeFilter === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      role="tab"
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      aria-selected={active}
                      onPress={() => {
                        triggerLightHaptic();
                        setModeFilter(t.id);
                      }}
                      style={[styles.modeTab, active && styles.modeTabActive]}
                    >
                      <Text style={[styles.modeTabText, active && styles.modeTabTextActive]}>
                        {t.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterPillsRow}
              >
                {(
                  [
                    { id: 'all', label: 'All Results' },
                    { id: 'wins', label: 'Wins' },
                    { id: 'losses', label: 'Losses' },
                  ] as const
                ).map((opt) => {
                  const active = outcomeFilter === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => {
                        triggerLightHaptic();
                        setOutcomeFilter(opt.id);
                      }}
                      style={[styles.filterPill, active && styles.filterPillActive]}
                      accessibilityRole="button"
                      aria-pressed={active}
                    >
                      <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}

                <Pressable
                  onPress={() => {
                    triggerLightHaptic();
                    setMistakesOnly((v) => !v);
                  }}
                  style={[styles.filterPill, mistakesOnly && styles.filterPillWarn]}
                  accessibilityRole="button"
                  aria-pressed={mistakesOnly}
                >
                  <SheepsheadIcon
                    name="target"
                    size={12}
                    color={mistakesOnly ? THEME.goldLight : THEME.textSecondary}
                    decorative
                  />
                  <Text style={[styles.filterPillText, mistakesOnly && styles.filterPillWarnText]}>
                    Has Mistakes ({stats.mistakeHands})
                  </Text>
                </Pressable>

                {ROLE_OPTIONS.map((r) => {
                  const active = roleFilter === r.id;
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => {
                        triggerLightHaptic();
                        setRoleFilter(r.id);
                      }}
                      style={[styles.filterPill, active && styles.filterPillActive]}
                      accessibilityRole="button"
                      aria-pressed={active}
                    >
                      <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                        {r.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Archive List */}
            {loadingList ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="large" color={THEME.gold} />
              </View>
            ) : filteredSummaries.length === 0 ? (
              <View style={styles.emptyCard}>
                <SheepsheadIcon name="history" size={32} color={THEME.textMuted} decorative />
                <Text style={styles.emptyTitle}>
                  {summaries.length === 0 ? 'No Completed Hands Yet' : 'No Hands Match Filters'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {summaries.length === 0
                    ? 'Finish any Solo hand, or leave or finish an Online game, and your hands will appear here for full Coach review and replay.'
                    : 'Try clearing one of your filters to see all archived hands.'}
                </Text>
                <View style={styles.emptyActions}>
                  {summaries.length === 0 ? (
                    <>
                      <ChessButton
                        title="Play Online"
                        variant="primary"
                        size="md"
                        {...getPrefetchPressProps('/multiplayer')}
                        onPress={() => pushRoute('/multiplayer')}
                      />
                      <ChessButton
                        title="Play vs. Bots"
                        variant="secondary"
                        size="md"
                        {...getPrefetchPressProps('/play?mode=solo-bots')}
                        onPress={() => {
                          preloadCardSounds();
                          pushRoute('/play?mode=solo-bots');
                        }}
                      />
                    </>
                  ) : (
                    <ChessButton
                      title="Clear Filters"
                      variant="secondary"
                      size="md"
                      onPress={() => {
                        setModeFilter('all');
                        setOutcomeFilter('all');
                        setMistakesOnly(false);
                        setRoleFilter('all');
                      }}
                    />
                  )}
                </View>
              </View>
            ) : (
              <View style={styles.listWrap}>
                {filteredSummaries.map((item) => {
                  const accStyle = getAccuracyColor(item.accuracy);
                  const errCount = item.moveCounts.mistake + item.moveCounts.blunder;
                  return (
                    <Pressable
                      key={item.id}
                      testID={`history-card-${item.id}`}
                      onPress={() => handleOpenHand(item.id)}
                      style={({ pressed }) => [styles.handCard, pressed && styles.pressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`Review ${item.mode === 'online-multiplayer' ? 'Online' : 'Solo'} Hand ${item.handNumber}, ${item.contractSummary}`}
                    >
                      <View
                        style={[
                          styles.accBadge,
                          { backgroundColor: accStyle.bg, borderColor: accStyle.border },
                        ]}
                      >
                        <Text style={[styles.accBadgeVal, { color: accStyle.text }]}>
                          {item.accuracy !== null ? `${item.accuracy}%` : '—'}
                        </Text>
                        <Text style={[styles.accBadgeSub, { color: accStyle.text }]}>ACC</Text>
                      </View>

                      <View style={styles.handCardMid}>
                        <View style={styles.badgeLine}>
                          <View
                            style={[
                              styles.modeChip,
                              item.mode === 'online-multiplayer' && styles.modeChipOnline,
                            ]}
                          >
                            <Text
                              style={[
                                styles.modeChipText,
                                item.mode === 'online-multiplayer' && styles.modeChipOnlineText,
                              ]}
                            >
                              {item.mode === 'online-multiplayer' ? 'ONLINE' : 'SOLO'}
                            </Text>
                          </View>
                          <Text style={styles.handTitle}>Hand #{item.handNumber}</Text>
                          <Text style={styles.handMetaDot}>·</Text>
                          <Text style={styles.handTime}>{formatRelativeTime(item.completedAt)}</Text>
                        </View>

                        <SuitText
                          text={`${formatRoleLabel(item.viewerRole)} · ${item.contractSummary}`}
                          colorMode={settings.deckColorMode}
                          style={styles.handContract}
                        />

                        <View style={styles.handBottomMeta}>
                          {!item.isDoublerRedeal && !item.isMisdealRedeal && !item.isLeaster && (
                            <Text style={styles.handPts}>
                              Picker {item.pickerPoints}–{item.defenderPoints} Def
                            </Text>
                          )}
                          {errCount > 0 && (
                            <Text style={styles.handErrTag}>
                              {item.moveCounts.blunder > 0
                                ? `${item.moveCounts.blunder} blunder`
                                : `${item.moveCounts.mistake} mistake`}
                            </Text>
                          )}
                          {isAuthenticated && item.syncedToServer && (
                            <SheepsheadIcon
                              name="check"
                              size={12}
                              color={THEME.accentEmeraldText}
                              decorative
                            />
                          )}
                        </View>
                      </View>

                      <View style={styles.handCardRight}>
                        <View
                          style={[
                            styles.resultChip,
                            item.isDoublerRedeal || item.isMisdealRedeal
                              ? styles.resultChipDraw
                              : item.viewerWon
                                ? styles.resultChipWin
                                : styles.resultChipLoss,
                          ]}
                        >
                          <Text
                            style={[
                              styles.resultChipText,
                              item.isDoublerRedeal || item.isMisdealRedeal
                                ? styles.resultChipDrawText
                                : item.viewerWon
                                  ? styles.resultChipWinText
                                  : styles.resultChipLossText,
                            ]}
                          >
                            {item.isDoublerRedeal || item.isMisdealRedeal
                              ? 'REDEAL'
                              : `${item.viewerWon ? 'W' : 'L'} ${formatSigned(item.viewerDelta)}`}
                          </Text>
                        </View>
                        <Text style={styles.reviewLink}>Review →</Text>
                      </View>
                    </Pressable>
                  );
                })}

                {hasMore && nextBefore !== null && (
                  <ChessButton
                    title={syncing ? 'Loading…' : 'Load Older Hands'}
                    variant="secondary"
                    size="md"
                    disabled={syncing}
                    onPress={() => refreshArchive({ appendBefore: nextBefore })}
                    style={{ alignSelf: 'center', marginTop: 6 }}
                  />
                )}
              </View>
            )}
          </View>
        </ScrollView>
      </View>
      <PrimaryBottomNav
        activeTab="history"
        onActiveTabPress={() => archiveScrollRef.current?.scrollTo({ y: 0, animated: true })}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: THEME.bgDeep },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      minHeight: 51,
      backgroundColor: THEME.bgInset,
      borderBottomWidth: 1,
      borderBottomColor: THEME.borderSubtle,
      gap: 10,
    },
    headerTitleWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
      minWidth: 0,
    },
    backBtn: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      minHeight: 34,
      justifyContent: 'center',
    },
    backText: {
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '700',
    },
    headerTitle: {
      color: THEME.textPrimary,
      fontSize: 18,
      fontWeight: '900',
    },
    reviewHeaderTitle: {
      color: THEME.textPrimary,
      fontSize: 17,
      fontWeight: '900',
      flex: 1,
      textAlign: 'center',
    },
    syncBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 3,
      minHeight: 26,
      minWidth: 32,
      justifyContent: 'center',
    },
    syncBtnText: {
      color: THEME.goldLight,
      fontSize: 12,
      fontWeight: '700',
    },
    matchStepper: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    stepNavBtn: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 7,
      width: 30,
      height: 30,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepNavBtnDisabled: { opacity: 0.4 },
    matchStepText: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
      minWidth: 28,
      textAlign: 'center',
    },
    scroll: {
      flexGrow: 1,
      paddingHorizontal: 14,
      paddingVertical: 14,
      alignItems: 'center',
    },
    container: {
      width: '100%',
      maxWidth: 920,
      gap: 12,
    },
    reviewContainer: {
      maxWidth: 1120,
    },
    centerBox: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 28,
      gap: 12,
    },
    centerText: {
      color: THEME.textSecondary,
      fontSize: 14,
      textAlign: 'center',
    },
    guestCard: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderGold,
      borderRadius: 14,
      padding: 14,
    },
    guestTextCol: { flex: 1, minWidth: 200, gap: 3 },
    guestTitle: { color: THEME.goldLight, fontSize: 14, fontWeight: '800' },
    guestDesc: { color: THEME.textSecondary, fontSize: 12.5, lineHeight: 18 },
    syncNoticeBar: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    syncNoticeText: { color: THEME.textSecondary, fontSize: 12.5, fontWeight: '600' },
    statsCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 14,
      padding: 14,
      gap: 12,
    },
    statsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    statBox: {
      flex: 1,
      minWidth: 128,
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 9,
      gap: 2,
    },
    statVal: {
      color: THEME.textPrimary,
      fontSize: 21,
      fontWeight: '900',
      fontVariant: ['tabular-nums'],
      fontFamily: FONT_FAMILY.display,
    },
    statLbl: {
      color: THEME.textSecondary,
      fontSize: 10.5,
      fontWeight: '800',
      letterSpacing: 0.5,
    },
    sparkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: THEME.borderSubtle,
    },
    sparkLabel: {
      color: THEME.textSecondary,
      fontSize: 10.5,
      fontWeight: '800',
      letterSpacing: 0.6,
    },
    filterCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 14,
      padding: 10,
      gap: 8,
    },
    modeTabRow: {
      flexDirection: 'row',
      backgroundColor: THEME.bgInset,
      borderRadius: 9,
      padding: 3,
      gap: 4,
    },
    modeTab: {
      flex: 1,
      paddingVertical: 7,
      borderRadius: 7,
      alignItems: 'center',
      minHeight: 34,
      justifyContent: 'center',
    },
    modeTabActive: {
      backgroundColor: THEME.bgCardElevated,
      borderWidth: 1,
      borderColor: THEME.borderGold,
    },
    modeTabText: { color: THEME.textSecondary, fontSize: 12.5, fontWeight: '700' },
    modeTabTextActive: { color: THEME.goldLight, fontWeight: '900' },
    filterPillsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 2,
    },
    filterPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      minHeight: 32,
    },
    filterPillActive: {
      backgroundColor: THEME.accentEmeraldSubtle,
      borderColor: THEME.accentEmerald,
    },
    filterPillWarn: {
      backgroundColor: THEME.goldSubtle,
      borderColor: THEME.borderGold,
    },
    filterPillText: { color: THEME.textSecondary, fontSize: 12, fontWeight: '700' },
    filterPillTextActive: { color: THEME.accentEmeraldText, fontWeight: '800' },
    filterPillWarnText: { color: THEME.goldLight, fontWeight: '800' },
    listWrap: { gap: 8 },
    handCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 14,
      padding: 12,
    },
    accBadge: {
      width: 54,
      height: 54,
      borderRadius: 11,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    accBadgeVal: {
      fontSize: 15,
      fontWeight: '900',
      fontVariant: ['tabular-nums'],
    },
    accBadgeSub: {
      fontSize: 9.5,
      fontWeight: '800',
      letterSpacing: 0.5,
    },
    handCardMid: { flex: 1, minWidth: 0, gap: 3 },
    badgeLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
    modeChip: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 5,
      paddingHorizontal: 6,
      paddingVertical: 1.5,
    },
    modeChipOnline: {
      backgroundColor: THEME.accentEmeraldSubtle,
      borderColor: THEME.accentEmerald,
    },
    modeChipText: {
      color: THEME.textSecondary,
      fontSize: 9.5,
      fontWeight: '900',
      letterSpacing: 0.5,
    },
    modeChipOnlineText: { color: THEME.accentEmeraldText },
    roleChip: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 5,
      paddingHorizontal: 6,
      paddingVertical: 1.5,
    },
    roleChipText: { color: THEME.textPrimary, fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5 },
    handTitle: { color: THEME.textPrimary, fontSize: 13.5, fontWeight: '800' },
    handMetaDot: { color: THEME.textMuted, fontSize: 12 },
    handTime: { color: THEME.textSecondary, fontSize: 12, fontWeight: '600' },
    handContract: { color: THEME.textPrimary, fontSize: 13, fontWeight: '700' },
    handBottomMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    handPts: {
      color: THEME.textSecondary,
      fontSize: 11.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    handErrTag: { color: THEME.dangerText, fontSize: 11.5, fontWeight: '800' },
    handCardRight: { alignItems: 'flex-end', gap: 6 },
    resultChip: {
      borderRadius: 7,
      borderWidth: 1,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    resultChipWin: { backgroundColor: THEME.accentEmeraldSubtle, borderColor: THEME.accentEmerald },
    resultChipLoss: { backgroundColor: THEME.dangerSubtle, borderColor: THEME.dangerAction },
    resultChipDraw: { backgroundColor: THEME.goldSubtle, borderColor: THEME.borderGold },
    resultChipText: { fontSize: 12, fontWeight: '900', fontVariant: ['tabular-nums'] },
    resultChipWinText: { color: THEME.accentEmeraldText },
    resultChipLossText: { color: THEME.dangerText },
    resultChipDrawText: { color: THEME.goldLight },
    reviewLink: { color: THEME.goldLight, fontSize: 12, fontWeight: '800' },
    emptyCard: {
      alignItems: 'center',
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 16,
      padding: 28,
      gap: 10,
    },
    emptyTitle: { color: THEME.textPrimary, fontSize: 18, fontWeight: '900', textAlign: 'center' },
    emptyDesc: {
      color: THEME.textSecondary,
      fontSize: 13.5,
      lineHeight: 20,
      textAlign: 'center',
      maxWidth: 420,
    },
    emptyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
    overviewCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 14,
      padding: 14,
      gap: 10,
    },
    overviewTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    accBadgeLg: {
      width: 66,
      height: 66,
      borderRadius: 13,
      borderWidth: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    accBadgeLgValue: { fontSize: 18, fontWeight: '900', fontVariant: ['tabular-nums'] },
    accBadgeLgLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
    overviewMeta: { flex: 1, minWidth: 0, gap: 4 },
    overviewContract: { color: THEME.textPrimary, fontSize: 15, fontWeight: '800' },
    overviewSub: { color: THEME.textSecondary, fontSize: 12.5, lineHeight: 18 },
    moveCountsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    countPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.bgInset,
      borderRadius: 999,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    countDot: { width: 8, height: 8, borderRadius: 4 },
    countPillText: {
      color: THEME.textPrimary,
      fontSize: 11.5,
      fontWeight: '700',
      textTransform: 'capitalize',
    },
    keyMomentsWrap: {
      gap: 6,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: THEME.borderSubtle,
    },
    keyMomentsTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    keyMomentsTitle: { color: THEME.goldLight, fontSize: 10.5, fontWeight: '900', letterSpacing: 0.7 },
    keyMomentsRow: { flexDirection: 'row', gap: 6 },
    keyMomentPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    keyMomentDot: { width: 7, height: 7, borderRadius: 3.5 },
    keyMomentText: { color: THEME.textPrimary, fontSize: 12, fontWeight: '700' },
    timelineRibbon: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 },
    ribbonPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      minHeight: 30,
    },
    ribbonPillActive: {
      borderColor: THEME.borderGold,
      backgroundColor: THEME.goldSubtle,
    },
    ribbonDot: { width: 6, height: 6, borderRadius: 3 },
    ribbonText: { color: THEME.textSecondary, fontSize: 11.5, fontWeight: '700' },
    ribbonTextActive: { color: THEME.goldLight, fontWeight: '900' },
    reviewGrid: { gap: 12 },
    reviewGridWide: { flexDirection: 'row', alignItems: 'flex-start' },
    boardCol: { width: '100%' },
    boardColWide: { flex: 1.3, minWidth: 0 },
    analysisCol: { width: '100%', gap: 12 },
    analysisColWide: { flex: 0.9, minWidth: 320 },
    coachCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.coachBorder,
      borderRadius: 14,
      padding: 13,
      gap: 10,
    },
    coachCardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    coachKicker: {
      color: THEME.coachTealText,
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 0.8,
    },
    coachBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
    coachPhaseText: { color: THEME.textSecondary, fontSize: 12.5, fontWeight: '700' },
    coachBody: { gap: 8 },
    compareRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    compareBox: {
      flex: 1,
      minWidth: 120,
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 7,
      gap: 2,
    },
    compareBoxBest: {
      borderColor: THEME.accentEmerald,
      backgroundColor: THEME.accentEmeraldSubtle,
    },
    compareLabel: { color: THEME.textSecondary, fontSize: 9.5, fontWeight: '900', letterSpacing: 0.5 },
    compareLabelBest: { color: THEME.accentEmeraldText, fontSize: 9.5, fontWeight: '900', letterSpacing: 0.5 },
    compareVal: { color: THEME.textPrimary, fontSize: 13.5, fontWeight: '800' },
    coachComment: { color: THEME.textPrimary, fontSize: 13, lineHeight: 19 },
    coachHintText: { color: THEME.textSecondary, fontSize: 12.5, lineHeight: 18 },
    tellBox: {
      backgroundColor: THEME.goldSubtle,
      borderWidth: 1,
      borderColor: THEME.borderGold,
      borderRadius: 9,
      padding: 9,
      gap: 4,
    },
    tellBoxTitle: { color: THEME.goldLight, fontSize: 10, fontWeight: '900', letterSpacing: 0.6 },
    tellLine: { color: THEME.textPrimary, fontSize: 12, lineHeight: 17 },
    tabsCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 14,
      overflow: 'hidden',
    },
    analysisTabBar: {
      flexDirection: 'row',
      backgroundColor: THEME.bgInset,
      borderBottomWidth: 1,
      borderBottomColor: THEME.borderSubtle,
    },
    analysisTab: {
      flex: 1,
      paddingVertical: 10,
      alignItems: 'center',
      minHeight: 38,
      justifyContent: 'center',
      borderBottomWidth: 2,
      borderBottomColor: 'transparent',
    },
    analysisTabActive: { borderBottomColor: THEME.gold },
    analysisTabText: { color: THEME.textSecondary, fontSize: 12, fontWeight: '700' },
    analysisTabTextActive: { color: THEME.goldLight, fontWeight: '900' },
    tabBody: { padding: 10, gap: 6 },
    moveRow: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 3,
    },
    moveRowActive: {
      borderColor: THEME.borderGold,
      backgroundColor: THEME.goldSubtle,
    },
    moveRowTop: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' },
    moveRowPhase: { color: THEME.textSecondary, fontSize: 11.5, fontWeight: '700' },
    moveRowAction: { color: THEME.textPrimary, fontSize: 12.5, fontWeight: '800' },
    moveRowBest: { color: THEME.accentEmeraldText, fontSize: 11.5, fontWeight: '700' },
    trickListRow: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 3,
    },
    trickListTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    trickListNum: { color: THEME.goldLight, fontSize: 12, fontWeight: '900' },
    trickListWinner: { color: THEME.textPrimary, fontSize: 12, fontWeight: '700' },
    trickListCards: { color: THEME.textSecondary, fontSize: 11.5, lineHeight: 16 },
    detailSectionTitle: {
      color: THEME.goldLight,
      fontSize: 10.5,
      fontWeight: '900',
      letterSpacing: 0.7,
      marginTop: 6,
    },
    scoreTable: { gap: 4 },
    scoreRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: THEME.bgInset,
      borderRadius: 8,
      paddingHorizontal: 9,
      paddingVertical: 6,
      gap: 8,
    },
    scorePlayerCell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
    scorePlayerName: { color: THEME.textPrimary, fontSize: 12.5, fontWeight: '700', flexShrink: 1 },
    scorePlayerNameViewer: { color: THEME.goldLight, fontWeight: '900' },
    scoreDelta: {
      color: THEME.textSecondary,
      fontSize: 13,
      fontWeight: '900',
      fontVariant: ['tabular-nums'],
      minWidth: 38,
      textAlign: 'right',
    },
    scoreDeltaPos: { color: THEME.accentEmeraldText },
    scoreDeltaNeg: { color: THEME.dangerText },
    scoreTotal: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      minWidth: 40,
      textAlign: 'right',
    },
    reasonsText: { color: THEME.textSecondary, fontSize: 12, lineHeight: 17 },
    dealtRow: { gap: 4, marginTop: 2 },
    dealtSeatLabel: { color: THEME.textSecondary, fontSize: 11.5, fontWeight: '700' },
    dealtCardsRow: { flexDirection: 'row', gap: 4 },
    mutedLine: { color: THEME.textSecondary, fontSize: 12.5, lineHeight: 18 },
    deleteZone: {
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: THEME.borderSubtle,
    },
    deleteBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: THEME.dangerAction,
      backgroundColor: THEME.dangerSubtle,
    },
    deleteBtnText: { color: THEME.dangerText, fontSize: 12.5, fontWeight: '800' },
    confirmDeleteRow: { gap: 8 },
    confirmDeleteText: { color: THEME.dangerText, fontSize: 12.5, fontWeight: '700' },
    confirmDeleteBtns: { flexDirection: 'row', gap: 8 },
    pressed: { opacity: 0.86 },
  });
