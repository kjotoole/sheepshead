import type { AcademyLessonSummary } from './academyMeta';

export type AcademyChapterId = 'basics' | 'core' | 'strategy' | 'house-rules';

export type AcademyLevelLabel = 'Beginner' | 'Core Rules' | 'Strategy' | 'House Rule';

export interface AcademyChapterMeta {
  id: AcademyChapterId;
  number: number;
  title: string;
  subtitle: string;
}

export interface AcademyLessonCatalogEntry extends AcademyLessonSummary {
  chapter: AcademyChapterId;
  title: string;
  subtitle: string;
  levelLabel: AcademyLevelLabel;
}

/**
 * Shared chapter & lesson catalog metadata (zero engine/deal imports).
 * Imported by `AcademyCurriculumList` (on `/training` and in the in-table
 * curriculum modal) and spread into `ACADEMY_LESSONS` inside `academy.ts` so
 * titles and subtitles live in exactly one place in the bundle.
 */
export const ACADEMY_CHAPTERS: readonly AcademyChapterMeta[] = [
  {
    id: 'basics',
    number: 1,
    title: 'Trick-Taking Basics',
    subtitle: 'Brand new to card games? Learn tricks, points, trump, and following suit on a live table.',
  },
  {
    id: 'core',
    number: 2,
    title: 'Core Sheepshead Rules',
    subtitle: 'Pick up the blind, bury smartly, call a secret partner, and hit 61 points to win.',
  },
  {
    id: 'strategy',
    number: 3,
    title: 'Strategy & Tactics',
    subtitle: 'Feed points to allies, starve opponents, bleed trump early, and go it alone with monster hands.',
  },
  {
    id: 'house-rules',
    number: 4,
    title: 'House Rules & Modes',
    subtitle: 'Master Leasters, Cracking, Doublers, Jack of Diamonds, Call-10, Unknown Aces, 3-Player, Blitz, and Misdeals.',
  },
];

