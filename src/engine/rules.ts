import {
  ACE_CARD_IDS,
  countPoints,
  FAIL_SUITS,
  formatCardShort,
  formatSuitWithSymbol,
  MASTER_DECK,
  shuffleDeck,
  sortHand,
  SUIT_NAMES,
  SUIT_SYMBOLS,
  TEN_CARD_IDS,
} from './cards';
import {
  formatHandDealtLog,
  formatNameList,
  formatSubjectVerb,
  isSecondPerson,
  objectName,
  pluralize,
} from './grammar';
import {
  ActionLogEntry,
  BlitzType,
  CallOption,
  Card,
  CardId,
  EffectiveSuit,
  GameState,
  HandScoreBreakdown,
  HouseRules,
  PlayedCard,
  PlayerConfig,
  Trick,
} from './types';

import { DEFAULT_HOUSE_RULES } from './tableDefaults';
export { DEFAULT_HOUSE_RULES };

let logCounter = 1;
function makeLog(
  text: string,
  seat?: number,
  emphasis: ActionLogEntry['emphasis'] = 'normal',
): ActionLogEntry {
  return { id: `log-${logCounter++}`, text, seat, emphasis };
}

function appendLog(
  log: readonly ActionLogEntry[],
  entry: ActionLogEntry,
): ActionLogEntry[] {
  const next = [...log, entry];
  return next.length > 40 ? next.slice(next.length - 40) : next;
}

function nextSeat(seat: number, playerCount: number): number {
  return (seat + 1) % playerCount;
}

/**
 * Returns > 0 if `challenger` beats `currentBest`, else <= 0.
 */
export function compareCardsInTrick(
  challenger: Card,
  currentBest: Card,
  leadEffectiveSuit: EffectiveSuit,
): number {
  if (challenger.isTrump && !currentBest.isTrump) return 1;
  if (!challenger.isTrump && currentBest.isTrump) return -1;
  if (challenger.isTrump && currentBest.isTrump) {
    return challenger.trumpOrder - currentBest.trumpOrder;
  }
  const challengerFollows = challenger.effectiveSuit === leadEffectiveSuit;
  const bestFollows = currentBest.effectiveSuit === leadEffectiveSuit;
  if (challengerFollows && !bestFollows) return 1;
  if (!challengerFollows && bestFollows) return -1;
  if (challengerFollows && bestFollows) {
    return challenger.failOrder - currentBest.failOrder;
  }
  return -1;
}

/**
 * Compares a challenger card against the current best PlayedCard in a trick,
 * honoring the Unknown / Card Under rule (a Card Under can never win a trick,
 * and any non-Card-Under card beats a Card Under).
 */
export function comparePlayAgainstBest(
  challenger: Card,
  currentBest: PlayedCard,
  leadEffectiveSuit: EffectiveSuit,
  challengerIsCardUnder = false,
): number {
  if (challengerIsCardUnder) return -1;
  if (currentBest.isCardUnder) return 1;
  return compareCardsInTrick(challenger, currentBest.card, leadEffectiveSuit);
}

export function getTrickWinningPlay(trick: Trick): PlayedCard | null {
  if (trick.plays.length === 0) return null;
  const leadSuit = trick.leadEffectiveSuit ?? trick.plays[0].card.effectiveSuit;
  let best: PlayedCard | null = null;
  for (let i = 0; i < trick.plays.length; i++) {
    const play = trick.plays[i];
    if (play.isCardUnder) continue;
    if (!best || compareCardsInTrick(play.card, best.card, leadSuit) > 0) {
      best = play;
    }
  }
  return best ?? trick.plays[0];
}

function createEmptyTrick(number: number, leadSeat: number): Trick {
  return {
    number,
    leadSeat,
    leadEffectiveSuit: null,
    plays: [],
    winnerSeat: null,
    points: 0,
  };
}

const HIGH_QUEENS_BLITZ_CARDS: readonly [CardId, CardId] = ['Q-clubs', 'Q-spades'];
const LOW_QUEENS_BLITZ_CARDS: readonly [CardId, CardId] = ['Q-hearts', 'Q-diamonds'];

export function getBlitzCardsForType(blitzType: BlitzType): CardId[] {
  return blitzType === 'high-queens'
    ? [...HIGH_QUEENS_BLITZ_CARDS]
    : [...LOW_QUEENS_BLITZ_CARDS];
}

export function formatBlitzPairLabel(blitzType: BlitzType): string {
  return blitzType === 'high-queens' ? 'Q♣ Q♠' : 'Q♥ Q♦';
}

export function formatBlitzDisplayName(blitzType: BlitzType): string {
  return blitzType === 'high-queens'
    ? 'High Queens (Q♣ Q♠)'
    : 'Low Queens (Q♥ Q♦)';
}

/**
 * Returns the Blitz types a player is legally eligible to declare on pick
 * given their dealt hand and active table rules.
 */
export function getBlitzOptionsForHand(
  hand: readonly Card[],
  rules: HouseRules,
): BlitzType[] {
  if (rules.blitzRule === 'none') return [];
  const options: BlitzType[] = [];
  const hasClubsQ = hand.some((c) => c.id === 'Q-clubs');
  const hasSpadesQ = hand.some((c) => c.id === 'Q-spades');
  if (hasClubsQ && hasSpadesQ) {
    options.push('high-queens');
  }
  if (rules.blitzRule === 'both-queens') {
    const hasHeartsQ = hand.some((c) => c.id === 'Q-hearts');
    const hasDiamondsQ = hand.some((c) => c.id === 'Q-diamonds');
    if (hasHeartsQ && hasDiamondsQ) {
      options.push('low-queens');
    }
  }
  return options;
}

/**
 * Returns true if `hand` qualifies for the "No Ace, No Face, No Trump" misdeal rule:
 * contains zero Aces, zero face cards (K, Q, J), and zero trump (all Q, J, and ♦).
 * Equivalently: every card is a fail 7, 8, 9, or 10.
 */
export function isNoAceNoFaceNoTrumpHand(hand: readonly Card[]): boolean {
  if (hand.length === 0) return false;
  return hand.every(
    (c) =>
      !c.isTrump &&
      c.rank !== 'A' &&
      c.rank !== 'K' &&
      c.rank !== 'Q' &&
      c.rank !== 'J',
  );
}

/**
 * Finds the first seat (starting from `firstToAct` clockwise) holding a
 * "No Ace, No Face, No Trump" hand, or `null` if none qualifies.
 */
export function findNoAceNoFaceNoTrumpSeat(
  hands: readonly (readonly Card[])[],
  firstToAct = 0,
): number | null {
  const count = hands.length;
  if (count === 0) return null;
  for (let offset = 0; offset < count; offset++) {
    const seat = (firstToAct + offset) % count;
    if (isNoAceNoFaceNoTrumpHand(hands[seat])) {
      return seat;
    }
  }
  return null;
}

