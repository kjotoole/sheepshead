import type { Rank, Suit } from '../engine/types';

export type SuitTextSegment =
  | { type: 'text'; text: string }
  | { type: 'suit'; suit: Suit; rank?: string; suitName?: string };

const SUIT_SYMBOL_PATTERN = /[♣♠♥♦]/;

const SUIT_BY_SYMBOL: Readonly<Record<string, Suit>> = {
  '♣': 'clubs',
  '♠': 'spades',
  '♥': 'hearts',
  '♦': 'diamonds',
};

const SUIT_DISPLAY_NAME: Readonly<Record<Suit, string>> = {
  clubs: 'Clubs',
  spades: 'Spades',
  hearts: 'Hearts',
  diamonds: 'Diamonds',
};

const RANK_DISPLAY_NAME: Readonly<Record<string, string>> = {
  A: 'Ace',
  K: 'King',
  Q: 'Queen',
  J: 'Jack',
  '10': '10',
  '9': '9',
  '8': '8',
  '7': '7',
};

const VARIATION_SELECTOR_RE = /([♣♠♥♦])[\uFE0E\uFE0F]/g;
const SUIT_TOKEN_RE =
  /(?:(10|[AKQJ987])([♣♠♥♦])|([♣♠♥♦])\s+(Clubs|Spades|Hearts|Diamonds)\b|([♣♠♥♦]))/g;

/** Normalize away emoji/text variation selectors immediately following suit symbols. */
function normalizeSuitVariationSelectors(text: string): string {
  return text.replace(VARIATION_SELECTOR_RE, '$1');
}

/** Returns true when `text` contains any playing-card suit symbol (`♣`, `♠`, `♥`, `♦`). */
export function hasSuitSymbol(text: string | null | undefined): boolean {
  if (!text) return false;
  return SUIT_SYMBOL_PATTERN.test(text);
}

/**
 * Parses a string into plain text runs and structured suit/card tokens so UI components
 * can render crisp vector SVG suit icons that match the playing cards instead of OS emojis.
 */
const HAS_SUIT_OR_VS_RE = /[♣♠♥♦\uFE0E\uFE0F]/;

export function parseSuitText(text: string): SuitTextSegment[] {
  if (!text) return [];
  if (!HAS_SUIT_OR_VS_RE.test(text)) {
    return [{ type: 'text', text }];
  }
  const normalized = normalizeSuitVariationSelectors(text);
  if (!SUIT_SYMBOL_PATTERN.test(normalized)) {
    return [{ type: 'text', text: normalized }];
  }

  const segments: SuitTextSegment[] = [];
  let lastIndex = 0;
  SUIT_TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = SUIT_TOKEN_RE.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        text: normalized.slice(lastIndex, match.index),
      });
    }

    const [, cardRank, cardSuitSym, namedSuitSym, suitName, standaloneSym] = match;
    if (cardRank && cardSuitSym) {
      segments.push({
        type: 'suit',
        suit: SUIT_BY_SYMBOL[cardSuitSym],
        rank: cardRank as Rank,
      });
    } else if (namedSuitSym && suitName) {
      segments.push({
        type: 'suit',
        suit: SUIT_BY_SYMBOL[namedSuitSym],
        suitName,
      });
    } else if (standaloneSym) {
      segments.push({
        type: 'suit',
        suit: SUIT_BY_SYMBOL[standaloneSym],
      });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < normalized.length) {
    segments.push({
      type: 'text',
      text: normalized.slice(lastIndex),
    });
  }

  return segments;
}

/**
 * Converts compact suit-symbol notation into screen-reader friendly English text.
 * Examples:
 * - "Call A♣" -> "Call Ace of Clubs"
 * - "Partner: J♦" -> "Partner: Jack of Diamonds"
 * - "♣ Clubs" -> "Clubs"
 * - "♦" -> "Diamonds"
 */
export function formatAccessibleSuitText(text: string): string {
  const segments = parseSuitText(text);
  if (segments.length === 0) return '';

  return segments
    .map((seg) => {
      if (seg.type === 'text') return seg.text;
      const suitLabel = seg.suitName ?? SUIT_DISPLAY_NAME[seg.suit];
      if (seg.rank) {
        const rankLabel = RANK_DISPLAY_NAME[seg.rank] ?? seg.rank;
        return `${rankLabel} of ${suitLabel}`;
      }
      return suitLabel;
    })
    .join('');
}
