import { Card, CardId, DeckColorMode, EffectiveSuit, FailSuit, Rank, ResolvedTheme, Suit } from './types';

const SUITS: readonly Suit[] = ['clubs', 'spades', 'hearts', 'diamonds'];
export const FAIL_SUITS: readonly FailSuit[] = ['clubs', 'spades', 'hearts'];
const RANKS: readonly Rank[] = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

/**
 * Standard 4-color deck palette:
 * - Spades: Black
 * - Clubs: Green
 * - Hearts: Red
 * - Diamonds: Blue
 */
export const SUIT_COLORS: Record<Suit, { primary: string; tint: string; label: string }> = {
  spades: { primary: '#14181F', tint: '#E5E7EB', label: 'Spades (Black)' },
  clubs: { primary: '#15803D', tint: '#DCFCE7', label: 'Clubs (Green)' },
  hearts: { primary: '#DC2626', tint: '#FEE2E2', label: 'Hearts (Red)' },
  diamonds: { primary: '#2563EB', tint: '#DBEAFE', label: 'Diamonds (Blue)' },
};

/**
 * Traditional 2-color deck palette:
 * - Spades & Clubs: Black
 * - Hearts & Diamonds: Red
 */
export const SUIT_COLORS_2: Record<Suit, { primary: string; tint: string; label: string }> = {
  spades: { primary: '#14181F', tint: '#E5E7EB', label: 'Spades (Black)' },
  clubs: { primary: '#14181F', tint: '#E5E7EB', label: 'Clubs (Black)' },
  hearts: { primary: '#DC2626', tint: '#FEE2E2', label: 'Hearts (Red)' },
  diamonds: { primary: '#DC2626', tint: '#FEE2E2', label: 'Diamonds (Red)' },
};

export function getSuitColors(
  mode: DeckColorMode = '4-color',
): Record<Suit, { primary: string; tint: string; label: string }> {
  return mode === '2-color' ? SUIT_COLORS_2 : SUIT_COLORS;
}

/** High-contrast suit colors tuned for dark obsidian (#161816 / #232824) surfaces */
/** @public Loaded dynamically by scripts/wcag-lib.mjs */
export const DARK_SUIT_TEXT_COLORS: Record<Suit, string> = {
  spades: '#E6EBE7',
  clubs: '#6EE7A8',
  hearts: '#FF9B9E',
  diamonds: '#93C5FD',
};

const DARK_SUIT_TEXT_COLORS_2: Record<Suit, string> = {
  spades: '#E6EBE7',
  clubs: '#E6EBE7',
  hearts: '#FF9B9E',
  diamonds: '#FF9B9E',
};

function getDarkSurfaceSuitColors(
  mode: DeckColorMode = '4-color',
): Record<Suit, string> {
  return mode === '2-color' ? DARK_SUIT_TEXT_COLORS_2 : DARK_SUIT_TEXT_COLORS;
}

/** High-contrast suit colors tuned for sunlit alabaster/linen light surfaces (including #E1EFE5 felt) */
/** @public Loaded dynamically by scripts/wcag-lib.mjs */
export const LIGHT_SUIT_TEXT_COLORS: Record<Suit, string> = {
  spades: '#14181F',
  clubs: '#0C5A31',
  hearts: '#B91C1C',
  diamonds: '#1D4ED8',
};

const LIGHT_SUIT_TEXT_COLORS_2: Record<Suit, string> = {
  spades: '#14181F',
  clubs: '#14181F',
  hearts: '#B91C1C',
  diamonds: '#B91C1C',
};

function getLightSurfaceSuitColors(
  mode: DeckColorMode = '4-color',
): Record<Suit, string> {
  return mode === '2-color' ? LIGHT_SUIT_TEXT_COLORS_2 : LIGHT_SUIT_TEXT_COLORS;
}

export function getSurfaceSuitColors(
  mode: DeckColorMode = '4-color',
  theme: ResolvedTheme = 'dark',
): Record<Suit, string> {
  return theme === 'light'
    ? getLightSurfaceSuitColors(mode)
    : getDarkSurfaceSuitColors(mode);
}

export const SUIT_SYMBOLS: Record<Suit, string> = {
  clubs: '♣',
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
};

export const SUIT_NAMES: Record<Suit, string> = {
  clubs: 'Clubs',
  spades: 'Spades',
  hearts: 'Hearts',
  diamonds: 'Diamonds',
};

const CARD_POINTS: Record<Rank, number> = {
  A: 11,
  '10': 10,
  K: 4,
  Q: 3,
  J: 2,
  '9': 0,
  '8': 0,
  '7': 0,
};

/**
 * Exact Wisconsin Sheepshead trump hierarchy (highest -> lowest):
 * Q♣, Q♠, Q♥, Q♦, J♣, J♠, J♥, J♦, A♦, 10♦, K♦, 9♦, 8♦, 7♦
 */
export const TRUMP_RANKING: readonly CardId[] = [
  'Q-clubs',
  'Q-spades',
  'Q-hearts',
  'Q-diamonds',
  'J-clubs',
  'J-spades',
  'J-hearts',
  'J-diamonds',
  'A-diamonds',
  '10-diamonds',
  'K-diamonds',
  '9-diamonds',
  '8-diamonds',
  '7-diamonds',
];

