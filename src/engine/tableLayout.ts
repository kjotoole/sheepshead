import { formatCardShort } from './cards';
import { formatContractStatusAction } from './grammar';
import type { OnlineReplayFrame } from './online';
import { canSeatSeeGoingAlone, formatBlitzPairLabel, isGoingAlonePublic } from './rules';
import type { GameState } from './types';

export interface TableLayoutInput {
  width: number;
  height: number;
  insetTop: number;
  insetBottom: number;
  playerCount: number;
  handSlotCount: number;
  opponentCount: number;
  showCoachSlot: boolean;
  coachSlotHeightOverride?: number;
  extraChromeHeight?: number;
}

export interface TableLayoutMetrics {
  isMobile: boolean;
  isVeryNarrow: boolean;
  isWide: boolean;
  isShort: boolean;
  isVeryShort: boolean;
  isLandscapeShort: boolean;
  useTwoRowHand: boolean;
  handCardWidth: number;
  handCardHeight: number;
  handOverlap: number;
  useLeftAlignedHandIndices: boolean;
  coachSlotHeight: number;
  tableInfoBarHeight: number;
  mobileAvailableForFelt: number;
  useTwoRowTrick: boolean;
  trickCardWidth: number;
  trickCardHeight: number;
  trickRowHeight: number;
  trickRowGap: number;
  trickCardsAreaHeight: number;
  trickHeaderHeight: number;
  trickFooterHeight: number;
  feltOvalFixedHeight: number;
  nonTrickFeltMinHeight: number;
  compactNonTrickFeltMinHeight: number;
  opponentBadgeWidth: number;
}

/**
 * Pure cross-platform table layout calculator shared by PlayTable (solo vs. bots)
 * and OnlineTableView (online multiplayer) so both modes render identical card sizing,
 * 2-row trick geometry, and zero-shift felt heights.
 */
