import {
  getEquivalentLegalPlays,
  getInterveningAccountedCards,
  getStrategicAdvice,
} from './advisor';
import {
  analyzeFirstCalledSuitTrick,
  assessAllyTrickSafety,
  countHigherTrumpsOut,
  countUnseenFailCards,
  evaluateHandStrength,
  getHigherAccountedCardsInSuit,
  getHigherUnseenCardsInSuit,
  getKnownVoidThreatSeats,
  getPickThreshold,
  getPlayedCardKnowledge,
  isBossFailCard,
  isBossTrump,
  makePersonality,
} from './ai';
import { formatCardShort, formatSuitWithSymbol, getCard } from './cards';
import { isSecondPerson, objectName, pluralize, subjectName, verbForCount } from './grammar';
import { GameAction } from './protocol';
import {
  canSeatSeeGoingAlone,
  compareCardsInTrick,
  comparePlayAgainstBest,
  formatBlitzPairLabel,
  getCallableOptions,
  getLegalPlays,
  getTrickWinningPlay,
} from './rules';
import {
  analyzeSuspicionThroughTrick,
  getSuspicionBeforePlay,
  SeatSuspicionSummary,
  SuspicionTell,
  TrickSuspicionAnalysis,
} from './suspicion';
import {
  Card,
  CardId,
  FailSuit,
  GameState,
  HandReviewSummary,
  MoveClassification,
  MoveReviewEntry,
  MoveReviewPlayContext,
  MoveReviewPriorPlay,
  Trick,
} from './types';

const REVIEW_COACH_PERSONALITY = makePersonality('balanced', 'hard');

function formatActionLabel(action: GameAction): string {
  switch (action.type) {
    case 'pick':
      return action.pick
        ? action.blitz
          ? `Blitz & Pick (${formatBlitzPairLabel(action.blitz)})`
          : 'Pick Blind'
        : 'Pass';
    case 'bury':
      return `Bury ${formatCardShort(action.cardIds[0])} & ${formatCardShort(action.cardIds[1])}`;
    case 'call':
      return action.option.label;
    case 'crack':
      return action.crack ? 'Crack' : 'No Crack';
    case 'play-card':
      return `Play ${formatCardShort(action.cardId)}`;
    case 'advance-trick':
    case 'start-next-hand':
      return '';
  }
}

function formatBestLabel(adviceAction: NonNullable<ReturnType<typeof getStrategicAdvice>>['recommendedAction']): string {
  if (!adviceAction) return 'Recommended';
  switch (adviceAction.type) {
    case 'pick':
      return adviceAction.blitz
        ? `Blitz & Pick (${formatBlitzPairLabel(adviceAction.blitz)})`
        : 'Pick Blind';
    case 'pass':
      return 'Pass';
    case 'bury':
      return `Bury ${formatCardShort(adviceAction.cardIds[0])} & ${formatCardShort(adviceAction.cardIds[1])}`;
    case 'call':
      return adviceAction.option.label;
    case 'crack':
      return 'Crack';
    case 'no-crack':
      return 'No Crack';
    case 'play':
      return `Play ${formatCardShort(adviceAction.cardId)}`;
  }
}