export function startNewHand(params: {
  players: PlayerConfig[];
  rules: HouseRules;
  dealerSeat?: number;
  handNumber?: number;
  scores?: number[];
  doublerMultiplier?: number;
  rng?: () => number;
  customDeal?: { hands: Card[][]; blind: Card[] };
}): GameState {
  const {
    players,
    rules,
    dealerSeat = 0,
    handNumber = 1,
    doublerMultiplier = 1,
    rng,
    customDeal,
  } = params;
  const count = rules.playerCount;
  if (players.length !== count) {
    throw new Error(`Expected ${count} players, got ${players.length}`);
  }
  const scores =
    params.scores && params.scores.length === count
      ? [...params.scores]
      : Array(count).fill(0);

  let hands: Card[][];
  let blind: Card[];

  if (customDeal) {
    hands = customDeal.hands.map((h) => sortHand(h));
    blind = [...customDeal.blind];
  } else {
    const deck = shuffleDeck(MASTER_DECK, rng);
    const cardsPerPlayer = count === 5 ? 6 : 10;
    hands = [];
    let cursor = 0;
    for (let i = 0; i < count; i++) {
      hands.push(sortHand(deck.slice(cursor, cursor + cardsPerPlayer)));
      cursor += cardsPerPlayer;
    }
    blind = deck.slice(cursor, cursor + 2);
  }

  const firstToAct = nextSeat(dealerSeat, count);
  const baseState: GameState = {
    handNumber,
    dealerSeat,
    doublerMultiplier,
    rules,
    players,
    hands,
    blind,
    buried: [],
    phase: 'picking',
    turnSeat: firstToAct,
    passedSeats: [],
    pickerSeat: null,
    partnerSeat: null,
    partnerRevealed: false,
    goingAlone: false,
    isLeaster: false,
    calledCard: null,
    calledPartnerCardId: null,
    calledSuitLed: false,
    crackingQueue: [],
    crackedBySeat: null,
    recracked: false,
    blitzedBySeat: null,
    blitzType: null,
    blitzCards: [],
    currentTrick: createEmptyTrick(1, firstToAct),
    completedTricks: [],
    trickPoints: Array(count).fill(0),
    trickCounts: Array(count).fill(0),
    scores,
    lastHandResult: null,
    actionLog: [
      makeLog(
        formatHandDealtLog(
          handNumber,
          players[dealerSeat].name,
          players[firstToAct].name,
          doublerMultiplier,
        ),
        dealerSeat,
        doublerMultiplier > 1 ? 'highlight' : 'normal',
      ),
    ],
  };

  if (rules.allowNoAceNoFaceNoTrump) {
    const misdealSeat = findNoAceNoFaceNoTrumpSeat(hands, firstToAct);
    if (misdealSeat !== null) {
      const misdealPlayer = players[misdealSeat];
      const handLabel = hands[misdealSeat].map(formatCardShort).join(' ');
      const reasons = [
        `${formatSubjectVerb(misdealPlayer.name, 'were', 'was')} dealt No Ace, No Face, No Trump (${handLabel}) — automatic misdeal & redeal.`,
      ];
      if (doublerMultiplier > 1) {
        reasons.push(`${doublerMultiplier}x Doubler stakes carry over to the next hand.`);
      }
      const breakdown: HandScoreBreakdown = {
        isLeaster: false,
        isDoublerRedeal: false,
        isMisdealRedeal: true,
        misdealBySeat: misdealSeat,
        pickerWon: false,
        pickerPoints: 0,
        defenderPoints: 0,
        buryPoints: 0,
        pickerTricks: 0,
        defenderTricks: 0,
        multiplier: doublerMultiplier,
        reasons,
        seatDeltas: Array(count).fill(0),
        leasterWinnerSeats: [],
        leasterSeatPoints: Array(count).fill(0),
        leasterSeatTricks: Array(count).fill(0),
      };
      return {
        ...baseState,
        phase: 'hand-over',
        partnerRevealed: true,
        lastHandResult: breakdown,
        actionLog: appendLog(
          baseState.actionLog,
          makeLog(reasons[0], misdealSeat, 'warn'),
        ),
      };
    }
  }

  return baseState;
}

/**
 * Returns true if the Picker's `goingAlone` status is publicly known to the table.
 * In 5-player Jack of Diamonds mode, holding or burying J♦ is a secret solo until
 * the Picker plays J♦ or the hand ends.
 */
export function isGoingAlonePublic(
  state: Pick<GameState, 'goingAlone' | 'partnerRevealed' | 'phase' | 'rules'>,
): boolean {
  if (!state.goingAlone) return false;
  if (state.rules.playerCount !== 5 || state.rules.partnerRule !== 'jack-of-diamonds') {
    return true;
  }
  return state.partnerRevealed || state.phase === 'hand-over';
}

/**
 * Returns true if `viewerSeat` is allowed to know that the Picker is going alone.
 * The Picker always knows they hold/buried J♦; others learn only once public.
 */
export function canSeatSeeGoingAlone(
  state: Pick<GameState, 'goingAlone' | 'partnerRevealed' | 'phase' | 'rules' | 'pickerSeat'>,
  viewerSeat: number,
): boolean {
  if (!state.goingAlone) return false;
  if (isGoingAlonePublic(state)) return true;
  return viewerSeat >= 0 && state.pickerSeat === viewerSeat;
}

/**
 * Returns all fail (non-trump) cards in `hand` that are legally eligible
 * to be placed face-down as the Picker's Card Under.
 */
export function getLegalUnderCards(hand: readonly Card[]): Card[] {
  return hand.filter((c) => !c.isTrump);
}

/**
 * Selects the default Card Under for a human player following
 * sheepsheadclub.com/card-under.html advice: the cheapest fail card
 * (lowest points first, then lowest fail rank: 7 < 8 < 9 < K < 10 < A).
 * Returns null if `hand` contains no fail cards.
 */
export function chooseDefaultUnderCard(hand: readonly Card[]): CardId | null {
  const failCards = getLegalUnderCards(hand);
  if (failCards.length === 0) return null;
  const sorted = [...failCards].sort(
    (a, b) => a.points - b.points || a.failOrder - b.failOrder,
  );
  return sorted[0].id;
}