export function computeTableLayout(input: TableLayoutInput): TableLayoutMetrics {
  const {
    width,
    height,
    insetTop,
    insetBottom,
    playerCount,
    handSlotCount: rawHandSlotCount,
    opponentCount,
    showCoachSlot,
    coachSlotHeightOverride,
    extraChromeHeight = 0,
  } = input;

  const isMobile = width < 600;
  const isVeryNarrow = width < 420;
  const isWide = width >= 820;
  const isShort = height < 790;
  const isVeryShort = height < 680;
  const isLandscapeShort = height < 520;

  const tableInfoBarHeight = isLandscapeShort ? 30 : isMobile ? 38 : 42;

  const handSlotCount = Math.max(1, rawHandSlotCount);
  const coachSlotHeight = coachSlotHeightOverride ?? (isVeryShort ? 62 : isMobile ? 74 : 84);
  let useTwoRowHand = isMobile && !isLandscapeShort && !isVeryShort && handSlotCount > 7;
  if (useTwoRowHand) {
    const cols = Math.ceil(handSlotCount / 2);
    const available = width - 16 - (cols - 1) * 4;
    const candidateW = Math.max(56, Math.min(78, Math.floor(available / cols)));
    const candidateH = Math.round(candidateW * 1.4);
    const minFeltNeeded = tableInfoBarHeight + 28 + (48 * 1.4 + 46) + 32 + 18; // minimum 1-row trick felt height
    const chromeWithoutHand =
      insetTop + insetBottom + 6 + 76 + 4 + 26 + (showCoachSlot ? coachSlotHeight : 0) + 48 + extraChromeHeight;
    if (height - chromeWithoutHand - (candidateH * 2 + 26) < Math.ceil(minFeltNeeded)) {
      useTwoRowHand = false;
    }
  }

  const effectiveHeight = height + (showCoachSlot ? 0 : 80);
  const isTabletBand = !isMobile && !isWide && !isLandscapeShort;
  let tabletChromeWithoutCards = 0;
  let tabletFeltOverheadH = 0;
  let tabletAvailableForCards = 0;
  if (isTabletBand) {
    const arenaPadV = isShort ? 10 : 16;
    const opponentsRowH = 68;
    const feltCenterPadV = isShort ? 6 : 8;
    const tickerSlotH = 28;
    const coachH = showCoachSlot ? coachSlotHeight : 0;
    const humanZonePadTop = isShort ? 0 : 2;
    const humanHeaderH = isVeryShort ? 48 : 70;
    const handFanChromeH = isShort ? 10 : 16;
    tabletChromeWithoutCards =
      insetTop +
      insetBottom +
      arenaPadV +
      opponentsRowH +
      feltCenterPadV +
      tickerSlotH +
      coachH +
      humanZonePadTop +
      humanHeaderH +
      handFanChromeH +
      extraChromeHeight;
    tabletFeltOverheadH =
      tableInfoBarHeight + 28 + 34 + (isShort ? 26 : 34) + (isVeryShort ? 44 : 50);
    tabletAvailableForCards = Math.max(
      0,
      height - (tabletChromeWithoutCards + tabletFeltOverheadH),
    );
  }

  let handCardWidth: number;
  if (isLandscapeShort) {
    handCardWidth = handSlotCount > 8 ? 48 : 54;
  } else if (useTwoRowHand) {
    const cols = Math.ceil(handSlotCount / 2);
    const available = width - 16 - (cols - 1) * 4;
    handCardWidth = Math.max(56, Math.min(78, Math.floor(available / cols)));
  } else if (isVeryShort && isMobile) {
    const available = width - 14;
    const overlapAllowance = handSlotCount > 7 ? 22 : 20;
    const ideal = Math.floor(
      (available + (handSlotCount - 1) * overlapAllowance) / handSlotCount,
    );
    handCardWidth = Math.max(48, Math.min(handSlotCount > 7 ? 64 : 78, ideal));
  } else if (isWide) {
    const gap = 8;
    const maxContainer = Math.min(width - 40, 1120);
    const byWidth = Math.floor((maxContainer - (handSlotCount - 1) * gap) / handSlotCount);
    const heightCap =
      handSlotCount > 8
        ? effectiveHeight >= 900
          ? 106
          : effectiveHeight >= 790
            ? 96
            : effectiveHeight >= 740
              ? 88
              : 78
        : effectiveHeight >= 900
          ? 122
          : effectiveHeight >= 790
            ? 110
            : effectiveHeight >= 740
              ? 100
              : 88;
    handCardWidth = Math.max(76, Math.min(heightCap, byWidth));
  } else if (isMobile) {
    // Portrait phone 5P (6-8 slots): overlap smoothly with left-aligned indices for large, thumb-friendly cards
    const available = width - 14;
    const overlapAllowance = height >= 810 ? 36 : 34;
    const ideal = Math.floor(
      (available + (handSlotCount - 1) * overlapAllowance) / handSlotCount,
    );
    handCardWidth = Math.max(70, Math.min(98, ideal));
  } else {
    // Intermediate / tablet band (600 <= width < 820, height >= 520)
    const available = width - 20;
    const gap = width >= 700 ? 6 : 4;
    const perCardClean = Math.floor((available - (handSlotCount - 1) * gap) / handSlotCount);
    const overlapAllowance = handSlotCount > 8 ? 20 : 12;
    const byWidthWithOverlap = Math.floor(
      (available + (handSlotCount - 1) * overlapAllowance) / handSlotCount,
    );
    const byWidth =
      perCardClean >= 76 ? perCardClean : Math.max(perCardClean, byWidthWithOverlap);
    const heightCap =
      handSlotCount > 8
        ? effectiveHeight >= 900
          ? 106
          : effectiveHeight >= 790
            ? 96
            : effectiveHeight >= 740
              ? 88
              : 78
        : effectiveHeight >= 900
          ? 122
          : effectiveHeight >= 790
            ? 110
            : effectiveHeight >= 740
              ? 100
              : 88;
    const maxHandWByHeight = Math.floor((tabletAvailableForCards * 0.515) / 1.4);
    handCardWidth = Math.max(48, Math.min(heightCap, byWidth, maxHandWByHeight));
  }

  const handCardHeight = Math.round(handCardWidth * 1.4);
  const tabletAvailableForFelt = isTabletBand
    ? Math.max(0, height - (tabletChromeWithoutCards + handCardHeight))
    : 0;

  let handOverlap: number;
  if (useTwoRowHand || handSlotCount <= 1) {
    handOverlap = useTwoRowHand ? 4 : 0;
  } else {
    const totalW = handSlotCount * handCardWidth;
    const maxW = isLandscapeShort
      ? width - 170
      : isMobile
        ? width - 14
        : Math.min(width - 16, isWide ? 1120 : width - 16);
    const gapTotal = (handSlotCount - 1) * 4;
    if (totalW + gapTotal <= maxW) {
      handOverlap = 4;
    } else if (totalW <= maxW) {
      handOverlap = Math.max(0, Math.floor((maxW - totalW) / (handSlotCount - 1)));
    } else {
      const neededOverlap = Math.ceil((totalW - maxW) / (handSlotCount - 1));
      handOverlap = -Math.min(neededOverlap, Math.floor(handCardWidth * 0.56));
    }
  }

  const useLeftAlignedHandIndices = handOverlap < -6;

  const mobileHandFanChromeH = useTwoRowHand ? 26 : 18;
  let mobileAvailableForFelt = 0;
  if (isMobile && !isLandscapeShort) {
    const arenaPadV = 6;
    const opponentsRowH = 76;
    const feltCenterPadV = 4;
    const tickerSlotH = 26;
    const coachH = showCoachSlot ? coachSlotHeight : 0;
    const humanHeaderH = 48;
    const handAreaH = useTwoRowHand
      ? handCardHeight * 2 + mobileHandFanChromeH
      : handCardHeight + mobileHandFanChromeH;
    const used =
      insetTop +
      insetBottom +
      arenaPadV +
      opponentsRowH +
      feltCenterPadV +
      tickerSlotH +
      coachH +
      humanHeaderH +
      handAreaH +
      extraChromeHeight;
    mobileAvailableForFelt = Math.max(0, height - used);
  }

  const useTwoRowTrick =
    isMobile &&
    !isLandscapeShort &&
    playerCount === 5 &&
    mobileAvailableForFelt - tableInfoBarHeight >= 332;

  let trickCardWidth: number;
  if (isLandscapeShort) {
    trickCardWidth = 44;
  } else if (isWide) {
    const gap = 12;
    const maxContainer = Math.min(width - 64, 960);
    const slots = Math.max(3, playerCount);
    const byWidth = Math.floor((maxContainer - (slots - 1) * gap) / slots);
    const heightCap =
      effectiveHeight >= 900 ? 114 : effectiveHeight >= 790 ? 104 : effectiveHeight >= 740 ? 94 : 82;
    trickCardWidth = Math.max(76, Math.min(heightCap, byWidth));
  } else if (isMobile) {
    if (useTwoRowTrick) {
      const gap = 8;
      const maxPerCol = Math.floor((width - 20 - gap * 2) / 3);
      const feltOverhead = tableInfoBarHeight + 28 + 32 + 18 + 4 + 46 * 2;
      const maxCardH = Math.floor((mobileAvailableForFelt - feltOverhead) / 2);
      const maxByHeight = Math.floor(maxCardH / 1.4);
      const targetCap = Math.min(104, handCardWidth + 4);
      trickCardWidth = Math.max(60, Math.min(maxByHeight, maxPerCol, targetCap));
    } else {
      const gap = playerCount === 3 ? 6 : 4;
      const maxRowWidth = width - 20;
      const maxPerSlot = Math.floor((maxRowWidth - (playerCount - 1) * gap) / playerCount);
      const feltOverhead = tableInfoBarHeight + 28 + 32 + 18 + 46;
      const maxByHeight =
        mobileAvailableForFelt > feltOverhead
          ? Math.floor((mobileAvailableForFelt - feltOverhead) / 1.4)
          : 64;
      const ceiling = playerCount === 3 ? 110 : Math.min(104, handCardWidth + 4);
      trickCardWidth = Math.max(52, Math.min(ceiling, maxPerSlot, maxByHeight));
    }
  } else {
    const gap = 10;
    const maxRowWidth = Math.min(width - 56, 840);
    const maxPerSlot = Math.floor((maxRowWidth - (playerCount - 1) * gap) / playerCount);
    const heightCap =
      effectiveHeight >= 900 ? 114 : effectiveHeight >= 790 ? 104 : effectiveHeight >= 740 ? 94 : 82;
    const maxByHeight =
      tabletAvailableForFelt > tabletFeltOverheadH
        ? Math.floor((tabletAvailableForFelt - tabletFeltOverheadH) / 1.4)
        : 48;
    trickCardWidth = Math.max(48, Math.min(heightCap, maxPerSlot, maxByHeight));
  }

  let opponentBadgeWidth: number;
  const count = Math.max(opponentCount, 1);
  if (isWide) {
    opponentBadgeWidth = 184;
  } else if (!isMobile && !isLandscapeShort) {
    const available = width - 20 - (count - 1) * 8;
    opponentBadgeWidth = Math.max(124, Math.min(156, Math.floor(available / count)));
  } else {
    const gap = isMobile ? 4 : 6;
    const available = width - (isMobile ? 10 : 16) - (count - 1) * gap;
    opponentBadgeWidth = Math.max(76, Math.min(168, Math.floor(available / count)));
  }

  let trickCardHeight = Math.round(trickCardWidth * 1.4);
  let trickRowHeight =
    trickCardHeight + (isLandscapeShort ? 36 : isMobile ? 46 : isVeryShort ? 44 : 50);
  const trickRowGap = 4;
  let trickCardsAreaHeight = useTwoRowTrick
    ? trickRowHeight * 2 + trickRowGap
    : trickRowHeight;
  const trickFooterHeight = isLandscapeShort ? 26 : isMobile ? 32 : 34;
  const trickHeaderHeight = isLandscapeShort ? 24 : 28;
  const chromeH = isLandscapeShort ? 14 : isMobile ? 18 : isShort ? 26 : 34;
  let feltOvalFixedHeight =
    tableInfoBarHeight + trickHeaderHeight + trickCardsAreaHeight + trickFooterHeight + chromeH;

  if (isMobile && !isLandscapeShort && mobileAvailableForFelt > 0) {
    while (trickCardWidth > 48 && feltOvalFixedHeight > mobileAvailableForFelt) {
      trickCardWidth -= 1;
      trickCardHeight = Math.round(trickCardWidth * 1.4);
      trickRowHeight = trickCardHeight + 46;
      trickCardsAreaHeight = useTwoRowTrick
        ? trickRowHeight * 2 + trickRowGap
        : trickRowHeight;
      feltOvalFixedHeight =
        tableInfoBarHeight + trickHeaderHeight + trickCardsAreaHeight + trickFooterHeight + chromeH;
    }
  }

  if (isTabletBand && tabletAvailableForFelt > 0) {
    const rowLabelH = isVeryShort ? 44 : 50;
    while (trickCardWidth > 48 && feltOvalFixedHeight > tabletAvailableForFelt) {
      trickCardWidth -= 1;
      trickCardHeight = Math.round(trickCardWidth * 1.4);
      trickRowHeight = trickCardHeight + rowLabelH;
      trickCardsAreaHeight = trickRowHeight;
      feltOvalFixedHeight =
        tableInfoBarHeight + trickHeaderHeight + trickCardsAreaHeight + trickFooterHeight + chromeH;
    }
  }

  const baseNonTrickFeltMinHeight =
    tableInfoBarHeight +
    (isLandscapeShort ? 104 : isVeryShort ? 128 : isMobile ? 210 : isShort ? 148 : 184);
  const nonTrickFeltMinHeight =
    isMobile && !isLandscapeShort && mobileAvailableForFelt > 0
      ? Math.min(baseNonTrickFeltMinHeight, Math.max(96 + tableInfoBarHeight, mobileAvailableForFelt - 52))
      : isTabletBand && tabletAvailableForFelt > 0
        ? Math.min(baseNonTrickFeltMinHeight, Math.max(96 + tableInfoBarHeight, tabletAvailableForFelt - 52))
        : baseNonTrickFeltMinHeight;

  const baseCompactNonTrickFeltMinHeight =
    tableInfoBarHeight +
    (isLandscapeShort ? 64 : isVeryShort ? 72 : isMobile ? 84 : isShort ? 88 : 104);
  const compactNonTrickFeltMinHeight =
    isMobile && !isLandscapeShort && mobileAvailableForFelt > 0
      ? Math.min(
          baseCompactNonTrickFeltMinHeight,
          Math.max(64 + tableInfoBarHeight, mobileAvailableForFelt - 120),
        )
      : isTabletBand && tabletAvailableForFelt > 0
        ? Math.min(
            baseCompactNonTrickFeltMinHeight,
            Math.max(64 + tableInfoBarHeight, tabletAvailableForFelt - 120),
          )
        : baseCompactNonTrickFeltMinHeight;

  return {
    isMobile,
    isVeryNarrow,
    isWide,
    isShort,
    isVeryShort,
    isLandscapeShort,
    useTwoRowHand,
    handCardWidth,
    handCardHeight,
    handOverlap,
    useLeftAlignedHandIndices,
    coachSlotHeight,
    tableInfoBarHeight,
    mobileAvailableForFelt,
    useTwoRowTrick,
    trickCardWidth,
    trickCardHeight,
    trickRowHeight,
    trickRowGap,
    trickCardsAreaHeight,
    trickHeaderHeight,
    trickFooterHeight,
    feltOvalFixedHeight,
    nonTrickFeltMinHeight,
    compactNonTrickFeltMinHeight,
    opponentBadgeWidth,
  };
}