function isSameBury(a: [CardId, CardId], b: [CardId, CardId]): boolean {
  return (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
}

function getSuitLabel(suit: FailSuit): string {
  return formatSuitWithSymbol(suit);
}

function getVoidsCreated(hand: readonly Card[], buried: readonly Card[]): FailSuit[] {
  const buriedSet = new Set<CardId>(buried.map((c) => c.id));
  const remaining = hand.filter((c) => !buriedSet.has(c.id));
  return (['clubs', 'spades', 'hearts'] as const).filter(
    (s) =>
      hand.some((c) => c.effectiveSuit === s) &&
      !remaining.some((c) => c.effectiveSuit === s),
  );
}

function getCallableSuitStats(
  hand: readonly Card[],
  buried: readonly Card[],
  stateBefore: GameState,
): { partnerCount: number; hasCleanSingletonHold: boolean; callableSuits: FailSuit[] } {
  const buriedSet = new Set<CardId>(buried.map((c) => c.id));
  const remaining = hand.filter((c) => !buriedSet.has(c.id));
  const opts = getCallableOptions(remaining, stateBefore.rules, buried);
  const partnerOpts = opts.filter((o) => o.type !== 'alone');
  const callableSuits: FailSuit[] = [];
  let hasCleanSingletonHold = false;
  for (const opt of partnerOpts) {
    if (opt.type === 'call') {
      callableSuits.push(opt.suit);
      if (!opt.isUnknown) {
        const inSuit = remaining.filter((c) => c.effectiveSuit === opt.suit);
        if (inSuit.length === 1 && inSuit[0].rank !== '10') {
          hasCleanSingletonHold = true;
        }
      }
    }
  }
  return {
    partnerCount: partnerOpts.length,
    hasCleanSingletonHold,
    callableSuits,
  };
}

function buildBestBuryComment(
  stateBefore: GameState,
  seat: number,
  playedIds: [CardId, CardId],
): string {
  const hand = stateBefore.hands[seat] ?? [];
  const pCards = playedIds.map(getCard);
  const buriedPts = pCards[0].points + pCards[1].points;
  const voidsCreated = getVoidsCreated(hand, pCards);
  const voidClause =
    voidsCreated.length > 0
      ? ` and voids ${voidsCreated.map(getSuitLabel).join(' & ')} so you can trump in early`
      : '';
  const hasTrumpBuried = pCards.some((c) => c.isTrump);
  const isBigBury = buriedPts >= 14 && !hasTrumpBuried;
  if (isBigBury) {
    return `Big bury! Banking ${pluralize(buriedPts, 'safe pt')}${voidClause} gives your side a strong head start toward 61.`;
  }
  const trumpClause = hasTrumpBuried
    ? ' while preserving as much trump strength as possible'
    : ' while protecting your trump control';
  return `Optimal bury—banks ${pluralize(buriedPts, 'pt')}${voidClause}${trumpClause}.`;
}

function buildBuryComparisonComment(
  stateBefore: GameState,
  seat: number,
  playedIds: [CardId, CardId],
  recIds: [CardId, CardId],
  bestActionLabel: string,
  buriedHighQueen: boolean,
): string {
  const hand = stateBefore.hands[seat] ?? [];
  const pCards = playedIds.map(getCard);
  const rCards = recIds.map(getCard);
  const pSet = new Set<CardId>(playedIds);
  const rSet = new Set<CardId>(recIds);
  const remPlayed = hand.filter((c) => !pSet.has(c.id));
  const remRec = hand.filter((c) => !rSet.has(c.id));

  const playedPts = pCards[0].points + pCards[1].points;
  const recPts = rCards[0].points + rCards[1].points;
  const ptsDiff = recPts - playedPts;

  const pDiff = pCards.filter((c) => !rSet.has(c.id));
  const rDiff = rCards.filter((c) => !pSet.has(c.id));

  const reasons: string[] = [];

  // 1. Trumps buried by player that Coach kept
  const pBuriedQueens = pDiff.filter((c) => c.isTrump && c.trumpOrder >= 11);
  const pBuriedJD =
    stateBefore.rules.partnerRule === 'jack-of-diamonds'
      ? pDiff.filter((c) => c.id === 'J-diamonds')
      : [];
  const pBuriedOtherTrumps = pDiff.filter(
    (c) =>
      c.isTrump &&
      c.trumpOrder < 11 &&
      !pBuriedJD.some((j) => j.id === c.id),
  );
  const rBuriedTrumps = rDiff.filter((c) => c.isTrump);

  if (buriedHighQueen || pBuriedQueens.length > 0) {
    const qLabels = (pBuriedQueens.length > 0 ? pBuriedQueens : pCards.filter((c) => c.trumpOrder >= 11))
      .map(formatCardShort)
      .join(' & ');
    reasons.push(
      `burying ${qLabels} gives up top-tier Queen trick control that wins tricks and pulls enemy trump`,
    );
  }
  if (pBuriedJD.length > 0) {
    reasons.push(
      `burying J♦ gives up a high trump while still committing you to Going It Alone (stealth solo until the hand ends)`,
    );
  }
  if (pBuriedOtherTrumps.length > 0 && pBuriedOtherTrumps.length >= rBuriedTrumps.length) {
    const tLabels = pBuriedOtherTrumps.map(formatCardShort).join(' & ');
    const keptLabels = rDiff.filter((c) => !c.isTrump).map(formatCardShort);
    reasons.push(
      keptLabels.length > 0
        ? `burying trump (${tLabels}) gives up trick control compared to burying fail (${keptLabels.join(' & ')})`
        : `burying ${tLabels} gives up trump control`,
    );
  }

  // 2. Fail Ace buried while keeping card(s) in the same suit (vs. Coach keeping the Ace)
  for (const c of pDiff) {
    if (!c.isTrump && c.rank === 'A') {
      const suit = c.effectiveSuit as FailSuit;
      const leftInSuit = remPlayed.filter((h) => h.effectiveSuit === suit);
      const suitInHand = hand.filter((h) => h.effectiveSuit === suit);
      const keptByRec = remRec.some((h) => h.id === c.id);
      if (leftInSuit.length > 0 && keptByRec) {
        const leftLabel = leftInSuit.map(formatCardShort).join(' & ');
        const hasTenLeft = leftInSuit.some((h) => h.rank === '10');
        const hasKingInHand = hand.some((h) => h.effectiveSuit === suit && h.rank === 'K');
        const hasTenOutside =
          !hand.some((h) => h.effectiveSuit === suit && h.rank === '10');
        const unseenInSuit = 6 - suitInHand.length;
        const otherPlayers = stateBefore.rules.playerCount - 1;
        const suitSym = c.suit === 'clubs' ? '♣' : c.suit === 'spades' ? '♠' : '♥';
        const catchTargets: string[] = [];
        if (hasTenOutside) catchTargets.push(`10${suitSym}`);
        if (!hasKingInHand) catchTargets.push(`K${suitSym}`);
        const catchNote =
          catchTargets.length > 0
            ? `, and potentially catch ${catchTargets.join('/')}`
            : '';
        const voidRiskNote =
          unseenInSuit === 0
            ? ` (trade-off: no other ${getSuitLabel(suit)} remain in play, so opponents are all void and can trump ${formatCardShort(c)})`
            : unseenInSuit < otherPlayers
              ? ` (trade-off: with only ${pluralize(unseenInSuit, `${suitSym} card`)} left among ${otherPlayers} other players, at least one is void and could trump ${formatCardShort(c)}—so banking guaranteed points is also defensible)`
              : '';
        if (hasTenLeft) {
          const tenCardLabel = `10${suitSym}`;
          reasons.push(
            `with ${formatCardShort(c)} buried, ${tenCardLabel} becomes the highest ${getSuitLabel(suit)} in play (locking in 11 safe pts instead of 10), whereas keeping ${formatCardShort(c)} keeps the natural suit winner${voidRiskNote}`,
          );
        } else {
          reasons.push(
            `burying ${formatCardShort(c)} while keeping ${leftLabel} leaves an unprotected loser in ${getSuitLabel(suit)}, whereas keeping ${formatCardShort(c)} keeps the boss card to win a trick, hold the lead${catchNote}${voidRiskNote}`,
          );
        }
      } else if (leftInSuit.length === 0 && keptByRec) {
        reasons.push(
          `${bestActionLabel} keeps your ${formatCardShort(c)} as an outside trick winner instead of burying it`,
        );
      }
    }
  }

  // 3. Unprotected fail 10 left in hand when Coach buried it
  for (const c of rDiff) {
    if (!c.isTrump && c.rank === '10') {
      const suit = c.effectiveSuit as FailSuit;
      const keptByPlayer = remPlayed.some((h) => h.id === c.id);
      const hasAceRemaining = remPlayed.some(
        (h) => h.effectiveSuit === suit && h.rank === 'A',
      );
      const hasAceBuriedByPlayer = pCards.some(
        (h) => h.effectiveSuit === suit && h.rank === 'A',
      );
      if (keptByPlayer) {
        if (hasAceRemaining) {
          reasons.push(
            `${bestActionLabel} banks the vulnerable ${formatCardShort(c)} (10 pts) safely in the bury`,
          );
        } else if (hasAceBuriedByPlayer) {
          reasons.push(
            `keeping ${formatCardShort(c)} (now boss with A${c.suit === 'clubs' ? '♣' : c.suit === 'spades' ? '♠' : '♥'} buried) still exposes 10 pts if an opponent trumps in, while ${bestActionLabel} banks it safely`,
          );
        } else {
          reasons.push(
            `keeping unprotected ${formatCardShort(c)} without the Ace risks losing 10 points to opponents, while ${bestActionLabel} banks it safely`,
          );
        }
      }
    }
  }

  // 4. Voids created vs. missed
  const playedVoids = getVoidsCreated(hand, pCards);
  const recVoids = getVoidsCreated(hand, rCards);
  const missedVoids = recVoids.filter((s) => !playedVoids.includes(s));
  const extraVoids = playedVoids.filter((s) => !recVoids.includes(s));
  if (missedVoids.length > 0) {
    reasons.push(
      `${bestActionLabel} voids ${missedVoids.map(getSuitLabel).join(' & ')} so you can trump in early`,
    );
  }
  if (extraVoids.length > 0 && missedVoids.length === 0) {
    reasons.push(
      `your bury voids ${extraVoids.map(getSuitLabel).join(' & ')}, which has real value, though the coach weighs the other factor above higher`,
    );
  }

  // 5. Callable partner suit preservation (5-player Called Ace)
  if (
    stateBefore.rules.playerCount === 5 &&
    stateBefore.rules.partnerRule === 'called-ace'
  ) {
    const pCall = getCallableSuitStats(hand, pCards, stateBefore);
    const rCall = getCallableSuitStats(hand, rCards, stateBefore);
    if (rCall.partnerCount > 0 && pCall.partnerCount === 0) {
      reasons.push(
        `your bury leaves no callable partner (forcing Go It Alone 1 vs. 4), whereas ${bestActionLabel} keeps ${rCall.callableSuits.map(getSuitLabel).join(' / ')} callable`,
      );
    } else if (
      rCall.partnerCount > 0 &&
      rCall.hasCleanSingletonHold &&
      !pCall.hasCleanSingletonHold
    ) {
      reasons.push(
        `${bestActionLabel} leaves a clean singleton hold card in a callable suit, making it easier to flush your partner cleanly`,
      );
    }
  }

  // 6. Fail Ace / King / point card left out
  if (ptsDiff > 0 && reasons.every((r) => !r.includes('10 pts') && !r.includes('10 points'))) {
    const pKeptHigh = rDiff
      .filter((c) => !c.isTrump && c.points >= 4 && c.rank !== '10' && remPlayed.some((h) => h.id === c.id));
    if (pKeptHigh.length > 0) {
      const highLabels = pKeptHigh.map(formatCardShort).join(' & ');
      const keptAce = pKeptHigh.find((c) => c.rank === 'A');
      if (keptAce) {
        const suit = keptAce.effectiveSuit as FailSuit;
        const suitSym = keptAce.suit === 'clubs' ? '♣' : keptAce.suit === 'spades' ? '♠' : '♥';
        const unseenInSuit = 6 - hand.filter((h) => h.effectiveSuit === suit).length;
        const otherPlayers = stateBefore.rules.playerCount - 1;
        const voidNote =
          unseenInSuit === 0
            ? ` (no other ${getSuitLabel(suit)} remain, so opponents are all void and can trump ${formatCardShort(keptAce)})`
            : unseenInSuit < otherPlayers
              ? ` (with only ${pluralize(unseenInSuit, `${suitSym} card`)} left among ${otherPlayers} other players, at least one is void and could trump ${formatCardShort(keptAce)})`
              : '';
        reasons.push(
          `burying ${highLabels} banks ${pluralize(ptsDiff, 'more safe pt')} toward 61 instead of exposing ${formatCardShort(keptAce)}${voidNote}`,
        );
      } else {
        reasons.push(
          `burying ${highLabels} banks ${pluralize(ptsDiff, 'more safe pt')} toward 61`,
        );
      }
    }
  }

  // 7. Fallback if only minor structural differences remain (e.g., shortening a suit / keeping higher card)
  if (reasons.length === 0) {
    const pFailDiff = pDiff.filter((c) => !c.isTrump);
    const rFailDiff = rDiff.filter((c) => !c.isTrump);
    if (pFailDiff.length === 1 && rFailDiff.length === 1 && pFailDiff[0].points === rFailDiff[0].points) {
      const pLen = hand.filter((h) => h.effectiveSuit === pFailDiff[0].effectiveSuit).length;
      const rLen = hand.filter((h) => h.effectiveSuit === rFailDiff[0].effectiveSuit).length;
      if (rLen < pLen) {
        reasons.push(
          `burying ${formatCardShort(rFailDiff[0])} trims your shorter ${getSuitLabel(rFailDiff[0].effectiveSuit as FailSuit)} suit (${rLen} cards vs. ${pLen} in ${getSuitLabel(pFailDiff[0].effectiveSuit as FailSuit)}), getting closer to a void`,
        );
      } else {
        reasons.push(
          `${bestActionLabel} keeps a slightly stronger/better-protected fail holding (${formatCardShort(pFailDiff[0])} vs. ${formatCardShort(rFailDiff[0])})`,
        );
      }
    } else if (ptsDiff > 0) {
      reasons.push(`it banks ${pluralize(ptsDiff, 'more safe pt')} toward your 61-point goal`);
    } else {
      reasons.push(
        `it keeps better card protection across your remaining suits (${rDiff.map(formatCardShort).join(' & ')} vs. ${pDiff.map(formatCardShort).join(' & ')})`,
      );
    }
  }

  // Always lead with an exact, unambiguous point comparison so the player never wonders why fewer points were recommended
  let ptsLead: string;
  if (ptsDiff < 0) {
    ptsLead = `Your bury banks ${pluralize(-ptsDiff, 'more safe pt')} up front (${playedPts} vs. ${recPts}), but `;
  } else if (ptsDiff > 0) {
    ptsLead = `Your bury banks ${playedPts} pts vs. ${recPts} for ${bestActionLabel} (${pluralize(ptsDiff, 'pt')} fewer): `;
  } else {
    ptsLead = `Both buries bank ${pluralize(playedPts, 'pt')}, but `;
  }

  const body = reasons.join('; ');
  const prefix = buriedHighQueen ? 'Blunder! ' : '';
  return `${prefix}${ptsLead}${body}.`;
}

function buildPickComparisonComment(
  stateBefore: GameState,
  actionPick: boolean,
  evalRes: ReturnType<typeof evaluateHandStrength>,
  classification: MoveClassification,
): string {
  const is3p = stateBefore.rules.playerCount === 3;
  const passesSoFar = stateBefore.passedSeats.length;
  const bumpNote = stateBefore.rules.doubleOnTheBump
    ? ' Double on the Bump is on, so losing as Picker costs 2x.'
    : '';
  const doublerNote =
    stateBefore.doublerMultiplier > 1
      ? ` With a ${stateBefore.doublerMultiplier}x Doubler on the table, mistakes swing bigger.`
      : '';
  const posNote =
    passesSoFar >= 2
      ? ` After ${passesSoFar} passes, late position slightly boosts picking odds.`
      : '';

  const strengths: string[] = [];
  if (evalRes.queenCount >= 2) strengths.push(`${pluralize(evalRes.queenCount, 'Queen')}`);
  else if (evalRes.queenCount === 1) strengths.push(`1 Queen (${formatCardShort(evalRes.queens[0])})`);
  if (evalRes.failAceCount > 0) strengths.push(`${pluralize(evalRes.failAceCount, 'fail Ace')}`);
  if (evalRes.voidSuits.length > 0) {
    strengths.push(`void in ${evalRes.voidSuits.map(getSuitLabel).join(' & ')}`);
  }

  const weaknesses: string[] = [];
  if (evalRes.queenCount === 0) weaknesses.push('no Queens');
  if (evalRes.trumpCount <= (is3p ? 4 : 2)) weaknesses.push(`only ${evalRes.trumpCount} trump`);
  if (evalRes.failAceCount === 0) weaknesses.push('no fail Aces');

  if (classification === 'best') {
    return actionPick
      ? `Strong pick (${evalRes.summary})—${strengths.length > 0 ? strengths.join(', ') : 'solid trump depth'} justifies taking the blind.${posNote}`
      : `Disciplined pass (${evalRes.summary})—${weaknesses.length > 0 ? weaknesses.join(', ') : 'not enough control'} makes picking too risky.${bumpNote}`;
  }

  if (actionPick) {
    // Player picked, Coach preferred Pass
    const whyPass =
      weaknesses.length > 0
        ? weaknesses.join(' and ')
        : `light trump control (${evalRes.summary})`;
    const modeNote = is3p
      ? ' In 3-player (1 vs. 2), over-picking gets punished hard without Queen control.'
      : ' Wait for stronger trump or Queen control before committing to 61 points.';
    return classification === 'good'
      ? `Close judgment call—picking is playable, but Pass had a slight edge because of ${whyPass} (${evalRes.summary}).${bumpNote}${doublerNote}`
      : `Too loose to pick: ${whyPass} leaves you vulnerable against the table (${evalRes.summary}).${modeNote}${bumpNote}${doublerNote}`;
  }

  // Player passed, Coach preferred Pick
  const whyPick =
    strengths.length > 0
      ? strengths.join(', ')
      : `playable trump count (${evalRes.summary})`;
  const modeNote = is3p
    ? ' Even in tight 3-player, this Queen/trump strength supports picking.'
    : ' In 5-player, picking lets you bury 2 fail pointers, carve a void, and lean on a partner.';
  return classification === 'good'
    ? `Close judgment call—Pass is safe, though Pick Blind had a slight edge with ${whyPick} (${evalRes.summary}).${posNote}${bumpNote}`
    : `Missed pick! With ${whyPick} (${evalRes.summary}), passing leaves a strong blind on the table.${modeNote}${posNote}${bumpNote}`;
}

function buildCallComparisonComment(
  stateBefore: GameState,
  seat: number,
  chosenOption: NonNullable<Extract<GameAction, { type: 'call' }>['option']>,
  recOption: Extract<
    NonNullable<ReturnType<typeof getStrategicAdvice>>['recommendedAction'],
    { type: 'call' }
  >['option'] | null,
): string {
  const hand = stateBefore.hands[seat] ?? [];
  const evalRes = evaluateHandStrength(hand, stateBefore.rules.playerCount);

  if (chosenOption.type === 'alone' && recOption && recOption.type !== 'alone') {
    const trumpNote = `${pluralize(evalRes.queenCount, 'Queen')} and ${pluralize(evalRes.trumpCount, 'trump')}`;
    return `Risky solo call! With ${trumpNote} (${evalRes.summary}), going 1 vs. 4 faces too much resistance—${recOption.label} brings in a partner to help reach 61.`;
  }

  if (chosenOption.type !== 'alone' && recOption?.type === 'alone') {
    const hasQC = hand.some((c) => c.id === 'Q-clubs');
    const qcNote = hasQC ? ' including Q♣' : '';
    return `Too conservative—with ${pluralize(evalRes.queenCount, 'Queen')}${qcNote} and ${pluralize(evalRes.trumpCount, 'trump')} (${evalRes.summary}), going alone usually wins and keeps the full payout instead of splitting.`;
  }

  if (chosenOption.type === 'call' && recOption?.type === 'call') {
    const chosenCards = hand.filter((c) => c.effectiveSuit === chosenOption.suit);
    const recCards = hand.filter((c) => c.effectiveSuit === recOption.suit);
    const chosenMaxPts = Math.max(0, ...chosenCards.map((c) => c.points));
    const recMaxPts = Math.max(0, ...recCards.map((c) => c.points));
    const chosenList = chosenCards.map(formatCardShort).join(', ');
    const recList = recCards.map(formatCardShort).join(', ');

    const diffs: string[] = [];
    if (recCards.length < chosenCards.length) {
      diffs.push(
        `it gives a cleaner ${recCards.length === 1 ? 'singleton' : `${recCards.length}-card`} hold (${recList}) vs. ${chosenCards.length} cards (${chosenList}) in ${getSuitLabel(chosenOption.suit)}`,
      );
    }
    if (recMaxPts < chosenMaxPts) {
      const holdRef =
        diffs.length === 0
          ? `your hold (${recList}) vs. ${chosenList}`
          : `your ${getSuitLabel(recOption.suit)} hold vs. ${getSuitLabel(chosenOption.suit)}`;
      diffs.push(
        `${holdRef} risks fewer points (max ${pluralize(recMaxPts, 'pt')} vs. ${pluralize(chosenMaxPts, 'pt')})`,
      );
    }
    if (recOption.rank === 'A' && chosenOption.rank === '10') {
      diffs.push('calling a fail Ace partners with the highest card of the suit rather than a 10');
    }
    const body =
      diffs.length > 0
        ? diffs.join(' and ')
        : `both leave a clean ${recCards.length === 1 ? 'singleton' : `${recCards.length}-card`} hold (${recList} vs. ${chosenList}), so either call is very close`;
    return `Reasonable partner call (${chosenOption.label}), though ${recOption.label} is preferred: ${body}.`;
  }

  return recOption
    ? `${chosenOption.label} is playable, though ${recOption.label} fits your hand structure better (${evalRes.summary}).`
    : `Playable call (${chosenOption.label}).`;
}

function buildCrackComparisonComment(
  stateBefore: GameState,
  seat: number,
  actionCrack: boolean,
  bestActionLabel: string,
): string {
  const isSecretPartner = !stateBefore.goingAlone && seat === stateBefore.partnerSeat;
  if (isSecretPartner) {
    return actionCrack
      ? 'You are the Picker\'s secret partner—never crack your own side!'
      : 'Good pass—as the secret partner, you never crack your own Picker.';
  }
  const hand = stateBefore.hands[seat] ?? [];
  const evalRes = evaluateHandStrength(hand, stateBefore.rules.playerCount);
  const isRecrack = seat === stateBefore.pickerSeat;
  const hasQC = hand.some((c) => c.id === 'Q-clubs');
  const qcNote = hasQC ? ' (with Q♣)' : '';
  const summary = `${pluralize(evalRes.queenCount, 'Queen')}${qcNote} and ${pluralize(evalRes.trumpCount, 'trump')}`;

  if (actionCrack) {
    return isRecrack
      ? `Aggressive recrack! With only ${summary}, recracking to 4x against a defender crack usually loses in the long run unless you hold 3+ Queens & 4+ trump (or Q♣ with deep trump). ${bestActionLabel} kept stakes at 2x.`
      : stateBefore.rules.playerCount === 3
        ? `Risky 3-player crack! With ${summary}, cracking without 2+ Queens and 5+ trumps loses long term. ${bestActionLabel} kept stakes standard.`
        : `Risky crack! With ${summary}, doubling stakes is tough without at least 3 Queens or 2 Queens + 4 trumps. ${bestActionLabel} kept stakes standard.`;
  }

  return isRecrack
    ? `Safe accept at 2x, though with ${summary} you held a true monster strong enough to recrack for 4x stakes.`
    : `Safe pass on cracking, though with ${summary} your hand was plenty strong to double the stakes—${bestActionLabel} was worth it.`;
}

function buildPlayComparisonComment(
  stateBefore: GameState,
  seat: number,
  playedCard: Card,
  recCard: Card | null,
  classification: MoveClassification,
  bestActionLabel: string,
  adviceDetail?: string,
): string {
  if (!recCard) {
    return adviceDetail ?? `${bestActionLabel} was stronger here.`;
  }

  const trick = stateBefore.currentTrick;
  const hand = stateBefore.hands[seat] ?? [];
  const leadLabel = classification === 'good' ? 'Playable choice' : 'Suboptimal play';

  // Leaster mode
  if (stateBefore.isLeaster) {
    if (trick.plays.length === 0) {
      if (playedCard.points > recCard.points) {
        return `${leadLabel}—leading ${formatCardShort(playedCard)} (${playedCard.points} pts) puts more points at risk in a Leaster than ${bestActionLabel} (${recCard.points} pts).`;
      }
      if (playedCard.isTrump && !recCard.isTrump) {
        return `${leadLabel}—leading low fail (${bestActionLabel}) is safer in a Leaster than spending trump (${formatCardShort(playedCard)}).`;
      }
    } else if (trick.leadEffectiveSuit) {
      const best = getTrickWinningPlay(trick)!;
      const playedBeats = compareCardsInTrick(playedCard, best.card, trick.leadEffectiveSuit) > 0;
      const recBeats = compareCardsInTrick(recCard, best.card, trick.leadEffectiveSuit) > 0;
      if (playedBeats && !recBeats) {
        return `${leadLabel}—winning with ${formatCardShort(playedCard)} picks up ${pluralize(trick.points + playedCard.points, 'pt')} in a Leaster, whereas ${bestActionLabel} ducks safely.`;
      }
      if (!playedBeats && !recBeats && recCard.points > playedCard.points) {
        return `${leadLabel}—since both cards lose, ${bestActionLabel} dumps ${pluralize(recCard.points - playedCard.points, 'more pt')} onto the trick winner than ${formatCardShort(playedCard)}.`;
      }
    }
    return adviceDetail ?? `${bestActionLabel} lowers your Leaster point exposure compared to ${formatCardShort(playedCard)}.`;
  }

  // Leading a trick
  if (trick.plays.length === 0) {
    const isPickerSide =
      seat === stateBefore.pickerSeat ||
      (!stateBefore.goingAlone && seat === stateBefore.partnerSeat);
    const knowledge = getPlayedCardKnowledge(stateBefore, seat, 'hard');
    const isLeadingUnderCard =
      !stateBefore.goingAlone &&
      !stateBefore.isLeaster &&
      stateBefore.calledCard?.isUnknown === true &&
      !stateBefore.calledSuitLed &&
      seat === stateBefore.pickerSeat &&
      stateBefore.calledCard.underCardId;
    if (isLeadingUnderCard && stateBefore.calledCard) {
      const underId = stateBefore.calledCard.underCardId;
      const calledSuitLabel = getSuitLabel(stateBefore.calledCard.suit);
      const calledShort = formatCardShort(stateBefore.calledCard.cardId);
      if (playedCard.id === underId) {
        return `${leadLabel}—leading your Card Under (${formatCardShort(playedCard)}) calls ${calledSuitLabel} to draw out ${calledShort}, though ${bestActionLabel} kept stronger control here.`;
      }
      if (recCard.id === underId) {
        return `${leadLabel}—leading your Card Under (${formatCardShort(recCard)}) calls ${calledSuitLabel} to draw out ${calledShort} instead of leading ${formatCardShort(playedCard)}.`;
      }
    }

    if (recCard.isTrump && playedCard.isTrump) {
      if (knowledge.enemyTrumpsRemaining === 0) {
        return `${leadLabel}—all opposing trumps are already out, so ${bestActionLabel} wins unconditionally while saving ${formatCardShort(playedCard)} (${playedCard.points} pts).`;
      }
      if (
        stateBefore.completedTricks.length === 0 &&
        seat === stateBefore.pickerSeat &&
        !stateBefore.goingAlone &&
        !stateBefore.partnerRevealed &&
        recCard.trumpOrder < playedCard.trumpOrder
      ) {
        return `${leadLabel}—leading low trump (${formatCardShort(recCard)}) on Trick 1 forces defenders to spend big trumps and invites your secret partner to step up instead of opening with ${formatCardShort(playedCard)}.`;
      }
      if (recCard.trumpOrder > playedCard.trumpOrder) {
        const higherOut = getHigherAccountedCardsInSuit(recCard, knowledge.knownOutIds, hand);
        const bossNote =
          isBossTrump(recCard, knowledge.knownOutIds, hand) && higherOut.length > 0
            ? ` (with ${higherOut.map(formatCardShort).join(', ')} already out, it is the highest trump left)`
            : '';
        return `${leadLabel}—leading stronger trump (${formatCardShort(recCard)})${bossNote} pulls out high enemy trumps immediately instead of letting ${formatCardShort(playedCard)} be overtaken cheaply.`;
      }
      return `${leadLabel}—leading lower trump (${formatCardShort(recCard)}) saves your higher ${formatCardShort(playedCard)} to capture points or regain the lead later.`;
    }

    if (!recCard.isTrump && isBossFailCard(recCard, knowledge.knownOutIds, hand)) {
      const higherOut = getHigherAccountedCardsInSuit(recCard, knowledge.knownOutIds, hand);
      const suitLabel = getSuitLabel(recCard.effectiveSuit as FailSuit);
      const bossPhrase =
        recCard.rank === 'A'
          ? 'fail Ace'
          : higherOut.length > 0
            ? `boss ${formatCardShort(recCard)} (with ${higherOut.map(formatCardShort).join(', ')} already out)`
            : `boss ${formatCardShort(recCard)}`;
      if (knowledge.enemyTrumpsRemaining === 0) {
        return `${leadLabel}—with all opposing trumps already out, ${bestActionLabel} (+${recCard.points} pts) cashes ${bossPhrase} as a guaranteed winner instead of leading ${formatCardShort(playedCard)}.`;
      }
      if (playedCard.isTrump) {
        return `${leadLabel}—${bestActionLabel} (+${recCard.points} pts) cashes ${bossPhrase} before opponents become void and trump it, rather than spending ${formatCardShort(playedCard)} first.`;
      }
      if (playedCard.effectiveSuit === recCard.effectiveSuit && playedCard.points >= 4) {
        return `${leadLabel}—leading ${formatCardShort(playedCard)} risks losing ${playedCard.points} pts to ${formatCardShort(recCard)} or an opponent's trump, whereas ${bestActionLabel} leads the boss card of ${suitLabel}.`;
      }
      return `${leadLabel}—${bestActionLabel} (+${recCard.points} pts) cashes ${bossPhrase} while opponents still have to follow suit, instead of leading ${formatCardShort(playedCard)}.`;
    }

    if (recCard.isTrump && !playedCard.isTrump) {
      if (knowledge.enemyTrumpsRemaining === 0) {
        return `${leadLabel}—all opposing trumps are already out, so ${bestActionLabel} wins the trick directly without risking ${formatCardShort(playedCard)} (${playedCard.points} pts).`;
      }
      if (playedCard.points >= 4) {
        let voidRiskNote = '';
        const suit = playedCard.effectiveSuit as FailSuit;
        const suitSym = playedCard.suit === 'clubs' ? '♣' : playedCard.suit === 'spades' ? '♠' : '♥';
        const unseenCount = countUnseenFailCards(suit, knowledge.knownOutIds, hand);
        const otherPlayers = stateBefore.rules.playerCount - 1;
        const voidSeats = getKnownVoidThreatSeats(stateBefore, seat, suit, knowledge, false);
        const higherUnseen = getHigherUnseenCardsInSuit(playedCard, knowledge.knownOutIds, hand);
        if (unseenCount === 0) {
          voidRiskNote = ` (all other ${getSuitLabel(suit)} are out, so every opponent can trump it)`;
        } else if (voidSeats.length > 0) {
          const voidNames = voidSeats
            .map((s) => subjectName(stateBefore.players[s]?.name, `Seat ${s + 1}`))
            .join(' & ');
          voidRiskNote = ` (${voidNames} already showed void in ${getSuitLabel(suit)})`;
        } else if (playedCard.rank === 'A' && unseenCount < otherPlayers) {
          voidRiskNote = ` (only ${pluralize(unseenCount, `${suitSym} card`)} left among ${otherPlayers} other players, so at least one opponent is void)`;
        } else if (higherUnseen.length > 0) {
          voidRiskNote = ` (${higherUnseen.map(formatCardShort).join('/')} still unplayed)`;
        }
        return `${leadLabel}—leading ${formatCardShort(playedCard)} (${playedCard.points} pts) risks getting trumped${voidRiskNote}, whereas ${formatCardShort(recCard)} bleeds opponents' trumps${isPickerSide ? ' to build control for your side' : ''}.`;
      }
      return `${leadLabel}—${formatCardShort(recCard)} bleeds opponents' trumps${isPickerSide ? ' to protect your side’s fail winners' : ''}, whereas ${formatCardShort(playedCard)} lets them keep trump control.`;
    }

    if (
      stateBefore.calledCard &&
      !stateBefore.calledSuitLed &&
      recCard.effectiveSuit === stateBefore.calledCard.suit &&
      playedCard.effectiveSuit !== stateBefore.calledCard.suit
    ) {
      return `${leadLabel}—leading ${formatCardShort(recCard)} flushes out the called ${formatCardShort(stateBefore.calledCard.cardId)} to reveal the partner right away instead of probing with ${formatCardShort(playedCard)}.`;
    }

    if (!recCard.isTrump && !playedCard.isTrump && playedCard.points > recCard.points) {
      const suit = playedCard.effectiveSuit as FailSuit;
      const voidSeats =
        knowledge.enemyTrumpsRemaining > 0
          ? getKnownVoidThreatSeats(stateBefore, seat, suit, knowledge, false)
          : [];
      const higherUnseen = getHigherUnseenCardsInSuit(playedCard, knowledge.knownOutIds, hand);
      const extraNote =
        voidSeats.length > 0
          ? ` (${voidSeats.map((s) => subjectName(stateBefore.players[s]?.name, `Seat ${s + 1}`)).join(' & ')} already showed void in ${getSuitLabel(suit)})`
          : higherUnseen.length > 0
            ? ` (${higherUnseen.map(formatCardShort).join('/')} still out)`
            : '';
      return `${leadLabel}—leading ${formatCardShort(playedCard)} (${playedCard.points} pts) puts ${pluralize(playedCard.points - recCard.points, 'extra pt')} at risk${extraNote} compared to the safer low lead ${formatCardShort(recCard)} (${recCard.points} pts).`;
    }

    return adviceDetail ?? `${bestActionLabel} puts less at risk than leading ${formatCardShort(playedCard)}.`;
  }

  // Following to a trick
  const leadSuit = trick.leadEffectiveSuit!;
  const currentBest = getTrickWinningPlay(trick)!;
  const currentBestName = subjectName(
    stateBefore.players[currentBest.seat]?.name,
    `Seat ${currentBest.seat + 1}`,
  );
  const knowledge = getPlayedCardKnowledge(stateBefore, seat, 'hard');
  const playedBeats = comparePlayAgainstBest(playedCard, currentBest, leadSuit) > 0;
  const recBeats = comparePlayAgainstBest(recCard, currentBest, leadSuit) > 0;
  const isPickerSide =
    seat === stateBefore.pickerSeat ||
    (!stateBefore.goingAlone && seat === stateBefore.partnerSeat);
  const bestIsPickerSide =
    !currentBest.isCardUnder &&
    (currentBest.seat === stateBefore.pickerSeat ||
      (!stateBefore.goingAlone &&
        stateBefore.partnerRevealed &&
        currentBest.seat === stateBefore.partnerSeat));
  const seatSeesGoingAlone = canSeatSeeGoingAlone(stateBefore, seat);
  const suspicionBefore =
    !stateBefore.isLeaster &&
    !seatSeesGoingAlone &&
    stateBefore.rules.playerCount === 5 &&
    !stateBefore.partnerRevealed
      ? getSuspicionBeforePlay(stateBefore, seat)
      : null;
  const isAmbiguousDefender =
    !isPickerSide &&
    !seatSeesGoingAlone &&
    stateBefore.rules.playerCount === 5 &&
    !stateBefore.partnerRevealed &&
    currentBest.seat !== stateBefore.pickerSeat &&
    currentBest.seat !== stateBefore.crackedBySeat &&
    !suspicionBefore?.[currentBest.seat]?.isCleared;
  const friendlyWinning =
    !currentBest.isCardUnder &&
    !isAmbiguousDefender &&
    ((isPickerSide && bestIsPickerSide) || (!isPickerSide && !bestIsPickerSide));

  // Both cards win the trick
  if (playedBeats && recBeats) {
    if (playedCard.isTrump && recCard.isTrump) {
      const guaranteedWin =
        knowledge.isLastToAct ||
        knowledge.threatsBehind.length === 0 ||
        knowledge.noThreatBehindHasTrump;
      if (recCard.trumpOrder < playedCard.trumpOrder) {
        const higherOut = getHigherAccountedCardsInSuit(recCard, knowledge.knownOutIds, hand);
        const unbeatableClause = knowledge.isLastToAct
          ? 'as last to act'
          : knowledge.threatsBehind.length === 0
            ? 'with only your side left behind'
            : knowledge.noThreatBehindHasTrump
              ? 'with no opposing trumps left behind'
              : isBossTrump(recCard, knowledge.knownOutIds, hand) && higherOut.length > 0
                ? `with ${higherOut.map(formatCardShort).join(', ')} already out`
                : '';
        return unbeatableClause
          ? `${leadLabel}—${bestActionLabel} also wins ${currentBestName}'s ${formatCardShort(currentBest.card)} (${unbeatableClause}), while saving your stronger ${formatCardShort(playedCard)} for a tougher trick.`
          : `${leadLabel}—${bestActionLabel} also wins ${currentBestName}'s ${formatCardShort(currentBest.card)}, while saving your stronger ${formatCardShort(playedCard)} for a tougher trick.`;
      }
      if (guaranteedWin) {
        const reasonClause = knowledge.isLastToAct
          ? 'as last to act'
          : knowledge.threatsBehind.length === 0
            ? 'with only your side left behind'
            : 'with no opposing trumps left behind';
        if (recCard.suit === 'diamonds' && recCard.points > playedCard.points) {
          return `${leadLabel}—${formatCardShort(playedCard)} also wins, but ${bestActionLabel} (+${recCard.points} pts) safely banks your vulnerable diamond ${reasonClause}.`;
        }
        return `${leadLabel}—both cards guarantee the trick ${reasonClause}; ${bestActionLabel} protects ${formatCardShort(playedCard)} for a later trick.`;
      }
      const higherOut = getHigherAccountedCardsInSuit(recCard, knowledge.knownOutIds, hand);
      const bossNote =
        isBossTrump(recCard, knowledge.knownOutIds, hand) && higherOut.length > 0
          ? `With ${higherOut.map(formatCardShort).join(', ')} already out, ${bestActionLabel} is the highest trump left and locks down`
          : `${bestActionLabel} locks down`;
      return `${leadLabel}—with ${pluralize(trick.points, 'pt')} already on the table, ${bossNote} the trick more safely against higher trumps behind you than ${formatCardShort(playedCard)}.`;
    }
    if (playedCard.isTrump && !recCard.isTrump) {
      return `${leadLabel}—${bestActionLabel} wins without burning trump (${formatCardShort(playedCard)}).`;
    }
    if (!playedCard.isTrump && !recCard.isTrump) {
      return `${leadLabel}—both cards win here, and ${bestActionLabel} saves ${formatCardShort(playedCard)} (${playedCard.points} pts) for better value.`;
    }
  }

  // Player overtakes / wins, Coach prefers ducking
  if (playedBeats && !recBeats) {
    const threatsBehind = !knowledge.isLastToAct && knowledge.threatsBehind.length > 0;
    if (friendlyWinning) {
      if (playedCard.points >= 10 && threatsBehind) {
        return `${leadLabel}—your side (${currentBestName}) already holds the trick with ${formatCardShort(currentBest.card)}, so playing ${formatCardShort(playedCard)} risks ${pluralize(playedCard.points, 'pt')} with opponents still behind you instead of conserving with ${bestActionLabel}.`;
      }
      return `${leadLabel}—your side (${currentBestName}) already holds the trick with ${formatCardShort(currentBest.card)}, so spending ${formatCardShort(playedCard)} over-commits instead of conserving with ${bestActionLabel}.`;
    }
    if (isAmbiguousDefender) {
      if (playedCard.points >= 10) {
        return `${leadLabel}—the partner is unrevealed and ${currentBestName} holds ${formatCardShort(currentBest.card)}; ${bestActionLabel} avoids risking ${pluralize(playedCard.points, 'pt')} with ${formatCardShort(playedCard)} before you know who is winning.`;
      }
      return `${leadLabel}—the partner is unrevealed and ${currentBestName} holds ${formatCardShort(currentBest.card)}; ${bestActionLabel} avoids spending ${formatCardShort(playedCard)} before you know who is winning.`;
    }
    const tableVerb = verbForCount(trick.points, 'is', 'are');
    if (playedCard.points >= 10) {
      return threatsBehind
        ? `${leadLabel}—only ${pluralize(trick.points, 'pt')} ${tableVerb} on the table, and ${formatCardShort(playedCard)} risks ${pluralize(playedCard.points, 'pt')} of your own with opponents still behind you; ${bestActionLabel} protects ${formatCardShort(playedCard)} for a trick you control.`
        : `${leadLabel}—only ${pluralize(trick.points, 'pt')} ${tableVerb} on the table, so ${bestActionLabel} protects ${formatCardShort(playedCard)} (${pluralize(playedCard.points, 'pt')}) for a safer, higher-value trick.`;
    }
    if (playedCard.points > 0) {
      return threatsBehind
        ? `${leadLabel}—only ${pluralize(trick.points, 'pt')} ${tableVerb} on the table, and ${formatCardShort(playedCard)} exposes ${pluralize(playedCard.points, 'pt')} with opponents still behind you; ${bestActionLabel} conserves ${formatCardShort(playedCard)} for a bigger trick.`
        : `${leadLabel}—only ${pluralize(trick.points, 'pt')} ${tableVerb} on the table, so ${bestActionLabel} saves ${formatCardShort(playedCard)} (${pluralize(playedCard.points, 'pt')}) for a bigger trick instead of winning a small one.`;
    }
    return `${leadLabel}—only ${pluralize(trick.points, 'pt')} ${tableVerb} on the table, so ${bestActionLabel} saves ${formatCardShort(playedCard)} for a bigger trick instead of winning a small one.`;
  }

  // Player ducks / loses, Coach prefers winning
  if (!playedBeats && recBeats) {
    const capturePts = trick.points + recCard.points;
    if (friendlyWinning) {
      return `${leadLabel}—${bestActionLabel} secures the trick over ${currentBestName}'s vulnerable ${formatCardShort(currentBest.card)} so opponents behind you can't steal it.`;
    }
    return capturePts > 0
      ? `${leadLabel}—${bestActionLabel} beats ${currentBestName}'s ${formatCardShort(currentBest.card)} to capture ${pluralize(capturePts, 'pt')}, while ${formatCardShort(playedCard)} hands the trick away.`
      : `${leadLabel}—${bestActionLabel} beats ${currentBestName}'s ${formatCardShort(currentBest.card)} to take the lead, while ${formatCardShort(playedCard)} gives it up.`;
  }

  // Both cards lose the trick
  if (!playedBeats && !recBeats) {
    if (friendlyWinning && recCard.points > playedCard.points) {
      return `${leadLabel}—since ${currentBestName} holds the trick with ${formatCardShort(currentBest.card)}, ${bestActionLabel} (+${recCard.points} pts) feeds ${pluralize(recCard.points - playedCard.points, 'more pt')} safely to your side than ${formatCardShort(playedCard)}.`;
    }
    if (playedCard.points > recCard.points) {
      const targetDesc = friendlyWinning
        ? `risking extra points on ${currentBestName}'s ${formatCardShort(currentBest.card)}`
        : `giving up ${pluralize(playedCard.points - recCard.points, 'extra pt')} to ${currentBestName}'s ${formatCardShort(currentBest.card)}`;
      return `${leadLabel}—${formatCardShort(playedCard)} (${playedCard.points} pts) loses while ${targetDesc}; ${bestActionLabel} (${recCard.points} pts) keeps those points safe.`;
    }
    if (playedCard.isTrump && !recCard.isTrump) {
      return `${leadLabel}—${bestActionLabel} keeps your trump (${formatCardShort(playedCard)}) for later instead of wasting it on a losing trick.`;
    }
    if (!playedCard.isTrump && !recCard.isTrump && playedCard.effectiveSuit !== recCard.effectiveSuit) {
      const pLen = hand.filter((h) => h.effectiveSuit === playedCard.effectiveSuit).length;
      const rLen = hand.filter((h) => h.effectiveSuit === recCard.effectiveSuit).length;
      if (rLen > pLen) {
        return `${leadLabel}—both cards shed 0-to-low fail points, and ${bestActionLabel} sheds from your longer ${getSuitLabel(recCard.effectiveSuit as FailSuit)} suit (${rLen} vs. ${pLen}) to preserve your shorter holding.`;
      }
      if (rLen === 1 && pLen > 1) {
        return `${leadLabel}—shedding singleton ${bestActionLabel} creates a void in ${getSuitLabel(recCard.effectiveSuit as FailSuit)} so you can trump in later.`;
      }
    }
  }

  return adviceDetail ?? `${bestActionLabel} improves your position over ${formatCardShort(playedCard)}.`;
}

function isEquivalentZeroPointFailBury(
  stateBefore: GameState,
  seat: number,
  playedIds: [CardId, CardId],
  recIds: [CardId, CardId],
): boolean {
  const pCards = playedIds.map(getCard);
  const rCards = recIds.map(getCard);
  if (pCards.some((c) => c.isTrump) || rCards.some((c) => c.isTrump)) {
    return false;
  }
  const pPts = pCards[0].points + pCards[1].points;
  const rPts = rCards[0].points + rCards[1].points;
  if (pPts !== rPts) {
    return false;
  }

  // Non-shared cards between the two pairs must all be 0-point fail cards in the same fail suit
  const pSet = new Set<CardId>(playedIds);
  const rSet = new Set<CardId>(recIds);
  const pDiff = pCards.filter((c) => !rSet.has(c.id));
  const rDiff = rCards.filter((c) => !pSet.has(c.id));
  if (pDiff.length === 0 || pDiff.length !== rDiff.length) {
    return false;
  }
  if (pDiff.some((c) => c.points !== 0) || rDiff.some((c) => c.points !== 0)) {
    return false;
  }
  const pSuitCounts: Record<FailSuit, number> = { clubs: 0, spades: 0, hearts: 0 };
  const rSuitCounts: Record<FailSuit, number> = { clubs: 0, spades: 0, hearts: 0 };
  for (const c of pDiff) pSuitCounts[c.effectiveSuit as FailSuit]++;
  for (const c of rDiff) rSuitCounts[c.effectiveSuit as FailSuit]++;
  if (
    pSuitCounts.clubs !== rSuitCounts.clubs ||
    pSuitCounts.spades !== rSuitCounts.spades ||
    pSuitCounts.hearts !== rSuitCounts.hearts
  ) {
    return false;
  }

  const hand = stateBefore.hands[seat] ?? [];
  const remainingPlayed = hand.filter((c) => !pSet.has(c.id));
  const remainingRec = hand.filter((c) => !rSet.has(c.id));

  for (const suit of ['clubs', 'spades', 'hearts'] as const) {
    const voidP = !remainingPlayed.some((c) => c.effectiveSuit === suit);
    const voidR = !remainingRec.some((c) => c.effectiveSuit === suit);
    if (voidP !== voidR) return false;
  }

  const optsP = getCallableOptions(remainingPlayed, stateBefore.rules, pCards);
  const optsR = getCallableOptions(remainingRec, stateBefore.rules, rCards);
  if (optsP.length !== optsR.length) return false;
  const keyP = optsP.map((o) => `${o.type}:${'cardId' in o ? o.cardId : ''}`).sort().join('|');
  const keyR = optsR.map((o) => `${o.type}:${'cardId' in o ? o.cardId : ''}`).sort().join('|');
  return keyP === keyR;
}

function buildPlayContext(
  stateBefore: GameState,
  seat: number,
  playedCardId: CardId,
  recCard: Card | null,
  equivalentCards: readonly Card[],
  legal: readonly Card[],
  tacticTag?: string,
): MoveReviewPlayContext {
  const trick = stateBefore.currentTrick;
  const playsBefore: MoveReviewPriorPlay[] = trick.plays.map((p) => ({
    seat: p.seat,
    cardId: p.card.id,
  }));
  const winningPlay = getTrickWinningPlay(trick);
  return {
    playedCardId,
    bestCardId: recCard ? recCard.id : null,
    equivalentBestCardIds:
      equivalentCards.length > 0 ? equivalentCards.map((c) => c.id) : undefined,
    leadSeat: trick.leadSeat,
    leadEffectiveSuit: trick.leadEffectiveSuit,
    playsBefore,
    winningPlayBefore:
      winningPlay && !winningPlay.isCardUnder
        ? { seat: winningPlay.seat, cardId: winningPlay.card.id }
        : null,
    trickPointsBefore: trick.points,
    handBeforeIds: (stateBefore.hands[seat] ?? []).map((c) => c.id),
    legalPlayIds: legal.map((c) => c.id),
    partnerRevealedBefore: stateBefore.partnerRevealed,
    pickerSeat: stateBefore.pickerSeat,
    partnerSeat:
      stateBefore.partnerRevealed || stateBefore.goingAlone || seat === stateBefore.partnerSeat
        ? stateBefore.partnerSeat
        : null,
    goingAlone: canSeatSeeGoingAlone(stateBefore, seat),
    isLeaster: stateBefore.isLeaster,
    tacticTag,
  };
}

/**
 * Evaluates a human player's decision immediately before it is applied to GameState,
 * producing a Chess.com-style move classification and Coach explanation.
 */
export function evaluateHumanDecision(
  stateBefore: GameState,
  action: GameAction,
): MoveReviewEntry | null {
  if (action.type === 'advance-trick' || action.type === 'start-next-hand') {
    return null;
  }

  const seat = action.seat;
  const advice = getStrategicAdvice(stateBefore, seat);
  const playerActionLabel = formatActionLabel(action);
  const bestActionLabel = advice?.recommendedAction
    ? formatBestLabel(advice.recommendedAction)
    : playerActionLabel;
  const trickNumber = stateBefore.currentTrick.number;
  const id = `rev-${stateBefore.handNumber}-${stateBefore.phase}-${trickNumber}-${seat}-${stateBefore.currentTrick.plays.length}`;

  if (action.type === 'pick') {
    const evalRes = evaluateHandStrength(stateBefore.hands[seat], stateBefore.rules.playerCount);
    const recPick = advice?.recommendedAction?.type === 'pick';
    const recBlitz =
      advice?.recommendedAction?.type === 'pick' ? advice.recommendedAction.blitz : undefined;
    if (action.pick === recPick && action.blitz === recBlitz) {
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'best',
        accuracyScore: 100,
        coachComment: action.blitz
          ? `Strong Blitz with ${formatBlitzPairLabel(action.blitz)} — doubling to 2x stakes makes the most of your Queen pair.`
          : buildPickComparisonComment(stateBefore, action.pick, evalRes, 'best'),
      };
    }
    if (action.pick === recPick && action.blitz !== recBlitz) {
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'good',
        accuracyScore: 85,
        coachComment: action.blitz
          ? `Reasonable pick, though Blitzing ${formatBlitzPairLabel(action.blitz)} doubles stakes (2x) with somewhat thin support.`
          : `Solid pick — you also had the option to Blitz ${formatBlitzPairLabel(recBlitz!)} for 2x stakes with strong support.`,
      };
    }
    const threshold = getPickThreshold(stateBefore, {
      difficulty: 'hard',
      preset: 'balanced',
      riskAppetite: 50,
      goAloneTendency: 45,
      schmearAggression: 65,
      trumpAggression: 60,
    });
    const effectiveScore = evalRes.score + stateBefore.passedSeats.length * 2.2;
    const diff = Math.abs(effectiveScore - threshold);
    const classification: MoveClassification =
      diff <= 7 ? 'good' : diff <= 15 ? 'mistake' : 'blunder';
    return {
      id,
      seat,
      phase: stateBefore.phase,
      trickNumber,
      playerActionLabel,
      bestActionLabel,
      classification,
      accuracyScore: classification === 'good' ? 84 : classification === 'mistake' ? 45 : 15,
      coachComment: buildPickComparisonComment(
        stateBefore,
        action.pick,
        evalRes,
        classification,
      ),
    };
  }

  if (action.type === 'bury') {
    const rec = advice?.recommendedAction;
    const c1 = getCard(action.cardIds[0]);
    const c2 = getCard(action.cardIds[1]);
    const buriedPts = c1.points + c2.points;

    if (
      rec?.type === 'bury' &&
      (isSameBury(action.cardIds, rec.cardIds) ||
        isEquivalentZeroPointFailBury(stateBefore, seat, action.cardIds, rec.cardIds))
    ) {
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel: playerActionLabel,
        classification: 'best',
        accuracyScore: 100,
        coachComment: buildBestBuryComment(stateBefore, seat, action.cardIds),
      };
    }

    const hand = stateBefore.hands[seat];
    const failCount = hand.filter((c) => !c.isTrump).length;
    const buriedHighQueen =
      (c1.trumpOrder >= 11 || c2.trumpOrder >= 11) && failCount >= 2;
    const recIds: [CardId, CardId] | null = rec?.type === 'bury' ? rec.cardIds : null;

    if (buriedHighQueen) {
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'blunder',
        accuracyScore: 15,
        coachComment: recIds
          ? buildBuryComparisonComment(
              stateBefore,
              seat,
              action.cardIds,
              recIds,
              bestActionLabel,
              true,
            )
          : `Blunder! Burying a Queen gives up massive trick control. ${bestActionLabel} was much stronger.`,
      };
    }

    const recPts = recIds
      ? getCard(recIds[0]).points + getCard(recIds[1]).points
      : buriedPts;
    const ptsLoss = recPts - buriedPts;
    const classification: MoveClassification =
      ptsLoss <= 5 && !c1.isTrump && !c2.isTrump ? 'good' : 'mistake';
    const accuracyScore = classification === 'good' ? 85 : 48;

    return {
      id,
      seat,
      phase: stateBefore.phase,
      trickNumber,
      playerActionLabel,
      bestActionLabel,
      classification,
      accuracyScore,
      coachComment: recIds
        ? buildBuryComparisonComment(
            stateBefore,
            seat,
            action.cardIds,
            recIds,
            bestActionLabel,
            false,
          )
        : `Your bury banks ${pluralize(buriedPts, 'pt')}, though ${bestActionLabel} protects your hand better.`,
    };
  }

  if (action.type === 'call') {
    const rec = advice?.recommendedAction;
    if (rec?.type === 'call' && rec.option.label === action.option.label) {
      const hand = stateBefore.hands[seat] ?? [];
      const evalRes = evaluateHandStrength(hand, stateBefore.rules.playerCount);
      if (action.option.type === 'call' && action.option.isUnknown && action.option.underCardId) {
        const chosenUnder = getCard(action.option.underCardId);
        const recUnderId = rec.option.type === 'call' ? rec.option.underCardId : undefined;
        const recUnder = recUnderId ? getCard(recUnderId) : null;
        if (chosenUnder.isTrump && chosenUnder.trumpOrder >= 7) {
          const isQueen = chosenUnder.trumpOrder >= 11;
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: isQueen ? 'blunder' : 'mistake',
            accuracyScore: isQueen ? 18 : 48,
            coachComment: `Right suit (${action.option.label}), but putting ${formatCardShort(chosenUnder)} face-down as Card Under wastes a high trump that can never win that trick.${recUnder ? ` Tucking ${formatCardShort(recUnder)} preserves your trump control.` : ''}`,
          };
        }
        if (!chosenUnder.isTrump && chosenUnder.rank === 'A' && recUnder && recUnder.points < 10) {
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'mistake',
            accuracyScore: 52,
            coachComment: `Right suit (${action.option.label}), but placing fail Ace ${formatCardShort(chosenUnder)} face-down as Card Under risks giving up an 11-pt winner. ${formatCardShort(recUnder)} was a safer Card Under.`,
          };
        }
        return {
          id,
          seat,
          phase: stateBefore.phase,
          trickNumber,
          playerActionLabel,
          bestActionLabel,
          classification: 'best',
          accuracyScore: 100,
          coachComment: `Smart Unknown call—${action.option.label} with ${formatCardShort(chosenUnder)} face-down as your Card Under gets you a partner cleanly while protecting your trumps.`,
        };
      }
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'best',
        accuracyScore: 100,
        coachComment:
          action.option.type === 'alone'
            ? `Bold solo call—${pluralize(evalRes.queenCount, 'Queen')} and ${pluralize(evalRes.trumpCount, 'trump')} justify playing 1 vs. 4 for the full payout!`
            : `Great call—${action.option.label} pairs cleanly with your ${getSuitLabel(action.option.suit)} hold card.`,
      };
    }
    const isAloneMismatch =
      action.option.type === 'alone' || (rec?.type === 'call' && rec.option.type === 'alone');
    return {
      id,
      seat,
      phase: stateBefore.phase,
      trickNumber,
      playerActionLabel,
      bestActionLabel,
      classification: isAloneMismatch ? 'mistake' : 'good',
      accuracyScore: isAloneMismatch ? 55 : 88,
      coachComment: buildCallComparisonComment(
        stateBefore,
        seat,
        action.option,
        rec?.type === 'call' ? rec.option : null,
      ),
    };
  }

  if (action.type === 'crack') {
    const recCrack = advice?.recommendedAction?.type === 'crack';
    if (action.crack === recCrack) {
      const hand = stateBefore.hands[seat] ?? [];
      const evalRes = evaluateHandStrength(hand, stateBefore.rules.playerCount);
      const isRecrack = seat === stateBefore.pickerSeat;
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'best',
        accuracyScore: 100,
        coachComment: action.crack
          ? isRecrack
            ? `Sharp recrack to 4x—${pluralize(evalRes.queenCount, 'Queen')} and ${pluralize(evalRes.trumpCount, 'trump')} dominate!`
            : `Sharp crack—${pluralize(evalRes.queenCount, 'Queen')} and ${pluralize(evalRes.trumpCount, 'trump')} make doubling to 2x well worth it!`
          : `Sound restraint—with ${pluralize(evalRes.queenCount, 'Queen')} and ${pluralize(evalRes.trumpCount, 'trump')}, keeping stakes standard avoids unnecessary risk.`,
      };
    }
    const classification: MoveClassification = action.crack ? 'mistake' : 'good';
    return {
      id,
      seat,
      phase: stateBefore.phase,
      trickNumber,
      playerActionLabel,
      bestActionLabel,
      classification,
      accuracyScore: classification === 'good' ? 80 : 55,
      coachComment: buildCrackComparisonComment(
        stateBefore,
        seat,
        action.crack,
        bestActionLabel,
      ),
    };
  }

  // action.type === 'play-card'
  const legal = getLegalPlays(stateBefore, seat);
  const playedCard = getCard(action.cardId);
  const rec = advice?.recommendedAction;
  const recCard: Card | null = rec?.type === 'play' ? getCard(rec.cardId) : null;
  const equivalentCards = recCard
    ? getEquivalentLegalPlays(stateBefore, seat, recCard, legal)
    : [];
  const playContext = buildPlayContext(
    stateBefore,
    seat,
    playedCard.id,
    recCard,
    equivalentCards,
    legal,
    advice?.tacticTag,
  );

  if (legal.length <= 1) {
    return {
      id,
      seat,
      phase: stateBefore.phase,
      trickNumber,
      playerActionLabel,
      bestActionLabel,
      classification: 'best',
      accuracyScore: 100,
      coachComment: 'Only legal play—forced by follow-suit rules.',
      playContext,
    };
  }

  const trick = stateBefore.currentTrick;

  if (recCard && playedCard.id === recCard.id) {
    return {
      id,
      seat,
      phase: stateBefore.phase,
      trickNumber,
      playerActionLabel,
      bestActionLabel,
      classification: 'best',
      accuracyScore: 100,
      coachComment: advice?.detail ?? `Best move: ${formatCardShort(playedCard)}.`,
      playContext,
    };
  }

  if (recCard && equivalentCards.some((c) => c.id === playedCard.id)) {
    let equivComment: string;
    if (playedCard.effectiveSuit === recCard.effectiveSuit) {
      const playedLower = playedCard.isTrump
        ? playedCard.trumpOrder < recCard.trumpOrder
        : playedCard.failOrder < recCard.failOrder;
      const intervening = getInterveningAccountedCards(stateBefore, seat, playedCard, recCard);
      if (intervening.length > 0) {
        const interveningLabel = intervening.map(formatCardShort).join(', ');
        equivComment = playedLower
          ? `Best move! With ${interveningLabel} already out, ${formatCardShort(playedCard)} and ${formatCardShort(recCard)} are equivalent—playing the lower ${formatCardShort(playedCard)} can even disguise your hand.`
          : `Best move! With ${interveningLabel} already out, ${formatCardShort(playedCard)} and ${formatCardShort(recCard)} are equivalent in strength here.`;
      } else {
        equivComment = playedLower
          ? `Best move! Holding both ${formatCardShort(recCard)} and ${formatCardShort(playedCard)} makes them equivalent—playing the lower ${formatCardShort(playedCard)} can even disguise your hand.`
          : `Best move! Holding both ${formatCardShort(recCard)} and ${formatCardShort(playedCard)} makes them equivalent in strength here.`;
      }
    } else {
      equivComment = `Best move! ${formatCardShort(playedCard)} and ${formatCardShort(recCard)} are equivalent forced sheds here.`;
    }

    return {
      id,
      seat,
      phase: stateBefore.phase,
      trickNumber,
      playerActionLabel,
      bestActionLabel: playerActionLabel,
      classification: 'best',
      accuracyScore: 100,
      coachComment: equivComment,
      playContext,
    };
  }

  // Compare playedCard against Coach's choice
  const seatSeesGoingAlone = canSeatSeeGoingAlone(stateBefore, seat);
  const suspicionBefore =
    !stateBefore.isLeaster &&
    !seatSeesGoingAlone &&
    stateBefore.rules.playerCount === 5 &&
    !stateBefore.partnerRevealed &&
    trick.plays.length > 0
      ? getSuspicionBeforePlay(stateBefore, seat)
      : null;

  if (!stateBefore.isLeaster && trick.plays.length > 0 && recCard) {
    const leadSuit = trick.leadEffectiveSuit!;
    const currentBest = getTrickWinningPlay(trick)!;
    const knowledge = getPlayedCardKnowledge(stateBefore, seat, 'hard');
    const hand = stateBefore.hands[seat] ?? [];
    const playedBeats = comparePlayAgainstBest(playedCard, currentBest, leadSuit) > 0;
    const recBeats = comparePlayAgainstBest(recCard, currentBest, leadSuit) > 0;

    const isPickerSide =
      seat === stateBefore.pickerSeat ||
      (!stateBefore.goingAlone && seat === stateBefore.partnerSeat);
    const winnerSuspicion = suspicionBefore?.[currentBest.seat] ?? null;
    const isAmbiguousDefender =
      !isPickerSide &&
      !seatSeesGoingAlone &&
      stateBefore.rules.playerCount === 5 &&
      !stateBefore.partnerRevealed &&
      currentBest.seat !== stateBefore.pickerSeat &&
      currentBest.seat !== stateBefore.crackedBySeat &&
      !winnerSuspicion?.isCleared;
    const bestIsKnownPickerSide =
      !currentBest.isCardUnder &&
      (currentBest.seat === stateBefore.pickerSeat ||
        (!stateBefore.goingAlone &&
          (stateBefore.partnerRevealed || seat === stateBefore.partnerSeat) &&
          currentBest.seat === stateBefore.partnerSeat));
    const bestIsKnownDefender =
      !currentBest.isCardUnder &&
      currentBest.seat !== stateBefore.pickerSeat &&
      (seatSeesGoingAlone ||
        stateBefore.partnerRevealed ||
        currentBest.seat === stateBefore.crackedBySeat ||
        winnerSuspicion?.isCleared === true ||
        (!stateBefore.goingAlone && seat === stateBefore.partnerSeat && currentBest.seat !== stateBefore.partnerSeat));
    const confirmedEnemyWinning = isPickerSide ? bestIsKnownDefender : bestIsKnownPickerSide;
    const confirmedAllyWinning = isPickerSide ? bestIsKnownPickerSide : bestIsKnownDefender;
    const enemyWinning = confirmedEnemyWinning;

    // First lead of called suit: forced called-card certainty review rules
    const calledInfo = analyzeFirstCalledSuitTrick(stateBefore, seat);
    if (calledInfo) {
      const calledShort = formatCardShort(calledInfo.calledCardId);
      const calledSuitLabel = formatSuitWithSymbol(calledInfo.calledSuit);
      const playedShort = formatCardShort(playedCard);
      const currentBestName = subjectName(
        stateBefore.players[currentBest.seat]?.name,
        `Seat ${currentBest.seat + 1}`,
      );

      if (calledInfo.pickerSideCannotTrumpBehind && !calledInfo.trumpAlreadyPlayed) {
        if (recCard.isTrump && !playedCard.isTrump) {
          const calledClause = calledInfo.calledCardPendingBehind
            ? `${calledShort} still had to be played on this trick`
            : `${calledShort} was already on the table`;
          const totalGuar = calledInfo.guaranteedTrickPoints + recCard.points;
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'mistake',
            accuracyScore: 42,
            coachComment: `Missed guaranteed trump! ${calledClause} and neither the Picker nor Partner could trump ${calledSuitLabel}—${bestActionLabel} guaranteed the trick for Defenders (${pluralize(totalGuar, 'pt')}+), while ${playedShort} hands it to the Picker side.`,
            playContext,
          };
        }
        if (recCard.isTrump && playedCard.isTrump) {
          if (
            recCard.suit === 'diamonds' &&
            recCard.points >= 4 &&
            playedCard.suit === 'diamonds' &&
            playedCard.points < recCard.points
          ) {
            return {
              id,
              seat,
              phase: stateBefore.phase,
              trickNumber,
              playerActionLabel,
              bestActionLabel,
              classification: 'good',
              accuracyScore: 88,
              coachComment: `Solid trump! ${playedShort} still guarantees the trick and captures ${calledShort}, while ${bestActionLabel} (+${recCard.points} pts) also safely banks your vulnerable diamond pointer since neither the Picker nor Partner could overtrump.`,
              playContext,
            };
          }
          if (playedCard.trumpOrder >= 7 && recCard.trumpOrder < playedCard.trumpOrder) {
            const classification: MoveClassification =
              playedCard.trumpOrder >= 11 || recCard.trumpOrder <= 6 ? 'mistake' : 'good';
            const accuracyScore =
              playedCard.trumpOrder >= 11 ? 45 : recCard.trumpOrder <= 6 ? 55 : 84;
            return {
              id,
              seat,
              phase: stateBefore.phase,
              trickNumber,
              playerActionLabel,
              bestActionLabel,
              classification,
              accuracyScore,
              coachComment: `Overkill! Neither the Picker nor Partner could trump ${calledSuitLabel}, so ${bestActionLabel} guaranteed the trick while saving ${playedShort} for a tougher spot.`,
              playContext,
            };
          }
        }
        if (
          !recCard.isTrump &&
          !playedCard.isTrump &&
          calledInfo.calledCardPendingBehind &&
          playedCard.points > recCard.points
        ) {
          if (playedCard.points >= 10 && recCard.points <= 4) {
            return {
              id,
              seat,
              phase: stateBefore.phase,
              trickNumber,
              playerActionLabel,
              bestActionLabel,
              classification: 'blunder',
              accuracyScore: 10,
              coachComment: `Blunder! Called ${calledShort} was still out and had to be played behind you, so ${playedShort} (+${playedCard.points} pts) feeds free points straight into ${calledShort}. ${bestActionLabel} ducked safely.`,
              playContext,
            };
          }
          if (playedCard.points >= 4 && recCard.points === 0) {
            return {
              id,
              seat,
              phase: stateBefore.phase,
              trickNumber,
              playerActionLabel,
              bestActionLabel,
              classification: 'mistake',
              accuracyScore: 50,
              coachComment: `Called ${calledShort} still had to be played behind you—${playedShort} (+${playedCard.points} pts) feeds extra points into it, while ${bestActionLabel} ducked safely.`,
              playContext,
            };
          }
        }
      } else if (calledInfo.pickerSideCannotTrumpBehind && calledInfo.trumpAlreadyPlayed) {
        if (!playedBeats && recCard.points > playedCard.points) {
          const gap = recCard.points - playedCard.points;
          const classification: MoveClassification = gap >= 6 ? 'mistake' : 'good';
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification,
            accuracyScore: gap >= 6 ? 52 : 84,
            coachComment: `${currentBestName} already trumped and neither the Picker nor Partner could overtrump ${calledSuitLabel}, so ${bestActionLabel} (+${recCard.points} pts) was a 100% safe schmear instead of ${playedShort}.`,
            playContext,
          };
        }
      } else if (
        seat === stateBefore.pickerSeat &&
        calledInfo.calledCardPendingBehind &&
        !calledInfo.trumpAlreadyPlayed
      ) {
        if (calledInfo.pickerPartnerGuaranteedBehind && recCard.points > playedCard.points) {
          const gap = recCard.points - playedCard.points;
          const classification: MoveClassification = gap >= 6 ? 'mistake' : 'good';
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification,
            accuracyScore: gap >= 6 ? 55 : 86,
            coachComment: `Missed safe schmear—your partner had to play ${calledShort} right behind you with no Defenders left, so ${bestActionLabel} (+${recCard.points} pts) banked more points than ${playedShort}.`,
            playContext,
          };
        }
        if (
          !calledInfo.pickerPartnerGuaranteedBehind &&
          playedCard.points >= 10 &&
          recCard.points <= 4
        ) {
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'mistake',
            accuracyScore: 50,
            coachComment: `Your partner's ${calledShort} already covers fail cards—throwing ${playedShort} (+${playedCard.points} pts) risks getting trumped by a void Defender behind. ${bestActionLabel} protected those points.`,
            playContext,
          };
        }
      }
    }

    // Check A0: Feeding a 10 or Ace onto a seat that is already highly/moderately suspicious
    // of being the secret partner (even before reveal)
    if (
      isAmbiguousDefender &&
      !playedBeats &&
      playedCard.points >= 10 &&
      recCard.points <= 4 &&
      winnerSuspicion &&
      (winnerSuspicion.level === 'high' || winnerSuspicion.level === 'moderate') &&
      winnerSuspicion.primaryTell
    ) {
      const primary = winnerSuspicion.primaryTell;
      const qualifier = winnerSuspicion.level === 'high' ? 'highly' : 'moderately';
      const trickRef = primary.trickNumber > 0 ? ` on Trick ${primary.trickNumber}` : '';
      const suspReason =
        primary.kind === 'eliminated-by-defenders'
          ? `a likely partner by elimination (${primary.shortLabel})`
          : `${qualifier} suspicious (${primary.shortLabel}${trickRef})`;
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: winnerSuspicion.level === 'high' ? 'blunder' : 'mistake',
        accuracyScore: winnerSuspicion.level === 'high' ? 18 : 44,
        coachComment: `Risky feed! Even though the partner wasn't revealed, ${winnerSuspicion.playerName} was already ${suspReason}. Dropping ${formatCardShort(playedCard)} (+${playedCard.points} pts) risks feeding the Picker side—${bestActionLabel} kept those points safe.`,
        playContext,
      };
    }

    // Guaranteed diamond banking (last to act / only allies behind / no opposing trumps left behind)
    if (
      playedBeats &&
      recBeats &&
      playedCard.isTrump &&
      recCard.isTrump &&
      !currentBest.card.isTrump &&
      recCard.suit === 'diamonds' &&
      recCard.points > playedCard.points &&
      (knowledge.isLastToAct ||
        knowledge.threatsBehind.length === 0 ||
        knowledge.noThreatBehindHasTrump)
    ) {
      const reasonClause = knowledge.isLastToAct
        ? 'you were last to act'
        : knowledge.threatsBehind.length === 0
          ? 'only your side remained behind'
          : 'no opposing trumps remained behind';
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'good',
        accuracyScore: 88,
        coachComment: `Solid win! ${formatCardShort(playedCard)} also wins, while ${bestActionLabel} (+${recCard.points} pts) safely banks your vulnerable diamond since ${reasonClause}.`,
        playContext,
      };
    }

    // Unsafe ally schmear: surface exact played-card blockReason from assessAllyTrickSafety
    if (
      !playedBeats &&
      !recBeats &&
      confirmedAllyWinning &&
      playedCard.points >= 4 &&
      recCard.points < playedCard.points
    ) {
      const allySafety = assessAllyTrickSafety(stateBefore, seat, REVIEW_COACH_PERSONALITY);
      if (allySafety && !allySafety.safeWin && !allySafety.canSchmearFail) {
        const suitLabel =
          leadSuit === 'trump' ? 'trump' : getSuitLabel(leadSuit as FailSuit);
        const winnerName = subjectName(
          stateBefore.players[currentBest.seat]?.name,
          `Seat ${currentBest.seat + 1}`,
        );
        let reasonClause = '';
        if (allySafety.blockReason === 'threat-void-in-suit') {
          const voidNames = getKnownVoidThreatSeats(
            stateBefore,
            seat,
            leadSuit,
            knowledge,
            true,
          )
            .map((s) => subjectName(stateBefore.players[s]?.name, `Seat ${s + 1}`))
            .join(' & ');
          reasonClause = `${voidNames || 'an opponent behind you'} already showed void in ${suitLabel} and can trump`;
        } else if (allySafety.blockReason === 'suit-exhausted') {
          reasonClause = `all other ${suitLabel} are already played, so opponents behind are void and can trump`;
        } else if (allySafety.blockReason === 'repeat-fail-lead') {
          reasonClause = `${suitLabel} was already played earlier, so an opponent behind is likely void to trump`;
        } else if (allySafety.blockReason === 'non-boss-fail') {
          const higherUnseen = getHigherUnseenCardsInSuit(
            currentBest.card,
            knowledge.knownOutIds,
            hand,
          );
          reasonClause =
            higherUnseen.length > 0
              ? `${higherUnseen.map(formatCardShort).join('/')} ${higherUnseen.length === 1 ? 'is' : 'are'} still unplayed in ${suitLabel}`
              : `a higher ${suitLabel} card is still out with opponents behind`;
        } else if (allySafety.blockReason === 'solo-picker-behind') {
          reasonClause = currentBest.card.isTrump
            ? `the solo Picker acts behind you and could hold a higher trump`
            : `the solo Picker acts behind you and is likely void in ${suitLabel} to trump`;
        } else if (allySafety.blockReason === 'picker-behind') {
          reasonClause = currentBest.card.isTrump
            ? `the Picker acts behind you and could hold a higher trump`
            : `the Picker acts behind you and may be void in ${suitLabel} to trump`;
        } else if (allySafety.blockReason === 'weak-trump-with-threats') {
          reasonClause = `higher trumps are still unplayed with opponents acting behind`;
        } else {
          reasonClause = `opponents behind could still beat ${winnerName}'s ${formatCardShort(currentBest.card)}`;
        }
        const gap = playedCard.points - recCard.points;
        const classification: MoveClassification = gap >= 6 ? 'mistake' : 'good';
        return {
          id,
          seat,
          phase: stateBefore.phase,
          trickNumber,
          playerActionLabel,
          bestActionLabel,
          classification,
          accuracyScore: gap >= 6 ? 52 : 84,
          coachComment: `Risky schmear—${reasonClause}. Dropping ${formatCardShort(playedCard)} (+${playedCard.points} pts) puts extra points in danger; ${bestActionLabel} kept those safe.`,
          playContext,
        };
      }
    }

    // Missed safe schmear onto a guaranteed ally trick
    if (
      !playedBeats &&
      !recBeats &&
      confirmedAllyWinning &&
      recCard.points > playedCard.points
    ) {
      const allySafety = assessAllyTrickSafety(stateBefore, seat, REVIEW_COACH_PERSONALITY);
      if (allySafety?.safeWin) {
        const winnerName = subjectName(
          stateBefore.players[currentBest.seat]?.name,
          `Seat ${currentBest.seat + 1}`,
        );
        const safeClause = knowledge.isLastToAct
          ? 'as last to act'
          : knowledge.threatsBehind.length === 0
            ? 'with only your side left behind'
            : currentBest.card.isTrump &&
                countHigherTrumpsOut(currentBest.card, knowledge.knownOutIds, hand) === 0
              ? 'with all higher trumps already played'
              : knowledge.noThreatBehindHasTrump
                ? 'with no opposing trumps left behind'
                : 'with the trick locked up';
        const gap = recCard.points - playedCard.points;
        const classification: MoveClassification = gap >= 6 ? 'mistake' : 'good';
        return {
          id,
          seat,
          phase: stateBefore.phase,
          trickNumber,
          playerActionLabel,
          bestActionLabel,
          classification,
          accuracyScore: gap >= 6 ? 52 : 84,
          coachComment: `Missed safe schmear—${winnerName}'s ${formatCardShort(currentBest.card)} was guaranteed ${safeClause}, so ${bestActionLabel} (+${recCard.points} pts) fed ${pluralize(gap, 'more safe pt')} than ${formatCardShort(playedCard)}.`,
          playContext,
        };
      }
    }

    // Check A: Blunder feeding a 10 or Ace onto a losing trick when a low card was legal
    if (!playedBeats && playedCard.points >= 10 && enemyWinning && recCard.points <= 4) {
      const winnerName = subjectName(
        stateBefore.players[currentBest.seat]?.name,
        `Seat ${currentBest.seat + 1}`,
      );
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'blunder',
        accuracyScore: 10,
        coachComment: `Blunder! Dropping ${formatCardShort(playedCard)} (+${playedCard.points} pts) under ${winnerName}'s ${formatCardShort(currentBest.card)} feeds free points to the other side. ${bestActionLabel} (${recCard.points} pts) kept those points safe.`,
        playContext,
      };
    }

    // Check B: Burning a higher or unnecessary trump on a losing trick
    if (!playedBeats && !recBeats && playedCard.isTrump) {
      if (recCard.isTrump && playedCard.trumpOrder > recCard.trumpOrder) {
        if (playedCard.trumpOrder >= 11) {
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'blunder',
            accuracyScore: 10,
            coachComment: `Blunder! Burning ${formatCardShort(playedCard)} under ${formatCardShort(currentBest.card)} wastes a Queen on a losing trick. ${bestActionLabel} saves ${formatCardShort(playedCard)} for a later trick.`,
            playContext,
          };
        }

        if (enemyWinning && playedCard.points >= recCard.points) {
          const accuracyScore =
            playedCard.trumpOrder >= 7 ? 12 : playedCard.points > recCard.points ? 15 : 20;
          const coachComment =
            playedCard.trumpOrder >= 7
              ? `Blunder! Burning ${formatCardShort(playedCard)} under ${formatCardShort(currentBest.card)} wastes a Jack on a trick you can't win. ${bestActionLabel} saves your higher trump.`
              : playedCard.points > recCard.points
                ? `Blunder! Playing ${formatCardShort(playedCard)} (+${playedCard.points} pts) under ${formatCardShort(currentBest.card)} feeds extra points and burns a higher trump. ${bestActionLabel} kept those safe.`
                : `Blunder! Playing ${formatCardShort(playedCard)} under ${formatCardShort(currentBest.card)} burns a higher trump on a losing trick when ${bestActionLabel} was legal.`;
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'blunder',
            accuracyScore,
            coachComment,
            playContext,
          };
        }

        if (enemyWinning && playedCard.trumpOrder >= 7 && playedCard.points < recCard.points) {
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'mistake',
            accuracyScore: 45,
            coachComment: `Wasted trump—burning ${formatCardShort(playedCard)} under ${formatCardShort(currentBest.card)} gives up a Jack to save only ${pluralize(recCard.points - playedCard.points, 'point')} vs. ${bestActionLabel}.`,
            playContext,
          };
        }

        if (
          isAmbiguousDefender &&
          playedCard.trumpOrder >= 7 &&
          playedCard.points >= recCard.points
        ) {
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'blunder',
            accuracyScore: 15,
            coachComment: `Blunder! Burning ${formatCardShort(playedCard)} under ${formatCardShort(currentBest.card)} wastes a Jack on a losing trick. ${bestActionLabel} saves your higher trump.`,
            playContext,
          };
        }

        if (!enemyWinning && !isAmbiguousDefender && playedCard.trumpOrder >= 7) {
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'mistake',
            accuracyScore: 40,
            coachComment: `Wasted trump—burning ${formatCardShort(playedCard)} under ${formatCardShort(currentBest.card)} gives up a Jack when ${bestActionLabel} kept your trump strength intact.`,
            playContext,
          };
        }
      } else if (!recCard.isTrump) {
        if (playedCard.trumpOrder >= 7 || (enemyWinning && playedCard.points >= 4)) {
          return {
            id,
            seat,
            phase: stateBefore.phase,
            trickNumber,
            playerActionLabel,
            bestActionLabel,
            classification: 'blunder',
            accuracyScore: 10,
            coachComment: `Blunder! Under-trumping ${formatCardShort(currentBest.card)} with ${formatCardShort(playedCard)} burns trump on a losing trick. ${bestActionLabel} saved your trump.`,
            playContext,
          };
        }

        return {
          id,
          seat,
          phase: stateBefore.phase,
          trickNumber,
          playerActionLabel,
          bestActionLabel,
          classification: 'mistake',
          accuracyScore: 42,
          coachComment: `Wasted trump—${formatCardShort(playedCard)} cannot beat ${formatCardShort(currentBest.card)}, so ${bestActionLabel} kept your trump for a later trick.`,
          playContext,
        };
      }
    }

    // Mistake: failing to win a juicy trick or wasting a high Queen over an ally's winner
    if (recBeats && !playedBeats && trick.points >= 10) {
      const winnerName = subjectName(
        stateBefore.players[currentBest.seat]?.name,
        `Seat ${currentBest.seat + 1}`,
      );
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'mistake',
        accuracyScore: 42,
        coachComment: `Missed capture! ${bestActionLabel} could have beaten ${winnerName}'s ${formatCardShort(currentBest.card)} to claim ${pluralize(trick.points + recCard.points, 'pt')}, while ${formatCardShort(playedCard)} lets the trick go.`,
        playContext,
      };
    }

    if (
      playedCard.isTrump &&
      playedCard.trumpOrder >= 11 &&
      !recBeats &&
      confirmedAllyWinning
    ) {
      const winnerName = subjectName(
        stateBefore.players[currentBest.seat]?.name,
        `Seat ${currentBest.seat + 1}`,
      );
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'mistake',
        accuracyScore: 45,
        coachComment: `Overkill—spending ${formatCardShort(playedCard)} when ${winnerName} already held the trick with ${formatCardShort(currentBest.card)} wastes a Queen. ${bestActionLabel} saves ${formatCardShort(playedCard)} for a later trick.`,
        playContext,
      };
    }
  }

  // Reasonable alternative vs tactical mistake
  const pointGap = recCard ? Math.abs(playedCard.points - recCard.points) : 0;
  const classification: MoveClassification =
    pointGap >= 6 || (recCard && playedCard.isTrump !== recCard.isTrump)
      ? 'mistake'
      : 'good';

  let extraSuspicionNote = '';
  if (suspicionBefore && trick.plays.length > 0 && playedCard.points >= 4) {
    const currentBest = getTrickWinningPlay(trick);
    const isPickerSide =
      seat === stateBefore.pickerSeat ||
      (!stateBefore.goingAlone && seat === stateBefore.partnerSeat);
    if (
      currentBest &&
      !currentBest.isCardUnder &&
      !isPickerSide &&
      currentBest.seat !== stateBefore.pickerSeat
    ) {
      const winnerSusp = suspicionBefore[currentBest.seat];
      if (
        winnerSusp &&
        (winnerSusp.level === 'high' || winnerSusp.level === 'moderate') &&
        winnerSusp.primaryTell
      ) {
        const qualifier = winnerSusp.level === 'high' ? 'highly' : 'moderately';
        const trickRef =
          winnerSusp.primaryTell.trickNumber > 0
            ? ` on Trick ${winnerSusp.primaryTell.trickNumber}`
            : '';
        extraSuspicionNote =
          winnerSusp.primaryTell.kind === 'eliminated-by-defenders'
            ? ` Note: ${winnerSusp.playerName} already looked like a likely partner by elimination (${winnerSusp.primaryTell.shortLabel}).`
            : ` Note: ${winnerSusp.playerName} already looked ${qualifier} suspicious (${winnerSusp.primaryTell.shortLabel}${trickRef}).`;
      }
    }
  }

  return {
    id,
    seat,
    phase: stateBefore.phase,
    trickNumber,
    playerActionLabel,
    bestActionLabel,
    classification,
    accuracyScore: classification === 'good' ? 86 : 55,
    coachComment:
      buildPlayComparisonComment(
        stateBefore,
        seat,
        playedCard,
        recCard,
        classification,
        bestActionLabel,
        advice?.detail,
      ) + extraSuspicionNote,
    playContext,
  };
}