const FAIL_RANK_ORDER: Record<Rank, number> = {
  A: 6,
  '10': 5,
  K: 4,
  '9': 3,
  '8': 2,
  '7': 1,
  Q: 0,
  J: 0,
};

const TRUMP_ORDER_MAP: ReadonlyMap<CardId, number> = new Map(
  TRUMP_RANKING.map((id, idx) => [id, TRUMP_RANKING.length - idx]),
);

const CARD_CATALOG: ReadonlyMap<CardId, Card> = (() => {
  const map = new Map<CardId, Card>();
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      const id: CardId = `${rank}-${suit}`;
      const trumpOrder = TRUMP_ORDER_MAP.get(id) ?? 0;
      const isTrump = trumpOrder > 0;
      const effectiveSuit: EffectiveSuit = isTrump ? 'trump' : (suit as FailSuit);
      const failOrder = isTrump ? 0 : FAIL_RANK_ORDER[rank];
      map.set(
        id,
        Object.freeze({
          id,
          suit,
          rank,
          isTrump,
          trumpOrder,
          failOrder,
          points: CARD_POINTS[rank],
          effectiveSuit,
        }),
      );
    }
  }
  return map;
})();

const CARD_SHORT_LABELS: Readonly<Record<CardId, string>> = (() => {
  const out = {} as Record<CardId, string>;
  for (const [id, c] of CARD_CATALOG) {
    out[id] = `${c.rank}${SUIT_SYMBOLS[c.suit]}`;
  }
  return Object.freeze(out);
})();

export const MASTER_DECK: readonly Card[] = Object.freeze(Array.from(CARD_CATALOG.values()));

export const TRUMP_CARDS_DESC: readonly Card[] = Object.freeze(
  TRUMP_RANKING.map((id) => CARD_CATALOG.get(id)!),
);

export const ACE_CARD_IDS: Record<FailSuit, CardId> = {
  clubs: 'A-clubs',
  spades: 'A-spades',
  hearts: 'A-hearts',
};

export const TEN_CARD_IDS: Record<FailSuit, CardId> = {
  clubs: '10-clubs',
  spades: '10-spades',
  hearts: '10-hearts',
};

export function getCard(id: CardId): Card {
  const card = CARD_CATALOG.get(id);
  if (!card) {
    throw new Error(`Unknown card id: ${id}`);
  }
  return card;
}

export function createDeck(): Card[] {
  return [...MASTER_DECK];
}

/** Cryptographically strong random int in [0, max) using Web Crypto rejection sampling when available. */
export function secureRandomInt(max: number): number {
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error(`Invalid secureRandomInt bound: ${max}`);
  }
  if (max === 1) return 0;
  const gCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint32Array) => Uint32Array } }).crypto;
  if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
    const maxRange = 0x100000000;
    const limit = Math.floor(maxRange / max) * max;
    const buf = new Uint32Array(1);
    let value = 0;
    do {
      gCrypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    return value % max;
  }
  return Math.floor(Math.random() * max);
}

/**
 * Cryptographically strong RNG returning floats in [0, 1) when globalThis.crypto.getRandomValues
 * is available (all modern browsers, Node 19+, modern native runtimes), falling back to Math.random.
 */
export function createSecureRng(): () => number {
  const gCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint32Array) => Uint32Array } }).crypto;
  const getRandomValues =
    gCrypto && typeof gCrypto.getRandomValues === 'function'
      ? gCrypto.getRandomValues.bind(gCrypto)
      : null;
  if (getRandomValues) {
    const buf = new Uint32Array(1);
    return () => {
      getRandomValues(buf);
      return buf[0] / 0x100000000;
    };
  }
  return Math.random;
}

/** Deterministic PRNG (Mulberry32) for tests or seeded training hands */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleDeck(deck: readonly Card[], rng?: () => number): Card[] {
  const copy = [...deck];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rng ? Math.floor(rng() * (i + 1)) : secureRandomInt(i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

const DISPLAY_SUIT_ORDER: Record<EffectiveSuit, number> = {
  trump: 0,
  clubs: 1,
  spades: 2,
  hearts: 3,
};

/**
 * Sorts a hand cleanly for Sheepshead players:
 * Trumps on the left (Q♣ -> 7♦), then fail suits (Clubs, Spades, Hearts) high to low.
 */
export function sortHand(hand: readonly Card[]): Card[] {
  return [...hand].sort((a, b) => {
    const suitDiff = DISPLAY_SUIT_ORDER[a.effectiveSuit] - DISPLAY_SUIT_ORDER[b.effectiveSuit];
    if (suitDiff !== 0) return suitDiff;
    if (a.isTrump && b.isTrump) {
      return b.trumpOrder - a.trumpOrder;
    }
    return b.failOrder - a.failOrder;
  });
}

export function formatCardShort(card: Card | CardId): string {
  return typeof card === 'string' ? CARD_SHORT_LABELS[card] : CARD_SHORT_LABELS[card.id];
}

export function formatSuitWithSymbol(suit: Suit): string {
  return `${SUIT_SYMBOLS[suit]} ${SUIT_NAMES[suit]}`;
}

export function countPoints(cards: readonly Card[]): number {
  return cards.reduce((acc, c) => acc + c.points, 0);
}