export interface ContractStatusOptions {
  modeTag?: string;
  /** When replaying an online picking sequence, mask the picker/contract until picking finishes. */
  maskPicking?: boolean;
  /** Viewer seat for hiding secret J♦ solo status from non-pickers until revealed. */
  viewerSeat?: number;
}

export interface HandAndTableRounds {
  handNumber: number;
  playerCount: number;
  completedRounds: number;
  currentRound: number;
  dealInRound: number;
  compactLabel: string;
  fullLabel: string;
  menuKicker: string;
  accessibilityLabel: string;
}

export function formatHandAndTableRounds(
  rawHandNumber: number,
  rawPlayerCount: number,
): HandAndTableRounds {
  const handNumber = Math.max(1, Math.floor(Number.isFinite(rawHandNumber) ? rawHandNumber : 1));
  const playerCount = Math.max(1, Math.floor(Number.isFinite(rawPlayerCount) ? rawPlayerCount : 5));
  const completedRounds = Math.floor((handNumber - 1) / playerCount);
  const currentRound = completedRounds + 1;
  const dealInRound = ((handNumber - 1) % playerCount) + 1;
  const roundWord = completedRounds === 1 ? 'time' : 'times';
  return {
    handNumber,
    playerCount,
    completedRounds,
    currentRound,
    dealInRound,
    compactLabel: `Hand ${handNumber} · ${completedRounds}× Around`,
    fullLabel: `Hand #${handNumber} · ${completedRounds}× Around (${dealInRound}/${playerCount})`,
    menuKicker: `HAND #${handNumber} · ${completedRounds}× AROUND`,
    accessibilityLabel: `Hand ${handNumber}, ${completedRounds} ${roundWord} around the table, deal ${dealInRound} of ${playerCount}`,
  };
}