export function summarizeHandReview(
  seat: number,
  entries: readonly MoveReviewEntry[],
): HandReviewSummary {
  const counts: Record<MoveClassification, number> = {
    best: 0,
    good: 0,
    mistake: 0,
    blunder: 0,
  };

  let sum = 0;
  for (const e of entries) {
    counts[e.classification]++;
    sum += e.accuracyScore;
  }

  const accuracy = entries.length > 0 ? Math.round(sum / entries.length) : 100;

  let coachSummary: string;
  if (entries.length === 0) {
    coachSummary = 'Watch the next hand—make a few picks or plays to unlock full Coach Game Review.';
  } else if (accuracy >= 92 && counts.blunder === 0) {
    coachSummary = `Sharp precision (${accuracy}% accuracy)! Strong play across every trick.`;
  } else if (accuracy >= 80) {
    coachSummary = `Strong form (${accuracy}% accuracy). Solid trump timing with only minor edges left on the table.`;
  } else if (counts.blunder > 0 || counts.mistake >= 2) {
    coachSummary = `${accuracy}% accuracy—watch out for feeding 10s/Aces to opposing tricks and protect your Queens.`;
  } else {
    coachSummary = `${accuracy}% accuracy—solid play with a couple of close spots. Review any move below to see the Coach line.`;
  }

  return {
    seat,
    accuracy,
    counts,
    entries: [...entries],
    coachSummary,
  };
}

