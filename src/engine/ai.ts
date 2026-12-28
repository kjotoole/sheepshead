import { BOT_CATALOG, createPlayerFromBot } from './bots';
import { formatCardShort, formatSuitWithSymbol, MASTER_DECK, TRUMP_CARDS_DESC } from './cards';
import {
  canSeatSeeGoingAlone,
  compareCardsInTrick,
  comparePlayAgainstBest,
  getCallableOptions,
  getLegalPlays,
  getTrickWinningPlay,
} from './rules';
import {
  AIPersonality,
  AIPersonalityPreset,
  BotPlayStyleId,
  CallOption,
  Card,
  CardId,
  Difficulty,
  EffectiveSuit,
  FailSuit,
  GameState,
  PlayerConfig,
  PlayerCount,
} from './types';

export interface PresetDefinition {
  id: BotPlayStyleId;
  name: string;
  tagline: string;
  riskAppetite: number;
  goAloneTendency: number;
  schmearAggression: number;
  trumpAggression: number;
  earlyPassTightness: number;
}

export const PERSONALITY_PRESETS: readonly PresetDefinition[] = [
  {
    id: 'balanced',
    name: 'Balanced',
    tagline: 'Disciplined all-around Sheepshead tuned for top long-term EV.',
    riskAppetite: 52,
    goAloneTendency: 38,
    schmearAggression: 58,
    trumpAggression: 58,
    earlyPassTightness: 0,
  },
  {
    id: 'aggressive',
    name: 'Aggressive',
    tagline: 'Slightly looser picking on marginal blinds, sharper cracking & solos.',
    riskAppetite: 68,
    goAloneTendency: 58,
    schmearAggression: 64,
    trumpAggression: 66,
    earlyPassTightness: 0,
  },
  {
    id: 'mauerer',
    name: 'Mauerer',
    tagline: 'Tighter in early position to ambush picks from partner or defense.',
    riskAppetite: 44,
    goAloneTendency: 30,
    schmearAggression: 52,
    trumpAggression: 54,
    earlyPassTightness: 11,
  },
  {
    id: 'trump-enforcer',
    name: 'Trump Enforcer',
    tagline: 'Leads trump earlier to drain defenders and dictate the tempo.',
    riskAppetite: 56,
    goAloneTendency: 42,
    schmearAggression: 56,
    trumpAggression: 76,
    earlyPassTightness: 0,
  },
  {
    id: 'schmear-artist',
    name: 'Schmear Artist',
    tagline: 'Feeds 10s and Aces slightly more eagerly onto promising ally tricks.',
    riskAppetite: 50,
    goAloneTendency: 34,
    schmearAggression: 76,
    trumpAggression: 54,
    earlyPassTightness: 0,
  },
  {
    id: 'partner-first',
    name: 'Partner-First',
    tagline: 'Prefers calling a partner on close solos and clean singleton holds.',
    riskAppetite: 48,
    goAloneTendency: 18,
    schmearAggression: 60,
    trumpAggression: 56,
    earlyPassTightness: 2,
  },
  {
    id: 'sharp-cracker',
    name: 'Sharp Cracker',
    tagline: 'Disciplined picker who cracks hard with strong defensive Queens.',
    riskAppetite: 62,
    goAloneTendency: 36,
    schmearAggression: 56,
    trumpAggression: 62,
    earlyPassTightness: 4,
  },
];

const LEGACY_PRESET_MAP: Partial<Record<AIPersonalityPreset, BotPlayStyleId>> = {
  maverick: 'aggressive',
  bold: 'trump-enforcer',
  cautious: 'partner-first',
  rock: 'mauerer',
};

export function normalizePresetId(
  preset: AIPersonalityPreset | undefined,
): BotPlayStyleId | 'custom' {
  if (!preset) return 'balanced';
  if (preset === 'custom') return 'custom';
  if (PERSONALITY_PRESETS.some((p) => p.id === preset)) {
    return preset as BotPlayStyleId;
  }
  return LEGACY_PRESET_MAP[preset] ?? 'balanced';
}

export function makePersonality(
  preset: Exclude<AIPersonalityPreset, 'custom'>,
  difficulty: Difficulty = 'hard',
): AIPersonality {
  const normalized = normalizePresetId(preset);
  const def =
    PERSONALITY_PRESETS.find((p) => p.id === normalized) ?? PERSONALITY_PRESETS[0];
  return {
    preset: def.id,
    difficulty,
    riskAppetite: def.riskAppetite,
    goAloneTendency: def.goAloneTendency,
    schmearAggression: def.schmearAggression,
    trumpAggression: def.trumpAggression,
    earlyPassTightness: def.earlyPassTightness,
  };
}

export function createDefaultPlayers(
  playerCount: PlayerCount,
  difficulty: Difficulty = 'hard',
): PlayerConfig[] {
  const seatBotIds = ['karl', 'tim', 'otto', 'klara'] as const;
  const botProfiles = seatBotIds.map(
    (id) => BOT_CATALOG.find((b) => b.id === id) ?? BOT_CATALOG[0],
  );

  const fullRoster: PlayerConfig[] = [
    {
      seat: 0,
      id: 'local-human-0',
      name: 'You',
      isHuman: true,
      seatType: 'local-human',
      avatar: '★',
      avatarId: 'human-classic',
      region: 'WI',
      connectionStatus: 'connected',
      personality: makePersonality('balanced', difficulty),
    },
    ...botProfiles.map((bot, idx) => createPlayerFromBot(idx + 1, bot, difficulty)),
  ];
  return fullRoster.slice(0, playerCount).map((p, idx) => ({ ...p, seat: idx }));
}

export interface HandEvaluation {
  score: number;
  trumpCount: number;
  queenCount: number;
  jackCount: number;
  diamondCount: number;
  failAceCount: number;
  voidCount: number;
  queens: CardId[];
  jacks: CardId[];
  diamonds: CardId[];
  failAces: CardId[];
  voidSuits: FailSuit[];
  summary: string;
}

interface FastHandMetrics {
  score: number;
  trumpCount: number;
  queenCount: number;
  jackCount: number;
  lowTrumpCount: number;
  failAceCount: number;
  voidCount: number;
  hasQueenClubs: boolean;
}

/**
 * Single-pass allocation-free hand evaluator on a 0..110+ picking scale.
 */
function computeHandMetrics(
  hand: readonly Card[],
  playerCount: PlayerCount,
): FastHandMetrics {
  let score = 0;
  let trumpCount = 0;
  let queenCount = 0;
  let jackCount = 0;
  let lowTrumpCount = 0;
  let failAceCount = 0;
  let hasQueenClubs = false;

  let clubsCount = 0;
  let spadesCount = 0;
  let heartsCount = 0;
  let clubsHasAce = false;
  let spadesHasAce = false;
  let heartsHasAce = false;

  for (let i = 0; i < hand.length; i++) {
    const c = hand[i];
    if (c.isTrump) {
      trumpCount++;
      if (c.trumpOrder >= 11) {
        queenCount++;
        if (c.id === 'Q-clubs') hasQueenClubs = true;
        score += 14 + (c.trumpOrder - 11) * 2.7;
      } else if (c.trumpOrder >= 7) {
        jackCount++;
        score += 7 + (c.trumpOrder - 7) * 1.1;
      } else {
        lowTrumpCount++;
        score += 3.5 + c.trumpOrder * 0.45;
      }
    } else {
      if (c.rank === 'A') failAceCount++;
      if (c.effectiveSuit === 'clubs') {
        clubsCount++;
        if (c.rank === 'A') clubsHasAce = true;
      } else if (c.effectiveSuit === 'spades') {
        spadesCount++;
        if (c.rank === 'A') spadesHasAce = true;
      } else if (c.effectiveSuit === 'hearts') {
        heartsCount++;
        if (c.rank === 'A') heartsHasAce = true;
      }
    }
  }

  const expectedTrumps = playerCount === 5 ? 3 : 5;
  if (trumpCount >= expectedTrumps) {
    score += (trumpCount - expectedTrumps + 1) * 6.5;
  } else {
    score -= (expectedTrumps - trumpCount) * 6;
  }

  score += failAceCount * 7.5;

  let voidCount = 0;
  if (clubsCount === 0) {
    voidCount++;
    score += 4.5;
  } else if (clubsCount === 1 && !clubsHasAce) {
    score += 2.5;
  }
  if (spadesCount === 0) {
    voidCount++;
    score += 4.5;
  } else if (spadesCount === 1 && !spadesHasAce) {
    score += 2.5;
  }
  if (heartsCount === 0) {
    voidCount++;
    score += 4.5;
  } else if (heartsCount === 1 && !heartsHasAce) {
    score += 2.5;
  }

  // In 3-player (10 cards, 1 vs 2), scale appropriately and require Queen control
  if (playerCount === 3) {
    score = score * 0.76 - (queenCount === 0 ? 5 : 0);
  }

  return {
    score: Math.round(score),
    trumpCount,
    queenCount,
    jackCount,
    lowTrumpCount,
    failAceCount,
    voidCount,
    hasQueenClubs,
  };
}

/**
 * Scores a hand's picking strength on a 0..110+ scale.
 */