export function formatContractStatus(
  state: Pick<
    GameState,
    | 'isLeaster'
    | 'pickerSeat'
    | 'doublerMultiplier'
    | 'rules'
    | 'players'
    | 'goingAlone'
    | 'partnerRevealed'
    | 'calledCard'
    | 'calledPartnerCardId'
    | 'phase'
    | 'crackedBySeat'
    | 'recracked'
  > & Partial<Pick<GameState, 'blitzedBySeat' | 'blitzType'>>,
  options: ContractStatusOptions = {},
): string {
  const { modeTag = '', maskPicking = false, viewerSeat } = options;
  const prefix = modeTag;
  const showGoingAlone =
    typeof viewerSeat === 'number'
      ? canSeatSeeGoingAlone(state, viewerSeat)
      : isGoingAlonePublic(state);

  if (maskPicking) {
    if (state.doublerMultiplier <= 1 && !state.rules.doubleOnTheBump) {
      return `${prefix}Picking Phase`;
    }
    const parts: string[] = ['Picking'];
    if (state.doublerMultiplier > 1) parts.push(`${state.doublerMultiplier}x Doubler`);
    if (state.rules.doubleOnTheBump) parts.push('Bump 2x');
    return `${prefix}${parts.join(' · ')}`;
  }

  if (state.isLeaster) return `${prefix}LEASTER (Lowest Total Wins)`;
  if (state.pickerSeat === null) {
    if (state.doublerMultiplier <= 1 && !state.rules.doubleOnTheBump) {
      return `${prefix}Picking Phase`;
    }
    const parts: string[] = ['Picking'];
    if (state.doublerMultiplier > 1) parts.push(`${state.doublerMultiplier}x Doubler`);
    if (state.rules.doubleOnTheBump) parts.push('Bump 2x');
    return `${prefix}${parts.join(' · ')}`;
  }
  const pickerName = state.players[state.pickerSeat]?.name ?? 'Picker';
  const parts: string[] = [];
  if (showGoingAlone) {
    parts.push(formatContractStatusAction(pickerName, 'alone'));
  } else if (state.calledCard) {
    parts.push(
      `Partner: ${formatCardShort(state.calledCard.cardId)}${state.calledCard.isUnknown ? ' (Unknown)' : ''}`,
    );
  } else if (state.calledPartnerCardId) {
    parts.push(`Partner: ${formatCardShort(state.calledPartnerCardId)}`);
  } else if (state.phase === 'burying') {
    parts.push(formatContractStatusAction(pickerName, 'burying'));
  } else if (state.phase === 'calling') {
    parts.push(formatContractStatusAction(pickerName, 'calling'));
  } else {
    parts.push(formatContractStatusAction(pickerName, 'picked'));
  }
  if (state.blitzedBySeat !== null && state.blitzedBySeat !== undefined) {
    parts.push(`Blitz (${formatBlitzPairLabel(state.blitzType ?? 'high-queens')}) 2x`);
  }
  if (state.crackedBySeat !== null) {
    parts.push(state.recracked ? 'Recracked 4x' : 'Cracked 2x');
  }
  if (state.doublerMultiplier > 1) {
    parts.push(`${state.doublerMultiplier}x Doubler`);
  }
  if (state.rules.doubleOnTheBump) {
    parts.push('Bump 2x');
  }
  return `${prefix}${parts.join(' · ')}`;
}