interface TrickReviewPlayItem {
  orderIndex: number;
  seat: number;
  playerName: string;
  card: Card;
  isCardUnder: boolean;
  timing: 'before' | 'player' | 'after' | 'all';
  wasWinningBeforePlayer: boolean;
  isFinalWinner: boolean;
  role: 'picker' | 'partner' | 'defender' | null;
  wasPartnerHiddenAtDecision: boolean;
  revealedPartnerHere: boolean;
  suspicionTell: SuspicionTell | null;
  suspicionBeforeTrick: SeatSuspicionSummary | null;
}

interface TrickReviewHandCard {
  card: Card;
  isPlayed: boolean;
  isBest: boolean;
  isEquivalentBest: boolean;
  isLegal: boolean;
}

export interface TrickReviewSnapshot {
  trickNumber: number;
  totalTricks: number;
  trick: Trick;
  leadPlayerName: string;
  leadSuitLabel: string;
  winnerSeat: number;
  winnerName: string;
  winningCard: Card | null;
  entry: MoveReviewEntry | null;
  plays: TrickReviewPlayItem[];
  playsBefore: TrickReviewPlayItem[];
  winningPlayBefore: TrickReviewPlayItem | null;
  trickPointsBefore: number;
  partnerRevealedBefore: boolean | null;
  playerWasLeading: boolean;
  playsBeforeSummary: string;
  handAtDecision: TrickReviewHandCard[] | null;
  suspicion: TrickSuspicionAnalysis | null;
}

