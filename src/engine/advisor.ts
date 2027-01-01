import {
  formatCardShort,
  formatSuitWithSymbol,
  getCard,
  MASTER_DECK,
  TRUMP_CARDS_DESC,
} from './cards';
import {
  analyzeFirstCalledSuitTrick,
  assessAllyTrickSafety,
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  countUnseenFailCards,
  decideBlitz,
  decideCrack,
  decidePick,
  evaluateHandStrength,
  getHigherAccountedCardsInSuit,
  getKnownVoidThreatSeats,
  getPlayedCardKnowledge,
  isBossFailCard,
  isBossTrump,
  makePersonality,
} from './ai';
import {
  canSeatSeeGoingAlone,
  compareCardsInTrick,
  comparePlayAgainstBest,
  formatBlitzDisplayName,
  formatBlitzPairLabel,
  getBlitzOptionsForHand,
  getLegalPlays,
  getTrickWinningPlay,
} from './rules';
import { getSuspicionBeforePlay } from './suspicion';
import { pluralize } from './grammar';
import {
  AdviceBadge,
  AdviceSuggestion,
  Card,
  CardId,
  EffectiveSuit,
  FailSuit,
  GameState,
} from './types';

const COACH_PERSONALITY = makePersonality('balanced', 'hard');

function buildAccountedSets(
  state: GameState,
  seat: number,
): { handIds: Set<CardId>; outIds: Set<CardId>; accountedIds: Set<CardId> } {
  const hand = state.hands[seat] ?? [];
  const handIds = new Set<CardId>(hand.map((c) => c.id));
  const outIds = new Set<CardId>();

  for (const trick of state.completedTricks) {
    for (const play of trick.plays) {
      outIds.add(play.card.id);
    }
  }
  for (const play of state.currentTrick.plays) {
    outIds.add(play.card.id);
  }
  if (seat === state.pickerSeat) {
    for (const buriedCard of state.buried) {
      outIds.add(buriedCard.id);
    }
  }

  const accountedIds = new Set<CardId>(handIds);
  for (const id of outIds) {
    accountedIds.add(id);
  }

  return { handIds, outIds, accountedIds };
}

function getSuitCardsDescending(suit: EffectiveSuit): readonly Card[] {
  if (suit === 'trump') {
    return TRUMP_CARDS_DESC;
  }
  return MASTER_DECK.filter((c) => c.effectiveSuit === suit).sort(
    (a, b) => b.failOrder - a.failOrder,
  );
}

/**
 * Returns cards strictly between `a` and `b` in the same effective suit that are
 * already accounted for outside `seat`'s hand (played in prior/current tricks or buried by picker).
 */
export function getInterveningAccountedCards(
  state: GameState,
  seat: number,
  a: Card,
  b: Card,
): Card[] {
  if (a.effectiveSuit !== b.effectiveSuit || a.id === b.id) {
    return [];
  }
  const { handIds, outIds } = buildAccountedSets(state, seat);
  const rankOrder = (c: Card) => (c.isTrump ? c.trumpOrder : c.failOrder);
  const hi = Math.max(rankOrder(a), rankOrder(b));
  const lo = Math.min(rankOrder(a), rankOrder(b));

  return getSuitCardsDescending(a.effectiveSuit).filter((c) => {
    const ord = rankOrder(c);
    return ord > lo && ord < hi && outIds.has(c.id) && !handIds.has(c.id);
  });
}

/**
 * Returns all legal plays for `seat` that are strategically equivalent to `targetCard`
 * given `seat`'s hand and cards already accounted for in play (preserving hidden info).
 * `targetCard` is always first in the returned array if legal.
 */