export function getCallableOptions(
  hand: readonly Card[],
  rules: HouseRules,
  buried: readonly Card[] = [],
): CallOption[] {
  const options: CallOption[] = [];

  if (rules.playerCount !== 5) {
    return [
      {
        type: 'alone',
        label: 'Play vs. Defenders',
        description: '3-player Sheepshead is always Picker vs. 2 Defenders.',
      },
    ];
  }

  if (rules.partnerRule === 'jack-of-diamonds') {
    return [];
  }

  // Called Ace mode: find fail suits where picker holds a fail hold card AND lacks the Ace (in hand or bury)
  for (const suit of FAIL_SUITS) {
    const aceId = ACE_CARD_IDS[suit];
    const hasAce = hand.some((c) => c.id === aceId) || buried.some((c) => c.id === aceId);
    const hasFailInSuit = hand.some((c) => c.effectiveSuit === suit);
    if (!hasAce && hasFailInSuit) {
      options.push({
        type: 'call',
        suit,
        rank: 'A',
        cardId: aceId,
        label: `Call A${SUIT_SYMBOLS[suit]}`,
        description: `Holder of the Ace of ${SUIT_NAMES[suit]} becomes your secret partner.`,
      });
    }
  }

  const holdsAllThreeFailAces = FAIL_SUITS.every(
    (suit) =>
      hand.some((c) => c.id === ACE_CARD_IDS[suit]) ||
      buried.some((c) => c.id === ACE_CARD_IDS[suit]),
  );

  // Call-10 fallback: ONLY allowed when picker holds ALL 3 fail Aces (hand + bury)
  if (options.length === 0 && rules.allowCallTen && holdsAllThreeFailAces) {
    for (const suit of FAIL_SUITS) {
      const aceId = ACE_CARD_IDS[suit];
      const tenId = TEN_CARD_IDS[suit];
      const hasAceInHand = hand.some((c) => c.id === aceId);
      const hasTen = hand.some((c) => c.id === tenId) || buried.some((c) => c.id === tenId);
      if (hasAceInHand && !hasTen) {
        options.push({
          type: 'call',
          suit,
          rank: '10',
          cardId: tenId,
          label: `Call 10${SUIT_SYMBOLS[suit]}`,
          description: `You hold all 3 fail Aces—call the 10 of ${SUIT_NAMES[suit]} as your partner.`,
        });
      }
    }
  }

  // Unknown / Card Under house rule: when picker does NOT hold all 3 fail Aces, has no standard
  // callable Ace, and holds at least 1 fail card to place face-down (all-trump must go alone).
  const hasFailCardToPutUnder = hand.some((c) => !c.isTrump);
  if (
    options.length === 0 &&
    rules.allowUnknown &&
    !holdsAllThreeFailAces &&
    hasFailCardToPutUnder
  ) {
    for (const suit of FAIL_SUITS) {
      const aceId = ACE_CARD_IDS[suit];
      const hasAce = hand.some((c) => c.id === aceId) || buried.some((c) => c.id === aceId);
      const hasFailInSuit = hand.some((c) => c.effectiveSuit === suit);
      if (!hasAce && !hasFailInSuit) {
        options.push({
          type: 'call',
          suit,
          rank: 'A',
          cardId: aceId,
          isUnknown: true,
          label: `Call A${SUIT_SYMBOLS[suit]} (Unknown)`,
          description: `Void in ${SUIT_NAMES[suit]} — call A${SUIT_SYMBOLS[suit]} and place 1 fail card face-down as your Card Under.`,
        });
      }
    }
  }

  options.push({
    type: 'alone',
    label: 'Go It Alone',
    description: 'Play 1 vs. 4 for 4x stakes—no partner!',
  });

  return options;
}

type BuryGoAloneReason = 'no-fail-cards' | 'no-callable-partner' | 'holding-jack-diamonds';

export interface BuryGoAloneWarning {
  forcesGoAlone: boolean;
  reason: BuryGoAloneReason | null;
  remainingFailCount: number;
  canAvoidGoAlone: boolean;
  canUseUnknownRule?: boolean;
  canUseCallTenRule?: boolean;
}

export interface PrePickGoAloneWarning {
  forcesGoAlone: boolean;
  reason: BuryGoAloneReason | null;
  /** True only when the blind cannot possibly introduce a callable partner (e.g., holding J♦ in J♦ mode). */
  isCertain: boolean;
  holdsAllThreeFailAces: boolean;
  hasJackDiamonds: boolean;
  canUseUnknownRule: boolean;
  canUseCallTenRule: boolean;
}

/**
 * Checks a pre-pick 6-card hand in 5-player mode (Called Ace or Jack of Diamonds)
 * before picking up the blind to warn when no partner is currently callable.
 * In Called Ace mode the 2-card blind might still supply a callable card, so `isCertain` is false.
 */
export function analyzePrePickGoAloneWarning(
  hand: readonly Card[],
  rules: HouseRules,
): PrePickGoAloneWarning {
  if (rules.playerCount !== 5) {
    return {
      forcesGoAlone: false,
      reason: null,
      isCertain: false,
      holdsAllThreeFailAces: false,
      hasJackDiamonds: false,
      canUseUnknownRule: false,
      canUseCallTenRule: false,
    };
  }

  if (rules.partnerRule === 'jack-of-diamonds') {
    const hasJD = hand.some((c) => c.id === 'J-diamonds');
    return {
      forcesGoAlone: hasJD,
      reason: hasJD ? 'holding-jack-diamonds' : null,
      isCertain: hasJD,
      holdsAllThreeFailAces: false,
      hasJackDiamonds: hasJD,
      canUseUnknownRule: false,
      canUseCallTenRule: false,
    };
  }

  const initialFailCount = hand.filter((c) => !c.isTrump).length;
  const holdsAllThreeFailAces = FAIL_SUITS.every((s) =>
    hand.some((c) => c.id === ACE_CARD_IDS[s]),
  );
  const hasCallableNow = getCallableOptions(hand, rules).some((opt) => opt.type !== 'alone');

  if (hasCallableNow) {
    return {
      forcesGoAlone: false,
      reason: null,
      isCertain: false,
      holdsAllThreeFailAces,
      hasJackDiamonds: false,
      canUseUnknownRule: false,
      canUseCallTenRule: false,
    };
  }

  const canUseUnknownRule =
    !rules.allowUnknown && !holdsAllThreeFailAces && initialFailCount > 0;
  const canUseCallTenRule =
    !rules.allowCallTen &&
    holdsAllThreeFailAces &&
    FAIL_SUITS.some((s) => !hand.some((c) => c.id === TEN_CARD_IDS[s]));

  return {
    forcesGoAlone: true,
    reason: initialFailCount === 0 ? 'no-fail-cards' : 'no-callable-partner',
    isCertain: false,
    holdsAllThreeFailAces,
    hasJackDiamonds: false,
    canUseUnknownRule,
    canUseCallTenRule,
  };
}

/**
 * Checks whether burying `buryCardIds` from `hand` in 5-player mode (Called Ace or Jack of Diamonds)
 * leaves the picker with no callable partner, forcing them to Go It Alone (1 vs. 4, 4x stakes).
 */
