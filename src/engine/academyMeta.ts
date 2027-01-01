export interface AcademyLessonSummary {
  id: string;
  number: number;
  shortTitle: string;
}

/**
 * Lightweight lesson metadata (~1.5 KB, zero engine/deal imports) used by
 * settings validation and the Lobby card so the full 15-deal curriculum stays
 * strictly inside the lazy `/play` route chunk.
 */
export const ACADEMY_LESSON_SUMMARIES: readonly AcademyLessonSummary[] = [
  { id: 'basics-tricks-and-points', number: 1, shortTitle: 'Tricks & Points' },
  { id: 'basics-trump-power', number: 2, shortTitle: 'Trump Power' },
  { id: 'basics-follow-suit', number: 3, shortTitle: 'Following Suit' },
  { id: 'core-pick-bury-call', number: 4, shortTitle: 'Pick, Bury & Call' },
  { id: 'core-secret-partner', number: 5, shortTitle: 'Secret Partner' },
  { id: 'core-scoring-schneider', number: 6, shortTitle: 'Scoring & Bonuses' },
  { id: 'tactics-schmearing', number: 7, shortTitle: 'Schmear & Starve' },
  { id: 'tactics-lead-trump', number: 8, shortTitle: 'Lead Trump Early' },
  { id: 'tactics-go-alone', number: 9, shortTitle: 'Go It Alone' },
  { id: 'house-leasters', number: 10, shortTitle: 'Leasters' },
  { id: 'house-cracking-doublers', number: 11, shortTitle: 'Cracking & Doublers' },
  { id: 'house-jack-of-diamonds', number: 12, shortTitle: 'Jack of Diamonds' },
  { id: 'house-call-ten', number: 13, shortTitle: 'Call-10 Rule' },
  { id: 'house-unknown-card-under', number: 14, shortTitle: 'Unknown / Under' },
  { id: 'house-three-player', number: 15, shortTitle: '3-Player Mode' },
  { id: 'house-blitz', number: 16, shortTitle: 'Blitz (2×)' },
  { id: 'house-no-ace-no-face-no-trump', number: 17, shortTitle: 'Misdeal Rule' },
];

export const ACADEMY_LESSON_IDS: readonly string[] = ACADEMY_LESSON_SUMMARIES.map((l) => l.id);
const VALID_ACADEMY_LESSON_ID_SET: ReadonlySet<string> = new Set(ACADEMY_LESSON_IDS);

export const LEGACY_LESSON_ID_MAP: Readonly<Record<string, string>> = {
  'deck-points': 'basics-tricks-and-points',
  'trump-order': 'basics-trump-power',
  'follow-suit': 'basics-follow-suit',
  'pick-bury-call': 'core-pick-bury-call',
  'schmear-scoring': 'tactics-schmearing',
};

export function normalizeCompletedLessonIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const mapped = LEGACY_LESSON_ID_MAP[item] ?? item;
    if (VALID_ACADEMY_LESSON_ID_SET.has(mapped) && !seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out;
}

export function getFirstUncompletedLessonSummary(
  completedIds: readonly string[],
): AcademyLessonSummary {
  const done = new Set(normalizeCompletedLessonIds(completedIds));
  return ACADEMY_LESSON_SUMMARIES.find((l) => !done.has(l.id)) ?? ACADEMY_LESSON_SUMMARIES[0];
}