export function evaluateHandStrength(
  hand: readonly Card[],
  playerCount: PlayerCount,
): HandEvaluation {
  const m = computeHandMetrics(hand, playerCount);

  const queenCards: Card[] = [];
  const jackCards: Card[] = [];
  const diamondCards: Card[] = [];
  const failAces: CardId[] = [];
  const failCounts: Record<FailSuit, number> = { clubs: 0, spades: 0, hearts: 0 };

  for (let i = 0; i < hand.length; i++) {
    const c = hand[i];
    if (c.isTrump) {
      if (c.rank === 'Q') queenCards.push(c);
      else if (c.rank === 'J') jackCards.push(c);
      else diamondCards.push(c);
    } else {
      const fs = c.effectiveSuit as FailSuit;
      failCounts[fs]++;
      if (c.rank === 'A') failAces.push(c.id);
    }
  }

  const byTrumpDesc = (a: Card, b: Card) => b.trumpOrder - a.trumpOrder;
  queenCards.sort(byTrumpDesc);
  jackCards.sort(byTrumpDesc);
  diamondCards.sort(byTrumpDesc);

  const queens = queenCards.map((c) => c.id);
  const jacks = jackCards.map((c) => c.id);
  const diamonds = diamondCards.map((c) => c.id);
  const diamondCount = diamonds.length;

  const voidSuits: FailSuit[] = (['clubs', 'spades', 'hearts'] as const).filter(
    (s) => failCounts[s] === 0,
  );

  const trumpHoldings = [...queens, ...jacks, ...diamonds].map(formatCardShort);
  const trumpDesc =
    trumpHoldings.length > 0
      ? `${m.trumpCount} trump: ${trumpHoldings.join(' ')}`
      : `${m.trumpCount} trump`;

  const parts: string[] = [trumpDesc];
  if (failAces.length > 0) {
    parts.push(failAces.map(formatCardShort).join(' '));
  }
  if (voidSuits.length > 0) {
    parts.push(`void in ${voidSuits.map(formatSuitWithSymbol).join(' & ')}`);
  }

  return {
    score: m.score,
    trumpCount: m.trumpCount,
    queenCount: m.queenCount,
    jackCount: m.jackCount,
    diamondCount,
    failAceCount: m.failAceCount,
    voidCount: m.voidCount,
    queens,
    jacks,
    diamonds,
    failAces,
    voidSuits,
    summary: parts.join(' · '),
  };
}

export function getPickThreshold(
  state: GameState,
  personality: AIPersonality,
): number {
  const is3p = state.rules.playerCount === 3;
  const baseThreshold = is3p
    ? 78 - personality.riskAppetite * 0.34
    : (personality.difficulty === 'easy' ? 70 : 67.5) - personality.riskAppetite * 0.34;
  const doublerAdj =
    state.doublerMultiplier > 1 ? (50 - personality.riskAppetite) * 0.08 : 0;
  const bumpAdj = state.rules.doubleOnTheBump
    ? (is3p ? 4.5 : 3.5) + (50 - personality.riskAppetite) * 0.04
    : 0;
  // Mauerer early-position sandbagging: tighter only when 0 or 1 seats have passed
  const earlyMauerAdj =
    state.passedSeats.length <= 1 ? (personality.earlyPassTightness ?? 0) : 0;
  return baseThreshold + doublerAdj + bumpAdj + earlyMauerAdj;
}

export function decidePick(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  rng: () => number = Math.random,
): boolean {
  const hand = state.hands[seat];
  const m = computeHandMetrics(hand, state.rules.playerCount);

  const passesSoFar = state.passedSeats.length;
  const positionBonus = passesSoFar * 2.2;
  // Simulation-calibrated thresholds:
  // - 5P Called Ace: aggressive picking (+EV blind + void creation + partner) outperforms tight passing.
  // - 5P Jack of Diamonds: holding J♦ guarantees Going Alone (1 vs 4), so require stronger hands.
  // - 3P Sheepshead (1v2): peak EV occurs at ~16% pick rate (~69% win), much tighter than 5P.
  const holdingJDInJDMode =
    state.rules.playerCount === 5 &&
    state.rules.partnerRule === 'jack-of-diamonds' &&
    hand.some((c) => c.id === 'J-diamonds');
  const jdSoloPenalty = holdingJDInJDMode
    ? 22 - personality.goAloneTendency * 0.14
    : 0;
  const threshold = getPickThreshold(state, personality) + jdSoloPenalty;

  const noise =
    personality.difficulty === 'easy'
      ? (rng() - 0.5) * 18
      : personality.difficulty === 'medium'
        ? (rng() - 0.5) * 6
        : 0;

  return m.score + positionBonus + noise >= threshold;
}

const SUIT_INDEX: Record<FailSuit, 0 | 1 | 2> = {
  clubs: 0,
  spades: 1,
  hearts: 2,
};

/**
 * Evaluates all C(n,2) possible bury pairs with zero inner allocations.
 */
export function chooseBury(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  rng: () => number = Math.random,
): [CardId, CardId] {
  const hand = state.hands[seat];
  const len = hand.length;
  const wantsAlone = personality.goAloneTendency >= 70;
  const is5pCalledAce =
    state.rules.playerCount === 5 && state.rules.partnerRule === 'called-ace';

  // Precompute fail suit counts, Aces, 10s, and clean low-hold counts in O(n)
  const suitCounts = [0, 0, 0];
  const hasAce = [false, false, false];
  const hasTen = [false, false, false];
  const lowCardCounts = [0, 0, 0]; // non-10 fail cards per suit

  for (let k = 0; k < len; k++) {
    const c = hand[k];
    if (!c.isTrump) {
      const si = SUIT_INDEX[c.effectiveSuit as FailSuit];
      suitCounts[si]++;
      if (c.rank === 'A') hasAce[si] = true;
      else if (c.rank === '10') hasTen[si] = true;
      if (c.rank !== '10') lowCardCounts[si]++;
    }
  }

  let bestPair: [CardId, CardId] = [hand[len - 1].id, hand[len - 2].id];
  let bestScore = -Infinity;

  for (let i = 0; i < len; i++) {
    const a = hand[i];
    const aSi = a.isTrump ? -1 : SUIT_INDEX[a.effectiveSuit as FailSuit];
    for (let j = i + 1; j < len; j++) {
      const b = hand[j];
      const bSi = b.isTrump ? -1 : SUIT_INDEX[b.effectiveSuit as FailSuit];

      let score = 0;

      // Remaining counts in each fail suit after burying a and b
      const remC = suitCounts[0] - (aSi === 0 ? 1 : 0) - (bSi === 0 ? 1 : 0);
      const remS = suitCounts[1] - (aSi === 1 ? 1 : 0) - (bSi === 1 ? 1 : 0);
      const remH = suitCounts[2] - (aSi === 2 ? 1 : 0) - (bSi === 2 ? 1 : 0);
      const remBySuit = [remC, remS, remH];

      const remAceC = hasAce[0] && a.id !== 'A-clubs' && b.id !== 'A-clubs';
      const remAceS = hasAce[1] && a.id !== 'A-spades' && b.id !== 'A-spades';
      const remAceH = hasAce[2] && a.id !== 'A-hearts' && b.id !== 'A-hearts';
      const remAceBySuit = [remAceC, remAceS, remAceH];

      // 1. Score each buried card individually
      // Paired Monte Carlo simulation audit (20,000+ hands):
      // - 5-player (4 opponents, 6 cards/fail suit): fail Aces routinely get trumped, so banking
      //   raw safe points (2.5x point value + 16 void bonus) outperforms keeping Aces.
      // - 5-player forced trump bury (7+ trumps): banking A♦/10♦ adds +0.0067 EV/hand (z=3.41).
      // - 3-player (2 opponents, 10 tricks): fail Aces walk far more often, so protecting an Ace
      //   with remaining suit losers (-18) beats burying it.
      const is5p = state.rules.playerCount === 5;
      const forcedTrumpBury =
        is5p && suitCounts[0] + suitCounts[1] + suitCounts[2] < 2;
      for (let t = 0; t < 2; t++) {
        const c = t === 0 ? a : b;
        const si = t === 0 ? aSi : bSi;
        if (c.isTrump) {
          if (forcedTrumpBury && c.suit === 'diamonds' && c.points >= 10) {
            score += c.points * 2.2 - 14;
          } else {
            score -= 22 + c.trumpOrder * 3.5;
          }
        } else if (is5p) {
          score += c.points > 0 ? c.points * 2.5 : 1;
        } else if (c.rank === '10') {
          // Burying an unprotected fail 10 is textbook optimal in 3-player Sheepshead
          score += remAceBySuit[si] ? 22 : 34;
        } else if (c.rank === 'K') {
          score += remAceBySuit[si] ? 8 : 13;
        } else if (c.rank === 'A') {
          // In 3-player, avoid burying a fail Ace while keeping unprotected losers in that suit
          score += remBySuit[si] === 0 ? 14 : -18;
        } else {
          score += 1;
        }
      }

      // 2. Void creation bonus (huge for trumping in early)
      if (suitCounts[0] > 0 && remC === 0) score += 16;
      if (suitCounts[1] > 0 && remS === 0) score += 16;
      if (suitCounts[2] > 0 && remH === 0) score += 16;

      // 3. In 5-player Called Ace, preserve at least one callable fail suit
      // (Burying an Ace does NOT make that suit callable: check total `hasAce[s]`!)
      if (is5pCalledAce) {
        let callableAceCount = 0;
        let hasCleanHold = false;
        let callableTenCount = 0;
        let callableUnknownCount = 0;
        const holdsAllThreeFailAces = hasAce[0] && hasAce[1] && hasAce[2];
        const remFailCount = remBySuit[0] + remBySuit[1] + remBySuit[2];

        for (let s = 0; s < 3; s++) {
          if (remBySuit[s] > 0 && !hasAce[s]) {
            callableAceCount++;
            if (remBySuit[s] === 1) {
              const remLow =
                lowCardCounts[s] -
                (aSi === s && a.rank !== '10' ? 1 : 0) -
                (bSi === s && b.rank !== '10' ? 1 : 0);
              if (remLow === 1) hasCleanHold = true;
            }
          }
          if (holdsAllThreeFailAces && remAceBySuit[s] && !hasTen[s]) {
            callableTenCount++;
          }
          if (!holdsAllThreeFailAces && remFailCount > 0 && !hasAce[s] && remBySuit[s] === 0) {
            callableUnknownCount++;
          }
        }

        const totalCallable =
          callableAceCount +
          (callableAceCount === 0 && holdsAllThreeFailAces && state.rules.allowCallTen
            ? callableTenCount
            : 0) +
          (callableAceCount === 0 && !holdsAllThreeFailAces && state.rules.allowUnknown
            ? callableUnknownCount
            : 0);
        if (totalCallable === 0) {
          score -= wantsAlone ? 4 : 95;
        } else if (hasCleanHold) {
          score += 9;
        }
        // When only one callable Ace suit remains, lightly penalize burying cards of that suit
        // because removing fail cards increases defender void-ruff risk against Partner's Ace.
        if (callableAceCount === 1 && !wantsAlone) {
          let onlySuit = -1;
          for (let s = 0; s < 3; s++) {
            if (remBySuit[s] > 0 && !hasAce[s]) {
              onlySuit = s;
              break;
            }
          }
          if (onlySuit >= 0) {
            if (aSi === onlySuit) score -= 4;
            if (bSi === onlySuit) score -= 4;
          }
        }
      }

      if (personality.difficulty === 'easy') {
        score += (rng() - 0.5) * 28;
      } else if (personality.difficulty === 'medium') {
        score += (rng() - 0.5) * 4;
      }

      if (score > bestScore) {
        bestScore = score;
        bestPair = [a.id, b.id];
      }
    }
  }

  return bestPair;
}