export function analyzeBuryGoAloneWarning(
  hand: readonly Card[],
  buryCardIds: readonly CardId[],
  rules: HouseRules,
): BuryGoAloneWarning {
  const initialFailCount = hand.filter((c) => !c.isTrump).length;

  if (rules.playerCount !== 5) {
    return {
      forcesGoAlone: false,
      reason: null,
      remainingFailCount: initialFailCount,
      canAvoidGoAlone: true,
    };
  }

  if (buryCardIds.length !== 2 || buryCardIds[0] === buryCardIds[1]) {
    return {
      forcesGoAlone: false,
      reason: null,
      remainingFailCount: initialFailCount,
      canAvoidGoAlone: true,
    };
  }

  const burySet = new Set(buryCardIds);
  const buried: Card[] = [];
  const remaining: Card[] = [];
  for (const card of hand) {
    if (burySet.has(card.id)) {
      buried.push(card);
    } else {
      remaining.push(card);
    }
  }

  if (buried.length !== 2) {
    return {
      forcesGoAlone: false,
      reason: null,
      remainingFailCount: initialFailCount,
      canAvoidGoAlone: true,
    };
  }

  const remainingFailCount = remaining.filter((c) => !c.isTrump).length;

  if (rules.partnerRule === 'jack-of-diamonds') {
    const hasJD = hand.some((c) => c.id === 'J-diamonds');
    if (hasJD) {
      return {
        forcesGoAlone: true,
        reason: 'holding-jack-diamonds',
        remainingFailCount,
        canAvoidGoAlone: false,
      };
    }
    return {
      forcesGoAlone: false,
      reason: null,
      remainingFailCount,
      canAvoidGoAlone: true,
    };
  }

  const hasCallablePartner = getCallableOptions(remaining, rules, buried).some(
    (opt) => opt.type !== 'alone',
  );

  if (hasCallablePartner) {
    return {
      forcesGoAlone: false,
      reason: null,
      remainingFailCount,
      canAvoidGoAlone: true,
    };
  }

  let canAvoidGoAlone = false;
  for (let i = 0; i < hand.length && !canAvoidGoAlone; i++) {
    for (let j = i + 1; j < hand.length; j++) {
      const altBuried = [hand[i], hand[j]];
      const altRemaining = hand.filter((_, idx) => idx !== i && idx !== j);
      if (
        getCallableOptions(altRemaining, rules, altBuried).some(
          (opt) => opt.type !== 'alone',
        )
      ) {
        canAvoidGoAlone = true;
        break;
      }
    }
  }

  const holdsAllThreeFailAces = FAIL_SUITS.every((s) =>
    hand.some((c) => c.id === ACE_CARD_IDS[s]),
  );
  const canUseUnknownRule =
    !rules.allowUnknown && !holdsAllThreeFailAces && remainingFailCount > 0;
  const canUseCallTenRule =
    !rules.allowCallTen &&
    holdsAllThreeFailAces &&
    FAIL_SUITS.some((s) => !hand.some((c) => c.id === TEN_CARD_IDS[s]));

  return {
    forcesGoAlone: true,
    reason: remainingFailCount === 0 ? 'no-fail-cards' : 'no-callable-partner',
    remainingFailCount,
    canAvoidGoAlone,
    canUseUnknownRule,
    canUseCallTenRule,
  };
}

/**
 * Returns the sole 'alone' CallOption when `state` is in the 'calling' phase for `seat`
 * and no partner card is callable (so Going It Alone is the only legal call); otherwise null.
 */
export function getForcedSoloCallOption(
  state: GameState,
  seat: number,
): CallOption | null {
  if (state.phase !== 'calling' || state.turnSeat !== seat) return null;
  const options = getCallableOptions(state.hands[seat], state.rules, state.buried);
  return options.length === 1 && options[0].type === 'alone' ? options[0] : null;
}

export function applyPickDecision(
  state: GameState,
  seat: number,
  pick: boolean,
  blitz?: BlitzType,
): GameState {
  if (state.phase !== 'picking' || state.turnSeat !== seat) {
    throw new Error(`Invalid pick decision by seat ${seat} in phase ${state.phase}`);
  }
  const player = state.players[seat];
  const count = state.rules.playerCount;

  if (blitz !== undefined) {
    if (!pick) {
      throw new Error('Cannot declare a Blitz when passing');
    }
    const allowedBlitz = getBlitzOptionsForHand(state.hands[seat], state.rules);
    if (!allowedBlitz.includes(blitz)) {
      throw new Error(`Hand is not eligible for Blitz (${blitz})`);
    }
  }

  if (pick) {
    const newHands = state.hands.map((h, i) =>
      i === seat ? sortHand([...h, ...state.blind]) : h,
    );
    const blitzCards = blitz ? getBlitzCardsForType(blitz) : [];
    const pickVerb = isSecondPerson(player.name) ? 'pick' : 'picks';
    const pickLogText = blitz
      ? `${formatSubjectVerb(player.name, 'BLITZ', 'BLITZES')} with ${formatBlitzDisplayName(blitz)} & ${pickVerb} up the blind! (2x stakes)`
      : `${formatSubjectVerb(player.name, 'pick', 'picks')} up the blind!`;
    return {
      ...state,
      hands: newHands,
      pickerSeat: seat,
      phase: 'burying',
      turnSeat: seat,
      blitzedBySeat: blitz ? seat : null,
      blitzType: blitz ?? null,
      blitzCards,
      actionLog: appendLog(
        state.actionLog,
        makeLog(pickLogText, seat, blitz ? 'warn' : 'highlight'),
      ),
    };
  }

  const passedSeats = [...state.passedSeats, seat];
  const log = appendLog(
    state.actionLog,
    makeLog(`${formatSubjectVerb(player.name, 'pass', 'passes')}.`, seat),
  );

  if (passedSeats.length >= count) {
    // Everyone passed!
    if (state.rules.allPassRule === 'doublers') {
      const nextMult = Math.min(state.doublerMultiplier * 2, 8);
      const breakdown: HandScoreBreakdown = {
        isLeaster: false,
        isDoublerRedeal: true,
        pickerWon: false,
        pickerPoints: 0,
        defenderPoints: 0,
        buryPoints: 0,
        pickerTricks: 0,
        defenderTricks: 0,
        multiplier: nextMult,
        reasons: [`Everyone passed! Next hand plays as a ${nextMult}x Doubler.`],
        seatDeltas: Array(count).fill(0),
        leasterWinnerSeats: [],
        leasterSeatPoints: Array(count).fill(0),
        leasterSeatTricks: Array(count).fill(0),
      };
      return {
        ...state,
        passedSeats,
        phase: 'hand-over',
        doublerMultiplier: nextMult,
        lastHandResult: breakdown,
        actionLog: appendLog(
          log,
          makeLog(`All players passed — Doubler! Next hand is ${nextMult}x.`, undefined, 'warn'),
        ),
      };
    }

    // Leasters!
    const leadSeat = nextSeat(state.dealerSeat, count);
    return {
      ...state,
      passedSeats,
      isLeaster: true,
      phase: 'playing',
      turnSeat: leadSeat,
      currentTrick: createEmptyTrick(1, leadSeat),
      actionLog: appendLog(
        log,
        makeLog(
          `All players passed — Leaster! Take at least 1 trick with the fewest points. The blind goes to the last trick winner.`,
          undefined,
          'warn',
        ),
      ),
    };
  }

  return {
    ...state,
    passedSeats,
    turnSeat: nextSeat(seat, count),
    actionLog: log,
  };
}