export function getEquivalentLegalPlays(
  state: GameState,
  seat: number,
  targetCard: Card,
  legalOverride?: readonly Card[],
): Card[] {
  const legal = legalOverride ?? getLegalPlays(state, seat);
  if (!legal.some((c) => c.id === targetCard.id)) {
    return [];
  }

  const secretRevealCardId: CardId | null =
    !state.goingAlone && !state.isLeaster && !state.partnerRevealed
      ? (state.calledPartnerCardId ?? state.calledCard?.cardId ?? null)
      : null;

  const pickerUnderCardId: CardId | null =
    !state.goingAlone &&
    !state.isLeaster &&
    !state.calledSuitLed &&
    seat === state.pickerSeat &&
    state.calledCard?.isUnknown
      ? (state.calledCard.underCardId ?? null)
      : null;

  if (targetCard.id === secretRevealCardId || targetCard.id === pickerUnderCardId) {
    return [targetCard];
  }

  const { accountedIds } = buildAccountedSets(state, seat);
  const hand = state.hands[seat] ?? [];
  const suitCounts: Record<EffectiveSuit, number> = {
    trump: 0,
    clubs: 0,
    spades: 0,
    hearts: 0,
  };
  for (const c of hand) {
    suitCounts[c.effectiveSuit]++;
  }

  const trick = state.currentTrick;
  const isLeading = trick.plays.length === 0;
  const leadSuit = trick.leadEffectiveSuit;
  const currentBest = isLeading ? null : getTrickWinningPlay(trick);
  const targetBeats =
    !isLeading && currentBest && leadSuit
      ? comparePlayAgainstBest(targetCard, currentBest, leadSuit) > 0
      : false;

  const rankOrder = (c: Card) => (c.isTrump ? c.trumpOrder : c.failOrder);
  const suitCardsCache = new Map<EffectiveSuit, readonly Card[]>();
  const getSuitCards = (s: EffectiveSuit) => {
    let cached = suitCardsCache.get(s);
    if (!cached) {
      cached = getSuitCardsDescending(s);
      suitCardsCache.set(s, cached);
    }
    return cached;
  };

  const equivalents: Card[] = [targetCard];

  for (const candidate of legal) {
    if (candidate.id === targetCard.id) continue;
    if (candidate.id === secretRevealCardId) continue;
    if (candidate.id === pickerUnderCardId) continue;

    const candidateBeats =
      !isLeading && currentBest && leadSuit
        ? comparePlayAgainstBest(candidate, currentBest, leadSuit) > 0
        : false;

    if (!isLeading && currentBest && leadSuit && candidateBeats !== targetBeats) {
      continue;
    }

    // Rule 1: Same effective suit, equal point value, and all intervening cards are accounted for
    if (
      candidate.effectiveSuit === targetCard.effectiveSuit &&
      candidate.points === targetCard.points
    ) {
      const hi = Math.max(rankOrder(candidate), rankOrder(targetCard));
      const lo = Math.min(rankOrder(candidate), rankOrder(targetCard));
      const suitCards = getSuitCards(targetCard.effectiveSuit);
      const gapless = suitCards.every((c) => {
        const ord = rankOrder(c);
        return ord <= lo || ord >= hi || accountedIds.has(c.id);
      });
      if (gapless) {
        equivalents.push(candidate);
      }
      continue;
    }

    // Rule 2: Off-suit forced losing identical-rank singletons (e.g., shedding singleton 7♠ vs 7♥)
    const isOffSuitLosing =
      !isLeading &&
      !targetBeats &&
      !candidateBeats &&
      !targetCard.isTrump &&
      !candidate.isTrump &&
      leadSuit !== null &&
      targetCard.effectiveSuit !== leadSuit &&
      candidate.effectiveSuit !== leadSuit &&
      candidate.points === targetCard.points &&
      candidate.rank === targetCard.rank;

    if (isOffSuitLosing) {
      const touchesUnledCalledSuit =
        state.calledCard !== null &&
        !state.calledSuitLed &&
        (candidate.effectiveSuit === state.calledCard.suit ||
          targetCard.effectiveSuit === state.calledCard.suit);
      if (
        !touchesUnledCalledSuit &&
        suitCounts[candidate.effectiveSuit] === 1 &&
        suitCounts[targetCard.effectiveSuit] === 1
      ) {
        equivalents.push(candidate);
      }
    }
  }

  return equivalents;
}

/**
 * Generates contextual tips and tactical recommendations for the human player.
 */