/**
 * Picks the safest fail (non-trump) card in `hand` to place face-down as the
 * Picker's Card Under for an Unknown Ace call.
 * Only fail cards are legal under the Card Under rule.
 */
export function chooseUnderCard(hand: readonly Card[]): CardId {
  const failCards = hand.filter((c) => !c.isTrump);
  if (failCards.length === 0) {
    throw new Error('Cannot choose Card Under from a hand with no fail cards');
  }
  const scored = failCards.toSorted((a, b) => a.points - b.points || a.failOrder - b.failOrder);
  return scored[0].id;
}

export function chooseCallOption(
  state: GameState,
  seat: number,
  personality: AIPersonality,
): CallOption {
  const hand = state.hands[seat];
  const options = getCallableOptions(hand, state.rules, state.buried);
  const aloneOpt = options.find((o) => o.type === 'alone')!;
  const partnerOpts = options.filter((o) => o.type !== 'alone');

  if (partnerOpts.length === 0) {
    return aloneOpt;
  }

  // Dedicated solo-control score on the post-bury 6-card hand
  const m = computeHandMetrics(hand, state.rules.playerCount);
  let buryPoints = 0;
  for (let i = 0; i < state.buried.length; i++) {
    buryPoints += state.buried[i].points;
  }

  const soloScore =
    m.queenCount * 17 +
    m.jackCount * 8.5 +
    m.lowTrumpCount * 5 +
    m.failAceCount * 8 +
    buryPoints * 0.45 +
    (m.hasQueenClubs ? 7 : 0) +
    (m.trumpCount >= 6 ? 12 : m.trumpCount === 5 ? 5 : -12);

  // Simulation-verified solo-control thresholds:
  // - 2Q + 6T wins 84.8% (+4.81 EV); 3Q + 6T wins 97.1% (+8.36 EV).
  // - 1Q_4T/1Q_5T/2Q_4T win only 11.8%-27.9% and bleed chips at 4x stakes.
  const isMonsterAllTrump =
    m.trumpCount >= 6 && (m.queenCount >= 3 || (m.queenCount >= 2 && (m.hasQueenClubs || m.jackCount >= 2)));
  // Monte Carlo (15k Card Under hands, out-of-sample): 3Q+5T holding only Unknown options
  // earns +5.94 EV Alone (93.5% win) vs +4.31 EV Unknown (Δ=+1.63, z=15.93).
  const isUnknownOnly = partnerOpts.every((o) => o.type === 'call' && o.isUnknown);
  const isStrongUnknownSolo =
    isUnknownOnly && m.trumpCount >= 5 && m.queenCount >= 3 && personality.difficulty !== 'easy';
  const isStrongJDSolo =
    state.rules.partnerRule === 'jack-of-diamonds' &&
    m.trumpCount >= 6 &&
    m.queenCount >= 2 &&
    (m.queenCount >= 3 || m.hasQueenClubs);

  if (
    isMonsterAllTrump ||
    isStrongUnknownSolo ||
    (isStrongJDSolo && personality.goAloneTendency >= 25)
  ) {
    return aloneOpt;
  }

  const aloneThreshold = 104 - personality.goAloneTendency * 0.34;
  const hasSoloControl =
    personality.goAloneTendency >= 80
      ? (m.trumpCount >= 4 && m.queenCount >= 2) || (m.trumpCount >= 5 && m.queenCount >= 1)
      : m.trumpCount >= 5 && m.queenCount >= 2;

  if (hasSoloControl && soloScore >= aloneThreshold) {
    return aloneOpt;
  }

  // Otherwise pick the best fail Ace/10 to call:
  // - Standard call: prefer clean singleton low hold card.
  // - Unknown call (Monte Carlo 20k+15k hands, z=3.91): prefer the void suit with the
  //   fewest buried cards (tie-break: fewest buried points) so more cards remain in play
  //   and defenders are less likely to be void and trump the partner's Ace.
  let bestOpt = partnerOpts[0];
  let bestScore = -Infinity;
  for (let i = 0; i < partnerOpts.length; i++) {
    const opt = partnerOpts[i];
    if (opt.type !== 'call') continue;
    let score = 0;
    if (opt.isUnknown) {
      let buriedCount = 0;
      let buriedPts = 0;
      for (let k = 0; k < state.buried.length; k++) {
        const c = state.buried[k];
        if (c.effectiveSuit === opt.suit) {
          buriedCount++;
          buriedPts += c.points;
        }
      }
      score -= buriedCount * 100 + buriedPts;
    } else {
      let inSuitCount = 0;
      let maxPts = 0;
      for (let k = 0; k < hand.length; k++) {
        const c = hand[k];
        if (c.effectiveSuit === opt.suit) {
          inSuitCount++;
          if (c.points > maxPts) maxPts = c.points;
        }
      }
      if (inSuitCount === 1) score += 20;
      else if (inSuitCount === 2) score += 8;
      score -= maxPts * 0.8;
    }
    if (opt.rank === 'A') score += 6;
    if (score > bestScore) {
      bestScore = score;
      bestOpt = opt;
    }
  }
  if (bestOpt.type === 'call' && bestOpt.isUnknown) {
    return {
      ...bestOpt,
      underCardId: chooseUnderCard(hand),
    };
  }
  return bestOpt;
}

export function decideCrack(
  state: GameState,
  seat: number,
  personality: AIPersonality,
): boolean {
  const hand = state.hands[seat];
  const m = computeHandMetrics(hand, state.rules.playerCount);
  const isPickerRecrack = seat === state.pickerSeat;

  // Never crack if you're the secret partner or already passed during picking!
  if (!isPickerRecrack && (seat === state.partnerSeat || state.passedSeats.includes(seat))) {
    return false;
  }

  if (isPickerRecrack) {
    // 60,000-hand audit: recracking with 2Q_4T wins only 23-33% (-3.17 to -5.63 EV).
    // Only recrack with true monsters (3+ Queens & 4+ trump, or Q♣+Q+6 trump for bold/maverick).
    if (personality.difficulty === 'easy') {
      return m.queenCount >= 2 && m.trumpCount >= 4;
    }
    if (m.queenCount >= 3 && m.trumpCount >= 4) return true;
    if (personality.riskAppetite >= 78 && m.queenCount >= 2 && m.hasQueenClubs && m.trumpCount >= 5) {
      return true;
    }
    return false;
  }

  // 25,000-hand MC empirical audit:
  // - 5P Defender cracking with (Q>=3) or (Q>=2 && T>=4) wins 60.9%-98.7% (+0.53 to +2.96 EV).
  // - 3P Defender (10 cards!) cracking with only 2Q+4T wins just 42.2% (-0.45 EV), so require T>=5!
  if (personality.difficulty === 'easy') {
    const threshold = 94 - personality.riskAppetite * 0.25;
    return m.score >= threshold && m.queenCount >= 2 && m.trumpCount >= 3;
  }

  if (state.rules.playerCount === 3) {
    if (m.queenCount >= 3 && m.trumpCount >= 5) return true;
    if (m.queenCount >= 2 && m.trumpCount >= 5 && personality.riskAppetite >= 35) return true;
    return false;
  }

  if (m.queenCount >= 3 && m.trumpCount >= 3) return true;
  if (m.queenCount >= 2 && m.trumpCount >= 4 && personality.riskAppetite >= 30) return true;
  if (m.queenCount >= 2 && m.trumpCount >= 3 && m.hasQueenClubs && personality.riskAppetite >= 70) {
    return true;
  }
  return false;
}

interface PlayedTracker {
  knownOutIds: Set<CardId>;
  voidSuits: Set<EffectiveSuit>[];
  enemyTrumpsRemaining: number;
  confirmedNotPartner: boolean[];
}