export function applyBury(
  state: GameState,
  seat: number,
  buryCardIds: [CardId, CardId],
): GameState {
  if (state.phase !== 'burying' || state.pickerSeat !== seat) {
    throw new Error(`Invalid bury by seat ${seat}`);
  }
  if (buryCardIds[0] === buryCardIds[1]) {
    throw new Error('Cannot bury the same card twice');
  }
  const hand = state.hands[seat];
  const burySet = new Set(buryCardIds);
  const buried = hand.filter((c) => burySet.has(c.id));
  if (buried.length !== 2) {
    throw new Error('Buried cards must both be in picker hand');
  }
  const remaining = sortHand(hand.filter((c) => !burySet.has(c.id)));
  const newHands = state.hands.map((h, i) => (i === seat ? remaining : h));
  const log = appendLog(
    state.actionLog,
    makeLog(`${formatSubjectVerb(state.players[seat].name, 'bury', 'buries')} 2 cards.`, seat),
  );

  const leadSeat = nextSeat(state.dealerSeat, state.rules.playerCount);

  // 3-player mode skips calling completely
  if (state.rules.playerCount === 3) {
    return beginPostCallPhase(
      {
        ...state,
        hands: newHands,
        buried,
        goingAlone: true,
        partnerSeat: null,
        partnerRevealed: true,
        actionLog: log,
      },
      leadSeat,
    );
  }

  // 5-player Jack of Diamonds mode: no calling/announcing phase.
  // The holder of J♦ is automatically the secret partner; if the Picker holds or buries J♦,
  // they are secretly Going It Alone until J♦ is played or the hand ends.
  if (state.rules.partnerRule === 'jack-of-diamonds') {
    const partnerSeat = newHands.findIndex(
      (h, idx) => idx !== seat && h.some((c) => c.id === 'J-diamonds'),
    );
    return beginPostCallPhase(
      {
        ...state,
        hands: newHands,
        buried,
        goingAlone: partnerSeat < 0,
        partnerSeat: partnerSeat >= 0 ? partnerSeat : null,
        partnerRevealed: false,
        calledCard: null,
        calledPartnerCardId: 'J-diamonds',
        actionLog: log,
      },
      leadSeat,
    );
  }

  // 5-player Called Ace mode
  return {
    ...state,
    hands: newHands,
    buried,
    phase: 'calling',
    turnSeat: seat,
    actionLog: log,
  };
}

export function applyCallDecision(
  state: GameState,
  seat: number,
  option: CallOption,
): GameState {
  if (state.phase !== 'calling' || state.pickerSeat !== seat) {
    throw new Error(`Invalid call decision by seat ${seat}`);
  }
  const legalOptions = getCallableOptions(state.hands[seat], state.rules, state.buried);
  const matched = legalOptions.find((opt) => {
    if (opt.type !== option.type) return false;
    if (opt.type === 'alone') return true;
    if (option.type !== 'call') return false;
    return (
      opt.cardId === option.cardId &&
      opt.suit === option.suit &&
      opt.rank === option.rank &&
      Boolean(opt.isUnknown) === Boolean(option.isUnknown)
    );
  });
  if (!matched) {
    throw new Error(`Illegal call option: ${option.label}`);
  }

  const player = state.players[seat];
  const leadSeat = nextSeat(state.dealerSeat, state.rules.playerCount);

  if (matched.type === 'alone') {
    return beginPostCallPhase(
      {
        ...state,
        goingAlone: true,
        partnerSeat: null,
        partnerRevealed: true,
        calledCard: null,
        calledPartnerCardId: null,
        actionLog: appendLog(
          state.actionLog,
          makeLog(`${formatSubjectVerb(player.name, 'are', 'is')} GOING IT ALONE! (1 vs. 4)`, seat, 'highlight'),
        ),
      },
      leadSeat,
    );
  }

  // Standard Called Ace (or Called 10 / Unknown) — construct calledCard from canonical `matched`
  const underCardId = option.type === 'call' ? option.underCardId : undefined;
  if (matched.isUnknown) {
    const underCard = underCardId
      ? state.hands[seat].find((c) => c.id === underCardId)
      : undefined;
    if (!underCard || underCard.isTrump) {
      throw new Error(
        `Unknown call ${matched.label} requires a fail card from hand as Card Under`,
      );
    }
  }

  const partnerSeat = state.hands.findIndex(
    (h, idx) => idx !== seat && h.some((c) => c.id === matched.cardId),
  );
  const calledCard = {
    suit: matched.suit,
    rank: matched.rank,
    cardId: matched.cardId,
    ...(matched.isUnknown
      ? { isUnknown: true, underCardId }
      : {}),
  };

  return beginPostCallPhase(
    {
      ...state,
      goingAlone: partnerSeat < 0,
      partnerSeat: partnerSeat >= 0 ? partnerSeat : null,
      partnerRevealed: partnerSeat < 0,
      calledCard,
      calledPartnerCardId: matched.cardId,
      actionLog: appendLog(
        state.actionLog,
        makeLog(
          matched.isUnknown
            ? `${formatSubjectVerb(player.name, 'call', 'calls')} ${formatCardShort(matched.cardId)} (${SUIT_NAMES[matched.suit]}) — Unknown (card under).`
            : `${formatSubjectVerb(player.name, 'call', 'calls')} ${formatCardShort(matched.cardId)} (${SUIT_NAMES[matched.suit]}).`,
          seat,
          'highlight',
        ),
      ),
    },
    leadSeat,
  );
}

function beginPostCallPhase(state: GameState, leadSeat: number): GameState {
  if (state.rules.allowCracking && state.pickerSeat !== null) {
    const count = state.rules.playerCount;
    const queue: number[] = [];
    let cursor = nextSeat(state.pickerSeat, count);
    while (cursor !== state.pickerSeat) {
      if (!state.passedSeats.includes(cursor)) {
        queue.push(cursor);
      }
      cursor = nextSeat(cursor, count);
    }
    if (queue.length > 0) {
      return {
        ...state,
        phase: 'cracking',
        crackingQueue: queue,
        turnSeat: queue[0],
        currentTrick: createEmptyTrick(1, leadSeat),
      };
    }
  }

  return {
    ...state,
    phase: 'playing',
    turnSeat: leadSeat,
    currentTrick: createEmptyTrick(1, leadSeat),
  };
}

export function applyCrackDecision(
  state: GameState,
  seat: number,
  crack: boolean,
): GameState {
  if (state.phase !== 'cracking' || state.turnSeat !== seat) {
    throw new Error(`Invalid crack decision by seat ${seat}`);
  }
  const player = state.players[seat];
  const leadSeat = nextSeat(state.dealerSeat, state.rules.playerCount);

  // Picker responding with Recrack?
  if (seat === state.pickerSeat) {
    const log = appendLog(
      state.actionLog,
      crack
        ? makeLog(`${formatSubjectVerb(player.name, 'RECRACK!', 'RECRACKS!')} Stakes are 4x!`, seat, 'warn')
        : makeLog(`${formatSubjectVerb(player.name, 'accept', 'accepts')} the crack (2x stakes).`, seat),
    );
    return {
      ...state,
      recracked: crack,
      crackingQueue: [],
      phase: 'playing',
      turnSeat: leadSeat,
      currentTrick: createEmptyTrick(1, leadSeat),
      actionLog: log,
    };
  }

  // Defender cracking (secret partner is never permitted to crack their own Picker)
  if (crack && !state.goingAlone && seat === state.partnerSeat) {
    throw new Error('Secret partner cannot crack the Picker');
  }
  if (crack && state.passedSeats.includes(seat)) {
    throw new Error('A player who passed cannot crack');
  }
  if (crack && state.pickerSeat !== null) {
    return {
      ...state,
      crackedBySeat: seat,
      crackingQueue: [state.pickerSeat],
      turnSeat: state.pickerSeat,
      actionLog: appendLog(
        state.actionLog,
        makeLog(`${formatSubjectVerb(player.name, 'CRACK!', 'CRACKS!')} Stakes doubled!`, seat, 'warn'),
      ),
    };
  }

  const remaining = state.crackingQueue.slice(1);
  if (remaining.length === 0) {
    return {
      ...state,
      crackingQueue: [],
      phase: 'playing',
      turnSeat: leadSeat,
      currentTrick: createEmptyTrick(1, leadSeat),
    };
  }

  return {
    ...state,
    crackingQueue: remaining,
    turnSeat: remaining[0],
  };
}