export function formatCompactContractStatus(
  state: Pick<
    GameState,
    | 'isLeaster'
    | 'pickerSeat'
    | 'doublerMultiplier'
    | 'rules'
    | 'goingAlone'
    | 'partnerRevealed'
    | 'calledCard'
    | 'calledPartnerCardId'
    | 'phase'
    | 'crackedBySeat'
    | 'recracked'
  > & Partial<Pick<GameState, 'blitzedBySeat' | 'blitzType'>>,
  options: { maskPicking?: boolean; viewerSeat?: number } = {},
): string {
  const { maskPicking = false, viewerSeat } = options;
  const showGoingAlone =
    typeof viewerSeat === 'number'
      ? canSeatSeeGoingAlone(state, viewerSeat)
      : isGoingAlonePublic(state);
  if (maskPicking) {
    if (state.doublerMultiplier > 1) return `${state.doublerMultiplier}x Pick`;
    return 'Picking';
  }
  if (state.isLeaster) return 'Leaster';
  if (state.pickerSeat === null) {
    if (state.doublerMultiplier > 1) return `${state.doublerMultiplier}x Pick`;
    return 'Picking';
  }
  const parts: string[] = [];
  if (showGoingAlone) {
    parts.push('Solo');
  } else if (state.calledCard) {
    parts.push(
      `${formatCardShort(state.calledCard.cardId)}${state.calledCard.isUnknown ? ' (U)' : ''}`,
    );
  } else if (state.calledPartnerCardId) {
    parts.push(formatCardShort(state.calledPartnerCardId));
  } else if (state.phase === 'burying') {
    parts.push('Bury');
  } else if (state.phase === 'calling') {
    parts.push('Call');
  } else {
    parts.push('Picked');
  }
  if (state.blitzedBySeat !== null && state.blitzedBySeat !== undefined) {
    parts.push('Blitz 2x');
  }
  if (state.crackedBySeat !== null) {
    parts.push(state.recracked ? '4x' : '2x');
  }
  if (state.doublerMultiplier > 1) {
    parts.push(`${state.doublerMultiplier}x`);
  }
  if (state.rules.doubleOnTheBump) {
    parts.push('B2x');
  }
  return parts.join(' · ');
}

/**
 * Determines whether the final queued online replay frame can yield immediately to the
 * authoritative game state so the viewer does not sit through a trailing 480–640ms lock
 * after the last bot action lands when it is already their turn.
 */
export function shouldYieldTrailingReplayFrame(
  frame: Pick<OnlineReplayFrame, 'phase' | 'trickNumber' | 'plays'>,
  remainingQueueLength: number,
  gameState: Pick<GameState, 'phase' | 'turnSeat' | 'currentTrick'> | null,
  viewerSeat: number,
): boolean {
  if (remainingQueueLength > 0) return false;
  if (frame.phase === 'trick-over') return false;
  if (!gameState) return false;
  if (gameState.phase !== frame.phase) return false;
  if (gameState.turnSeat !== viewerSeat) return false;
  if (frame.phase === 'playing') {
    return (
      gameState.currentTrick.number === frame.trickNumber &&
      gameState.currentTrick.plays.length === frame.plays.length
    );
  }
  return true;
}