/**
 * Imperfect-information card & void tracker for AI play.
 * Only includes `state.buried` when `viewerSeat === state.pickerSeat`.
 */
function buildPlayedTracker(state: GameState, viewerSeat: number): PlayedTracker {
  const count = state.rules.playerCount;
  const knownOutIds = new Set<CardId>();
  const voidSuits: Set<EffectiveSuit>[] = Array.from(
    { length: count },
    () => new Set<EffectiveSuit>(),
  );
  const confirmedNotPartner = Array<boolean>(count).fill(false);

  if (state.pickerSeat !== null) {
    confirmedNotPartner[state.pickerSeat] = true;
  }
  if (state.crackedBySeat !== null) {
    confirmedNotPartner[state.crackedBySeat] = true;
  }

  let knownOutTrumps = 0;
  let calledSuitLedBeforeTrick = false;
  const trickCount = state.completedTricks.length;

  for (let ti = 0; ti <= trickCount; ti++) {
    const trick = ti < trickCount ? state.completedTricks[ti] : state.currentTrick;
    const leadSuit = trick.leadEffectiveSuit;
    let pickerWinningSoFar = false;
    let bestSoFar = trick.plays[0];
    let calledCardSeenInTrick = false;
    const isFirstCalledSuitTrick =
      state.calledCard !== null &&
      !calledSuitLedBeforeTrick &&
      leadSuit === state.calledCard.suit;

    for (let pi = 0; pi < trick.plays.length; pi++) {
      const play = trick.plays[pi];
      knownOutIds.add(play.card.id);
      if (play.card.isTrump) knownOutTrumps++;

      if (leadSuit && play.card.effectiveSuit !== leadSuit) {
        voidSuits[play.seat].add(leadSuit);
      }

      if (isFirstCalledSuitTrick && !calledCardSeenInTrick) {
        if (play.card.id === state.calledCard!.cardId) {
          calledCardSeenInTrick = true;
        } else if (play.seat !== state.pickerSeat) {
          // Rules forbid the Partner from leading, following with, or sloughing a non-called card
          // on the first lead of the called suit before the called card appears.
          confirmedNotPartner[play.seat] = true;
        }
      }

      if (pi === 0) {
        bestSoFar = play;
        pickerWinningSoFar = !play.isCardUnder && play.seat === state.pickerSeat;
      } else if (
        !play.isCardUnder &&
        leadSuit &&
        comparePlayAgainstBest(play.card, bestSoFar, leadSuit) > 0
      ) {
        // Only infer Defender when overtaking a high Picker trump (Q/high J),
        // NOT when overtaking a low Picker trump lead (which invites the secret partner to step up!).
        if (
          !bestSoFar.isCardUnder &&
          pickerWinningSoFar &&
          play.card.isTrump &&
          play.card.trumpOrder >= 7 &&
          bestSoFar.card.isTrump &&
          bestSoFar.card.trumpOrder >= 9
        ) {
          confirmedNotPartner[play.seat] = true;
        }
        bestSoFar = play;
        pickerWinningSoFar = play.seat === state.pickerSeat;
      }
    }

    if (
      ti < trickCount &&
      state.calledCard !== null &&
      !calledSuitLedBeforeTrick &&
      (leadSuit === state.calledCard.suit || calledCardSeenInTrick)
    ) {
      calledSuitLedBeforeTrick = true;
    }
  }

  // Picker knows their own 2 buried cards
  if (viewerSeat === state.pickerSeat) {
    for (let i = 0; i < state.buried.length; i++) {
      const bc = state.buried[i];
      if (!knownOutIds.has(bc.id)) {
        knownOutIds.add(bc.id);
        if (bc.isTrump) knownOutTrumps++;
      }
    }
  }

  const viewerHand = state.hands[viewerSeat] ?? [];
  let viewerTrumps = 0;
  for (let i = 0; i < viewerHand.length; i++) {
    if (viewerHand[i].isTrump) viewerTrumps++;
  }

  if (state.calledCard !== null) {
    for (let s = 0; s < count; s++) {
      if (voidSuits[s].has(state.calledCard.suit)) {
        confirmedNotPartner[s] = true;
      }
    }
  }

  const enemyTrumpsRemaining = Math.max(0, 14 - knownOutTrumps - viewerTrumps);
  return { knownOutIds, voidSuits, enemyTrumpsRemaining, confirmedNotPartner };
}

type TeamRelation = 'confirmed-ally' | 'confirmed-enemy' | 'unknown';

function getTeamRelation(
  state: GameState,
  mySeat: number,
  otherSeat: number,
  tracker: PlayedTracker,
  difficulty: Difficulty,
): TeamRelation {
  if (mySeat === otherSeat) return 'confirmed-ally';
  if (state.isLeaster) return 'confirmed-enemy';

  const picker = state.pickerSeat;
  const partner = state.partnerSeat;

  if (canSeatSeeGoingAlone(state, mySeat) || state.rules.playerCount === 3) {
    return mySeat !== picker && otherSeat !== picker ? 'confirmed-ally' : 'confirmed-enemy';
  }

  // Partner always knows Picker is their ally and all others are enemies
  if (mySeat === partner) {
    return otherSeat === picker ? 'confirmed-ally' : 'confirmed-enemy';
  }

  // Picker knows revealed partner; seats proven not-partner are confirmed enemies
  if (mySeat === picker) {
    if (state.partnerRevealed && otherSeat === partner) return 'confirmed-ally';
    if (state.partnerRevealed || tracker.confirmedNotPartner[otherSeat]) {
      return 'confirmed-enemy';
    }
    return 'unknown';
  }

  // Defender perspective
  if (otherSeat === picker) return 'confirmed-enemy';
  if (state.partnerRevealed && otherSeat === partner) return 'confirmed-enemy';
  if (state.partnerRevealed || tracker.confirmedNotPartner[otherSeat]) {
    return 'confirmed-ally';
  }

  // Unrevealed 5-player partner game: beginners naively trust non-pickers, Club/Master treat as unknown
  return difficulty === 'easy' ? 'confirmed-ally' : 'unknown';
}

const FAIL_CARDS_BY_SUIT: Record<FailSuit, readonly Card[]> = {
  clubs: MASTER_DECK.filter((c) => c.effectiveSuit === 'clubs').sort(
    (a, b) => b.failOrder - a.failOrder,
  ),
  spades: MASTER_DECK.filter((c) => c.effectiveSuit === 'spades').sort(
    (a, b) => b.failOrder - a.failOrder,
  ),
  hearts: MASTER_DECK.filter((c) => c.effectiveSuit === 'hearts').sort(
    (a, b) => b.failOrder - a.failOrder,
  ),
};

function isCardAccountedFor(
  cardId: CardId,
  knownOutIds: Set<CardId>,
  hand: readonly Card[],
): boolean {
  if (knownOutIds.has(cardId)) return true;
  for (let i = 0; i < hand.length; i++) {
    if (hand[i].id === cardId) return true;
  }
  return false;
}

export function countHigherTrumpsOut(
  card: Card,
  knownOutIds: Set<CardId>,
  hand: readonly Card[],
): number {
  if (!card.isTrump) return 0;
  let count = 0;
  for (let i = 0; i < TRUMP_CARDS_DESC.length; i++) {
    const higher = TRUMP_CARDS_DESC[i];
    if (higher.trumpOrder <= card.trumpOrder) break;
    if (!isCardAccountedFor(higher.id, knownOutIds, hand)) {
      count++;
    }
  }
  return count;
}

export function isBossFailCard(
  card: Card,
  knownOutIds: Set<CardId>,
  hand: readonly Card[],
): boolean {
  if (card.isTrump) return false;
  const suitCards = FAIL_CARDS_BY_SUIT[card.effectiveSuit as FailSuit];
  for (let i = 0; i < suitCards.length; i++) {
    const higher = suitCards[i];
    if (higher.failOrder <= card.failOrder) break;
    if (!isCardAccountedFor(higher.id, knownOutIds, hand)) {
      return false;
    }
  }
  return true;
}

export function countUnseenFailCards(
  suit: FailSuit,
  knownOutIds: Set<CardId>,
  hand: readonly Card[],
): number {
  const suitCards = FAIL_CARDS_BY_SUIT[suit];
  let count = 0;
  for (let i = 0; i < suitCards.length; i++) {
    if (!isCardAccountedFor(suitCards[i].id, knownOutIds, hand)) {
      count++;
    }
  }
  return count;
}