function evaluateLegalPlays(
  state: GameState,
  seat: number,
  collectReasons: boolean,
): { legal: Card[]; reasons: Partial<Record<CardId, string>> } {
  const hand = state.hands[seat];
  const reasons: Partial<Record<CardId, string>> = {};
  if (!hand || hand.length === 0) return { legal: [], reasons };
  if (hand.length === 1) return { legal: hand, reasons };

  const trick = state.currentTrick;
  const isLeading = trick.plays.length === 0;
  const leadSuit = trick.leadEffectiveSuit;
  const leadCard = trick.plays[0]?.card;

  const called = !state.goingAlone && !state.isLeaster ? state.calledCard : null;
  const calledActive = called !== null && !state.calledSuitLed;
  const isPartnerHoldingCalled =
    calledActive && seat === state.partnerSeat && hand.some((c) => c.id === called.cardId);
  const isPickerWithCalled = calledActive && seat === state.pickerSeat;

  const calledShort = collectReasons && called ? formatCardShort(called.cardId) : '';
  const calledSuitLabel = collectReasons && called ? formatSuitWithSymbol(called.suit) : '';

  const explainLeadMismatch = collectReasons
    ? (card: Card): string => {
        if (!leadSuit) return 'This card cannot be played right now.';
        if (leadSuit === 'trump') {
          if (leadCard && leadCard.suit !== 'diamonds') {
            return `Must follow Trump (${formatCardShort(leadCard)} counts as Trump).`;
          }
          return 'Must follow suit — Trump was led.';
        }
        if (card.isTrump && card.suit === leadSuit) {
          return `${formatCardShort(card)} is Trump, not ${SUIT_NAMES[leadSuit]} — must follow ${formatSuitWithSymbol(leadSuit)}.`;
        }
        return `Must follow suit — ${formatSuitWithSymbol(leadSuit)} was led.`;
      }
    : () => '';

  // When Picker has an active face-down Card Under and another suit is led,
  // treat the reserved Card Under as removed from follow-suit matching until
  // the called suit is led (or it is the Picker's last remaining card).
  const reservedUnderCardId =
    isPickerWithCalled &&
    called?.isUnknown &&
    called.underCardId &&
    hand.length > 1 &&
    !isLeading &&
    leadSuit !== called.suit
      ? called.underCardId
      : null;

  // Step 1: Must follow effective suit if not leading
  let candidates: Card[];
  if (!isLeading && leadSuit) {
    const followPool = reservedUnderCardId
      ? hand.filter((c) => c.id !== reservedUnderCardId)
      : hand;
    const matching = followPool.filter((c) => c.effectiveSuit === leadSuit);
    candidates = matching.length > 0 ? matching : followPool;
    if (collectReasons) {
      if (reservedUnderCardId && hand.some((c) => c.id === reservedUnderCardId)) {
        reasons[reservedUnderCardId] =
          `Reserved face-down as your Card Under for called ${calledShort}.`;
      }
      if (matching.length > 0) {
        for (const card of followPool) {
          if (card.effectiveSuit !== leadSuit) {
            reasons[card.id] =
              isPartnerHoldingCalled && called && leadSuit === called.suit
                ? card.isTrump && card.suit === called.suit
                  ? `${formatCardShort(card)} is Trump, not ${SUIT_NAMES[called.suit]} — must play called ${calledShort}.`
                  : `Must play called ${calledShort} when ${calledSuitLabel} is led.`
                : explainLeadMismatch(card);
          }
        }
      }
    }
  } else {
    candidates = hand;
  }

  // Step 2: Partner called-card constraints
  if (isPartnerHoldingCalled && called) {
    const calledCardObj = hand.find((c) => c.id === called.cardId)!;
    if (!isLeading && leadSuit === called.suit) {
      // Called suit was led -> Partner MUST play the called Ace/10
      if (collectReasons) {
        for (const card of candidates) {
          if (card.id !== called.cardId) {
            reasons[card.id] = `Must play called ${calledShort} when ${calledSuitLabel} is led.`;
          }
        }
      }
      return { legal: [calledCardObj], reasons };
    }
    if (isLeading) {
      // If partner leads the called suit, they must lead the called Ace/10 (not another fail card of that suit)
      const filtered = candidates.filter(
        (c) => c.effectiveSuit !== called.suit || c.id === called.cardId,
      );
      if (filtered.length > 0) {
        if (collectReasons) {
          for (const card of candidates) {
            if (card.effectiveSuit === called.suit && card.id !== called.cardId) {
              reasons[card.id] = `When leading ${calledSuitLabel}, must lead called ${calledShort}.`;
            }
          }
        }
        candidates = filtered;
      }
    } else {
      // Called suit was NOT led -> Partner cannot slough the called card if another legal card exists
      const withoutCalled = candidates.filter((c) => c.id !== called.cardId);
      if (withoutCalled.length > 0) {
        if (collectReasons) {
          reasons[called.cardId] =
            `Cannot slough called ${calledShort} before ${calledSuitLabel} is led.`;
        }
        candidates = withoutCalled;
      }
    }
  }

  // Step 3: Picker hold-card / Card Under constraint
  if (isPickerWithCalled && called) {
    if (called.isUnknown && called.underCardId) {
      const underCard = hand.find((c) => c.id === called.underCardId);
      if (underCard) {
        if (!isLeading && leadSuit === called.suit) {
          // Called suit was led -> Picker MUST play their face-down Card Under
          if (collectReasons) {
            for (const card of hand) {
              if (card.id !== underCard.id) {
                reasons[card.id] =
                  `Must play your Card Under (${formatCardShort(underCard)}) when ${calledSuitLabel} is led.`;
              }
            }
          }
          return { legal: [underCard], reasons };
        }
        // When following a non-called suit -> Picker cannot play Card Under while another legal card exists.
        // When leading -> Picker IS allowed to lead their Card Under as a lead of the called suit.
        if (!isLeading) {
          const withoutUnder = candidates.filter((c) => c.id !== underCard.id);
          if (withoutUnder.length > 0) {
            if (collectReasons && candidates.some((c) => c.id === underCard.id)) {
              reasons[underCard.id] =
                `Reserved face-down as your Card Under for called ${calledShort}.`;
            }
            candidates = withoutUnder;
          }
        }
      }
    } else {
      const holdCards = hand.filter((c) => c.effectiveSuit === called.suit);
      if (!isLeading && leadSuit !== called.suit && holdCards.length === 1) {
        // Cannot slough the last hold card off-suit if another legal card exists
        const holdCard = holdCards[0];
        const withoutHold = candidates.filter((c) => c.id !== holdCard.id);
        if (withoutHold.length > 0) {
          if (collectReasons && candidates.some((c) => c.id === holdCard.id)) {
            reasons[holdCard.id] =
              `Must keep last ${calledSuitLabel} hold card for called ${calledShort}.`;
          }
          candidates = withoutHold;
        }
      }
    }
  }

  return { legal: candidates, reasons };
}

