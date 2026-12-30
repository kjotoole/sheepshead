import React, { useMemo } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { formatCardShort, getCard } from '../../engine/cards';
import { HandReplayTimeline, HandTimelineFrame } from '../../engine/handHistory';
import { CompletedHandRecord } from '../../engine/handHistoryMeta';
import { pluralize } from '../../engine/grammar';
import { getLegalPlays, getTrickWinningPlay } from '../../engine/rules';
import {
  Card,
  CardId,
  DeckColorMode,
  DeckStyleId,
} from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { FONT_FAMILY } from '../../theme/typography';
import { triggerLightHaptic } from '../../utils/haptics';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { SvgCard } from '../cards/SvgCard';
import { RoleBadge } from '../game/RoleBadge';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';

export type ReplayStepMode = 'decisions' | 'all';

interface HandReplayBoardProps {
  record: CompletedHandRecord;
  timeline: HandReplayTimeline;
  frameIndex: number;
  stepMode: ReplayStepMode;
  showAllHands: boolean;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  showTrumpBadges: boolean;
  showPointBadges: boolean;
  onChangeFrame: (index: number) => void;
  onChangeStepMode: (mode: ReplayStepMode) => void;
  onToggleShowAllHands: () => void;
}

function getNextStepIndex(
  timeline: HandReplayTimeline,
  current: number,
  stepMode: ReplayStepMode,
  dir: -1 | 1,
): number {
  const maxIdx = timeline.frames.length - 1;
  if (stepMode === 'all') {
    return Math.max(0, Math.min(maxIdx, current + dir));
  }
  const stops = Array.from(new Set([0, ...timeline.decisionFrameIndices, maxIdx])).sort(
    (a, b) => a - b,
  );
  if (dir === 1) {
    return stops.find((idx) => idx > current) ?? maxIdx;
  }
  for (let i = stops.length - 1; i >= 0; i--) {
    if (stops[i] < current) return stops[i];
  }
  return 0;
}

function extractBuryCardIdsFromLabel(label: string): Set<CardId> {
  const set = new Set<CardId>();
  const rankSuitRe = /(10|[789JQKA])([♣♠♥♦])/g;
  const suitMap: Record<string, 'clubs' | 'spades' | 'hearts' | 'diamonds'> = {
    '♣': 'clubs',
    '♠': 'spades',
    '♥': 'hearts',
    '♦': 'diamonds',
  };
  let m: RegExpExecArray | null;
  while ((m = rankSuitRe.exec(label)) !== null) {
    const suit = suitMap[m[2]];
    if (suit) set.add(`${m[1]}-${suit}` as CardId);
  }
  return set;
}

function getFrameHeaderLabel(frame: HandTimelineFrame, totalTricks: number): string {
  if (frame.kind === 'deal') return 'INITIAL DEAL';
  if (frame.kind === 'hand-over') return 'FINAL RESULT';
  if (frame.kind === 'trick-over') return `TRICK ${frame.trickNumber}/${totalTricks} COMPLETE`;
  if (frame.phase === 'playing') return `TRICK ${frame.trickNumber}/${totalTricks}`;
  return frame.phase.toUpperCase();
}