export function wasSuitPlayedInPriorTricks(state: GameState, suit: EffectiveSuit): boolean {
  for (let ti = 0; ti < state.completedTricks.length; ti++) {
    const plays = state.completedTricks[ti].plays;
    for (let pi = 0; pi < plays.length; pi++) {
      if (plays[pi].card.effectiveSuit === suit) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns cards strictly higher than `card` in `card.effectiveSuit` that are
 * already accounted for outside `hand` (played in prior/current tricks or buried by Picker).
 */
export function getHigherAccountedCardsInSuit(
  card: Card,
  knownOutIds: Set<CardId>,
  hand: readonly Card[],
): Card[] {
  const handIds = new Set<CardId>(hand.map((c) => c.id));
  const suitCards = card.isTrump
    ? TRUMP_CARDS_DESC
    : FAIL_CARDS_BY_SUIT[card.effectiveSuit as FailSuit];
  const orderOf = (c: Card) => (c.isTrump ? c.trumpOrder : c.failOrder);
  const myOrder = orderOf(card);
  const out: Card[] = [];
  for (let i = 0; i < suitCards.length; i++) {
    const candidate = suitCards[i];
    if (orderOf(candidate) <= myOrder) break;
    if (knownOutIds.has(candidate.id) && !handIds.has(candidate.id)) {
      out.push(candidate);
    }
  }
  return out;
}

/**
 * Returns cards strictly higher than `card` in `card.effectiveSuit` that are
 * NOT yet played (or buried by Picker) and NOT in `hand`.
 */
export function getHigherUnseenCardsInSuit(
  card: Card,
  knownOutIds: Set<CardId>,
  hand: readonly Card[],
): Card[] {
  const suitCards = card.isTrump
    ? TRUMP_CARDS_DESC
    : FAIL_CARDS_BY_SUIT[card.effectiveSuit as FailSuit];
  const orderOf = (c: Card) => (c.isTrump ? c.trumpOrder : c.failOrder);
  const myOrder = orderOf(card);
  const out: Card[] = [];
  for (let i = 0; i < suitCards.length; i++) {
    const candidate = suitCards[i];
    if (orderOf(candidate) <= myOrder) break;
    if (!isCardAccountedFor(candidate.id, knownOutIds, hand)) {
      out.push(candidate);
    }
  }
  return out;
}

export interface PlayedCardKnowledge {
  knownOutIds: Set<CardId>;
  voidSuits: Set<EffectiveSuit>[];
  enemyTrumpsRemaining: number;
  confirmedNotPartner: boolean[];
  threatsBehind: number[];
  isLastToAct: boolean;
  noThreatBehindHasTrump: boolean;
}

/**
 * Computes strictly imperfect-information played-card knowledge available to `seat`
 * (prior completed tricks, earlier plays in current trick, and own buried cards if Picker).
 */
export function getPlayedCardKnowledge(
  state: GameState,
  seat: number,
  difficulty: Difficulty = 'hard',
): PlayedCardKnowledge {
  const tracker = buildPlayedTracker(state, seat);
  const playerCount = state.rules.playerCount;
  const remainingCount = playerCount - 1 - state.currentTrick.plays.length;
  const threatsBehind: number[] = [];
  for (let offset = 1; offset <= remainingCount; offset++) {
    const s = (seat + offset) % playerCount;
    if (getTeamRelation(state, seat, s, tracker, difficulty) !== 'confirmed-ally') {
      threatsBehind.push(s);
    }
  }
  const isLastToAct = remainingCount <= 0;
  const noThreatBehindHasTrump =
    tracker.enemyTrumpsRemaining === 0 ||
    threatsBehind.every((s) => tracker.voidSuits[s].has('trump'));
  return {
    knownOutIds: tracker.knownOutIds,
    voidSuits: tracker.voidSuits,
    enemyTrumpsRemaining: tracker.enemyTrumpsRemaining,
    confirmedNotPartner: tracker.confirmedNotPartner,
    threatsBehind,
    isLastToAct,
    noThreatBehindHasTrump,
  };
}

/**
 * Returns opponent seats (or only `threatsBehind` when `behindOnly` is true)
 * that have already shown void in `suit` in prior/current plays.
 */
export function getKnownVoidThreatSeats(
  state: GameState,
  seat: number,
  suit: EffectiveSuit,
  knowledge: PlayedCardKnowledge,
  behindOnly = false,
  difficulty: Difficulty = 'hard',
): number[] {
  if (behindOnly) {
    return knowledge.threatsBehind.filter((s) => knowledge.voidSuits[s].has(suit));
  }
  const out: number[] = [];
  const count = state.rules.playerCount;
  for (let s = 0; s < count; s++) {
    if (s === seat) continue;
    const rel = getTeamRelation(state, seat, s, knowledge, difficulty);
    if (rel !== 'confirmed-ally' && knowledge.voidSuits[s].has(suit)) {
      out.push(s);
    }
  }
  return out;
}

export interface FirstCalledSuitTrickInfo {
  calledCardId: CardId;
  calledSuit: FailSuit;
  calledRank: 'A' | '10';
  calledPoints: number;
  calledCardPlayed: boolean;
  seatHoldsCalledCard: boolean;
  remainingSeatsBehind: number;
  calledCardPendingBehind: boolean;
  trumpAlreadyPlayed: boolean;
  isDefender: boolean;
  pickerSideCannotTrumpBehind: boolean;
  pickerSideWillWinIfUntrumped: boolean;
  guaranteedTrickPoints: number;
  pickerPartnerGuaranteedBehind: boolean;
}

/**
 * Analyzes forced called-card certainty on the FIRST lead of the called suit
 * (Called Ace, Call-10, or Unknown/Card Under) strictly from public state + `seat`'s own hand.
 * Never reads hidden opponent hands or another seat's `partnerSeat`.
 */
export function analyzeFirstCalledSuitTrick(
  state: GameState,
  seat: number,
): FirstCalledSuitTrickInfo | null {
  if (
    state.goingAlone ||
    state.isLeaster ||
    state.calledCard === null ||
    state.calledSuitLed ||
    state.currentTrick.plays.length === 0 ||
    state.currentTrick.leadEffectiveSuit !== state.calledCard.suit
  ) {
    return null;
  }

  const called = state.calledCard;
  const trick = state.currentTrick;
  const calledPoints = called.rank === 'A' ? 11 : 10;
  const calledCardPlayed = trick.plays.some((p) => p.card.id === called.cardId);
  const hand = state.hands[seat] ?? [];
  const seatHoldsCalledCard = hand.some((c) => c.id === called.cardId);
  const remainingSeatsBehind = state.rules.playerCount - 1 - trick.plays.length;
  const calledCardPendingBehind =
    !calledCardPlayed && !seatHoldsCalledCard && remainingSeatsBehind > 0;
  const trumpAlreadyPlayed = trick.plays.some((p) => !p.isCardUnder && p.card.isTrump);
  const isDefender =
    seat !== state.pickerSeat &&
    !seatHoldsCalledCard &&
    (!state.partnerRevealed || seat !== state.partnerSeat);
  // On the first lead of the called suit:
  // - Partner already played or MUST play the fail called card (cannot trump).
  // - Picker already played, MUST follow the fail called suit, or MUST play face-down Card Under.
  const pickerSideCannotTrumpBehind = isDefender;
  const pickerSideWillWinIfUntrumped = !trumpAlreadyPlayed;
  const guaranteedTrickPoints = trick.points + (calledCardPendingBehind ? calledPoints : 0);
  const pickerPartnerGuaranteedBehind =
    seat === state.pickerSeat &&
    !trumpAlreadyPlayed &&
    calledCardPendingBehind &&
    remainingSeatsBehind === 1;

  return {
    calledCardId: called.cardId,
    calledSuit: called.suit,
    calledRank: called.rank,
    calledPoints,
    calledCardPlayed,
    seatHoldsCalledCard,
    remainingSeatsBehind,
    calledCardPendingBehind,
    trumpAlreadyPlayed,
    isDefender,
    pickerSideCannotTrumpBehind,
    pickerSideWillWinIfUntrumped,
    guaranteedTrickPoints,
    pickerPartnerGuaranteedBehind,
  };
}

function pickGuaranteedTrumpWinner(winningTrumps: readonly Card[]): Card {
  const diamondPointers = winningTrumps
    .filter((c) => c.suit === 'diamonds' && c.points >= 4)
    .sort((a, b) => b.points - a.points || a.trumpOrder - b.trumpOrder);
  if (diamondPointers.length > 0) {
    return diamondPointers[0];
  }
  return sortWinningCards(winningTrumps)[0];
}

export type SchmearBlockReason =
  | 'solo-picker-behind'
  | 'picker-behind'
  | 'threat-void-in-suit'
  | 'suit-exhausted'
  | 'non-boss-fail'
  | 'repeat-fail-lead'
  | 'weak-trump-with-threats'
  | 'too-many-threats';

export interface AllyTrickSafety {
  safeWin: boolean;
  canSchmearFail: boolean;
  canSchmearDiamond: boolean;
  blockReason: SchmearBlockReason | null;
  threatsBehind: number[];
  pickerBehind: boolean;
  soloPickerBehind: boolean;
  anyThreatKnownVoid: boolean;
  unseenInLeadSuit: number;
  suitPlayedEarlier: boolean;
}

function assessAllyTrickSafetyWithTracker(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  tracker: PlayedTracker,
): AllyTrickSafety {
  const trick = state.currentTrick;
  const playerCount = state.rules.playerCount;
  const remainingCount = playerCount - 1 - trick.plays.length;
  const threatsBehind: number[] = [];

  for (let offset = 1; offset <= remainingCount; offset++) {
    const s = (seat + offset) % playerCount;
    if (getTeamRelation(state, seat, s, tracker, personality.difficulty) !== 'confirmed-ally') {
      threatsBehind.push(s);
    }
  }

  const hasNoThreatBehind = threatsBehind.length === 0;
  const pickerBehind = state.pickerSeat !== null && threatsBehind.includes(state.pickerSeat);
  const soloPickerBehind = pickerBehind && (canSeatSeeGoingAlone(state, seat) || playerCount === 3);

  const leadSuit = trick.leadEffectiveSuit!;
  const currentBest = getTrickWinningPlay(trick)!;
  if (currentBest.isCardUnder) {
    return {
      safeWin: false,
      canSchmearFail: false,
      canSchmearDiamond: false,
      blockReason: 'non-boss-fail',
      threatsBehind,
      pickerBehind,
      soloPickerBehind,
      anyThreatKnownVoid: false,
      unseenInLeadSuit: 0,
      suitPlayedEarlier: false,
    };
  }
  const viewerHand = state.hands[seat] ?? [];

  // On the first lead of the called suit, neither Picker nor Partner can trump behind a Defender.
  const calledInfo = analyzeFirstCalledSuitTrick(state, seat);
  if (
    calledInfo?.pickerSideCannotTrumpBehind &&
    currentBest.card.isTrump &&
    currentBest.seat !== state.pickerSeat
  ) {
    return {
      safeWin: true,
      canSchmearFail: true,
      canSchmearDiamond: true,
      blockReason: null,
      threatsBehind: [],
      pickerBehind: false,
      soloPickerBehind: false,
      anyThreatKnownVoid: false,
      unseenInLeadSuit: 0,
      suitPlayedEarlier: false,
    };
  }

  const higherTrumpsOut = currentBest.card.isTrump
    ? countHigherTrumpsOut(currentBest.card, tracker.knownOutIds, viewerHand)
    : 0;
  const bossFail =
    !currentBest.card.isTrump && isBossFailCard(currentBest.card, tracker.knownOutIds, viewerHand);
  const unseenInLeadSuit =
    leadSuit === 'trump'
      ? tracker.enemyTrumpsRemaining
      : countUnseenFailCards(leadSuit, tracker.knownOutIds, viewerHand);
  const suitPlayedEarlier = wasSuitPlayedInPriorTricks(state, leadSuit);
  const anyThreatKnownVoid = threatsBehind.some((s) => tracker.voidSuits[s].has(leadSuit));
  const noThreatBehindHasTrump =
    tracker.enemyTrumpsRemaining === 0 ||
    threatsBehind.every((s) => tracker.voidSuits[s].has('trump'));
  const allThreatsBehindVoidInLeadAndTrump =
    !currentBest.card.isTrump &&
    noThreatBehindHasTrump &&
    threatsBehind.every((s) => tracker.voidSuits[s].has(leadSuit));

  const safeWin =
    hasNoThreatBehind ||
    (currentBest.card.isTrump && (noThreatBehindHasTrump || higherTrumpsOut === 0)) ||
    (!currentBest.card.isTrump && noThreatBehindHasTrump && bossFail) ||
    allThreatsBehindVoidInLeadAndTrump;

  if (safeWin) {
    return {
      safeWin: true,
      canSchmearFail: true,
      canSchmearDiamond: true,
      blockReason: null,
      threatsBehind,
      pickerBehind,
      soloPickerBehind,
      anyThreatKnownVoid,
      unseenInLeadSuit,
      suitPlayedEarlier,
    };
  }

  let canSchmearFail = false;
  let blockReason: SchmearBlockReason | null = null;

  if (!currentBest.card.isTrump) {
    if (!bossFail) {
      blockReason = 'non-boss-fail';
    } else if (!noThreatBehindHasTrump && anyThreatKnownVoid) {
      blockReason = 'threat-void-in-suit';
    } else if (!noThreatBehindHasTrump && unseenInLeadSuit === 0) {
      blockReason = 'suit-exhausted';
    } else if (!noThreatBehindHasTrump && soloPickerBehind) {
      blockReason = 'solo-picker-behind';
    } else if (!noThreatBehindHasTrump && suitPlayedEarlier) {
      blockReason = 'repeat-fail-lead';
    } else {
      const pickerMustFollowCalledSuit =
        !state.goingAlone &&
        state.calledCard !== null &&
        !state.calledSuitLed &&
        leadSuit === state.calledCard.suit;

      if (!noThreatBehindHasTrump && pickerBehind && !pickerMustFollowCalledSuit) {
        if (
          unseenInLeadSuit >= 3 &&
          threatsBehind.length === 1 &&
          personality.schmearAggression >= 75
        ) {
          canSchmearFail = true;
        } else {
          blockReason = 'picker-behind';
        }
      } else {
        const ruffThreatCount =
          pickerBehind && pickerMustFollowCalledSuit
            ? threatsBehind.length - 1
            : threatsBehind.length;

        if (ruffThreatCount === 0) {
          if (personality.schmearAggression >= 50) {
            canSchmearFail = true;
          } else {
            blockReason = 'too-many-threats';
          }
        } else if (unseenInLeadSuit <= 1) {
          blockReason = 'suit-exhausted';
        } else if (ruffThreatCount === 1) {
          if (personality.schmearAggression >= 50) {
            canSchmearFail = true;
          } else {
            blockReason = 'too-many-threats';
          }
        } else if (ruffThreatCount === 2 && unseenInLeadSuit >= 3) {
          if (personality.schmearAggression >= 65) {
            canSchmearFail = true;
          } else {
            blockReason = 'too-many-threats';
          }
        } else if (unseenInLeadSuit >= 3 && personality.schmearAggression >= 80) {
          canSchmearFail = true;
        } else {
          blockReason = 'too-many-threats';
        }
      }
    }
  } else {
    // Ally is winning with trump, with higherTrumpsOut >= 1 and enemyTrumpsRemaining > 0
    if (higherTrumpsOut === 1) {
      if (soloPickerBehind) {
        if (personality.schmearAggression >= 75) {
          canSchmearFail = true;
        } else {
          blockReason = 'solo-picker-behind';
        }
      } else if (pickerBehind) {
        if (personality.schmearAggression >= 65) {
          canSchmearFail = true;
        } else {
          blockReason = 'picker-behind';
        }
      } else if (personality.schmearAggression >= 45) {
        canSchmearFail = true;
      } else {
        blockReason = 'weak-trump-with-threats';
      }
    } else if (higherTrumpsOut === 2) {
      if (soloPickerBehind) {
        blockReason = 'solo-picker-behind';
      } else if (pickerBehind) {
        blockReason = 'picker-behind';
      } else if (threatsBehind.length === 1) {
        if (personality.schmearAggression >= 55) {
          canSchmearFail = true;
        } else {
          blockReason = 'weak-trump-with-threats';
        }
      } else if (personality.schmearAggression >= 70) {
        canSchmearFail = true;
      } else {
        blockReason = 'weak-trump-with-threats';
      }
    } else {
      if (currentBest.card.trumpOrder >= 11 && !pickerBehind && threatsBehind.length === 1) {
        if (personality.schmearAggression >= 70) {
          canSchmearFail = true;
        } else {
          blockReason = 'weak-trump-with-threats';
        }
      } else {
        blockReason = 'weak-trump-with-threats';
      }
    }
  }

  return {
    safeWin: false,
    canSchmearFail,
    canSchmearDiamond: false,
    blockReason: canSchmearFail ? null : blockReason,
    threatsBehind,
    pickerBehind,
    soloPickerBehind,
    anyThreatKnownVoid,
    unseenInLeadSuit,
    suitPlayedEarlier,
  };
}

/**
 * Assesses whether an ally's current winning trick is safe enough to schmear points into,
 * using strictly imperfect-information knowledge available to `seat`.
 */
export function assessAllyTrickSafety(
  state: GameState,
  seat: number,
  personality: AIPersonality,
): AllyTrickSafety | null {
  const trick = state.currentTrick;
  if (trick.plays.length === 0 || !trick.leadEffectiveSuit) return null;
  const currentBest = getTrickWinningPlay(trick);
  if (!currentBest) return null;
  const tracker = buildPlayedTracker(state, seat);
  const relation = getTeamRelation(
    state,
    seat,
    currentBest.seat,
    tracker,
    personality.difficulty,
  );
  if (relation !== 'confirmed-ally') return null;
  return assessAllyTrickSafetyWithTracker(state, seat, personality, tracker);
}

export function isBossTrump(
  card: Card,
  knownOutIds: Set<CardId>,
  hand: readonly Card[] = [],
): boolean {
  if (!card.isTrump) return false;
  for (let i = 0; i < TRUMP_CARDS_DESC.length; i++) {
    const higher = TRUMP_CARDS_DESC[i];
    if (higher.trumpOrder <= card.trumpOrder) break;
    if (!isCardAccountedFor(higher.id, knownOutIds, hand)) return false;
  }
  return true;
}

function anyOpponentVoidInSuit(
  state: GameState,
  mySeat: number,
  suit: EffectiveSuit,
  tracker: PlayedTracker,
  difficulty: Difficulty,
): boolean {
  const count = state.rules.playerCount;
  for (let s = 0; s < count; s++) {
    if (s === mySeat) continue;
    const rel = getTeamRelation(state, mySeat, s, tracker, difficulty);
    if (rel !== 'confirmed-ally' && tracker.voidSuits[s].has(suit)) {
      return true;
    }
  }
  return false;
}

export function choosePlayCard(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  rng: () => number = Math.random,
): CardId {
  const legal = getLegalPlays(state, seat);
  if (legal.length === 1) return legal[0].id;

  // Easy mode occasionally picks a suboptimal legal card
  if (personality.difficulty === 'easy' && rng() < 0.32) {
    return legal[Math.floor(rng() * legal.length)].id;
  }

  if (state.isLeaster) {
    return chooseLeasterPlay(state, seat, legal);
  }

  const tracker = buildPlayedTracker(state, seat);
  const trick = state.currentTrick;
  const isLeading = trick.plays.length === 0;
  const isPickerSide =
    seat === state.pickerSeat || (!state.goingAlone && seat === state.partnerSeat);
  const isLastToAct = trick.plays.length === state.rules.playerCount - 1;

  // Medium (Club) AI occasionally makes slight suboptimal noise on close plays & skips deep card counting
  if (personality.difficulty === 'medium' && !isLeading && rng() < 0.08 && legal.length > 1) {
    const nonPointers = legal.filter((c) => c.points < 10);
    if (nonPointers.length > 0 && rng() < 0.5) {
      return nonPointers[Math.floor(rng() * nonPointers.length)].id;
    }
  }

  if (isLeading) {
    return chooseLeadCard(state, seat, legal, personality, isPickerSide, tracker);
  }

  // First lead of called suit: forced called-card certainty for Defenders and Picker
  const calledInfo = analyzeFirstCalledSuitTrick(state, seat);
  if (calledInfo && calledInfo.pickerSideCannotTrumpBehind && !calledInfo.trumpAlreadyPlayed) {
    const winningTrumps = legal.filter((c) => c.isTrump);
    if (winningTrumps.length > 0) {
      return pickGuaranteedTrumpWinner(winningTrumps).id;
    }
    return pickCheapestDuck(legal, state.hands[seat]);
  }
  if (calledInfo && seat === state.pickerSeat) {
    if (calledInfo.trumpAlreadyPlayed) {
      return pickCheapestDuck(legal, state.hands[seat]);
    }
    if (calledInfo.calledCardPendingBehind) {
      if (calledInfo.pickerPartnerGuaranteedBehind || tracker.enemyTrumpsRemaining === 0) {
        const highestPts = legal.toSorted(
          (a, b) => b.points - a.points || b.failOrder - a.failOrder,
        );
        return highestPts[0].id;
      }
      return pickCheapestDuck(legal, state.hands[seat]);
    }
  }

  const leadSuit = trick.leadEffectiveSuit!;
  const currentBest = getTrickWinningPlay(trick)!;
  const relation = getTeamRelation(
    state,
    seat,
    currentBest.seat,
    tracker,
    personality.difficulty,
  );

  const winningCards = legal.filter(
    (c) => comparePlayAgainstBest(c, currentBest, leadSuit) > 0,
  );
  const losingCards = legal.filter(
    (c) => comparePlayAgainstBest(c, currentBest, leadSuit) <= 0,
  );

  // Case A: Confirmed ally is currently winning the trick -> schmear or duck cheaply
  if (relation === 'confirmed-ally' && !currentBest.isCardUnder) {
    // MC-verified (+0.0004 EV/hand): on Trick 1 in 5P when Picker leads low trump unrevealed,
    // secret partner holding Q♣ or Q♠ steps up to protect the trick from threats behind.
    if (
      state.rules.playerCount === 5 &&
      !state.goingAlone &&
      !state.partnerRevealed &&
      seat === state.partnerSeat &&
      state.completedTricks.length === 0 &&
      trick.leadSeat === state.pickerSeat &&
      leadSuit === 'trump' &&
      !isLastToAct &&
      currentBest.seat === state.pickerSeat &&
      currentBest.card.isTrump &&
      currentBest.card.trumpOrder <= 8 &&
      personality.difficulty === 'hard'
    ) {
      const topQueen = legal.find((c) => c.id === 'Q-clubs' || c.id === 'Q-spades');
      if (topQueen) return topQueen.id;
    }

    const safety = assessAllyTrickSafetyWithTracker(state, seat, personality, tracker);

    if (safety.canSchmearFail) {
      const failPointers = legal
        .filter((c) => !c.isTrump && c.points >= 4)
        .sort((a, b) => b.points - a.points || a.failOrder - b.failOrder);
      if (failPointers.length > 0) {
        return failPointers[0].id;
      }
      if (safety.canSchmearDiamond) {
        const diamondPointers = legal
          .filter((c) => c.isTrump && c.suit === 'diamonds' && c.points >= 10)
          .sort((a, b) => b.points - a.points);
        if (diamondPointers.length > 0) {
          return diamondPointers[0].id;
        }
      }
    } else if (!currentBest.card.isTrump && safety.blockReason === 'non-boss-fail') {
      const bossWin = winningCards.find(
        (c) => !c.isTrump && isBossFailCard(c, tracker.knownOutIds, state.hands[seat]),
      );
      const noThreatBehindHasTrump =
        tracker.enemyTrumpsRemaining === 0 ||
        safety.threatsBehind.every((s) => tracker.voidSuits[s].has('trump'));
      if (
        bossWin &&
        (noThreatBehindHasTrump ||
          (!safety.soloPickerBehind &&
            !safety.pickerBehind &&
            !safety.anyThreatKnownVoid &&
            !safety.suitPlayedEarlier &&
            safety.unseenInLeadSuit > 0))
      ) {
        return bossWin.id;
      }
    }

    return pickCheapestDuck(losingCards.length > 0 ? losingCards : legal, state.hands[seat]);
  }

  // Case B: Unknown seat (unrevealed 5-player partner ambiguity) is currently winning
  if (relation === 'unknown') {
    // Do NOT schmear 10s/As onto an unverified partner!
    // If last to act on a juicy trick and we can overtake cheaply with a fail Ace or low trump, take it.
    if (isLastToAct && winningCards.length > 0 && trick.points >= 12) {
      const cheapest = sortWinningCards(winningCards)[0];
      if (!cheapest.isTrump || cheapest.trumpOrder <= 8) {
        return cheapest.id;
      }
    }
    return pickCheapestDuck(losingCards.length > 0 ? losingCards : legal, state.hands[seat]);
  }

  // Case C: Confirmed enemy is winning -> decide whether to take or duck
  if (winningCards.length > 0) {
    const sortedWinners = sortWinningCards(winningCards);
    const cheapestWin = sortedWinners[0];
    const trickHasJuice = trick.points >= 10 || currentBest.card.points >= 10;

    const playerCount = state.rules.playerCount;
    const remainingCount = playerCount - 1 - trick.plays.length;
    const threatsBehind: number[] = [];
    for (let offset = 1; offset <= remainingCount; offset++) {
      const s = (seat + offset) % playerCount;
      if (getTeamRelation(state, seat, s, tracker, personality.difficulty) !== 'confirmed-ally') {
        threatsBehind.push(s);
      }
    }
    const noThreatBehindHasTrump =
      tracker.enemyTrumpsRemaining === 0 ||
      threatsBehind.every((s) => tracker.voidSuits[s].has('trump'));

    // Winning with a fail card (e.g. fail Ace) is nearly always right unless an enemy behind is void & has trump
    const canWinWithFail = !cheapestWin.isTrump;
    const enemyMightRuffBehind =
      canWinWithFail &&
      threatsBehind.length > 0 &&
      !noThreatBehindHasTrump &&
      (threatsBehind.some((s) => tracker.voidSuits[s].has(leadSuit)) ||
        countUnseenFailCards(leadSuit as FailSuit, tracker.knownOutIds, state.hands[seat]) === 0);

    const shouldTake =
      (canWinWithFail && !enemyMightRuffBehind) ||
      (isLastToAct && (trick.points >= 4 || isPickerSide)) ||
      trickHasJuice ||
      (isPickerSide && trick.points >= 6) ||
      (losingCards.length > 0 && losingCards.every((c) => c.points >= 10));

    if (shouldTake) {
      // MC-verified (+0.0017 EV/hand 3P, z=2.18): on late tricks when winning clinches 61+
      // for Picker side, take with the strongest winning card to prevent overtake behind.
      if (
        !isLastToAct &&
        isPickerSide &&
        personality.difficulty === 'hard' &&
        sortedWinners.length > 1 &&
        state.pickerSeat !== null &&
        state.completedTricks.length >= (state.rules.playerCount === 5 ? 4 : 7) &&
        threatsBehind.length > 0 &&
        !noThreatBehindHasTrump &&
        countHigherTrumpsOut(cheapestWin, tracker.knownOutIds, state.hands[seat]) > 0
      ) {
        let knownPickerPts = state.trickPoints[state.pickerSeat] ?? 0;
        if (
          !state.goingAlone &&
          state.partnerSeat !== null &&
          (state.partnerRevealed || seat === state.partnerSeat)
        ) {
          knownPickerPts += state.trickPoints[state.partnerSeat] ?? 0;
        }
        if (seat === state.pickerSeat) {
          for (let bi = 0; bi < state.buried.length; bi++) {
            knownPickerPts += state.buried[bi].points;
          }
        }
        const topWin = sortedWinners[sortedWinners.length - 1];
        if (knownPickerPts < 61 && knownPickerPts + trick.points + topWin.points >= 61) {
          return topWin.id;
        }
      }
      if (
        !currentBest.card.isTrump &&
        (isLastToAct || threatsBehind.length === 0 || noThreatBehindHasTrump) &&
        cheapestWin.isTrump &&
        personality.difficulty === 'hard'
      ) {
        return pickGuaranteedTrumpWinner(sortedWinners).id;
      }
      if (
        !isLastToAct &&
        trick.points >= 14 &&
        personality.difficulty === 'hard' &&
        sortedWinners.length > 1 &&
        threatsBehind.length > 0 &&
        !noThreatBehindHasTrump &&
        countHigherTrumpsOut(cheapestWin, tracker.knownOutIds, state.hands[seat]) > 0
      ) {
        const strongTrump = sortedWinners.find(
          (c) =>
            c.isTrump &&
            (c.trumpOrder >= 10 || isBossTrump(c, tracker.knownOutIds, state.hands[seat])),
        );
        if (strongTrump) return strongTrump.id;
      }
      return cheapestWin.id;
    }
  }

  return pickCheapestDuck(losingCards.length > 0 ? losingCards : legal, state.hands[seat]);
}

function sortWinningCards(winningCards: readonly Card[]): Card[] {
  return winningCards.toSorted((a, b) => {
    if (a.isTrump !== b.isTrump) return a.isTrump ? 1 : -1;
    if (a.isTrump && b.isTrump) return a.trumpOrder - b.trumpOrder;
    return a.failOrder - b.failOrder;
  });
}

function chooseLeadCard(
  state: GameState,
  seat: number,
  legal: Card[],
  personality: AIPersonality,
  isPickerSide: boolean,
  tracker: PlayedTracker,
): CardId {
  const underCard =
    seat === state.pickerSeat &&
    !state.goingAlone &&
    !state.isLeaster &&
    state.calledCard?.isUnknown &&
    !state.calledSuitLed &&
    state.calledCard.underCardId
      ? legal.find((c) => c.id === state.calledCard!.underCardId) ?? null
      : null;
  const normalLegal =
    underCard && legal.length > 1
      ? legal.filter((c) => c.id !== underCard.id)
      : legal;
  const trumps = normalLegal.filter((c) => c.isTrump).sort((a, b) => b.trumpOrder - a.trumpOrder);
  const fails = normalLegal.filter((c) => !c.isTrump);
  const failAces = fails.filter((c) => c.rank === 'A');

  // 1. On Hard, if all opposing trumps are already out, cash unbeatable boss fail pointers immediately!
  if (personality.difficulty === 'hard' && tracker.enemyTrumpsRemaining === 0) {
    const bossFails = fails
      .filter((c) => isBossFailCard(c, tracker.knownOutIds, state.hands[seat]))
      .sort((a, b) => b.points - a.points || b.failOrder - a.failOrder);
    if (bossFails.length > 0 && (bossFails[0].points >= 4 || trumps.length === 0)) {
      return bossFails[0].id;
    }
  }

  // 2. Partner (secret or revealed) holding Q♣/Q♠ can lead high Queen to bleed defenders' trumps
  if (
    !state.goingAlone &&
    seat === state.partnerSeat &&
    trumps.length > 0 &&
    trumps[0].trumpOrder >= 13 &&
    tracker.enemyTrumpsRemaining > 0 &&
    personality.difficulty !== 'easy'
  ) {
    return trumps[0].id;
  }

  // 2.5. On Trick 1 in 5-player with unrevealed partner, Picker leads LOW trump BEFORE cashing
  // a fail Ace (forces defenders to spend big trumps and invites the secret partner to step up).
  const isOpeningUnrevealedPickerLead =
    state.completedTricks.length === 0 &&
    seat === state.pickerSeat &&
    !state.goingAlone &&
    !state.partnerRevealed &&
    state.rules.playerCount === 5 &&
    personality.difficulty !== 'easy';
  if (
    isOpeningUnrevealedPickerLead &&
    trumps.length >= 2 &&
    tracker.enemyTrumpsRemaining > 0 &&
    personality.trumpAggression >= 45
  ) {
    return trumps[trumps.length - 1].id;
  }

  // 3. Cash unplayed fail Aces that aren't visibly threatened by a known opponent void
  // or mathematically guaranteed void (fewer unseen cards in that suit than other players).
  if (failAces.length > 0) {
    const otherPlayers = state.rules.playerCount - 1;
    const safeAces =
      personality.difficulty === 'easy' || tracker.enemyTrumpsRemaining === 0
        ? failAces
        : failAces.filter((a) => {
            if (
              anyOpponentVoidInSuit(
                state,
                seat,
                a.effectiveSuit,
                tracker,
                personality.difficulty,
              )
            ) {
              return false;
            }
            const unseenInSuit = countUnseenFailCards(
              a.effectiveSuit as FailSuit,
              tracker.knownOutIds,
              state.hands[seat],
            );
            return unseenInSuit >= otherPlayers;
          });
    const pool = safeAces.length > 0 ? safeAces : failAces;
    const preferredAce =
      pool.find((c) => c.id !== state.calledCard?.cardId) ?? pool[0];
    if (safeAces.length > 0) {
      return preferredAce.id;
    }
    // Only lead an unsafe Ace when no trumps and no 0-point fail lead exist
    if (trumps.length === 0 && !fails.some((c) => c.points === 0)) {
      return preferredAce.id;
    }
  }

  // 4. Picker side leading: bleed trump aggressively or bring out called Ace
  if (isPickerSide) {
    if (
      trumps.length > 0 &&
      tracker.enemyTrumpsRemaining > 0 &&
      (personality.trumpAggression >= 45 ||
        isBossTrump(trumps[0], tracker.knownOutIds, state.hands[seat]))
    ) {
      if (
        isBossTrump(trumps[0], tracker.knownOutIds, state.hands[seat]) ||
        trumps[0].trumpOrder >= 12
      ) {
        return trumps[0].id;
      }
      if (state.partnerRevealed && trumps.length >= 2) {
        return trumps[trumps.length - 1].id;
      }
      return trumps[0].id;
    }

    // Picker leading called suit to find Partner
    if (seat === state.pickerSeat && state.calledCard && !state.calledSuitLed) {
      if (state.calledCard.isUnknown && underCard) return underCard.id;
      const holdCard = fails.find((c) => c.effectiveSuit === state.calledCard!.suit);
      if (holdCard) return holdCard.id;
    }
  }

  // 5. Defenders leading: lead called suit to expose partner & force picker to follow
  if (!isPickerSide) {
    if (state.calledCard && !state.calledSuitLed) {
      const calledSuitFail = fails
        .filter((c) => c.effectiveSuit === state.calledCard!.suit)
        .sort((a, b) => a.points - b.points);
      if (calledSuitFail.length > 0) {
        return calledSuitFail[0].id;
      }
    }
    const safeFails = fails.toSorted((a, b) => a.points - b.points || a.failOrder - b.failOrder);
    if (safeFails.length > 0) {
      if (state.pickerSeat !== null && tracker.voidSuits[state.pickerSeat].size > 0) {
        const pickerVoids = tracker.voidSuits[state.pickerSeat];
        const bestSafe = safeFails[0];
        if (pickerVoids.has(bestSafe.effectiveSuit)) {
          const nonVoid = safeFails.find(
            (c) => !pickerVoids.has(c.effectiveSuit) && c.points <= bestSafe.points,
          );
          if (nonVoid) return nonVoid.id;
        }
      }
      return safeFails[0].id;
    }
  }

  // 6. Fallback: lead boss trump or lowest trump, else safest fail
  if (trumps.length > 0) {
    return isBossTrump(trumps[0], tracker.knownOutIds, state.hands[seat])
      ? trumps[0].id
      : trumps[trumps.length - 1].id;
  }
  const sortedFails = fails.toSorted((a, b) => a.points - b.points || a.failOrder - b.failOrder);
  return (sortedFails[0] ?? normalLegal[0] ?? legal[0]).id;
}

function chooseLeasterPlay(state: GameState, seat: number, legal: Card[]): CardId {
  const trick = state.currentTrick;
  const isLeading = trick.plays.length === 0;
  const myTricks = state.trickCounts[seat];
  const remainingCards = state.hands[seat].length;

  if (isLeading) {
    const sorted = legal.toSorted((a, b) => {
      if (a.points !== b.points) return a.points - b.points;
      if (a.isTrump !== b.isTrump) return a.isTrump ? 1 : -1;
      return a.failOrder - b.failOrder;
    });
    return sorted[0].id;
  }

  const leadSuit = trick.leadEffectiveSuit!;
  const best = getTrickWinningPlay(trick)!;
  const totalTricks = state.rules.playerCount === 5 ? 6 : 10;
  const isFinalTrick = trick.number === totalTricks;
  const losers = legal.filter((c) => compareCardsInTrick(c, best.card, leadSuit) <= 0);
  const winners = legal.filter((c) => compareCardsInTrick(c, best.card, leadSuit) > 0);

  if (isFinalTrick && myTricks > 0 && losers.length > 0) {
    const dump = losers.toSorted((a, b) => b.points - a.points || b.trumpOrder - a.trumpOrder);
    return dump[0].id;
  }

  if (losers.length > 0 && (myTricks > 0 || trick.points > 4 || remainingCards > 2)) {
    const dump = losers.toSorted((a, b) => b.points - a.points || b.trumpOrder - a.trumpOrder);
    return dump[0].id;
  }

  if (myTricks === 0 && trick.points <= 4 && winners.length > 0) {
    const cheapWin = winners.toSorted((a, b) => a.points - b.points || a.trumpOrder - b.trumpOrder);
    return cheapWin[0].id;
  }

  const safest = legal.toSorted((a, b) => a.points - b.points || a.trumpOrder - b.trumpOrder);
  return safest[0].id;
}

function pickCheapestDuck(cards: Card[], fullHand?: readonly Card[]): CardId {
  // Slight preference to shed from longer fail suits while keeping singleton low protectors or 0-point trumps
  const suitLen: Record<EffectiveSuit, number> = {
    trump: 0,
    clubs: 0,
    spades: 0,
    hearts: 0,
  };
  if (fullHand) {
    for (let i = 0; i < fullHand.length; i++) {
      suitLen[fullHand[i].effectiveSuit]++;
    }
  }

  const sorted = cards.toSorted((a, b) => {
    if (a.isTrump !== b.isTrump) return a.isTrump ? 1 : -1;
    if (a.points !== b.points) return a.points - b.points;
    if (a.isTrump && b.isTrump) return a.trumpOrder - b.trumpOrder;
    // Prefer shedding from longer suits when points are tied
    const lenDiff = suitLen[b.effectiveSuit] - suitLen[a.effectiveSuit];
    if (lenDiff !== 0) return lenDiff;
    return a.failOrder - b.failOrder;
  });
  return sorted[0].id;
}