/**
 * Computes all legal cards a player can play right now, enforcing:
 * - Follow effective suit (trump vs fail)
 * - Partner must play called Ace/10 when called suit is led (first time)
 * - Partner cannot slough called Ace/10 off-suit while other cards are legal
 * - Picker must hold onto at least one fail card of the called suit until called suit is led
 */
export function getLegalPlays(state: GameState, seat: number): Card[] {
  return evaluateLegalPlays(state, seat, false).legal;
}

/**
 * Returns a map from illegal CardId -> human-readable rule explanation for cards
 * currently in `seat`'s hand that cannot be legally played.
 */
export function getIllegalPlayReasons(
  state: GameState,
  seat: number,
): Partial<Record<CardId, string>> {
  return evaluateLegalPlays(state, seat, true).reasons;
}

export function applyPlayCard(
  state: GameState,
  seat: number,
  cardId: CardId,
): GameState {
  if (state.phase !== 'playing' || state.turnSeat !== seat) {
    throw new Error(`Invalid card play by seat ${seat} in phase ${state.phase}`);
  }
  const legal = getLegalPlays(state, seat);
  const card = legal.find((c) => c.id === cardId);
  if (!card) {
    throw new Error(`Illegal card ${cardId} for seat ${seat}`);
  }

  const newHands = state.hands.map((h, i) =>
    i === seat ? h.filter((c) => c.id !== cardId) : h,
  );
  const isLead = state.currentTrick.plays.length === 0;
  const isCardUnder = Boolean(
    !state.goingAlone &&
      !state.isLeaster &&
      state.calledCard?.isUnknown &&
      !state.calledSuitLed &&
      seat === state.pickerSeat &&
      card.id === state.calledCard.underCardId,
  );
  const leadEffectiveSuit = isLead
    ? isCardUnder && state.calledCard
      ? state.calledCard.suit
      : card.effectiveSuit
    : state.currentTrick.leadEffectiveSuit;

  const updatedTrick: Trick = {
    ...state.currentTrick,
    leadEffectiveSuit,
    plays: [
      ...state.currentTrick.plays,
      isCardUnder ? { seat, card, isCardUnder: true } : { seat, card },
    ],
    points: state.currentTrick.points + card.points,
  };

  let partnerRevealed = state.partnerRevealed;
  const calledSuitLed = state.calledSuitLed;
  let log = state.actionLog;

  if (isCardUnder && isLead && state.calledCard) {
    log = appendLog(
      log,
      makeLog(
        `${formatSubjectVerb(state.players[seat].name, 'lead', 'leads')} Card Under (${formatCardShort(card)}) as ${formatSuitWithSymbol(state.calledCard.suit)}.`,
        seat,
        'highlight',
      ),
    );
  }

  if (
    !partnerRevealed &&
    state.calledPartnerCardId &&
    card.id === state.calledPartnerCardId
  ) {
    if (seat === state.partnerSeat) {
      partnerRevealed = true;
      log = appendLog(
        log,
        makeLog(
          `${formatSubjectVerb(state.players[seat].name, 'play', 'plays')} ${formatCardShort(card)} — revealed as the Picker's partner!`,
          seat,
          'highlight',
        ),
      );
    } else if (state.goingAlone && seat === state.pickerSeat) {
      partnerRevealed = true;
      log = appendLog(
        log,
        makeLog(
          `${formatSubjectVerb(state.players[seat].name, 'play', 'plays')} ${formatCardShort(card)} — revealed to be Going It Alone!`,
          seat,
          'highlight',
        ),
      );
    }
  }

  const count = state.rules.playerCount;
  if (updatedTrick.plays.length < count) {
    return {
      ...state,
      hands: newHands,
      partnerRevealed,
      calledSuitLed,
      currentTrick: updatedTrick,
      turnSeat: nextSeat(seat, count),
      actionLog: log,
    };
  }

  // Trick complete!
  const winningPlay = getTrickWinningPlay(updatedTrick)!;
  const completedTrick: Trick = {
    ...updatedTrick,
    winnerSeat: winningPlay.seat,
  };
  const trickPoints = [...state.trickPoints];
  const trickCounts = [...state.trickCounts];
  trickPoints[winningPlay.seat] += completedTrick.points;
  trickCounts[winningPlay.seat] += 1;

  const totalTricks = count === 5 ? 6 : 10;
  const isLastTrick = completedTrick.number === totalTricks;
  const blindBonusNote =
    state.isLeaster && isLastTrick
      ? `, +${pluralize(countPoints(state.blind), 'blind pt')}`
      : '';

  log = appendLog(
    log,
    makeLog(
      `Trick ${completedTrick.number}: ${formatSubjectVerb(state.players[winningPlay.seat].name, 'win', 'wins')} with ${formatCardShort(winningPlay.card)} (+${pluralize(completedTrick.points, 'pt')}${blindBonusNote}).`,
      winningPlay.seat,
    ),
  );

  return {
    ...state,
    hands: newHands,
    partnerRevealed,
    calledSuitLed,
    currentTrick: completedTrick,
    trickPoints,
    trickCounts,
    phase: 'trick-over',
    turnSeat: winningPlay.seat,
    actionLog: log,
  };
}

export function advanceAfterTrick(state: GameState): GameState {
  if (state.phase !== 'trick-over') {
    throw new Error(`advanceAfterTrick called in phase ${state.phase}`);
  }
  const completedTricks = [...state.completedTricks, state.currentTrick];
  const totalTricks = state.rules.playerCount === 5 ? 6 : 10;
  const winnerSeat = state.currentTrick.winnerSeat!;

  const nextCalledSuitLed =
    state.calledSuitLed ||
    (state.calledCard !== null &&
      (state.currentTrick.leadEffectiveSuit === state.calledCard.suit ||
        state.currentTrick.plays.some(
          (p) => p.card.id === state.calledCard!.cardId || p.isCardUnder,
        )));

  if (completedTricks.length < totalTricks) {
    return {
      ...state,
      completedTricks,
      calledSuitLed: nextCalledSuitLed,
      phase: 'playing',
      turnSeat: winnerSeat,
      currentTrick: createEmptyTrick(completedTricks.length + 1, winnerSeat),
    };
  }

  // Hand complete -> score it!
  const breakdown = scoreHand({ ...state, completedTricks });
  const newScores = state.scores.map((s, idx) => s + breakdown.seatDeltas[idx]);

  return {
    ...state,
    completedTricks,
    partnerRevealed: true,
    phase: 'hand-over',
    scores: newScores,
    doublerMultiplier: 1, // Doubler consumed once a hand is played
    lastHandResult: breakdown,
    actionLog: appendLog(
      state.actionLog,
      makeLog(breakdown.reasons[0] ?? 'Hand complete.', undefined, 'highlight'),
    ),
  };
}