export function getStrategicAdvice(state: GameState, seat: number): AdviceSuggestion | null {
  if (state.turnSeat !== seat) return null;
  const hand = state.hands[seat];
  if (!hand) return null;

  if (state.phase === 'picking') {
    const evalResult = evaluateHandStrength(hand, state.rules.playerCount);
    const shouldPick = decidePick(state, seat, COACH_PERSONALITY, () => 0.5);
    const trumpIds = hand.filter((c) => c.isTrump).map((c) => c.id);
    const holdingJDInJDMode =
      state.rules.playerCount === 5 &&
      state.rules.partnerRule === 'jack-of-diamonds' &&
      hand.some((c) => c.id === 'J-diamonds');

    const badges: AdviceBadge[] = [
      { label: `${evalResult.trumpCount} Trump`, tone: 'trump' },
      ...(holdingJDInJDMode
        ? [{ label: 'Alone (Hold J♦)', tone: 'diamonds' as const }]
        : []),
      ...evalResult.queens.map((id) => ({
        label: formatCardShort(id),
        tone: getCard(id).suit,
      })),
      ...evalResult.jacks.map((id) => ({
        label: formatCardShort(id),
        tone: getCard(id).suit,
      })),
      ...evalResult.diamonds.map((id) => ({
        label: formatCardShort(id),
        tone: 'diamonds' as const,
      })),
      ...evalResult.failAces.map((id) => ({
        label: formatCardShort(id),
        tone: getCard(id).suit,
      })),
      ...evalResult.voidSuits.map((s) => ({
        label: `Void ${formatSuitWithSymbol(s)}`,
        tone: s,
      })),
      ...(state.rules.doubleOnTheBump
        ? [{ label: 'Double on Bump', tone: 'neutral' as const }]
        : []),
    ];

    const bumpNote = state.rules.doubleOnTheBump
      ? ' Double on the Bump is on, so losing as picker costs 2x.'
      : '';
    const jdSoloNote = holdingJDInJDMode
      ? ' You hold J♦, so picking commits you to Going It Alone (1 vs. 4, 4x stakes) secretly until J♦ is played or the hand ends.'
      : '';

    if (shouldPick) {
      const blitzOptions = getBlitzOptionsForHand(hand, state.rules);
      const recBlitz = decideBlitz(state, seat, COACH_PERSONALITY);
      const confidence = evalResult.score >= 68 ? 'strong' : evalResult.score >= 56 ? 'moderate' : 'close';
      const blitzNote = recBlitz
        ? ` You hold ${formatBlitzDisplayName(recBlitz)} — Blitzing doubles the stakes (2x) while your hand has strong support.`
        : blitzOptions.length > 0
          ? ` You hold ${formatBlitzDisplayName(blitzOptions[0])}, though picking normally is safer than doubling to 2x with marginal support.`
          : '';
      const detail =
        (state.rules.playerCount === 3
          ? `${evalResult.summary}. In 3-player (1 vs. 2), only pick with clear Queen control—picking only about 1 in 6 hands pays off best.`
          : holdingJDInJDMode
            ? `${evalResult.summary}. Picking lets you bury 2 cards and take the blind against 4 defenders.`
            : `${evalResult.summary}. Picking lets you bury 2 fail pointers, carve a void, and tap the blind—taking playable blinds pays off in 5-player.`) +
        jdSoloNote +
        blitzNote +
        bumpNote;
      return {
        headline: recBlitz
          ? `Recommended: Blitz & Pick (${formatBlitzPairLabel(recBlitz)})`
          : 'Recommended: Pick Up the Blind',
        detail,
        badges: [
          ...badges,
          ...(recBlitz ? [{ label: `Blitz ${formatBlitzPairLabel(recBlitz)}`, tone: 'trump' as const }] : []),
        ],
        recommendedAction: recBlitz ? { type: 'pick', blitz: recBlitz } : { type: 'pick' },
        highlightedCardIds: trumpIds,
        confidence,
        tacticTag: recBlitz
          ? 'Blitz Pick (2x)'
          : holdingJDInJDMode
            ? 'Solo Pick (J♦)'
            : 'Pick Evaluation',
        coachMood: confidence === 'strong' || recBlitz ? 'excited' : 'encouraging',
      };
    }

    const confidence = evalResult.score <= 38 ? 'strong' : evalResult.score <= 48 ? 'moderate' : 'close';
    return {
      headline: 'Recommended: Pass',
      detail:
        (state.rules.playerCount === 3
          ? `${evalResult.summary}. In 3-player, over-picking gets punished hard—wait for stronger Queen/trump control.`
          : holdingJDInJDMode
            ? `${evalResult.summary}. With J♦ in hand, you have no partner—only pick when strong enough to play 1 vs. 4.`
            : `${evalResult.summary}. Passing avoids getting caught with too few trumps against the table.`) +
        jdSoloNote +
        bumpNote,
      badges,
      recommendedAction: { type: 'pass' },
      highlightedCardIds: [],
      confidence,
      tacticTag: holdingJDInJDMode ? 'Solo Risk (J♦)' : 'Pick Evaluation',
      coachMood: holdingJDInJDMode ? 'warning' : confidence === 'close' ? 'warning' : 'neutral',
    };
  }

  if (state.phase === 'burying') {
    const pair = chooseBury(state, seat, COACH_PERSONALITY, () => 0.5);
    const c1 = getCard(pair[0]);
    const c2 = getCard(pair[1]);
    const pts = c1.points + c2.points;
    const remaining = hand.filter((c) => c.id !== pair[0] && c.id !== pair[1]);
    const voidsCreated = (['clubs', 'spades', 'hearts'] as const).filter(
      (s) =>
        hand.some((c) => c.effectiveSuit === s) &&
        !remaining.some((c) => c.effectiveSuit === s),
    );
    const voidMsg =
      voidsCreated.length > 0
        ? ` and creates a void in ${voidsCreated.map(formatSuitWithSymbol).join(' & ')}`
        : '';

    const badges: AdviceBadge[] = [
      { label: `+${pts} pts buried`, tone: 'trump' },
      ...voidsCreated.map((s) => ({
        label: `Void ${formatSuitWithSymbol(s)}`,
        tone: s,
      })),
    ];

    const isJDMode = state.rules.playerCount === 5 && state.rules.partnerRule === 'jack-of-diamonds';
    const holdsJD = isJDMode && hand.some((c) => c.id === 'J-diamonds');
    const buryNote = isJDMode
      ? holdsJD
        ? 'You hold J♦, so you are secretly Going It Alone (1 vs. 4) — keep strong trumps intact.'
        : 'while keeping your trumps strong while J♦ plays as your secret partner.'
      : 'while keeping your trumps and a callable hold card intact.';

    return {
      headline: `Suggested Bury: ${formatCardShort(c1)} & ${formatCardShort(c2)}`,
      detail: `Banks ${pts} safe point${pts === 1 ? '' : 's'} toward your 61-point goal${voidMsg}, ${buryNote}`,
      badges,
      recommendedAction: { type: 'bury', cardIds: pair },
      highlightedCardIds: [pair[0], pair[1]],
      confidence: 'strong',
      tacticTag: voidsCreated.length > 0 ? 'Void Bury' : 'Point Bury',
      coachMood: pts >= 10 || voidsCreated.length > 0 ? 'excited' : 'encouraging',
    };
  }

  if (state.phase === 'calling') {
    const opt = chooseCallOption(state, seat, COACH_PERSONALITY);
    if (opt.type === 'alone') {
      return {
        headline: 'Suggested Call: Go It Alone!',
        detail: 'Strong solo hand. Challenge the table 1 vs. 4 for 4x stakes.',
        recommendedAction: { type: 'call', option: opt },
        highlightedCardIds: [],
        confidence: 'moderate',
        tacticTag: 'Solo Bid',
        coachMood: 'excited',
      };
    }
    return {
      headline: `Suggested Call: ${opt.label}`,
      detail:
        opt.type === 'call'
          ? opt.isUnknown
            ? `Void in ${formatSuitWithSymbol(opt.suit)}—call ${formatCardShort(opt.cardId)} (Unknown) and put ${opt.underCardId ? formatCardShort(opt.underCardId) : 'a low fail card'} face-down as your Card Under.`
            : `Calling ${formatCardShort(opt.cardId)} pairs you with a strong fail ${opt.rank === '10' ? '10' : 'Ace'} and helps clear your ${formatSuitWithSymbol(opt.suit)} hold card cleanly.`
          : 'Go It Alone for 4x stakes.',
      badges:
        opt.type === 'call'
          ? [
              { label: formatCardShort(opt.cardId), tone: opt.suit },
              ...(opt.isUnknown && opt.underCardId
                ? [{ label: `Under: ${formatCardShort(opt.underCardId)}`, tone: 'neutral' as const }]
                : []),
            ]
          : [],
      recommendedAction: { type: 'call', option: opt },
      highlightedCardIds:
        opt.type === 'call'
          ? opt.isUnknown && opt.underCardId
            ? [opt.underCardId]
            : hand.filter((c) => c.effectiveSuit === opt.suit).map((c) => c.id)
          : [],
      confidence: 'strong',
      tacticTag: opt.type === 'call' && opt.isUnknown ? 'Unknown Call' : 'Partner Call',
      coachMood: 'encouraging',
    };
  }

  if (state.phase === 'cracking') {
    const isSecretPartner = !state.goingAlone && seat === state.partnerSeat;
    if (isSecretPartner) {
      return {
        headline: 'Recommended: No Crack (Secret Partner)',
        detail:
          'You are the Picker\'s secret partner—never crack your own side! Pass quietly so you don\'t reveal your identity.',
        recommendedAction: { type: 'no-crack' },
        highlightedCardIds: [],
        confidence: 'strong',
        tacticTag: 'Secret Partner',
        coachMood: 'neutral',
      };
    }
    if (seat !== state.pickerSeat && state.passedSeats.includes(seat)) {
      return {
        headline: 'Recommended: No Crack (Already Passed)',
        detail:
          'You already passed during picking, so you cannot crack the Picker on this hand.',
        recommendedAction: { type: 'no-crack' },
        highlightedCardIds: [],
        confidence: 'strong',
        tacticTag: 'Rules',
        coachMood: 'neutral',
      };
    }
    const shouldCrack = decideCrack(state, seat, COACH_PERSONALITY);
    const isRecrack = seat === state.pickerSeat;
    return {
      headline: shouldCrack
        ? isRecrack
          ? 'Recommended: Recrack (4x)!'
          : 'Recommended: Crack (2x)!'
        : isRecrack
          ? 'Recommended: Accept (No Recrack)'
          : 'Recommended: Pass on Cracking',
      detail: shouldCrack
        ? isRecrack
          ? 'You hold a true monster (3+ Queens & trump control)—recrack for 4x stakes!'
          : state.rules.playerCount === 3
            ? 'Strong 3-player defense—cracking with 2+ Queens and 5+ trumps beats the Picker long term.'
            : 'Strong defense—with 3+ Queens or 2 Queens + 4+ trumps, cracking pays off.'
        : isRecrack
          ? 'Accept 2x—against a defender crack, recracking with only 2 Queens usually loses unless you hold Q♣ and deep trump.'
          : state.rules.playerCount === 3
            ? 'Keep stakes standard—in 3-player, wait for 2+ Queens and 5+ trumps before cracking.'
            : 'Keep stakes standard—only crack with 3+ Queens or 2 Queens backed by 4+ trumps.',
      recommendedAction: { type: shouldCrack ? 'crack' : 'no-crack' },
      highlightedCardIds: [],
      confidence: 'moderate',
      tacticTag: 'Stakes',
      coachMood: shouldCrack ? 'excited' : 'neutral',
    };
  }

  if (state.phase === 'playing') {
    const legal = getLegalPlays(state, seat);
    const recommendedId = choosePlayCard(state, seat, COACH_PERSONALITY, () => 0.5);
    const card = getCard(recommendedId);

    if (legal.length === 1) {
      const isForcedUnder =
        state.calledCard?.isUnknown &&
        !state.calledSuitLed &&
        state.pickerSeat === seat &&
        card.id === state.calledCard.underCardId;
      const isForcedCalledCard =
        state.calledCard && card.id === state.calledCard.cardId;
      const isLeadOfCard = state.currentTrick.plays.length === 0;
      const onCalledSuitLead =
        !isLeadOfCard &&
        state.calledCard &&
        state.currentTrick.leadEffectiveSuit === state.calledCard.suit;
      return {
        headline: `Forced Play: ${formatCardShort(card)}`,
        detail: isForcedUnder && state.calledCard
          ? isLeadOfCard
            ? `Your final card is your Card Under (${formatCardShort(card)})—leading it calls ${formatSuitWithSymbol(state.calledCard.suit)} and cannot win the trick.`
            : onCalledSuitLead
              ? `You must play your Card Under (${formatCardShort(card)}) on the first lead of ${formatSuitWithSymbol(state.calledCard.suit)}—it goes under and cannot win the trick.`
              : `Your final card is your Card Under (${formatCardShort(card)})—it goes under and cannot win the trick.`
          : isForcedCalledCard && state.calledCard
            ? onCalledSuitLead
              ? `You must play the called ${state.calledCard.rank === '10' ? '10' : 'Ace'} on the first lead of its suit.`
              : 'This is your last remaining card in hand.'
            : 'This is your only legal play under Sheepshead follow-suit rules.',
        recommendedAction: { type: 'play', cardId: recommendedId },
        highlightedCardIds: [recommendedId],
        confidence: 'strong',
        tacticTag: 'Forced Play',
        coachMood: 'neutral',
      };
    }

    const trick = state.currentTrick;
    const knowledge = getPlayedCardKnowledge(state, seat, 'hard');
    const equivalentCards = getEquivalentLegalPlays(state, seat, card, legal);
    const equivalentIdSet = new Set(equivalentCards.map((c) => c.id));
    let detail = '';
    let tacticTag = 'Trick Play';
    let coachMood: AdviceSuggestion['coachMood'] = 'encouraging';

    if (state.isLeaster) {
      tacticTag = 'Leaster';
      detail =
        state.trickCounts[seat] === 0 && trick.points <= 4
          ? `In Leasters you need at least 1 trick with the fewest points—${formatCardShort(card)} keeps your point exposure minimal.`
          : `In Leasters, avoid taking points—${formatCardShort(card)} safely ducks or dumps points away from your total.`;
    } else if (trick.plays.length === 0) {
      const isLeadingUnderCard =
        !state.goingAlone &&
        !state.isLeaster &&
        state.calledCard?.isUnknown === true &&
        !state.calledSuitLed &&
        seat === state.pickerSeat &&
        card.id === state.calledCard.underCardId;
      if (isLeadingUnderCard && state.calledCard) {
        tacticTag = 'Flush Partner';
        coachMood = 'encouraging';
        detail = `Lead your Card Under (${formatCardShort(card)}) as ${formatSuitWithSymbol(state.calledCard.suit)} to draw out the called ${formatCardShort(state.calledCard.cardId)}—it goes under and cannot win the trick.`;
      } else if (card.isTrump) {
        const isPickerOpeningLowTrump =
          state.completedTricks.length === 0 &&
          seat === state.pickerSeat &&
          !state.goingAlone &&
          !state.partnerRevealed &&
          card.trumpOrder <= 8;
        const higherOut = getHigherAccountedCardsInSuit(card, knowledge.knownOutIds, hand);
        const cardIsBossTrump = isBossTrump(card, knowledge.knownOutIds, hand);
        if (knowledge.enemyTrumpsRemaining === 0) {
          tacticTag = 'Unbeatable Trump';
          coachMood = 'excited';
          detail = `All opposing trumps are already out—lead ${formatCardShort(card)} as an unbeatable winner.`;
        } else if (isPickerOpeningLowTrump) {
          tacticTag = 'Invite Partner';
          coachMood = 'excited';
          detail = `Lead low trump (${formatCardShort(card)}) on trick 1—forces defenders to spend big trumps and lets your secret partner step up.`;
        } else if (cardIsBossTrump && higherOut.length > 0) {
          tacticTag = 'Trump Lead';
          coachMood = seat === state.pickerSeat || seat === state.partnerSeat ? 'excited' : 'encouraging';
          detail = `With ${higherOut.map(formatCardShort).join(', ')} already out, ${formatCardShort(card)} is the highest trump left—lead it to bleed opponents' trumps and keep control.`;
        } else {
          tacticTag = 'Trump Lead';
          coachMood = seat === state.pickerSeat || seat === state.partnerSeat ? 'excited' : 'encouraging';
          detail =
            seat === state.pickerSeat || seat === state.partnerSeat
              ? `Lead ${formatCardShort(card)} to bleed opponents' trumps and secure control of the hand.`
              : `Lead ${formatCardShort(card)} to test trump strength safely.`;
        }
      } else if (isBossFailCard(card, knowledge.knownOutIds, hand)) {
        const higherOut = getHigherAccountedCardsInSuit(card, knowledge.knownOutIds, hand);
        const suitLabel = formatSuitWithSymbol(card.effectiveSuit as FailSuit);
        if (knowledge.enemyTrumpsRemaining === 0) {
          tacticTag = card.rank === 'A' ? 'Cash Ace' : 'Cash Boss';
          coachMood = 'excited';
          detail =
            higherOut.length > 0
              ? `With ${higherOut.map(formatCardShort).join(', ')} and all opposing trumps already out, ${formatCardShort(card)} (+${card.points} pts) is a guaranteed winner.`
              : `Cash ${formatCardShort(card)} (+${card.points} pts)—all opposing trumps are already out, so nobody can trump it.`;
        } else if (card.rank === 'A') {
          const voidSeats = getKnownVoidThreatSeats(state, seat, card.effectiveSuit, knowledge, false);
          const unseen = countUnseenFailCards(card.effectiveSuit as FailSuit, knowledge.knownOutIds, hand);
          tacticTag = 'Cash Ace';
          coachMood = voidSeats.length > 0 || unseen === 0 ? 'warning' : 'excited';
          detail =
            voidSeats.length > 0 || unseen === 0
              ? `Lead ${formatCardShort(card)}—your strongest available lead despite ${suitLabel} void risk.`
              : `Cash your ${formatCardShort(card)} (+11 pts) early before opponents become void and trump it.`;
        } else {
          tacticTag = 'Cash Boss';
          coachMood = 'excited';
          detail =
            higherOut.length > 0
              ? `With ${higherOut.map(formatCardShort).join(', ')} already out, ${formatCardShort(card)} (+${card.points} pts) is the highest ${suitLabel} left.`
              : `Lead ${formatCardShort(card)} (+${card.points} pts)—the highest ${suitLabel} left.`;
        }
      } else if (
        state.calledCard &&
        !state.calledSuitLed &&
        card.effectiveSuit === state.calledCard.suit
      ) {
        tacticTag = 'Flush Partner';
        detail = `Lead ${formatCardShort(card)} to bring out the called ${formatCardShort(state.calledCard.cardId)} and reveal the partner.`;
      } else {
        tacticTag = 'Low Lead';
        detail =
          card.points >= 4
            ? `Lead ${formatCardShort(card)} (${card.points} pts)—your least risky fail lead here.`
            : knowledge.enemyTrumpsRemaining === 0
              ? `Lead ${formatCardShort(card)} safely—all opposing trumps are already out.`
              : `Lead low fail (${formatCardShort(card)}) to force opponents to spend trump without risking pointers.`;
      }
    } else {
      const leadSuit = trick.leadEffectiveSuit!;
      const best = getTrickWinningPlay(trick)!;
      const beatsCurrent = comparePlayAgainstBest(card, best, leadSuit) > 0;
      const isPickerSide =
        seat === state.pickerSeat || (!state.goingAlone && seat === state.partnerSeat);
      const seatSeesGoingAlone = canSeatSeeGoingAlone(state, seat);
      const suspicionBefore =
        !state.isLeaster &&
        !seatSeesGoingAlone &&
        state.rules.playerCount === 5 &&
        !state.partnerRevealed
          ? getSuspicionBeforePlay(state, seat)
          : null;
      const isAmbiguousDefender =
        !isPickerSide &&
        !seatSeesGoingAlone &&
        state.rules.playerCount === 5 &&
        !state.partnerRevealed &&
        best.seat !== state.pickerSeat &&
        best.seat !== state.crackedBySeat &&
        !suspicionBefore?.[best.seat]?.isCleared;
      const bestIsPickerSide =
        best.seat === state.pickerSeat ||
        (!state.goingAlone && state.partnerRevealed && best.seat === state.partnerSeat);
      const friendlyWinning =
        !best.isCardUnder &&
        !isAmbiguousDefender &&
        ((isPickerSide && bestIsPickerSide) || (!isPickerSide && !bestIsPickerSide));

      const calledInfo = analyzeFirstCalledSuitTrick(state, seat);
      const calledShort = calledInfo ? formatCardShort(calledInfo.calledCardId) : '';
      const calledSuitLabel = calledInfo ? formatSuitWithSymbol(calledInfo.calledSuit) : '';
      const canBeatAny = legal.some((c) => comparePlayAgainstBest(c, best, leadSuit) > 0);
      const minLegalPoints = Math.min(...legal.map((c) => c.points));
      const hasLowerLegal = legal.some((c) => c.points < card.points);
      const forcedHighPointPlay = card.points >= 10 && minLegalPoints >= 10;
      const higherPointLegal = legal
        .filter((c) => c.points > card.points)
        .sort((a, b) => b.points - a.points);

      if (
        calledInfo &&
        calledInfo.pickerSideCannotTrumpBehind &&
        !calledInfo.trumpAlreadyPlayed &&
        card.isTrump
      ) {
        tacticTag = calledInfo.calledRank === '10' ? 'Trump Called 10' : 'Trump Called Ace';
        coachMood = 'excited';
        const calledClause = calledInfo.calledCardPendingBehind
          ? `${calledShort} is still out and must be played on this trick`
          : `${calledShort} is already on the table`;
        const totalGuar = calledInfo.guaranteedTrickPoints + card.points;
        const bankClause =
          card.suit === 'diamonds' && card.points >= 4
            ? `, banking your vulnerable ${formatCardShort(card)} (+${card.points} pts) for ${pluralize(totalGuar, 'guaranteed pt')}`
            : ` to lock up ${pluralize(totalGuar, 'guaranteed pt')}`;
        detail = `${calledClause} and neither the Picker nor Partner can trump ${calledSuitLabel}—${formatCardShort(card)} is 100% guaranteed to win this trick for Defenders${bankClause}.`;
      } else if (
        calledInfo &&
        calledInfo.pickerSideCannotTrumpBehind &&
        !calledInfo.trumpAlreadyPlayed &&
        calledInfo.calledCardPendingBehind
      ) {
        tacticTag = calledInfo.calledRank === '10' ? 'Duck Called 10' : 'Duck Called Ace';
        coachMood = 'encouraging';
        detail = `Called ${calledShort} is still out and must be played behind you—duck with ${formatCardShort(card)} rather than feeding points into it.`;
      } else if (
        calledInfo &&
        calledInfo.pickerSideCannotTrumpBehind &&
        calledInfo.trumpAlreadyPlayed &&
        card.points >= 4
      ) {
        const bestName = state.players[best.seat]?.name ?? `Seat ${best.seat + 1}`;
        tacticTag = 'Schmear';
        coachMood = 'excited';
        detail = `Schmear ${formatCardShort(card)} (+${card.points} pts)! ${bestName} already trumped and neither the Picker nor Partner can trump ${calledSuitLabel}, guaranteeing this trick for Defenders.`;
      } else if (
        calledInfo &&
        seat === state.pickerSeat &&
        calledInfo.calledCardPendingBehind &&
        !calledInfo.trumpAlreadyPlayed
      ) {
        if ((calledInfo.pickerPartnerGuaranteedBehind || hasLowerLegal) && card.points >= 4) {
          tacticTag = 'Schmear';
          coachMood = 'excited';
          detail = `Schmear ${formatCardShort(card)} (+${card.points} pts)! Your partner must play ${calledShort} behind you with no trump threat.`;
        } else {
          tacticTag = 'Protect Points';
          coachMood = 'encouraging';
          detail = `Your partner must play ${calledShort} behind you—play ${formatCardShort(card)} safely in case a Defender behind is void in ${calledSuitLabel} and trumps.`;
        }
      } else if (
        friendlyWinning &&
        beatsCurrent &&
        !card.isTrump &&
        isBossFailCard(card, knowledge.knownOutIds, hand)
      ) {
        const higherOut = getHigherAccountedCardsInSuit(card, knowledge.knownOutIds, hand);
        const bossClause =
          card.rank !== 'A' && higherOut.length > 0
            ? ` (with ${higherOut.map(formatCardShort).join(', ')} already out)`
            : '';
        tacticTag = 'Win Trick';
        coachMood = 'excited';
        detail = `Take control with ${formatCardShort(card)} (+${card.points} pts)${bossClause} so an opponent behind you can't steal your side's ${formatCardShort(best.card)}.`;
      } else if (friendlyWinning && card.points >= 10) {
        tacticTag = 'Schmear';
        coachMood = 'excited';
        detail = `Schmear ${formatCardShort(card)} (+${card.points} pts)! Your side is winning this trick, so feed points into it.`;
      } else if (!beatsCurrent && !friendlyWinning && card.points >= 10) {
        if (!canBeatAny && forcedHighPointPlay) {
          tacticTag = 'Forced Shed';
          coachMood = 'warning';
          detail =
            higherPointLegal.length > 0
              ? `Forced to give up points here—every legal card loses, so play ${formatCardShort(card)} (${card.points} pts) to save ${formatCardShort(higherPointLegal[0])} (${higherPointLegal[0].points} pts).`
              : `Forced to give up ${card.points} pts here—every legal card loses and no cheaper play is available.`;
        } else if (isAmbiguousDefender) {
          tacticTag = 'Caution';
          coachMood = 'warning';
          detail = `The partner is still unrevealed and you have no low card to duck—play ${formatCardShort(card)} (${card.points} pts) to minimize risk without spending a higher card.`;
        } else {
          tacticTag = 'Minimize Loss';
          coachMood = 'warning';
          detail = `No low card is available to duck—${formatCardShort(card)} (${card.points} pts) is your least costly losing play here.`;
        }
      } else if (isAmbiguousDefender && !beatsCurrent) {
        tacticTag = 'Caution';
        coachMood = 'warning';
        detail =
          card.points >= 4
            ? `The partner is still unrevealed—play ${formatCardShort(card)} (${card.points} pts), your cheapest available card, rather than risking heavier points on an unknown seat.`
            : `The partner is still unrevealed—duck cheaply with ${formatCardShort(card)} rather than risking points on an unknown seat.`;
      } else if (friendlyWinning) {
        const allySafety = assessAllyTrickSafety(state, seat, COACH_PERSONALITY);
        const heldFailPointers = legal
          .filter((c) => !c.isTrump && c.points > card.points && c.points >= 4)
          .sort((a, b) => b.points - a.points);
        if (
          allySafety &&
          !allySafety.safeWin &&
          !allySafety.canSchmearFail &&
          heldFailPointers.length > 0
        ) {
          tacticTag = 'Hold Schmear';
          coachMood = 'encouraging';
          const heldLabel = formatCardShort(heldFailPointers[0]);
          const playAction =
            card.points === 0
              ? `Play ${formatCardShort(card)} safely instead.`
              : `Play ${formatCardShort(card)} (${card.points} pts) to limit your risk.`;
          if (!best.card.isTrump) {
            const suitLabel = formatSuitWithSymbol(leadSuit as FailSuit);
            if (allySafety.blockReason === 'solo-picker-behind') {
              detail = `Hold your ${heldLabel}—the solo Picker still acts behind you and is likely void in ${suitLabel} to trump in. ${playAction}`;
            } else if (allySafety.blockReason === 'picker-behind') {
              detail = `Hold your ${heldLabel}—the Picker hasn't played yet and may be void in ${suitLabel} to trump in. ${playAction}`;
            } else if (
              allySafety.blockReason === 'threat-void-in-suit' ||
              allySafety.blockReason === 'suit-exhausted'
            ) {
              detail = `Hold your ${heldLabel}—an opponent behind you is void in ${suitLabel} and can trump this trick. ${playAction}`;
            } else if (allySafety.blockReason === 'repeat-fail-lead') {
              detail = `Hold your ${heldLabel}—${suitLabel} has already been played and an opponent behind you is likely void to trump in. ${playAction}`;
            } else if (allySafety.blockReason === 'non-boss-fail') {
              detail = `Hold your ${heldLabel}—a higher ${suitLabel} card is still out with opponents behind you. ${playAction}`;
            } else {
              detail = `Hold your ${heldLabel}—opponents still act behind you and could trump ${formatCardShort(best.card)}. ${playAction}`;
            }
          } else {
            if (allySafety.blockReason === 'solo-picker-behind') {
              detail = `Hold your ${heldLabel}—the solo Picker still acts behind you and could hold a higher trump to beat ${formatCardShort(best.card)}. ${playAction}`;
            } else if (allySafety.blockReason === 'picker-behind') {
              detail = `Hold your ${heldLabel}—the Picker hasn't played yet and could hold a higher trump to beat ${formatCardShort(best.card)}. ${playAction}`;
            } else {
              detail = `Hold your ${heldLabel}—higher trumps are still out with opponents acting behind you. ${playAction}`;
            }
          }
        } else if (beatsCurrent && card.isTrump && card.trumpOrder >= 7) {
          tacticTag = 'Take Control';
          coachMood = 'encouraging';
          detail =
            !knowledge.isLastToAct && knowledge.threatsBehind.length > 0
              ? `Take control with ${formatCardShort(card)}—${formatCardShort(best.card)} is vulnerable with opponents still acting behind you.`
              : `Overtake with ${formatCardShort(card)} to lock in control of the trick.`;
        } else {
          tacticTag = 'Conserve';
          detail =
            card.points === 4
              ? `Your side currently holds the trick—play ${formatCardShort(card)} (+4 pts) while conserving stronger cards.`
              : `Your side currently holds the trick—play ${formatCardShort(card)} cheaply to conserve stronger cards.`;
        }
      } else if (beatsCurrent) {
        const capturePts = trick.points + card.points;
        if (
          card.isTrump &&
          !best.card.isTrump &&
          card.suit === 'diamonds' &&
          card.points >= 4 &&
          (knowledge.isLastToAct ||
            knowledge.threatsBehind.length === 0 ||
            knowledge.noThreatBehindHasTrump)
        ) {
          const reasonClause = knowledge.isLastToAct
            ? 'as last to act'
            : knowledge.threatsBehind.length === 0
              ? 'with only your side left behind'
              : 'with no opposing trumps left behind';
          tacticTag = 'Bank Diamond';
          coachMood = 'excited';
          detail = `Win with ${formatCardShort(card)} (${reasonClause})—it safely banks +${card.points} pts for ${pluralize(capturePts, 'point')} total.`;
        } else {
          const higherOut =
            card.isTrump && !knowledge.isLastToAct && isBossTrump(card, knowledge.knownOutIds, hand)
              ? getHigherAccountedCardsInSuit(card, knowledge.knownOutIds, hand)
              : [];
          const hasStrictlyCheaperNonEquivWinner = legal.some(
            (c) =>
              !equivalentIdSet.has(c.id) &&
              comparePlayAgainstBest(c, best, leadSuit) > 0 &&
              compareCardsInTrick(card, c, leadSuit) > 0,
          );
          const winDescriptor =
            higherOut.length > 0
              ? `with ${higherOut.map(formatCardShort).join(', ')} already out, ${formatCardShort(card)} is the highest trump left`
              : hasStrictlyCheaperNonEquivWinner
                ? 'a strong trump'
                : 'the cheapest winning card';
          tacticTag = 'Win Trick';
          coachMood = capturePts >= 15 ? 'excited' : 'encouraging';
          detail =
            capturePts > 0
              ? `Take the trick with ${formatCardShort(card)}—${winDescriptor} to capture ${pluralize(capturePts, 'point')}.`
              : `Take the trick with ${formatCardShort(card)}—${winDescriptor} to secure the lead.`;
        }
      } else if (card.points >= 4) {
        tacticTag = 'Minimize Loss';
        detail = `Play ${formatCardShort(card)} (${card.points} pts)—your cheapest legal card here to protect stronger cards for later.`;
      } else {
        tacticTag = 'Duck Safely';
        detail = `Duck cheaply with ${formatCardShort(card)} to protect your Aces, 10s, and high trumps for a later trick.`;
      }
    }

    const headline =
      equivalentCards.length === 1
        ? `Suggested Play: ${formatCardShort(card)}`
        : equivalentCards.length === 2
          ? `Suggested Play: ${formatCardShort(equivalentCards[0])} or ${formatCardShort(equivalentCards[1])}`
          : `Suggested Play: ${formatCardShort(equivalentCards[0])} (or ${equivalentCards.slice(1).map(formatCardShort).join(' / ')})`;

    return {
      headline,
      detail,
      recommendedAction: { type: 'play', cardId: recommendedId },
      highlightedCardIds: equivalentCards.map((c) => c.id),
      confidence: 'moderate',
      tacticTag,
      coachMood,
    };
  }

  return null;
}