/**
 * Builds a complete, chronologically ordered inspection snapshot for a completed trick,
 * combining the trick's actual plays with the player's decision-time `playContext` (when available).
 */
export function buildTrickReviewSnapshot(
  state: GameState,
  trickNumber: number,
  entry: MoveReviewEntry | null = null,
  viewerSeat?: number,
): TrickReviewSnapshot | null {
  const trick = state.completedTricks.find((t) => t.number === trickNumber);
  if (!trick) return null;

  const totalTricks = state.rules.playerCount === 5 ? 6 : 10;
  const fallbackWinningPlay = getTrickWinningPlay(trick);
  const winnerSeat = trick.winnerSeat ?? fallbackWinningPlay?.seat ?? trick.leadSeat;
  const winningPlay =
    trick.plays.find((p) => p.seat === winnerSeat) ?? fallbackWinningPlay;
  const winningCard = winningPlay?.card ?? null;

  const leadPlayerName = subjectName(state.players[trick.leadSeat]?.name, `Seat ${trick.leadSeat + 1}`);
  const winnerName = subjectName(state.players[winnerSeat]?.name, `Seat ${winnerSeat + 1}`);
  const leadSuitLabel =
    trick.leadEffectiveSuit === 'trump'
      ? 'Trump'
      : trick.leadEffectiveSuit
        ? formatSuitWithSymbol(trick.leadEffectiveSuit)
        : '—';

  const ctx = entry?.playContext;
  const actorSeat = entry?.seat ?? viewerSeat;
  const actorIdx =
    actorSeat !== undefined ? trick.plays.findIndex((p) => p.seat === actorSeat) : -1;

  const derivedPlaysBeforeCount = ctx
    ? ctx.playsBefore.length
    : actorIdx >= 0
      ? actorIdx
      : -1;

  const derivedWinningSeatBefore = (() => {
    if (ctx) return ctx.winningPlayBefore?.seat ?? null;
    if (actorIdx <= 0) return null;
    const priorTrick: Trick = {
      ...trick,
      plays: trick.plays.slice(0, actorIdx),
    };
    const priorWinning = getTrickWinningPlay(priorTrick);
    return priorWinning && !priorWinning.isCardUnder ? priorWinning.seat : null;
  })();

  const trickPointsBefore = ctx
    ? ctx.trickPointsBefore
    : actorIdx > 0
      ? trick.plays.slice(0, actorIdx).reduce((sum, p) => sum + p.card.points, 0)
      : 0;

  const partnerRevealedBefore = ctx ? ctx.partnerRevealedBefore : null;
  const suspicion = analyzeSuspicionThroughTrick(state, trickNumber, actorSeat);

  const resolveRole = (seat: number): 'picker' | 'partner' | 'defender' | null => {
    if (state.isLeaster || state.pickerSeat === null) return null;
    if (seat === state.pickerSeat) return 'picker';
    if (
      !state.goingAlone &&
      seat === state.partnerSeat &&
      (state.partnerRevealed || state.phase === 'hand-over' || seat === viewerSeat)
    ) {
      return 'partner';
    }
    return 'defender';
  };

  const plays: TrickReviewPlayItem[] = trick.plays.map((play, idx) => {
    const playerName = subjectName(state.players[play.seat]?.name, `Seat ${play.seat + 1}`);
    const role = resolveRole(play.seat);
    let timing: TrickReviewPlayItem['timing'] = 'all';
    if (actorIdx >= 0) {
      if (idx < derivedPlaysBeforeCount) timing = 'before';
      else if (idx === actorIdx) timing = 'player';
      else timing = 'after';
    }
    const revealedPartnerHere =
      !state.goingAlone &&
      !state.isLeaster &&
      state.partnerSeat === play.seat &&
      (play.card.id === state.calledPartnerCardId ||
        play.card.id === state.calledCard?.cardId);

    const wasPartnerHiddenAtDecision =
      !state.goingAlone &&
      !state.isLeaster &&
      play.seat === state.partnerSeat &&
      partnerRevealedBefore === false &&
      play.seat !== actorSeat;

    return {
      orderIndex: idx,
      seat: play.seat,
      playerName,
      card: play.card,
      isCardUnder: Boolean(play.isCardUnder),
      timing,
      wasWinningBeforePlayer:
        timing === 'before' &&
        derivedWinningSeatBefore !== null &&
        play.seat === derivedWinningSeatBefore,
      isFinalWinner: play.seat === winnerSeat,
      role,
      wasPartnerHiddenAtDecision,
      revealedPartnerHere,
      suspicionTell: suspicion?.tellBySeatInTrick[play.seat] ?? null,
      suspicionBeforeTrick: suspicion?.priorBySeat[play.seat] ?? null,
    };
  });

  const playsBefore = plays.filter((p) => p.timing === 'before');
  const winningPlayBefore =
    playsBefore.find((p) => p.wasWinningBeforePlayer) ?? null;
  const playerWasLeading = actorIdx === 0;

  let playsBeforeSummary: string;
  if (actorIdx < 0) {
    playsBeforeSummary = `Led by ${leadPlayerName} · ${leadSuitLabel} · +${pluralize(trick.points, 'pt')}`;
  } else if (playerWasLeading) {
    const actorName = subjectName(state.players[actorSeat!]?.name, `Seat ${actorSeat! + 1}`);
    playsBeforeSummary = isSecondPerson(actorName)
      ? `You led Trick ${trick.number}`
      : `${actorName} led Trick ${trick.number}`;
  } else {
    const actorName = subjectName(state.players[actorSeat!]?.name, `Seat ${actorSeat! + 1}`);
    const priorLabels = playsBefore.map(
      (p) => `${formatCardShort(p.card)} ${objectName(p.playerName)}`,
    );
    const ptsSuffix = trickPointsBefore > 0 ? ` (${pluralize(trickPointsBefore, 'pt')})` : '';
    playsBeforeSummary = `Before ${objectName(actorName)}: ${priorLabels.join(', ')}${ptsSuffix}`;
  }

  let handAtDecision: TrickReviewHandCard[] | null = null;
  if (ctx) {
    const legalSet = new Set<CardId>(ctx.legalPlayIds);
    const equivSet = new Set<CardId>(ctx.equivalentBestCardIds ?? []);
    handAtDecision = ctx.handBeforeIds.map((id) => ({
      card: getCard(id),
      isPlayed: id === ctx.playedCardId,
      isBest: id === ctx.bestCardId,
      isEquivalentBest: equivSet.has(id),
      isLegal: legalSet.has(id),
    }));
  }

  return {
    trickNumber: trick.number,
    totalTricks,
    trick,
    leadPlayerName,
    leadSuitLabel,
    winnerSeat,
    winnerName,
    winningCard,
    entry,
    plays,
    playsBefore,
    winningPlayBefore,
    trickPointsBefore,
    partnerRevealedBefore,
    playerWasLeading,
    playsBeforeSummary,
    handAtDecision,
    suspicion,
  };
}