export function scoreHand(state: GameState): HandScoreBreakdown {
  const count = state.rules.playerCount;
  const reasons: string[] = [];

  if (state.isLeaster) {
    const lastTrick = state.completedTricks[state.completedTricks.length - 1];
    const lastWinner = lastTrick?.winnerSeat ?? 0;
    const blindPts = countPoints(state.blind);
    const seatPoints = state.trickPoints.map((pts, idx) =>
      idx === lastWinner ? pts + blindPts : pts,
    );
    const seatTricks = [...state.trickCounts];

    // Eligible: took at least 1 trick
    const eligible = seatPoints
      .map((pts, seat) => ({ seat, pts, tricks: seatTricks[seat] }))
      .filter((entry) => entry.tricks > 0);

    eligible.sort((a, b) => a.pts - b.pts || a.tricks - b.tricks);
    const bestPts = eligible[0]?.pts ?? 0;
    const bestTricks = eligible[0]?.tricks ?? 0;
    const winners = eligible
      .filter((e) => e.pts === bestPts && e.tricks === bestTricks)
      .map((e) => e.seat);

    const deltas = Array(count).fill(0);
    const mult = state.doublerMultiplier;
    if (winners.length === 1) {
      const w = winners[0];
      for (let i = 0; i < count; i++) {
        deltas[i] = i === w ? (count - 1) * mult : -1 * mult;
      }
      reasons.push(
        `${formatSubjectVerb(state.players[w].name, 'win', 'wins')} the Leaster with ${pluralize(bestPts, 'pt')} (${pluralize(bestTricks, 'trick')})!`,
      );
    } else if (winners.length > 1) {
      // Rare exact tie on points and tricks: split evenly (each loser pays 1 to pool or push)
      const winnerNames = formatNameList(
        winners.map((s) => state.players[s].name),
        'object',
      );
      reasons.push(`Leaster tied between ${winnerNames} at ${pluralize(bestPts, 'pt')} — the hand is a push.`);
    }
    reasons.push(
      `The blind (${pluralize(blindPts, 'pt')}) went to ${objectName(state.players[lastWinner].name)} for winning the last trick.`,
    );
    if (mult > 1) {
      reasons.push(`Doubler Multiplier: ${mult}x`);
    }

    return {
      isLeaster: true,
      isDoublerRedeal: false,
      pickerWon: false,
      pickerPoints: 0,
      defenderPoints: 0,
      buryPoints: blindPts,
      pickerTricks: 0,
      defenderTricks: 0,
      multiplier: mult,
      reasons,
      seatDeltas: deltas,
      leasterWinnerSeats: winners,
      leasterSeatPoints: seatPoints,
      leasterSeatTricks: seatTricks,
    };
  }

  // Standard Picker vs Defenders hand
  const pickerSeat = state.pickerSeat!;
  const partnerSeat = state.goingAlone ? null : state.partnerSeat;
  const buryPoints = countPoints(state.buried);

  let pickerPoints = buryPoints + state.trickPoints[pickerSeat];
  let pickerTricks = state.trickCounts[pickerSeat];
  if (partnerSeat !== null && partnerSeat !== pickerSeat) {
    pickerPoints += state.trickPoints[partnerSeat];
    pickerTricks += state.trickCounts[partnerSeat];
  }
  const defenderPoints = 120 - pickerPoints;
  const totalTricks = count === 5 ? 6 : 10;
  const defenderTricks = totalTricks - pickerTricks;

  const pickerWon = pickerPoints >= 61;
  let baseMult = 1;

  if (pickerWon) {
    if (defenderTricks === 0 && state.rules.noTrickerBonus) {
      baseMult = 3;
      reasons.push(`Picker side sweeps (No-Tricker / Schwarz — 3x)! ${pickerPoints}–${defenderPoints}`);
    } else if (defenderPoints < 31 && state.rules.schneiderBonus) {
      baseMult = 2;
      reasons.push(`Picker side wins with Schneider (2x)! ${pickerPoints}–${defenderPoints}`);
    } else {
      reasons.push(`Picker side wins! ${pickerPoints}–${defenderPoints}`);
    }
  } else {
    if (pickerTricks === 0 && state.rules.noTrickerBonus) {
      baseMult = 3;
      reasons.push(`Defenders sweep (No-Tricker / Schwarz — 3x)! ${defenderPoints}–${pickerPoints}`);
    } else if (pickerPoints < 31 && state.rules.schneiderBonus) {
      baseMult = 2;
      reasons.push(`Defenders win with Schneider (2x)! ${defenderPoints}–${pickerPoints}`);
    } else {
      reasons.push(`Defenders win! ${defenderPoints}–${pickerPoints}`);
    }
  }

  let totalMult = baseMult;
  if (state.blitzedBySeat !== null) {
    totalMult *= 2;
    const bType = state.blitzType ?? 'high-queens';
    reasons.push(
      `Blitzed (${formatBlitzPairLabel(bType)}) by ${objectName(state.players[state.blitzedBySeat].name)} (2x)`,
    );
  }
  if (state.crackedBySeat !== null) {
    totalMult *= 2;
    reasons.push(`Cracked by ${objectName(state.players[state.crackedBySeat].name)} (2x)`);
  }
  if (state.recracked) {
    totalMult *= 2;
    reasons.push(`Recracked by ${objectName(state.players[pickerSeat].name)} (2x)`);
  }
  if (!pickerWon && state.rules.doubleOnTheBump) {
    totalMult *= 2;
    reasons.push(`Double on the Bump — Picker side loses (2x)`);
  }
  if (state.doublerMultiplier > 1) {
    totalMult *= state.doublerMultiplier;
    reasons.push(`Doubler stakes (${state.doublerMultiplier}x)`);
  }
  if (state.goingAlone && count === 5) {
    reasons.push(`Going Alone (Picker plays 1 vs. 4)`);
  }

  const deltas = Array(count).fill(0);
  const sign = pickerWon ? 1 : -1;

  if (count === 3) {
    for (let i = 0; i < count; i++) {
      deltas[i] = i === pickerSeat ? sign * 2 * totalMult : -sign * 1 * totalMult;
    }
  } else if (state.goingAlone || partnerSeat === null) {
    for (let i = 0; i < count; i++) {
      deltas[i] = i === pickerSeat ? sign * 4 * totalMult : -sign * 1 * totalMult;
    }
  } else {
    for (let i = 0; i < count; i++) {
      if (i === pickerSeat) {
        deltas[i] = sign * 2 * totalMult;
      } else if (i === partnerSeat) {
        deltas[i] = sign * 1 * totalMult;
      } else {
        deltas[i] = -sign * 1 * totalMult;
      }
    }
  }

  return {
    isLeaster: false,
    isDoublerRedeal: false,
    pickerWon,
    pickerPoints,
    defenderPoints,
    buryPoints,
    pickerTricks,
    defenderTricks,
    multiplier: totalMult,
    reasons,
    seatDeltas: deltas,
    leasterWinnerSeats: [],
    leasterSeatPoints: [],
    leasterSeatTricks: [],
  };
}
