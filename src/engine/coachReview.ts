import {
  getEquivalentLegalPlays,
  getInterveningAccountedCards,
  getStrategicAdvice,
} from './advisor';
import { evaluateHandStrength } from './ai';
import { formatCardShort, formatSuitWithSymbol, getCard } from './cards';
import { isSecondPerson, objectName, pluralize, subjectName } from './grammar';
import { GameAction } from './protocol';
import {
  compareCardsInTrick,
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

function formatActionLabel(action: GameAction): string {
  switch (action.type) {
    case 'pick':
      return action.pick ? 'Pick Blind' : 'Pass';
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
      return 'Pick Blind';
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
    winningPlayBefore: winningPlay
      ? { seat: winningPlay.seat, cardId: winningPlay.card.id }
      : null,
    trickPointsBefore: trick.points,
    handBeforeIds: (stateBefore.hands[seat] ?? []).map((c) => c.id),
    legalPlayIds: legal.map((c) => c.id),
    partnerRevealedBefore: stateBefore.partnerRevealed,
    pickerSeat: stateBefore.pickerSeat,
    partnerSeat: stateBefore.partnerSeat,
    goingAlone: stateBefore.goingAlone,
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
    if (action.pick === recPick) {
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'best',
        accuracyScore: 100,
        coachComment: action.pick
          ? `Strong pick (${evalRes.summary}).`
          : `Disciplined pass (${evalRes.summary}).`,
      };
    }
    const diff = Math.abs(evalRes.score - 53);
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
      coachComment:
        classification === 'good'
          ? `Close judgment call (${evalRes.summary}). ${bestActionLabel} had a slight edge.`
          : advice?.detail ?? `Coach preferred ${bestActionLabel}.`,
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
      const isBigBury = buriedPts >= 14 && !c1.isTrump && !c2.isTrump;
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel: playerActionLabel,
        classification: 'best',
        accuracyScore: 100,
        coachComment: isBigBury
          ? `Big bury! Banking ${buriedPts} safe points gives your side a huge head start.`
          : `Optimal bury—banks ${pluralize(buriedPts, 'pt')} while protecting your trump control.`,
      };
    }

    const hand = stateBefore.hands[seat];
    const failCount = hand.filter((c) => !c.isTrump).length;
    const buriedHighQueen =
      (c1.trumpOrder >= 11 || c2.trumpOrder >= 11) && failCount >= 2;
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
        coachComment: `Burying a Queen gives up massive trick control. ${bestActionLabel} was much stronger.`,
      };
    }

    const recPts =
      rec?.type === 'bury'
        ? getCard(rec.cardIds[0]).points + getCard(rec.cardIds[1]).points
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
      coachComment:
        classification === 'good'
          ? `Solid bury (${pluralize(buriedPts, 'pt')}), though ${bestActionLabel} squeezes out maximum value.`
          : ptsLoss > 0
            ? (advice?.detail ?? `You left ${pluralize(ptsLoss, 'pt')} or a key void on the table vs. ${bestActionLabel}.`)
            : `Burying trump gives up trick control compared to ${bestActionLabel}.`,
    };
  }

  if (action.type === 'call') {
    const rec = advice?.recommendedAction;
    if (rec?.type === 'call' && rec.option.label === action.option.label) {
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
            ? 'Bold solo call—your trumps justify playing 1 vs. 4!'
            : `Great call—${action.option.label} pairs cleanly with your hand.`,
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
      coachComment: advice?.detail ?? `Coach preferred ${bestActionLabel}.`,
    };
  }

  if (action.type === 'crack') {
    const recCrack = advice?.recommendedAction?.type === 'crack';
    if (action.crack === recCrack) {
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
          ? 'Sharp crack—press your trump advantage!'
          : 'Sound restraint—keeping stakes standard.',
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
      coachComment:
        classification === 'good'
          ? `Safe pass on cracking, though ${bestActionLabel} was playable.`
          : advice?.detail ?? `Coach leaned toward ${bestActionLabel}.`,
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
  const suspicionBefore =
    !stateBefore.isLeaster &&
    !stateBefore.goingAlone &&
    stateBefore.rules.playerCount === 5 &&
    !stateBefore.partnerRevealed &&
    trick.plays.length > 0
      ? getSuspicionBeforePlay(stateBefore, seat)
      : null;

  if (!stateBefore.isLeaster && trick.plays.length > 0 && recCard) {
    const leadSuit = trick.leadEffectiveSuit!;
    const currentBest = getTrickWinningPlay(trick)!;
    const playedBeats = compareCardsInTrick(playedCard, currentBest.card, leadSuit) > 0;
    const recBeats = compareCardsInTrick(recCard, currentBest.card, leadSuit) > 0;

    const isPickerSide =
      seat === stateBefore.pickerSeat ||
      (!stateBefore.goingAlone && seat === stateBefore.partnerSeat);
    const winnerSuspicion = suspicionBefore?.[currentBest.seat] ?? null;
    const isAmbiguousDefender =
      !isPickerSide &&
      !stateBefore.goingAlone &&
      stateBefore.rules.playerCount === 5 &&
      !stateBefore.partnerRevealed &&
      currentBest.seat !== stateBefore.pickerSeat &&
      currentBest.seat !== stateBefore.crackedBySeat;
    const bestIsPickerSide =
      currentBest.seat === stateBefore.pickerSeat ||
      (!stateBefore.goingAlone &&
        stateBefore.partnerRevealed &&
        currentBest.seat === stateBefore.partnerSeat);
    const enemyWinning = isPickerSide ? !bestIsPickerSide : bestIsPickerSide;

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

    // Check A: Blunder feeding a 10 or Ace onto a losing trick when a low card was legal
    if (!playedBeats && playedCard.points >= 10 && enemyWinning && recCard.points <= 4) {
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'blunder',
        accuracyScore: 10,
        coachComment: `Blunder! Dropping ${formatCardShort(playedCard)} (+${playedCard.points} pts) feeds free points to the other side. ${bestActionLabel} kept those points safe.`,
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
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'mistake',
        accuracyScore: 42,
        coachComment: `Missed capture! ${bestActionLabel} could have claimed ${pluralize(trick.points + recCard.points, 'point')}.`,
        playContext,
      };
    }

    if (
      playedCard.isTrump &&
      playedCard.trumpOrder >= 11 &&
      !recBeats &&
      !enemyWinning
    ) {
      return {
        id,
        seat,
        phase: stateBefore.phase,
        trickNumber,
        playerActionLabel,
        bestActionLabel,
        classification: 'mistake',
        accuracyScore: 45,
        coachComment: `Overkill—spending ${formatCardShort(playedCard)} when your side already held the trick wastes a Queen.`,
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
    if (currentBest && !isPickerSide && currentBest.seat !== stateBefore.pickerSeat) {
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
      (classification === 'good'
        ? `Playable choice, though ${bestActionLabel} is slightly sharper.`
        : advice?.detail ?? `${bestActionLabel} was stronger here.`) + extraSuspicionNote,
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
    coachSummary = `Supper Club Obermeister precision (${accuracy}% accuracy)! Ready for the Friday fish-fry high table.`;
  } else if (accuracy >= 80) {
    coachSummary = `Corner Bar Stammtisch form (${accuracy}% accuracy). Sharp trump timing with only minor edges left on the table.`;
  } else if (counts.blunder > 0 || counts.mistake >= 2) {
    coachSummary = `${accuracy}% accuracy—a little backyard rust! Watch out for feeding 10s/Aces to opposing tricks and protect your Queens.`;
  } else {
    coachSummary = `${accuracy}% accuracy—solid basement-table play with a couple of slips. Review any move below to see the Coach line.`;
  }

  return {
    seat,
    accuracy,
    counts,
    entries: [...entries],
    coachSummary,
  };
}

export interface TrickReviewPlayItem {
  orderIndex: number;
  seat: number;
  playerName: string;
  card: Card;
  timing: 'before' | 'player' | 'after' | 'all';
  wasWinningBeforePlayer: boolean;
  isFinalWinner: boolean;
  role: 'picker' | 'partner' | 'defender' | null;
  wasPartnerHiddenAtDecision: boolean;
  revealedPartnerHere: boolean;
  suspicionTell: SuspicionTell | null;
  suspicionBeforeTrick: SeatSuspicionSummary | null;
}

export interface TrickReviewHandCard {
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
    return getTrickWinningPlay(priorTrick)?.seat ?? null;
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
    if (!state.goingAlone && seat === state.partnerSeat) return 'partner';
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
      role === 'partner' &&
      partnerRevealedBefore === false &&
      play.seat !== actorSeat;

    return {
      orderIndex: idx,
      seat: play.seat,
      playerName,
      card: play.card,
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