export const HandReplayBoard = React.memo(function HandReplayBoard({
  record,
  timeline,
  frameIndex,
  stepMode,
  showAllHands,
  deckStyle,
  colorMode,
  showTrumpBadges,
  showPointBadges,
  onChangeFrame,
  onChangeStepMode,
  onToggleShowAllHands,
}: HandReplayBoardProps) {
  const { theme: THEME, moveClassStyle: MOVE_CLASS_STYLE } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const isMobile = width < 600;

  const safeIdx = Math.max(0, Math.min(timeline.frames.length - 1, frameIndex));
  const frame = timeline.frames[safeIdx];
  const displayState = frame.kind === 'deal' ? frame.stateAfter : frame.kind === 'action' ? frame.stateAfter : frame.stateAfter;
  const viewerHandState =
    frame.kind === 'action' && frame.isViewerDecision ? frame.stateBefore : frame.stateAfter;
  const totalTricks = record.rules.playerCount === 5 ? 6 : 10;

  const opponentSeats = useMemo(() => {
    const n = record.rules.playerCount;
    const out: number[] = [];
    for (let offset = 1; offset < n; offset++) {
      out.push((record.viewerSeat + offset) % n);
    }
    return out;
  }, [record.rules.playerCount, record.viewerSeat]);

  const viewerHand: readonly Card[] = viewerHandState.hands[record.viewerSeat] ?? [];
  const trickCardW = isMobile ? 54 : 68;
  const handCardW = isMobile ? 52 : 64;
  const xrayCardW = isMobile ? 32 : 38;

  const playedCardId =
    frame.kind === 'action' && frame.isViewerDecision && frame.action?.type === 'play-card'
      ? frame.action.cardId
      : null;

  const bestCardId =
    frame.kind === 'action' && frame.isViewerDecision && frame.reviewEntry?.playContext?.bestCardId
      ? frame.reviewEntry.playContext.bestCardId
      : null;

  const equivBestSet = useMemo(
    () => new Set<CardId>(frame.reviewEntry?.playContext?.equivalentBestCardIds ?? []),
    [frame.reviewEntry],
  );

  const buriedByViewerSet = useMemo(() => {
    if (frame.kind === 'action' && frame.isViewerDecision && frame.action?.type === 'bury') {
      return new Set<CardId>(frame.action.cardIds);
    }
    return new Set<CardId>();
  }, [frame]);

  const recommendedBurySet = useMemo(() => {
    if (
      frame.kind === 'action' &&
      frame.isViewerDecision &&
      frame.phase === 'burying' &&
      frame.reviewEntry?.bestActionLabel
    ) {
      return extractBuryCardIdsFromLabel(frame.reviewEntry.bestActionLabel);
    }
    return new Set<CardId>();
  }, [frame]);

  const legalPlaySet = useMemo(() => {
    if (
      frame.kind === 'action' &&
      frame.isViewerDecision &&
      frame.phase === 'playing' &&
      frame.stateBefore.turnSeat === record.viewerSeat
    ) {
      if (frame.reviewEntry?.playContext?.legalPlayIds) {
        return new Set<CardId>(frame.reviewEntry.playContext.legalPlayIds);
      }
      return new Set<CardId>(getLegalPlays(frame.stateBefore, record.viewerSeat).map((c) => c.id));
    }
    return null;
  }, [frame, record.viewerSeat]);

  const activeTrick =
    frame.kind === 'trick-over' || frame.phase === 'playing'
      ? frame.stateAfter.currentTrick
      : null;
  const trickWinner =
    activeTrick && activeTrick.plays.length > 0 ? getTrickWinningPlay(activeTrick) : null;

  const canPrev = safeIdx > 0;
  const canNext = safeIdx < timeline.frames.length - 1;

  const resolveRoleAtFrame = (seat: number): 'picker' | 'partner' | 'defender' | null => {
    const st = frame.stateAfter;
    if (st.isLeaster || st.pickerSeat === null) return null;
    if (seat === st.pickerSeat) return 'picker';
    if (!st.goingAlone && seat === st.partnerSeat) {
      if (showAllHands || st.partnerRevealed || st.phase === 'hand-over' || seat === record.viewerSeat) {
        return 'partner';
      }
    }
    return 'defender';
  };

  return (
    <View style={styles.boardCard}>
      {/* Header Row */}
      <View style={styles.headerRow}>
        <View style={styles.headerMeta}>
          <Text style={styles.phaseKicker}>
            {getFrameHeaderLabel(frame, totalTricks)}
          </Text>
          <SuitText
            text={frame.label}
            colorMode={colorMode}
            style={styles.frameLabel}
          />
        </View>

        <View style={styles.headerControls}>
          <Pressable
            onPress={() => {
              triggerLightHaptic();
              onToggleShowAllHands();
            }}
            style={({ pressed }) => [
              styles.toolBtn,
              showAllHands && styles.toolBtnActive,
              pressed && styles.pressed,
            ]}
            accessibilityRole="switch"
            accessibilityState={{ checked: showAllHands }}
            aria-checked={showAllHands}
            accessibilityLabel={showAllHands ? 'Hide opponent hands' : 'Show all hands'}
          >
            <SheepsheadIcon
              name={showAllHands ? 'eye' : 'eye-off'}
              size={14}
              color={showAllHands ? THEME.goldLight : THEME.textSecondary}
              decorative
            />
            <Text style={[styles.toolBtnText, showAllHands && styles.toolBtnTextActive]}>
              {showAllHands ? 'All Hands' : 'My View'}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              triggerLightHaptic();
              onChangeStepMode(stepMode === 'decisions' ? 'all' : 'decisions');
            }}
            style={({ pressed }) => [styles.toolBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={`Step mode: ${stepMode === 'decisions' ? 'Your Decisions' : 'Every Card'}. Tap to switch`}
          >
            <Text style={styles.toolBtnText}>
              {stepMode === 'decisions' ? 'My Turns ⇄' : 'All Moves ⇄'}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Felt Replay Surface */}
      <View style={styles.felt}>
        {/* Opponents Strip */}
        <View style={styles.opponentsRow}>
          {opponentSeats.map((seat) => {
            const p = record.players[seat];
            const role = resolveRoleAtFrame(seat);
            const isActor = frame.actorSeat === seat;
            const tricksWon = displayState.trickCounts[seat] ?? 0;
            const ptsWon = displayState.trickPoints[seat] ?? 0;
            const isPartnerHiddenNow =
              !record.isLeaster &&
              !record.goingAlone &&
              record.partnerSeat === seat &&
              !displayState.partnerRevealed &&
              displayState.phase !== 'hand-over';
            const seatHand = viewerHandState.hands[seat] ?? [];

            return (
              <View
                key={seat}
                style={[
                  styles.oppChip,
                  isMobile && styles.oppChipMobile,
                  isActor && styles.oppChipActive,
                ]}
              >
                <View style={styles.oppTop}>
                  <PlayerAvatar avatarId={p.avatarId} size={isMobile ? 22 : 26} />
                  <View style={styles.oppNameCol}>
                    <Text style={styles.oppName} numberOfLines={1}>
                      {p.name}
                    </Text>
                    <Text style={styles.oppStats}>
                      {tricksWon}T · {ptsWon}p
                    </Text>
                  </View>
                </View>

                <View style={styles.oppBadges}>
                  {role === 'picker' && (
                    <RoleBadge
                      role="picker"
                      label={displayState.goingAlone ? 'SOLO' : 'PICK'}
                      compact
                    />
                  )}
                  {role === 'partner' && (
                    <RoleBadge
                      role="partner"
                      label={isPartnerHiddenNow && showAllHands ? 'SECRET' : 'PART'}
                      compact
                      muted={isPartnerHiddenNow && showAllHands}
                    />
                  )}
                  {displayState.crackedBySeat === seat && (
                    <View style={styles.crackChip}>
                      <Text style={styles.crackChipText}>2x</Text>
                    </View>
                  )}
                </View>

                {showAllHands && (
                  <View style={styles.xrayHandRow} testID={`replay-xray-seat-${seat}`}>
                    {seatHand.length === 0 ? (
                      <Text style={styles.xrayEmpty}>—</Text>
                    ) : (
                      seatHand.map((card) => (
                        <View key={card.id} style={styles.xrayCardWrap}>
                          <SvgCard
                            card={card}
                            deckStyle={deckStyle}
                            colorMode={colorMode}
                            width={xrayCardW}
                            showTrumpBadge={false}
                            showPointBadge={false}
                          />
                        </View>
                      ))
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </View>

        {/* Center Felt Stage */}
        <View style={styles.centerStage}>
          {activeTrick ? (
            <View style={styles.trickStage}>
              <View style={styles.trickStageHeader}>
                <Text style={styles.stageLabel}>
                  TRICK {activeTrick.number}/{totalTricks}
                </Text>
                <View style={styles.ptsPill}>
                  <Text style={styles.ptsPillText}>{activeTrick.points} pts</Text>
                </View>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.trickCardsRow}
              >
                {activeTrick.plays.map((play, idx) => {
                  const isCurrentMove =
                    frame.kind === 'action' &&
                    frame.action?.type === 'play-card' &&
                    frame.action.seat === play.seat &&
                    frame.action.cardId === play.card.id;
                  const isWinner =
                    trickWinner !== null &&
                    trickWinner.seat === play.seat &&
                    trickWinner.card.id === play.card.id;
                  const isViewer = play.seat === record.viewerSeat;
                  const moveCls =
                    isCurrentMove && frame.reviewEntry
                      ? MOVE_CLASS_STYLE[frame.reviewEntry.classification]
                      : null;

                  return (
                    <View key={`${play.seat}-${play.card.id}`} style={styles.trickCol}>
                      <View style={styles.trickTagSlot}>
                        {moveCls ? (
                          <View style={[styles.trickTag, { backgroundColor: moveCls.bg }]}>
                            <Text style={[styles.trickTagText, { color: moveCls.text }]}>
                              {frame.reviewEntry!.classification.toUpperCase()}
                            </Text>
                          </View>
                        ) : isWinner && frame.kind === 'trick-over' ? (
                          <View style={[styles.trickTag, styles.trickTagWin]}>
                            <Text style={styles.trickTagWinText}>WON</Text>
                          </View>
                        ) : isCurrentMove ? (
                          <View style={styles.trickTagNeutral}>
                            <Text style={styles.trickTagNeutralText}>PLAYED</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.orderTag}>
                        {play.isCardUnder ? 'UNDER' : idx === 0 ? 'LEAD' : `#${idx + 1}`}
                      </Text>
                      <SvgCard
                        card={play.card}
                        deckStyle={deckStyle}
                        colorMode={colorMode}
                        width={trickCardW}
                        selected={isCurrentMove || (frame.kind === 'trick-over' && isWinner)}
                        selectedLift={0}
                        showTrumpBadge={showTrumpBadges}
                        showPointBadge={showPointBadges}
                      />
                      <Text
                        style={[styles.playName, isViewer && styles.playNameViewer]}
                        numberOfLines={1}
                      >
                        {isViewer ? 'You' : record.players[play.seat]?.name}
                      </Text>
                      <Text style={styles.playPts}>
                        {play.card.points > 0 ? `+${play.card.points}p` : '0p'}
                      </Text>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          ) : frame.kind === 'hand-over' ? (
            <View style={styles.endStage}>
              <Text style={styles.stageLabel}>
                {record.isDoublerRedeal
                  ? `${record.doublerMultiplier}x DOUBLER REDEAL`
                  : record.isLeaster
                    ? 'LEASTER COMPLETE'
                    : record.result.pickerWon
                      ? 'PICKER SIDE WINS'
                      : 'DEFENDERS WIN'}
              </Text>
              <SuitText
                text={record.contractSummary}
                colorMode={colorMode}
                style={styles.endContract}
              />
              {!record.isDoublerRedeal && !record.isLeaster && (
                <Text style={styles.endScoreSplit}>
                  Picker {record.pickerPoints} pts · Defenders {record.defenderPoints} pts
                </Text>
              )}
              {record.buriedCardIds.length > 0 && (
                <View style={styles.blindRow}>
                  <Text style={styles.blindLabel}>
                    {record.isLeaster ? 'Blind:' : 'Buried:'}
                  </Text>
                  {record.buriedCardIds.map((cid) => (
                    <SvgCard
                      key={cid}
                      card={getCard(cid)}
                      deckStyle={deckStyle}
                      colorMode={colorMode}
                      width={isMobile ? 42 : 48}
                      showTrumpBadge={showTrumpBadges}
                      showPointBadge={showPointBadges}
                    />
                  ))}
                </View>
              )}
            </View>
          ) : (
            <View style={styles.preplayStage}>
              <Text style={styles.stageLabel}>
                {frame.kind === 'deal' ? 'BLIND DEALT' : `${frame.phase.toUpperCase()} PHASE`}
              </Text>
              <View style={styles.blindRow}>
                {(showAllHands || frame.phase === 'burying' || frame.phase === 'hand-over'
                  ? displayState.buried.length > 0
                    ? displayState.buried
                    : displayState.blind
                  : record.initialBlind.map(getCard)
                ).map((card) => (
                  <SvgCard
                    key={card.id}
                    card={card}
                    deckStyle={deckStyle}
                    colorMode={colorMode}
                    width={isMobile ? 48 : 56}
                    showTrumpBadge={showTrumpBadges}
                    showPointBadge={showPointBadges}
                  />
                ))}
              </View>
              {displayState.passedSeats.length > 0 && (
                <Text style={styles.preplayNote}>
                  Passed:{' '}
                  {displayState.passedSeats
                    .map((s) => (s === record.viewerSeat ? 'You' : record.players[s]?.name))
                    .join(', ')}
                </Text>
              )}
              {displayState.pickerSeat !== null && (
                <Text style={styles.preplayNote}>
                  Picker:{' '}
                  {displayState.pickerSeat === record.viewerSeat
                    ? 'You'
                    : record.players[displayState.pickerSeat]?.name}
                  {displayState.calledCard
                    ? ` · Called ${formatCardShort(displayState.calledCard.cardId)}`
                    : ''}
                </Text>
              )}
            </View>
          )}
        </View>

        {/* Viewer Hand Strip */}
        <View style={styles.viewerZone}>
          <View style={styles.viewerHeader}>
            <Text style={styles.viewerTitle}>
              {frame.kind === 'action' && frame.isViewerDecision
                ? 'YOUR HAND AT DECISION'
                : `YOUR HAND (${pluralize(viewerHand.length, 'card')})`}
            </Text>
            {frame.kind === 'action' && frame.isViewerDecision && frame.phase === 'burying' && (
              <Text style={styles.viewerHint}>Gold = buried · Green = coach pick</Text>
            )}
          </View>

          {viewerHand.length === 0 ? (
            <Text style={styles.emptyHandText}>All cards played</Text>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.viewerHandRow}
            >
              {viewerHand.map((card) => {
                const isPlayed = playedCardId === card.id || buriedByViewerSet.has(card.id);
                const isBest =
                  bestCardId === card.id ||
                  equivBestSet.has(card.id) ||
                  recommendedBurySet.has(card.id);
                const isIllegal = legalPlaySet !== null && !legalPlaySet.has(card.id);

                let badgeText: string | null = null;
                let badgeBg: string = THEME.bgInset;
                let badgeColor: string = THEME.textPrimary;

                if (isPlayed && isBest) {
                  badgeText = 'BEST';
                  badgeBg = MOVE_CLASS_STYLE.best.bg;
                  badgeColor = MOVE_CLASS_STYLE.best.text;
                } else if (isPlayed) {
                  const cls = frame.reviewEntry
                    ? MOVE_CLASS_STYLE[frame.reviewEntry.classification]
                    : null;
                  badgeText = buriedByViewerSet.has(card.id) ? 'BURIED' : 'YOU';
                  badgeBg = cls?.bg ?? THEME.goldAction;
                  badgeColor = cls?.text ?? THEME.textOnGold;
                } else if (isBest) {
                  badgeText = recommendedBurySet.has(card.id) ? 'COACH' : 'BEST';
                  badgeBg = MOVE_CLASS_STYLE.best.bg;
                  badgeColor = MOVE_CLASS_STYLE.best.text;
                }

                return (
                  <View key={card.id} style={styles.handCol}>
                    <View style={styles.handBadgeSlot}>
                      {badgeText ? (
                        <View style={[styles.handBadge, { backgroundColor: badgeBg }]}>
                          <Text style={[styles.handBadgeText, { color: badgeColor }]}>
                            {badgeText}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <SvgCard
                      card={card}
                      deckStyle={deckStyle}
                      colorMode={colorMode}
                      width={handCardW}
                      selected={isPlayed}
                      selectedLift={isPlayed ? -4 : 0}
                      highlighted={isBest && !isPlayed}
                      disabled={isIllegal && !isPlayed}
                      showTrumpBadge={showTrumpBadges}
                      showPointBadge={showPointBadges}
                    />
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      {/* Playback Controls */}
      <View style={styles.controlsBar}>
        <Pressable
          onPress={() => {
            triggerLightHaptic();
            onChangeFrame(0);
          }}
          disabled={!canPrev}
          style={({ pressed }) => [
            styles.ctrlBtn,
            !canPrev && styles.ctrlBtnDisabled,
            pressed && canPrev && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Jump to initial deal"
        >
          <Text style={[styles.ctrlBtnText, !canPrev && styles.ctrlBtnTextDisabled]}>
            Start
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            triggerLightHaptic();
            onChangeFrame(getNextStepIndex(timeline, safeIdx, stepMode, -1));
          }}
          disabled={!canPrev}
          style={({ pressed }) => [
            styles.ctrlBtn,
            styles.ctrlBtnPrimary,
            !canPrev && styles.ctrlBtnDisabled,
            pressed && canPrev && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Previous step"
        >
          <SheepsheadIcon
            name="chevron-left"
            size={16}
            color={canPrev ? THEME.textPrimary : THEME.textMuted}
            decorative
          />
          <Text style={[styles.ctrlBtnText, !canPrev && styles.ctrlBtnTextDisabled]}>
            Prev
          </Text>
        </Pressable>

        <View style={styles.stepIndicator}>
          <Text style={styles.stepText}>
            {safeIdx + 1} / {timeline.frames.length}
          </Text>
        </View>

        <Pressable
          onPress={() => {
            triggerLightHaptic();
            onChangeFrame(getNextStepIndex(timeline, safeIdx, stepMode, 1));
          }}
          disabled={!canNext}
          style={({ pressed }) => [
            styles.ctrlBtn,
            styles.ctrlBtnPrimary,
            !canNext && styles.ctrlBtnDisabled,
            pressed && canNext && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Next step"
        >
          <Text style={[styles.ctrlBtnText, !canNext && styles.ctrlBtnTextDisabled]}>
            Next
          </Text>
          <SheepsheadIcon
            name="chevron-right"
            size={16}
            color={canNext ? THEME.textPrimary : THEME.textMuted}
            decorative
          />
        </Pressable>

        <Pressable
          onPress={() => {
            triggerLightHaptic();
            onChangeFrame(timeline.frames.length - 1);
          }}
          disabled={!canNext}
          style={({ pressed }) => [
            styles.ctrlBtn,
            !canNext && styles.ctrlBtnDisabled,
            pressed && canNext && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Jump to final result"
        >
          <Text style={[styles.ctrlBtnText, !canNext && styles.ctrlBtnTextDisabled]}>
            End
          </Text>
        </Pressable>
      </View>
    </View>
  );
});

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    boardCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 16,
      overflow: 'hidden',
    },
    headerRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 10,
      gap: 8,
      backgroundColor: THEME.bgInset,
      borderBottomWidth: 1,
      borderBottomColor: THEME.borderSubtle,
    },
    headerMeta: { flexShrink: 1, minWidth: 140 },
    phaseKicker: {
      color: THEME.goldLight,
      fontSize: 10.5,
      fontWeight: '900',
      letterSpacing: 0.8,
      fontFamily: FONT_FAMILY.display,
    },
    frameLabel: {
      color: THEME.textPrimary,
      fontSize: 13.5,
      fontWeight: '700',
      marginTop: 1,
    },
    headerControls: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    toolBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      minHeight: 34,
    },
    toolBtnActive: {
      borderColor: THEME.borderGold,
      backgroundColor: THEME.goldSubtle,
    },
    toolBtnText: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '700',
    },
    toolBtnTextActive: {
      color: THEME.goldLight,
    },
    felt: {
      backgroundColor: THEME.bgFelt,
      padding: 12,
      gap: 12,
    },
    opponentsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
    },
    oppChip: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 6,
      minWidth: 104,
      maxWidth: 190,
      gap: 4,
    },
    oppChipMobile: {
      minWidth: 88,
      paddingHorizontal: 6,
      paddingVertical: 5,
    },
    oppChipActive: {
      borderColor: THEME.turnActiveBorder,
      backgroundColor: THEME.bgCardElevated,
    },
    oppTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    oppNameCol: {
      flexShrink: 1,
      minWidth: 0,
    },
    oppName: {
      color: THEME.textPrimary,
      fontSize: 12,
      fontWeight: '800',
    },
    oppStats: {
      color: THEME.textSecondary,
      fontSize: 11,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    oppBadges: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      flexWrap: 'wrap',
    },
    crackChip: {
      backgroundColor: THEME.dangerSubtle,
      borderWidth: 1,
      borderColor: THEME.dangerAction,
      borderRadius: 4,
      paddingHorizontal: 4,
      paddingVertical: 1,
    },
    crackChipText: {
      color: THEME.dangerText,
      fontSize: 9.5,
      fontWeight: '900',
    },
    xrayHandRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 2,
      marginTop: 2,
    },
    xrayCardWrap: {
      marginRight: 1,
    },
    xrayEmpty: {
      color: THEME.textMuted,
      fontSize: 11,
    },
    centerStage: {
      backgroundColor: THEME.bgFeltLight,
      borderWidth: 1,
      borderColor: THEME.feltBorder,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 12,
      minHeight: 148,
      justifyContent: 'center',
    },
    trickStage: {
      gap: 8,
    },
    trickStageHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    stageLabel: {
      color: THEME.goldLight,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 0.9,
      textAlign: 'center',
    },
    ptsPill: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderGold,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    ptsPillText: {
      color: THEME.goldLight,
      fontSize: 11,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    trickCardsRow: {
      flexGrow: 1,
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'flex-start',
      gap: 10,
      paddingHorizontal: 4,
    },
    trickCol: {
      alignItems: 'center',
      gap: 3,
      minWidth: 60,
    },
    trickTagSlot: {
      height: 18,
      justifyContent: 'center',
    },
    trickTag: {
      borderRadius: 5,
      paddingHorizontal: 6,
      paddingVertical: 1.5,
    },
    trickTagText: {
      fontSize: 9.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    trickTagWin: {
      backgroundColor: THEME.goldSubtle,
      borderWidth: 1,
      borderColor: THEME.borderGold,
    },
    trickTagWinText: {
      color: THEME.goldLight,
      fontSize: 9.5,
      fontWeight: '900',
    },
    trickTagNeutral: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
    },
    trickTagNeutralText: {
      color: THEME.textPrimary,
      fontSize: 9.5,
      fontWeight: '800',
    },
    orderTag: {
      color: THEME.textSecondary,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.4,
    },
    playName: {
      color: THEME.textPrimary,
      fontSize: 11.5,
      fontWeight: '700',
      maxWidth: 74,
      textAlign: 'center',
    },
    playNameViewer: {
      color: THEME.goldLight,
      fontWeight: '900',
    },
    playPts: {
      color: THEME.textSecondary,
      fontSize: 10.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    preplayStage: {
      alignItems: 'center',
      gap: 8,
    },
    endStage: {
      alignItems: 'center',
      gap: 6,
    },
    endContract: {
      color: THEME.textPrimary,
      fontSize: 15,
      fontWeight: '800',
    },
    endScoreSplit: {
      color: THEME.textSecondary,
      fontSize: 13,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    blindRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 2,
    },
    blindLabel: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '700',
    },
    preplayNote: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      fontWeight: '600',
      textAlign: 'center',
    },
    viewerZone: {
      gap: 6,
    },
    viewerHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    viewerTitle: {
      color: THEME.textPrimary,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 0.7,
    },
    viewerHint: {
      color: THEME.textSecondary,
      fontSize: 11,
      fontWeight: '600',
    },
    emptyHandText: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      textAlign: 'center',
      paddingVertical: 14,
    },
    viewerHandRow: {
      flexGrow: 1,
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'flex-end',
      gap: 8,
      paddingTop: 4,
      paddingBottom: 6,
      paddingHorizontal: 4,
    },
    handCol: {
      alignItems: 'center',
      gap: 3,
    },
    handBadgeSlot: {
      height: 18,
      justifyContent: 'center',
    },
    handBadge: {
      borderRadius: 5,
      paddingHorizontal: 5,
      paddingVertical: 1.5,
    },
    handBadgeText: {
      fontSize: 9.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    controlsBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 10,
      backgroundColor: THEME.bgInset,
      borderTopWidth: 1,
      borderTopColor: THEME.borderSubtle,
    },
    ctrlBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 9,
      paddingHorizontal: 10,
      minHeight: 38,
      minWidth: 52,
    },
    ctrlBtnPrimary: {
      flex: 1,
      maxWidth: 120,
    },
    ctrlBtnDisabled: {
      opacity: 0.45,
    },
    ctrlBtnText: {
      color: THEME.textPrimary,
      fontSize: 12.5,
      fontWeight: '800',
    },
    ctrlBtnTextDisabled: {
      color: THEME.textMuted,
    },
    stepIndicator: {
      paddingHorizontal: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepText: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    pressed: {
      opacity: 0.85,
    },
  });