export const ACADEMY_LESSON_CATALOG: readonly AcademyLessonCatalogEntry[] = [
  {
    id: 'basics-tricks-and-points',
    number: 1,
    chapter: 'basics',
    title: 'Tricks, Suits & Card Points',
    shortTitle: 'Tricks & Points',
    subtitle: 'Your first trick: follow suit, beat the high card, and count card points.',
    levelLabel: 'Beginner',
  },
  {
    id: 'basics-trump-power',
    number: 2,
    chapter: 'basics',
    title: 'The 14 Permanent Trumps',
    shortTitle: 'Trump Power',
    subtitle: 'When you are out of a suit ("void"), even the lowest trump beats a fail Ace.',
    levelLabel: 'Beginner',
  },
  {
    id: 'basics-follow-suit',
    number: 3,
    chapter: 'basics',
    title: 'Queens & Jacks Are Trump',
    shortTitle: 'Following Suit',
    subtitle: 'Learn the #1 beginner gotcha: Q♣ and J♣ do NOT count as Clubs!',
    levelLabel: 'Beginner',
  },
  {
    id: 'core-pick-bury-call',
    number: 4,
    chapter: 'core',
    title: 'Picking, Burying & Calling an Ace',
    shortTitle: 'Pick, Bury & Call',
    subtitle: 'Turn a strong hand and the 2-card blind into a winning 61-point plan.',
    levelLabel: 'Core Rules',
  },
  {
    id: 'core-secret-partner',
    number: 5,
    chapter: 'core',
    title: 'Playing as the Secret Partner',
    shortTitle: 'Secret Partner',
    subtitle: 'Protect your secret identity, feed points to the Picker, and obey called-suit rules.',
    levelLabel: 'Core Rules',
  },
  {
    id: 'core-scoring-schneider',
    number: 6,
    chapter: 'core',
    title: '61 to Win, Schneider & Schwarz',
    shortTitle: 'Scoring & Bonuses',
    subtitle: 'See how 61, Schneider (2×), and No-Tricker/Schwarz (3×) multiply payouts.',
    levelLabel: 'Core Rules',
  },
  {
    id: 'tactics-schmearing',
    number: 7,
    chapter: 'strategy',
    title: 'Schmearing & Starving Opponents',
    shortTitle: 'Schmear & Starve',
    subtitle: 'Throw 10s to winning allies and 0-point trash to winning opponents.',
    levelLabel: 'Strategy',
  },
  {
    id: 'tactics-lead-trump',
    number: 8,
    chapter: 'strategy',
    title: 'Leading Trump to Bleed Defenders',
    shortTitle: 'Lead Trump Early',
    subtitle: 'Why Pickers march out Queens first to clear the path for fail Aces.',
    levelLabel: 'Strategy',
  },
  {
    id: 'tactics-go-alone',
    number: 9,
    chapter: 'strategy',
    title: 'Going It Alone (1 vs. 4)',
    shortTitle: 'Go It Alone',
    subtitle: 'When to skip calling a partner and play solo for double the Picker payout.',
    levelLabel: 'Strategy',
  },
  {
    id: 'house-leasters',
    number: 10,
    chapter: 'house-rules',
    title: 'Leasters (Lowest Points Wins)',
    shortTitle: 'Leasters',
    subtitle: 'When everyone passes, flip the game upside down: fewest points wins!',
    levelLabel: 'House Rule',
  },
  {
    id: 'house-cracking-doublers',
    number: 11,
    chapter: 'house-rules',
    title: 'Cracking, Doublers & Bump',
    shortTitle: 'Cracking & Doublers',
    subtitle: 'Stack huge multipliers when you catch a reckless Picker.',
    levelLabel: 'House Rule',
  },
  {
    id: 'house-jack-of-diamonds',
    number: 12,
    chapter: 'house-rules',
    title: 'Jack of Diamonds Partner Mode',
    shortTitle: 'Jack of Diamonds',
    subtitle: 'No calling phase! Whoever holds J♦ is automatically the secret partner.',
    levelLabel: 'House Rule',
  },
  {
    id: 'house-call-ten',
    number: 13,
    chapter: 'house-rules',
    title: 'Call-10 Fallback (All 3 Fail Aces)',
    shortTitle: 'Call-10 Rule',
    subtitle: 'What happens when a lucky Picker holds A♣, A♠, AND A♥?',
    levelLabel: 'House Rule',
  },
  {
    id: 'house-unknown-card-under',
    number: 14,
    chapter: 'house-rules',
    title: 'Unknown Ace & Card Under',
    shortTitle: 'Unknown / Under',
    subtitle: 'Void in an unheld Ace suit? Call it "Unknown" with a face-down Card Under!',
    levelLabel: 'House Rule',
  },
  {
    id: 'house-three-player',
    number: 15,
    chapter: 'house-rules',
    title: '3-Player Sheepshead (1 vs. 2)',
    shortTitle: '3-Player Mode',
    subtitle: 'Ten cards each, ten tricks, no partner—pure tactical duel!',
    levelLabel: 'House Rule',
  },
  {
    id: 'house-blitz',
    number: 16,
    chapter: 'house-rules',
    title: 'Blitz: High & Low Queens (2×)',
    shortTitle: 'Blitz (2×)',
    subtitle: 'Reveal High Queens (Q♣ Q♠) or Low Queens (Q♥ Q♦) on the pick to double stakes.',
    levelLabel: 'House Rule',
  },
  {
    id: 'house-no-ace-no-face-no-trump',
    number: 17,
    chapter: 'house-rules',
    title: 'No Ace, No Face, No Trump (Misdeal)',
    shortTitle: 'Misdeal Rule',
    subtitle: 'Automatic zero-score redeal when any seat is dealt only fail 7–10 cards.',
    levelLabel: 'House Rule',
  },
];

const ACADEMY_CATALOG_BY_ID = new Map<string, AcademyLessonCatalogEntry>(
  ACADEMY_LESSON_CATALOG.map((entry) => [entry.id, entry]),
);

export function getAcademyCatalogByChapter(
  chapterId: AcademyChapterId,
): AcademyLessonCatalogEntry[] {
  return ACADEMY_LESSON_CATALOG.filter((entry) => entry.chapter === chapterId);
}

export function getAcademyCatalogEntry(id: string): AcademyLessonCatalogEntry {
  const entry = ACADEMY_CATALOG_BY_ID.get(id);
  if (!entry) {
    throw new Error(`Unknown academy lesson catalog id: ${id}`);
  }
  return entry;
}
