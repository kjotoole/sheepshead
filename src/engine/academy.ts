import {
  ACADEMY_CHAPTERS,
  ACADEMY_LESSON_CATALOG,
  type AcademyChapterId,
  type AcademyLevelLabel,
  getAcademyCatalogByChapter,
  getAcademyCatalogEntry,
} from './academyCatalog';
import {
  ACADEMY_LESSON_IDS,
  ACADEMY_LESSON_SUMMARIES,
  LEGACY_LESSON_ID_MAP,
  normalizeCompletedLessonIds,
} from './academyMeta';
import { getEquivalentLegalPlays } from './advisor';
import { createDefaultPlayers } from './ai';
import { formatCardShort, getCard, MASTER_DECK } from './cards';
import { evaluateHumanDecision } from './coachReview';
import { dispatchGameAction, GameAction } from './protocol';
import { DEFAULT_HOUSE_RULES, startNewHand } from './rules';
import {
  AdviceSuggestion,
  BlitzType,
  CardId,
  GamePhase,
  GameState,
  HouseRules,
  PlayerConfig,
} from './types';

export {
  ACADEMY_CHAPTERS,
  ACADEMY_LESSON_CATALOG,
  ACADEMY_LESSON_IDS,
  ACADEMY_LESSON_SUMMARIES,
  getAcademyCatalogByChapter,
  getAcademyCatalogEntry,
  LEGACY_LESSON_ID_MAP,
  normalizeCompletedLessonIds,
};

type AcademyVisualAid =
  | 'points-and-suits'
  | 'trump-order'
  | 'scoring-tiers'
  | 'leaster-summary'
  | 'house-rules-summary';

interface AcademyCheckpointMatch {
  phase: GamePhase;
  trickNumber?: number;
  playsCount?: number;
  passedCount?: number;
}

type AcademyExpectedAction =
  | { type: 'pick'; pick: boolean; blitz?: BlitzType }
  | { type: 'bury'; cardIds: [CardId, CardId] }
  | {
      type: 'call';
      alone?: boolean;
      cardId?: CardId;
      isUnknown?: boolean;
      underCardId?: CardId;
    }
  | { type: 'crack'; crack: boolean }
  | { type: 'play-card'; cardId: CardId; acceptedCardIds?: CardId[] };

interface AcademyWrongMoveRule {
  matchCardId?: CardId;
  matchPick?: boolean;
  matchBlitz?: BlitzType | null;
  matchCrack?: boolean;
  matchAlone?: boolean;
  matchCallCardId?: CardId;
  feedback: string;
}

export interface AcademyCheckpoint {
  id: string;
  match: AcademyCheckpointMatch;
  tacticTag: string;
  headline: string;
  why: string;
  expected: AcademyExpectedAction;
  highlightCardIds?: CardId[];
  successNote: string;
  defaultWrongFeedback: string;
  wrongMoveRules?: AcademyWrongMoveRule[];
}

interface AcademyScriptedBotStep {
  phase: GamePhase;
  trickNumber?: number;
  playsCount?: number;
  passedCount?: number;
  seat: number;
  action: GameAction;
}

interface AcademyPostTrickNote {
  trickNumber: number;
  text: string;
}

export interface AcademyLesson {
  id: string;
  number: number;
  chapter: AcademyChapterId;
  title: string;
  shortTitle: string;
  subtitle: string;
  levelLabel: AcademyLevelLabel;
  conceptSummary: string;
  keyTakeaways: string[];
  visualAid?: AcademyVisualAid;
  rules: HouseRules;
  dealerSeat: number;
  doublerMultiplier?: number;
  deal: {
    hands: CardId[][];
    blind: [CardId, CardId];
  };
  setupActions?: GameAction[];
  scriptedBotActions?: AcademyScriptedBotStep[];
  checkpoints: AcademyCheckpoint[];
  postTrickNotes?: AcademyPostTrickNote[];
  completionSummary: string;
}

export interface CheckpointEvaluationResult {
  ok: boolean;
  feedback: string;
}

const BASE_5P_RULES: HouseRules = {
  ...DEFAULT_HOUSE_RULES,
  playerCount: 5,
  partnerRule: 'called-ace',
  allPassRule: 'leasters',
  allowCracking: false,
  allowCallTen: true,
  allowUnknown: false,
  schneiderBonus: true,
  noTrickerBonus: true,
  doubleOnTheBump: false,
};

export const ACADEMY_LESSONS: readonly AcademyLesson[] = [
  // =========================================================================
  // CHAPTER 1: TRICK-TAKING BASICS
  // =========================================================================
  {
    ...getAcademyCatalogEntry('basics-tricks-and-points'),
    conceptSummary:
      'In a trick-taking game, each player puts one card face-up in the center to form a "trick." Whoever plays the highest card wins the whole trick and collects the points on every card inside it.',
    keyTakeaways: [
      'Sheepshead uses a 32-card deck: only 7 through Ace in all 4 suits (total = 120 points).',
      'Four-color suits make scanning effortless: Clubs = Green, Spades = Black, Hearts = Red, Diamonds = Blue.',
      'Point values: Ace = 11, 10 = 10, King = 4, Queen = 3, Jack = 2, and 9 / 8 / 7 = 0.',
      'Watch out for 10s! A 10 ranks RIGHT BELOW an Ace and is worth 10 points—more than a King, Queen, or Jack.',
      'You must follow the led suit if you have one. Whoever wins a trick leads the next one.',
    ],
    visualAid: 'points-and-suits',
    rules: BASE_5P_RULES,
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0 (Human): A♣, 7♣, 9♥, 8♥, 7♥, 7♠
        ['A-clubs', '7-clubs', '9-hearts', '8-hearts', '7-hearts', '7-spades'],
        // Seat 1 (Picker): Q♣, Q♠, J♣, 9♣, 10♦, 8♠
        ['Q-clubs', 'Q-spades', 'J-clubs', '9-clubs', '10-diamonds', '8-spades'],
        // Seat 2: 10♣, J♥, A♦, 9♦, K♠, 9♠
        ['10-clubs', 'J-hearts', 'A-diamonds', '9-diamonds', 'K-spades', '9-spades'],
        // Seat 3 (Partner holding A♠): 8♣, Q♥, J♦, 8♦, A♠, K♥
        ['8-clubs', 'Q-hearts', 'J-diamonds', '8-diamonds', 'A-spades', 'K-hearts'],
        // Seat 4: K♣, Q♦, J♠, 7♦, 10♠, A♥
        ['K-clubs', 'Q-diamonds', 'J-spades', '7-diamonds', '10-spades', 'A-hearts'],
      ],
      blind: ['K-diamonds', '10-hearts'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['K-diamonds', '10-hearts'] },
      {
        type: 'call',
        seat: 1,
        option: {
          type: 'call',
          suit: 'spades',
          rank: 'A',
          cardId: 'A-spades',
          label: 'Call A♠',
          description: 'Holder of the Ace of Spades becomes your secret partner.',
        },
      },
      { type: 'play-card', seat: 1, cardId: '9-clubs' },
      { type: 'play-card', seat: 2, cardId: '10-clubs' },
      { type: 'play-card', seat: 3, cardId: '8-clubs' },
      { type: 'play-card', seat: 4, cardId: 'K-clubs' },
    ],
    checkpoints: [
      {
        id: 't1-play-ace-clubs',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'WIN THE TRICK',
        headline: 'Play A♣ to win 25 points!',
        why: 'Clubs (green) was led, so you must follow Clubs. 10♣ is currently winning 14 pts—only A♣ beats a 10 and sweeps all 25 pts!',
        expected: { type: 'play-card', cardId: 'A-clubs' },
        highlightCardIds: ['A-clubs'],
        successNote: 'You won Trick 1 for +25 points! (A=11 + 10=10 + K=4). Next, tap the felt to collect the trick and lead Trick 2.',
        defaultWrongFeedback: 'Because Clubs was led, follow suit with a Club. Check which Club beats 10♣!',
        wrongMoveRules: [
          {
            matchCardId: '7-clubs',
            feedback: '7♣ is worth 0 pts and loses to 10♣—handing 14 points away! Play A♣ (11 pts) to beat 10♣ and claim the whole trick.',
          },
        ],
      },
      {
        id: 't2-lead-card',
        match: { phase: 'playing', trickNumber: 2, playsCount: 0 },
        tacticTag: 'YOU LEAD NEXT',
        headline: 'Lead 7♣ or 7♠ to start Trick 2',
        why: 'Winning a trick gives you the "lead." The card you play now sets the suit everyone else must follow.',
        expected: { type: 'play-card', cardId: '7-clubs', acceptedCardIds: ['7-clubs', '7-spades', '7-hearts', '8-hearts', '9-hearts'] },
        highlightCardIds: ['7-clubs', '7-spades'],
        successNote: 'Great lead! Keep playing out the hand—finish all 6 tricks to see the scoring summary and unlock Lesson 2.',
        defaultWrongFeedback: 'Tap any card in your hand to lead Trick 2.',
      },
    ],
    postTrickNotes: [
      {
        trickNumber: 1,
        text: 'Nice! 25 points in one trick. Notice how every other seat had to play a Club—that is "following suit."',
      },
    ],
    completionSummary:
      'You just played your first complete Sheepshead hand—following suit, winning a trick with A♣, counting 10s as 10 points, and leading after a win!',
  },
  {
    ...getAcademyCatalogEntry('basics-trump-power'),
    conceptSummary:
      'Fourteen cards in Sheepshead are ALWAYS trump—they form a super-suit that beats every other suit. All 4 Queens, all 4 Jacks, and all 6 remaining Diamonds are permanent trumps.',
    keyTakeaways: [
      'Trump order (high → low): Q♣, Q♠, Q♥, Q♦, then J♣, J♠, J♥, J♦, then A♦, 10♦, K♦, 9♦, 8♦, 7♦.',
      'Being "void" means having zero cards of the led suit—that lets you play a trump to steal the trick!',
      'Don’t waste a Queen when a tiny 7♦ already wins the trick. Save high trumps for big battles.',
      'All Queens beat all Jacks, and all Jacks beat all Diamonds.',
    ],
    visualAid: 'trump-order',
    rules: BASE_5P_RULES,
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0: Void in Hearts! Holds Q♠, 7♦, 9♣, 8♣, 7♣, 8♠
        ['Q-spades', '7-diamonds', '9-clubs', '8-clubs', '7-clubs', '8-spades'],
        // Seat 1 (Picker): Q♣, J♣, A♥, 7♠, 9♦, 8♦ (holds 7♠ to call A♠)
        ['Q-clubs', 'J-clubs', 'A-hearts', '7-spades', '9-diamonds', '8-diamonds'],
        // Seat 2: K♥, Q♦, J♥, 10♦, A♣, 9♠
        ['K-hearts', 'Q-diamonds', 'J-hearts', '10-diamonds', 'A-clubs', '9-spades'],
        // Seat 3 (Partner holding A♣): 9♥, 10♣, J♦, K♦, K♠, 10♠
        ['9-hearts', '10-clubs', 'J-diamonds', 'K-diamonds', 'K-spades', '10-spades'],
        // Seat 4: 10♥, Q♥, J♠, A♦, A♠, K♣
        ['10-hearts', 'Q-hearts', 'J-spades', 'A-diamonds', 'A-spades', 'K-clubs'],
      ],
      blind: ['8-hearts', '7-hearts'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['8-hearts', '7-hearts'] },
      {
        type: 'call',
        seat: 1,
        option: {
          type: 'call',
          suit: 'spades',
          rank: 'A',
          cardId: 'A-spades',
          label: 'Call A♠',
          description: 'Holder of the Ace of Spades becomes your secret partner.',
        },
      },
      { type: 'play-card', seat: 1, cardId: 'A-hearts' },
      { type: 'play-card', seat: 2, cardId: 'K-hearts' },
      { type: 'play-card', seat: 3, cardId: '9-hearts' },
      { type: 'play-card', seat: 4, cardId: '10-hearts' },
    ],
    scriptedBotActions: [
      { phase: 'playing', trickNumber: 2, playsCount: 1, seat: 1, action: { type: 'play-card', seat: 1, cardId: 'J-clubs' } },
      { phase: 'playing', trickNumber: 2, playsCount: 2, seat: 2, action: { type: 'play-card', seat: 2, cardId: '10-diamonds' } },
      { phase: 'playing', trickNumber: 2, playsCount: 3, seat: 3, action: { type: 'play-card', seat: 3, cardId: 'J-diamonds' } },
      { phase: 'playing', trickNumber: 2, playsCount: 4, seat: 4, action: { type: 'play-card', seat: 4, cardId: 'A-diamonds' } },
    ],
    checkpoints: [
      {
        id: 't1-trump-in-7d',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'TRUMP IN (CHEAP)',
        headline: 'Play 7♦ to beat A♥ (25 pts!)',
        why: 'You have no Hearts (void!). Even the lowest trump—7♦—crushes A♥, K♥, and 10♥ while saving your mighty Q♠ for later.',
        expected: { type: 'play-card', cardId: '7-diamonds' },
        highlightCardIds: ['7-diamonds'],
        successNote: 'Boom! 7♦ (0 pts) just stole a massive 25-point Hearts trick from an Ace—and you kept Q♠!',
        defaultWrongFeedback: 'A♥ is currently winning 25 pts. Because you are void in Hearts, trump in cheaply with 7♦!',
        wrongMoveRules: [
          {
            matchCardId: 'Q-spades',
            feedback: 'Q♠ wins too, but it’s the 2nd-highest card in the game! Use your tiny 7♦ here and save Q♠ to crush a Jack or Queen.',
          },
        ],
      },
      {
        id: 't2-lead-or-win-q',
        match: { phase: 'playing', trickNumber: 2, playsCount: 0 },
        tacticTag: 'QUEENS BEAT JACKS',
        headline: 'Lead Q♠ to crush Jacks & Diamonds!',
        why: 'You won Trick 1, so you lead! All 4 Queens outrank all 4 Jacks and all Diamonds—leading Q♠ sweeps another huge trump trick.',
        expected: { type: 'play-card', cardId: 'Q-spades' },
        highlightCardIds: ['Q-spades'],
        successNote: 'Textbook trump hierarchy! Watch Q♠ beat J♣, J♦, A♦, and 10♦. Finish out the hand!',
        defaultWrongFeedback: 'Tap Q♠ to lead and prove Queens beat Jacks and Diamonds!',
      },
    ],
    postTrickNotes: [
      {
        trickNumber: 1,
        text: 'Trump power in action! Even 7♦ (the 14th-ranked trump) always beats A♥, A♠, and A♣.',
      },
    ],
    completionSummary:
      'You now know the golden rule of trump: Queens beat Jacks, Jacks beat Diamonds, and even 7♦ beats any fail Ace!',
  },
  {
    ...getAcademyCatalogEntry('basics-follow-suit'),
    conceptSummary:
      'Even though Q♣ and J♣ have green Club symbols printed on them, in Sheepshead they belong 100% to the TRUMP suit—NOT fail Clubs. Watch how the table automatically locks them when Clubs is led.',
    keyTakeaways: [
      'Fail suits (Clubs, Spades, Hearts) only have 6 cards each: A, 10, K, 9, 8, 7.',
      'Q♣, J♣, Q♠, J♠, Q♥, J♥ are ALWAYS Trump—marked with a gold "T" badge.',
      'When a fail suit is led, you MUST play a fail card of that suit if you have one.',
      'Once you run out of that fail suit (void), all your trumps unlock so you can trump in!',
    ],
    visualAid: 'trump-order',
    rules: BASE_5P_RULES,
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0: Q♣, J♣, 10♦, 9♣, 10♠, 8♠
        ['Q-clubs', 'J-clubs', '10-diamonds', '9-clubs', '10-spades', '8-spades'],
        // Seat 1 (Picker): Q♠, Q♥, A♣, 10♣, 9♥, 8♦
        ['Q-spades', 'Q-hearts', 'A-clubs', '10-clubs', '9-hearts', '8-diamonds'],
        // Seat 2: K♣, J♠, J♥, A♦, 7♠, 9♠
        ['K-clubs', 'J-spades', 'J-hearts', 'A-diamonds', '7-spades', '9-spades'],
        // Seat 3: 8♣, Q♦, K♦, 9♦, K♠, A♠
        ['8-clubs', 'Q-diamonds', 'K-diamonds', '9-diamonds', 'K-spades', 'A-spades'],
        // Seat 4 (Partner holding A♥): 7♣, J♦, 7♦, A♥, 10♥, K♥
        ['7-clubs', 'J-diamonds', '7-diamonds', 'A-hearts', '10-hearts', 'K-hearts'],
      ],
      blind: ['8-hearts', '7-hearts'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['8-hearts', '7-hearts'] },
      {
        type: 'call',
        seat: 1,
        option: {
          type: 'call',
          suit: 'hearts',
          rank: 'A',
          cardId: 'A-hearts',
          label: 'Call A♥',
          description: 'Holder of the Ace of Hearts becomes your secret partner.',
        },
      },
      { type: 'play-card', seat: 1, cardId: 'A-clubs' },
      { type: 'play-card', seat: 2, cardId: 'K-clubs' },
      { type: 'play-card', seat: 3, cardId: '8-clubs' },
      { type: 'play-card', seat: 4, cardId: '7-clubs' },
    ],
    scriptedBotActions: [
      { phase: 'playing', trickNumber: 2, playsCount: 0, seat: 1, action: { type: 'play-card', seat: 1, cardId: '10-clubs' } },
      { phase: 'playing', trickNumber: 2, playsCount: 1, seat: 2, action: { type: 'play-card', seat: 2, cardId: '9-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 2, seat: 3, action: { type: 'play-card', seat: 3, cardId: '9-diamonds' } },
      { phase: 'playing', trickNumber: 2, playsCount: 3, seat: 4, action: { type: 'play-card', seat: 4, cardId: '10-hearts' } },
    ],
    checkpoints: [
      {
        id: 't1-only-legal-9c',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'MUST FOLLOW FAIL',
        headline: 'Play 9♣ (only legal fail Club)',
        why: 'Notice Q♣ and J♣ are dimmed—they are TRUMP, not fail Clubs! Only 9♣ is a fail Club, so you must play it.',
        expected: { type: 'play-card', cardId: '9-clubs' },
        highlightCardIds: ['9-clubs'],
        successNote: 'Perfect! Now you have zero fail Clubs left—watch Q♣, J♣, and 10♦ all unlock on the next Clubs lead!',
        defaultWrongFeedback: 'Only 9♣ is a legal fail Club. Hover any dimmed card to see why it is locked.',
      },
      {
        id: 't2-trump-with-jc',
        match: { phase: 'playing', trickNumber: 2, playsCount: 4 },
        tacticTag: 'NOW VOID → TRUMP IN',
        headline: 'Play J♣ to steal 20 points!',
        why: 'You are now void in Clubs, so your trumps are unlocked! J♣ beats 9♦ to capture 10♣ + 10♥ (20 pts) while saving Q♣.',
        expected: { type: 'play-card', cardId: 'J-clubs', acceptedCardIds: ['J-clubs', 'Q-clubs'] },
        highlightCardIds: ['J-clubs'],
        successNote: 'Boom! J♣ beats 9♦ and saves Q♣ (the #1 card in the deck) for an even bigger trick.',
        defaultWrongFeedback: 'Now that you are void in Clubs, play J♣ (or Q♣) to beat 9♦ and grab 20 points!',
        wrongMoveRules: [
          {
            matchCardId: '10-diamonds',
            feedback: '10♦ beats 9♦ too, and it’s worth 10 pts—even better is J♣ (2 pts), which holds the lead and keeps your 10♦ safe!',
          },
        ],
      },
    ],
    completionSummary:
      'You avoided the #1 beginner mistake! Always remember: Q and J are Trump, never fail suits.',
  },

  // =========================================================================
  // CHAPTER 2: CORE SHEEPSHEAD RULES
  // =========================================================================
  {
    ...getAcademyCatalogEntry('core-pick-bury-call'),
    conceptSummary:
      'Each hand starts with 2 face-down cards called the "blind." Take turns deciding whether to Pick it up (becoming the Picker) or Pass. The Picker buries 2 cards face-down (those points count for the Picker!) and calls a fail Ace to gain a secret partner.',
    keyTakeaways: [
      'Pick when you have 4+ solid trumps (especially Queens/Jacks) or high buried points waiting.',
      'Smart bury: hide unprotected fail 10s/Kings (free points!) AND create a void in a fail suit.',
      'Keep at least 1 fail card ("hold card") of a suit whose Ace you do NOT hold so you can call that Ace.',
      'Picker + Secret Partner win with 61+ points (60–60 goes to the Defenders!).',
    ],
    rules: BASE_5P_RULES,
    dealerSeat: 4, // Seat 0 acts FIRST!
    deal: {
      hands: [
        // Seat 0 (Human): Q♣, Q♥, J♠, A♦, 10♠, 7♥ (+ blind 8♦, K♠ = 5 trumps, bury 10♠+K♠=14 pts, hold 7♥!)
        ['Q-clubs', 'Q-hearts', 'J-spades', 'A-diamonds', '10-spades', '7-hearts'],
        // Seat 1: J♣, 9♦, A♣, 10♣, 9♠, 8♠
        ['J-clubs', '9-diamonds', 'A-clubs', '10-clubs', '9-spades', '8-spades'],
        // Seat 2 (Partner holding A♥): Q♦, 10♦, K♣, A♥, 10♥, 9♥
        ['Q-diamonds', '10-diamonds', 'K-clubs', 'A-hearts', '10-hearts', '9-hearts'],
        // Seat 3: Q♠, J♦, 7♦, 9♣, 8♣, 7♠
        ['Q-spades', 'J-diamonds', '7-diamonds', '9-clubs', '8-clubs', '7-spades'],
        // Seat 4: J♥, K♦, 7♣, K♥, 8♥, A♠
        ['J-hearts', 'K-diamonds', '7-clubs', 'K-hearts', '8-hearts', 'A-spades'],
      ],
      blind: ['8-diamonds', 'K-spades'],
    },
    checkpoints: [
      {
        id: 'pick-blind',
        match: { phase: 'picking' },
        tacticTag: 'PICK OR PASS',
        headline: 'Pick Up the Blind!',
        why: 'You hold 4 trumps including TWO Queens (Q♣, Q♥) plus J♠ and A♦! That’s an easy Pick—let’s see what’s in the blind.',
        expected: { type: 'pick', pick: true },
        successNote: 'Nice pick! You got 8♦ (a 5th trump!) and K♠. Now choose the best 2 cards to bury face-down.',
        defaultWrongFeedback: 'With Q♣, Q♥, J♠, and A♦, this hand is a slam-dunk Pick! Tap "Pick Up Blind."',
      },
      {
        id: 'bury-10s-ks',
        match: { phase: 'burying' },
        tacticTag: 'BANK PTS + VOID',
        headline: 'Bury 10♠ & K♠ (+14 safe pts)',
        why: 'Burying 10♠ and K♠ banks 14 free points, creates a Spades void so you can trump in early, keeps all 5 trumps, AND saves 7♥ to call A♥!',
        expected: { type: 'bury', cardIds: ['10-spades', 'K-spades'] },
        highlightCardIds: ['10-spades', 'K-spades'],
        successNote: 'Textbook Wisconsin bury! +14 points locked safely in your pile and a clean void in Spades.',
        defaultWrongFeedback: 'Keep all 5 trumps and keep 7♥ as your hold card. Select 10♠ and K♠ to bank 14 pts!',
        wrongMoveRules: [
          {
            matchCardId: '7-hearts',
            feedback: 'Wait—if you bury 7♥, you lose your hold card and would have to call Spades or Go Alone! Keep 7♥ and bury 10♠ & K♠.',
          },
        ],
      },
      {
        id: 'call-ace-hearts',
        match: { phase: 'calling' },
        tacticTag: 'CALL A PARTNER',
        headline: 'Call A♥ (Ace of Hearts)',
        why: 'You kept 7♥ as your hold card and don’t hold A♥. Calling A♥ secretly teams you up with whoever holds A♥!',
        expected: { type: 'call', cardId: 'A-hearts' },
        successNote: 'Partner locked in! Only the A♥ holder knows they are on your team until A♥ is played.',
        defaultWrongFeedback: 'Tap "Call A♥" to recruit the holder of the Ace of Hearts as your secret partner.',
        wrongMoveRules: [
          {
            matchAlone: true,
            feedback: 'Going Alone is risky without 4 top trumps or 20+ buried pts—call A♥ for a strong secret partner!',
          },
        ],
      },
      {
        id: 'lead-qc',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'PULL TRUMP',
        headline: 'Lead Q♣ (highest card in the game!)',
        why: 'As Picker with 5 trumps, leading Q♣ forces Defenders to spend their trumps right away and guarantees you win Trick 1.',
        expected: { type: 'play-card', cardId: 'Q-clubs' },
        highlightCardIds: ['Q-clubs'],
        successNote: 'Power lead! Nobody can beat Q♣—play out the hand to reach 61+ points with your secret partner!',
        defaultWrongFeedback: 'Lead Q♣ first—as Picker, pulling trump early clears the way for your side to sweep.',
      },
    ],
    completionSummary:
      'You mastered the full Picker loop: Pick a strong hand, bury points + create a void, call a fail Ace using a hold card, and lead trump!',
  },
  {
    ...getAcademyCatalogEntry('core-secret-partner'),
    conceptSummary:
      'When the Picker calls an Ace you hold, YOU are their secret partner! Nobody else knows until that Ace hits the felt—so you can surprise Defenders by quietly helping the Picker.',
    keyTakeaways: [
      'Your badge shows "SECRET" so only you (and the Picker? No—not even the Picker!) know your team at first.',
      'When the Picker leads boss trump (like Q♣), feed them high-point cards (10s or Aces) instead of wasting low cards!',
      'You are NOT allowed to throw off (slough) your called Ace on another suit.',
      'When the called suit is led, you MUST play your called Ace—revealing your partnership!',
    ],
    rules: BASE_5P_RULES,
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0 (Secret Partner holding A♣): A♣, 10♦, K♦, K♥, 8♥, 7♠
        ['A-clubs', '10-diamonds', 'K-diamonds', 'K-hearts', '8-hearts', '7-spades'],
        // Seat 1 (Picker): Q♣, Q♠, J♣, 9♣, A♦, 8♠
        ['Q-clubs', 'Q-spades', 'J-clubs', '9-clubs', 'A-diamonds', '8-spades'],
        // Seat 2: 7♦, Q♥, J♠, 10♣, 9♠, K♠
        ['7-diamonds', 'Q-hearts', 'J-spades', '10-clubs', '9-spades', 'K-spades'],
        // Seat 3: 8♦, Q♦, J♥, K♣, 10♠, A♠
        ['8-diamonds', 'Q-diamonds', 'J-hearts', 'K-clubs', '10-spades', 'A-spades'],
        // Seat 4: 9♦, J♦, 8♣, 7♣, A♥, 9♥
        ['9-diamonds', 'J-diamonds', '8-clubs', '7-clubs', 'A-hearts', '9-hearts'],
      ],
      blind: ['10-hearts', '7-hearts'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['10-hearts', '7-hearts'] },
      {
        type: 'call',
        seat: 1,
        option: {
          type: 'call',
          suit: 'clubs',
          rank: 'A',
          cardId: 'A-clubs',
          label: 'Call A♣',
          description: 'Holder of the Ace of Clubs becomes your secret partner.',
        },
      },
      { type: 'play-card', seat: 1, cardId: 'Q-clubs' },
      { type: 'play-card', seat: 2, cardId: '7-diamonds' },
      { type: 'play-card', seat: 3, cardId: '8-diamonds' },
      { type: 'play-card', seat: 4, cardId: '9-diamonds' },
    ],
    scriptedBotActions: [
      { phase: 'playing', trickNumber: 2, playsCount: 0, seat: 1, action: { type: 'play-card', seat: 1, cardId: '9-clubs' } },
      { phase: 'playing', trickNumber: 2, playsCount: 1, seat: 2, action: { type: 'play-card', seat: 2, cardId: '10-clubs' } },
      { phase: 'playing', trickNumber: 2, playsCount: 2, seat: 3, action: { type: 'play-card', seat: 3, cardId: 'K-clubs' } },
      { phase: 'playing', trickNumber: 2, playsCount: 3, seat: 4, action: { type: 'play-card', seat: 4, cardId: '8-clubs' } },
    ],
    checkpoints: [
      {
        id: 't1-schmear-10d',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'FEED YOUR PICKER',
        headline: 'Play 10♦ (+10 pts) to your Picker!',
        why: 'You are the SECRET partner! Your Picker played Q♣ (unbeatable!). Feed 10♦ (+10 safe pts) directly into their trick instead of wasting a low trump.',
        expected: { type: 'play-card', cardId: '10-diamonds' },
        highlightCardIds: ['10-diamonds'],
        successNote: 'Smooth teamwork! That +10 pts pushes your team straight toward 61—and your identity is still a secret.',
        defaultWrongFeedback: 'Trump was led, so you must play 10♦ or K♦. Feed the bigger point card—10♦ (+10 pts)—to your winning Picker!',
        wrongMoveRules: [
          {
            matchCardId: 'K-diamonds',
            feedback: 'K♦ is only 4 pts—your Picker is guaranteed to win with Q♣! Feed 10♦ (+10 pts) instead to maximize your team’s score.',
          },
        ],
      },
      {
        id: 't2-reveal-ac',
        match: { phase: 'playing', trickNumber: 2, playsCount: 4 },
        tacticTag: 'CALLED SUIT REVEAL',
        headline: 'Play A♣ to reveal yourself!',
        why: 'Your Picker led the called suit (Clubs). You MUST play A♣—revealing your secret partnership and sweeping 25 points!',
        expected: { type: 'play-card', cardId: 'A-clubs' },
        highlightCardIds: ['A-clubs'],
        successNote: 'Secret’s out! Watch your badge flip to PARTNER as you sweep 25 more points for your team.',
        defaultWrongFeedback: 'Clubs was called and led—play A♣ to reveal yourself and win the trick!',
      },
    ],
    completionSummary:
      'You know how to shine as the secret partner: schmear 10s onto the Picker’s unbeatable tricks and reveal A♣ when the called suit is led!',
  },
  {
    ...getAcademyCatalogEntry('core-scoring-schneider'),
    conceptSummary:
      'In Sheepshead, all 120 points are split between the Picker side and the Defenders. Winning is only the start—crushing the opponent under 31 points (Schneider) doubles stakes, and holding them to 0 tricks (Schwarz) triples them!',
    keyTakeaways: [
      'Picker side needs 61+ points to win. On a 60–60 tie, Defenders win!',
      'Normal Win (loser has 31+ pts): 1× base payout (Picker ±2, Partner ±1, each Defender ∓1).',
      'Schneider (loser has 0–30 pts): 2× payout! Every extra point you grab matters.',
      'No-Tricker / Schwarz (loser wins 0 tricks): 3× payout! Total domination.',
    ],
    visualAid: 'scoring-tiers',
    rules: BASE_5P_RULES,
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0 (Partner holding A♥): Q♠, A♥, K♦, 9♦, 8♦, 7♥
        ['Q-spades', 'A-hearts', 'K-diamonds', '9-diamonds', '8-diamonds', '7-hearts'],
        // Seat 1 (Picker monster): Q♣, Q♥, J♣, J♠, A♦, 9♥
        ['Q-clubs', 'Q-hearts', 'J-clubs', 'J-spades', 'A-diamonds', '9-hearts'],
        // Seat 2: 10♦, K♥, 8♥, 9♣, 8♣, 7♣
        ['10-diamonds', 'K-hearts', '8-hearts', '9-clubs', '8-clubs', '7-clubs'],
        // Seat 3: Q♦, J♥, 7♦, A♣, K♣, 7♠
        ['Q-diamonds', 'J-hearts', '7-diamonds', 'A-clubs', 'K-clubs', '7-spades'],
        // Seat 4: J♦, 10♥, A♠, K♠, 9♠, 8♠
        ['J-diamonds', '10-hearts', 'A-spades', 'K-spades', '9-spades', '8-spades'],
      ],
      blind: ['10-clubs', '10-spades'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['10-clubs', '10-spades'] },
      {
        type: 'call',
        seat: 1,
        option: {
          type: 'call',
          suit: 'hearts',
          rank: 'A',
          cardId: 'A-hearts',
          label: 'Call A♥',
          description: 'Holder of the Ace of Hearts becomes your secret partner.',
        },
      },
      // Trick 1: Seat 1 leads Q♣ (winning!), Defenders toss trump/points; Seat 0 plays K♦
      { type: 'play-card', seat: 1, cardId: 'Q-clubs' },
      { type: 'play-card', seat: 2, cardId: '10-diamonds' },
      { type: 'play-card', seat: 3, cardId: '7-diamonds' },
      { type: 'play-card', seat: 4, cardId: 'J-diamonds' },
    ],
    scriptedBotActions: [
      { phase: 'playing', trickNumber: 2, playsCount: 0, seat: 1, action: { type: 'play-card', seat: 1, cardId: '9-hearts' } },
      { phase: 'playing', trickNumber: 2, playsCount: 1, seat: 2, action: { type: 'play-card', seat: 2, cardId: 'K-hearts' } },
      { phase: 'playing', trickNumber: 2, playsCount: 2, seat: 3, action: { type: 'play-card', seat: 3, cardId: 'A-clubs' } },
      { phase: 'playing', trickNumber: 2, playsCount: 3, seat: 4, action: { type: 'play-card', seat: 4, cardId: '10-hearts' } },
    ],
    checkpoints: [
      {
        id: 't1-feed-kd',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'PUSH FOR SCHNEIDER',
        headline: 'Play K♦ (+4 pts) into Q♣!',
        why: 'Every point pushes Defenders closer to Schneider (<31 pts = 2× stakes). K♦ feeds 4 more safe points while keeping Q♠ to sweep later!',
        expected: { type: 'play-card', cardId: 'K-diamonds' },
        highlightCardIds: ['K-diamonds'],
        successNote: 'Your team already has 39 pts (20 buried + 19 trick)! Keep piling on to double the stakes!',
        defaultWrongFeedback: 'Feed K♦ (+4 pts) to your Picker’s Q♣ and save Q♠ for the big sweep.',
        wrongMoveRules: [
          {
            matchCardId: 'Q-spades',
            feedback: 'Don’t waste Q♠ under your own Picker’s Q♣! Save Q♠ to lead and crush Defenders later—play K♦ (+4 pts).',
          },
        ],
      },
      {
        id: 't2-reveal-ah',
        match: { phase: 'playing', trickNumber: 2, playsCount: 4 },
        tacticTag: 'SWEEP 36 PTS',
        headline: 'Play A♥ to win 36 points!',
        why: 'Hearts (the called suit) was led. A♥ captures A♣ + 10♥ + K♥ = 36 points—pushing your team past 61 already!',
        expected: { type: 'play-card', cardId: 'A-hearts' },
        highlightCardIds: ['A-hearts'],
        successNote: 'Team total hits 75 pts in just 2 tricks! Keep holding Defenders under 31 pts for Schneider (2×) or 0 tricks for Schwarz (3×)!',
        defaultWrongFeedback: 'A♥ is required on a Hearts lead—tap A♥ to sweep 36 points!',
      },
      {
        id: 't3-lead-qs',
        match: { phase: 'playing', trickNumber: 3, playsCount: 0 },
        tacticTag: 'LOCK SCHNEIDER 2×',
        headline: 'Lead Q♠ to keep Defenders shut out!',
        why: 'With Q♣ already gone, Q♠ is the highest card remaining in the deck! Leading it guarantees another team trick toward Schwarz (3×) or Schneider (2×).',
        expected: { type: 'play-card', cardId: 'Q-spades' },
        highlightCardIds: ['Q-spades'],
        successNote: 'Unstoppable! Finish the hand and check the multiplier breakdown on the Hand Result screen.',
        defaultWrongFeedback: 'Lead Q♠—it is the boss trump left in the deck and locks down the bonus!',
      },
    ],
    completionSummary:
      'Watch that Hand Result multiplier: every point matters when chasing Schneider (2×) and No-Tricker/Schwarz (3×)!',
  },

  // =========================================================================
  // CHAPTER 3: STRATEGY & TACTICS
  // =========================================================================
  {
    ...getAcademyCatalogEntry('tactics-schmearing'),
    conceptSummary:
      'Point management wins close hands. "Schmearing" means throwing high-point fail cards (10s or Aces) into a trick your teammate is guaranteed to win. When an opponent is winning, do the opposite: play 0-point cards to starve them!',
    keyTakeaways: [
      'When teams are open (like when Picker goes alone), every Defender is your ally!',
      'Schmear 10s/Aces ONLY when your ally is guaranteed to win the trick (like playing Q♣ or Q♠).',
      'Starve the Picker by throwing 0-point 7s, 8s, or 9s onto tricks they are winning.',
      'Getting rid of an unprotected fail 10 onto an ally trick prevents the Picker from winning it later.',
    ],
    rules: BASE_5P_RULES,
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0 (Defender void in Clubs): 10♥, 7♥, K♠, 8♠, 9♦, 7♦
        ['10-hearts', '7-hearts', 'K-spades', '8-spades', '9-diamonds', '7-diamonds'],
        // Seat 1 (Picker going alone): Q♠, Q♥, J♣, J♠, A♣, 10♦
        ['Q-spades', 'Q-hearts', 'J-clubs', 'J-spades', 'A-clubs', '10-diamonds'],
        // Seat 2 (Ally Defender!): Q♣, Q♦, J♥, A♦, K♥, 9♠
        ['Q-clubs', 'Q-diamonds', 'J-hearts', 'A-diamonds', 'K-hearts', '9-spades'],
        // Seat 3 (Defender): K♣, 9♣, 8♣, A♠, 10♠, 8♥
        ['K-clubs', '9-clubs', '8-clubs', 'A-spades', '10-spades', '8-hearts'],
        // Seat 4 (Defender): 7♣, J♦, K♦, 8♦, A♥, 9♥
        ['7-clubs', 'J-diamonds', 'K-diamonds', '8-diamonds', 'A-hearts', '9-hearts'],
      ],
      blind: ['10-clubs', '7-spades'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['10-clubs', '7-spades'] },
      {
        type: 'call',
        seat: 1,
        option: {
          type: 'alone',
          label: 'Go It Alone',
          description: 'Play 1 vs. 4 for 4x stakes—no partner!',
        },
      },
      // Trick 1: Picker leads A♣; Ally Seat 2 slams Q♣! Seats 3 & 4 follow Clubs.
      { type: 'play-card', seat: 1, cardId: 'A-clubs' },
      { type: 'play-card', seat: 2, cardId: 'Q-clubs' },
      { type: 'play-card', seat: 3, cardId: 'K-clubs' },
      { type: 'play-card', seat: 4, cardId: '7-clubs' },
    ],
    scriptedBotActions: [
      { phase: 'playing', trickNumber: 2, playsCount: 0, seat: 2, action: { type: 'play-card', seat: 2, cardId: '9-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 1, seat: 3, action: { type: 'play-card', seat: 3, cardId: 'A-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 2, seat: 4, action: { type: 'play-card', seat: 4, cardId: 'J-diamonds' } },
      { phase: 'playing', trickNumber: 2, playsCount: 4, seat: 1, action: { type: 'play-card', seat: 1, cardId: 'Q-spades' } },
    ],
    checkpoints: [
      {
        id: 't1-schmear-10h',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'SCHMEAR +10 PTS',
        headline: 'Schmear 10♥ into ally’s Q♣!',
        why: 'The Picker is going alone, so Seat 2 is your guaranteed ally holding unbeatable Q♣! Throw your unprotected 10♥ (+10 safe pts) into the trick.',
        expected: { type: 'play-card', cardId: '10-hearts' },
        highlightCardIds: ['10-hearts'],
        successNote: 'Brilliant schmear! Your team grabs 28 points on Trick 1 and your dangerous loose 10♥ is safe forever.',
        defaultWrongFeedback: 'Ally Seat 2 is guaranteed to win with Q♣! Feed your highest fail point card—10♥ (+10 pts).',
        wrongMoveRules: [
          {
            matchCardId: '7-hearts',
            feedback: '7♥ gives your ally 0 points and leaves your 10♥ vulnerable to getting caught later! Throw 10♥ (+10 pts).',
          },
          {
            matchCardId: 'K-spades',
            feedback: 'K♠ is only 4 pts—10♥ is worth 10! Schmear your biggest non-trump point card.',
          },
        ],
      },
      {
        id: 't2-starve-picker',
        match: { phase: 'playing', trickNumber: 2, playsCount: 3 },
        tacticTag: 'PICKER ACTS BEHIND',
        headline: 'Play 8♠ (0 pts) — Picker acts behind!',
        why: 'Your ally is winning with J♦ right now, BUT the solo Picker acts right AFTER you with Queens! Never schmear K♠ when the Picker can still steal it.',
        expected: { type: 'play-card', cardId: '8-spades' },
        highlightCardIds: ['8-spades'],
        successNote: 'Smart defense! Watch the Picker slam Q♠ behind you—you saved your K♠ from getting stolen!',
        defaultWrongFeedback: 'Follow Spades with 8♠ (0 pts) because the solo Picker still acts right after you!',
        wrongMoveRules: [
          {
            matchCardId: 'K-spades',
            feedback: 'Danger! The solo Picker still acts behind you with Queens—throwing K♠ risks handing them 4 extra points! Play 8♠ (0 pts).',
          },
        ],
      },
    ],
    completionSummary:
      'Schmear 10s to allies, duck with 0s to opponents—that single habit adds 10–15 points per hand!',
  },
  {
    ...getAcademyCatalogEntry('tactics-lead-trump'),
    conceptSummary:
      'When you pick with strong trump AND an outside fail Ace (like A♥), leading trump early pulls Defenders’ small trumps out of the way so your fail Ace cannot get trumped later!',
    keyTakeaways: [
      'Picker holds the trump majority? Lead Q♣ and Q♠ immediately to "bleed" the table dry.',
      'Once opponents are out of trump, your outside fail Ace walks home unchallenged!',
      'Burying a short fail suit creates a void while keeping your strong outside Ace.',
      'Rule of thumb: Pickers usually lead trump; Defenders usually lead fail suits to force Pickers to burn trump.',
    ],
    rules: BASE_5P_RULES,
    dealerSeat: 4,
    deal: {
      hands: [
        // Seat 0 (Human Picker): Q♣, Q♠, J♣, A♦, 10♣, A♥ (+ blind K♣, 7♠ -> bury 10♣+K♣=14 pts!)
        ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-clubs', 'A-hearts'],
        // Seat 1: J♠, 9♦, A♣, 9♣, 8♠, 9♠
        ['J-spades', '9-diamonds', 'A-clubs', '9-clubs', '8-spades', '9-spades'],
        // Seat 2 (Partner holding A♠): Q♥, 10♦, A♠, K♠, 10♥, 9♥
        ['Q-hearts', '10-diamonds', 'A-spades', 'K-spades', '10-hearts', '9-hearts'],
        // Seat 3: Q♦, J♥, 8♦, 8♣, 10♠, K♥
        ['Q-diamonds', 'J-hearts', '8-diamonds', '8-clubs', '10-spades', 'K-hearts'],
        // Seat 4: J♦, K♦, 7♦, 7♣, 8♥, 7♥
        ['J-diamonds', 'K-diamonds', '7-diamonds', '7-clubs', '8-hearts', '7-hearts'],
      ],
      blind: ['K-clubs', '7-spades'],
    },
    checkpoints: [
      {
        id: 't0-pick',
        match: { phase: 'picking' },
        tacticTag: 'STRONG PICK',
        headline: 'Pick Up the Blind!',
        why: 'You have the top 3 trumps (Q♣, Q♠, J♣), A♦, AND an outside A♥. Easy Pick!',
        expected: { type: 'pick', pick: true },
        successNote: 'Awesome—blind gave you K♣ and a Spades hold card (7♠)!',
        defaultWrongFeedback: 'With Q♣, Q♠, J♣, and A♦, always pick!',
      },
      {
        id: 't0-bury',
        match: { phase: 'burying' },
        tacticTag: 'KEEP YOUR ACE',
        headline: 'Bury 10♣ & K♣ (+14 pts)',
        why: 'Burying 10♣ + K♣ banks 14 pts, voids Clubs, keeps your boss A♥ to cash later, and keeps 7♠ to call A♠!',
        expected: { type: 'bury', cardIds: ['10-clubs', 'K-clubs'] },
        highlightCardIds: ['10-clubs', 'K-clubs'],
        successNote: 'Clean! You banked 14 pts, cleared Clubs, and protected A♥.',
        defaultWrongFeedback: 'Select 10♣ and K♣ to bank 14 pts and void Clubs while keeping A♥ and 7♠!',
      },
      {
        id: 't0-call',
        match: { phase: 'calling' },
        tacticTag: 'CALL A♠',
        headline: 'Call A♠ (Ace of Spades)',
        why: '7♠ is your clean hold card, and calling A♠ pairs you with a second fail Ace on your team!',
        expected: { type: 'call', cardId: 'A-spades' },
        successNote: 'Now let’s bleed the table’s trump so your A♥ becomes unstoppable!',
        defaultWrongFeedback: 'Tap "Call A♠" to recruit your secret partner.',
      },
      {
        id: 't1-lead-qc',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'BLEED TRUMP #1',
        headline: 'Lead Q♣ to pull out trump!',
        why: 'Don’t lead A♥ yet—Defenders might trump it! Marching out Q♣ forces opponents to give up their trumps first.',
        expected: { type: 'play-card', cardId: 'Q-clubs' },
        highlightCardIds: ['Q-clubs'],
        successNote: 'You just ripped 4 trumps out of the opponents’ hands!',
        defaultWrongFeedback: 'Lead Q♣ to bleed enemy trump before cashing A♥.',
      },
      {
        id: 't2-lead-qs',
        match: { phase: 'playing', trickNumber: 2, playsCount: 0 },
        tacticTag: 'BLEED TRUMP #2',
        headline: 'Lead Q♠ to finish pulling trump!',
        why: 'One more Queen pulls almost every remaining trump—clearing the runway for your A♥ and J♣!',
        expected: { type: 'play-card', cardId: 'Q-spades' },
        highlightCardIds: ['Q-spades'],
        successNote: 'Trump bled dry! Finish out the hand and watch A♥ walk home unchallenged.',
        defaultWrongFeedback: 'Lead Q♠ to keep draining enemy trump!',
      },
    ],
    completionSummary:
      'Pull trump first when you hold the top Queens—then watch your outside Aces win uncontested!',
  },
  {
    ...getAcademyCatalogEntry('tactics-go-alone'),
    conceptSummary:
      'In 5-player Sheepshead, a Picker with a monster hand can choose "Go It Alone" instead of calling a partner. You play 1 vs. 4 for ±4 base stakes (+8 Schneider, +12 Schwarz!)—no partner to split the reward.',
    keyTakeaways: [
      'Go Alone when you have 5+ strong trumps (especially 3 Queens!) AND safe buried points.',
      'Even if you lose 1 trick, a 20-point bury + 4 dominant tricks easily crosses 61.',
      'Watch out: Going Alone makes teams completely open, so all 4 Defenders will schmear freely!',
      'Winning a solo doubles your profit compared to sharing with a partner (+4 vs +2 base).',
    ],
    rules: BASE_5P_RULES,
    dealerSeat: 4,
    deal: {
      hands: [
        // Seat 0 (Monster!): Q♣, Q♠, Q♥, J♣, 10♣, 7♠ (+ blind A♦, 10♥ -> bury 10♣+10♥ = 20 pts!)
        ['Q-clubs', 'Q-spades', 'Q-hearts', 'J-clubs', '10-clubs', '7-spades'],
        // Seat 1: Q♦, J♠, 8♦, A♣, 9♣, 8♣
        ['Q-diamonds', 'J-spades', '8-diamonds', 'A-clubs', '9-clubs', '8-clubs'],
        // Seat 2: J♥, 10♦, K♣, 7♣, A♠, K♠
        ['J-hearts', '10-diamonds', 'K-clubs', '7-clubs', 'A-spades', 'K-spades'],
        // Seat 3: J♦, K♦, 9♦, 10♠, 9♠, 8♠
        ['J-diamonds', 'K-diamonds', '9-diamonds', '10-spades', '9-spades', '8-spades'],
        // Seat 4: 7♦, A♥, K♥, 9♥, 8♥, 7♥
        ['7-diamonds', 'A-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
      ],
      blind: ['A-diamonds', '10-hearts'],
    },
    checkpoints: [
      {
        id: 't0-pick-monster',
        match: { phase: 'picking' },
        tacticTag: 'MONSTER HAND',
        headline: 'Pick Up the Blind!',
        why: 'Three Queens plus J♣?! You practically own the deck. Pick immediately!',
        expected: { type: 'pick', pick: true },
        successNote: 'And the blind delivered A♦ and 10♥! This is a textbook solo.',
        defaultWrongFeedback: 'With Q♣, Q♠, Q♥, and J♣, always Pick!',
      },
      {
        id: 't0-bury-20',
        match: { phase: 'burying' },
        tacticTag: 'BANK 20 PTS',
        headline: 'Bury 10♣ & 10♥ (+20 pts!)',
        why: 'You’re already a third of the way to 61 before a single card is played—and you kept 5 unstoppable trumps!',
        expected: { type: 'bury', cardIds: ['10-clubs', '10-hearts'] },
        highlightCardIds: ['10-clubs', '10-hearts'],
        successNote: '20 points safely buried! You now need only 41 more points across 6 tricks.',
        defaultWrongFeedback: 'Bury both fail 10s (10♣ and 10♥) to bank 20 safe points and keep all 5 trumps!',
      },
      {
        id: 't0-go-alone',
        match: { phase: 'calling' },
        tacticTag: '4× SOLO STAKES',
        headline: 'Choose "Go It Alone"!',
        why: 'With Q♣, Q♠, Q♥, J♣, A♦, and 20 buried points, you don’t need a partner. Play 1 vs. 4 and keep the full ±4 stakes!',
        expected: { type: 'call', alone: true },
        successNote: 'Bold and smart! Everyone knows it’s 1 vs. 4—now march out those Queens.',
        defaultWrongFeedback: 'You have 5 monster trumps and 20 buried points—tap "Go It Alone"!',
        wrongMoveRules: [
          {
            matchCallCardId: 'A-spades',
            feedback: 'With this monster hand, calling A♠ gives away half your control and risks smaller payouts. Tap "Go It Alone"!',
          },
        ],
      },
      {
        id: 't1-lead-qc-solo',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'DOMINATE TRUMP',
        headline: 'Lead Q♣ to crush the table!',
        why: 'Start marching your top trumps out—Q♣, Q♠, Q♥—to prevent Defenders from ever getting a chance to schmear!',
        expected: { type: 'play-card', cardId: 'Q-clubs' },
        highlightCardIds: ['Q-clubs'],
        successNote: 'March on! Watch how fast your score climbs past 61 solo.',
        defaultWrongFeedback: 'Lead Q♣ first to keep complete control!',
      },
    ],
    completionSummary:
      'Knowing when to Go It Alone separates good players from club legends—keep the full ±4 payout with monster hands!',
  },

  // =========================================================================
  // CHAPTER 4: HOUSE RULES & MODES
  // =========================================================================
  {
    ...getAcademyCatalogEntry('house-leasters'),
    conceptSummary:
      'In Leasters mode, if every player passes, there is no Picker and no partner. Every player plays solo trying to take AT LEAST 1 trick with the LOWEST total points! The 2-card blind goes to whoever wins the last trick.',
    keyTakeaways: [
      'Taking 0 tricks disqualifies you—you MUST win at least 1 trick to qualify.',
      'Among players with 1+ trick, the LOWEST point total wins (collecting 1 from every other seat!).',
      'Shed high cards (A, 10, K) onto tricks someone else is already winning.',
      'Be careful on Trick 6: the 2-card blind goes to the last trick winner and could be loaded with 20+ points!',
    ],
    visualAid: 'leaster-summary',
    rules: {
      ...BASE_5P_RULES,
      allPassRule: 'leasters',
    },
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0 (Human): 8♦, 10♣, K♣, A♥, 7♥, 8♠
        ['8-diamonds', '10-clubs', 'K-clubs', 'A-hearts', '7-hearts', '8-spades'],
        // Seat 1: A♣, 7♦, 9♥, 8♥, 9♠, 7♠
        ['A-clubs', '7-diamonds', '9-hearts', '8-hearts', '9-spades', '7-spades'],
        // Seat 2: 9♣, 10♦, K♦, 9♦, K♥, 10♠
        ['9-clubs', '10-diamonds', 'K-diamonds', '9-diamonds', 'K-hearts', '10-spades'],
        // Seat 3: 8♣, Q♦, J♥, J♦, A♦, K♠
        ['8-clubs', 'Q-diamonds', 'J-hearts', 'J-diamonds', 'A-diamonds', 'K-spades'],
        // Seat 4: 7♣, Q♣, Q♠, Q♥, J♣, J♠
        ['7-clubs', 'Q-clubs', 'Q-spades', 'Q-hearts', 'J-clubs', 'J-spades'],
      ],
      blind: ['10-hearts', 'A-spades'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: false },
      { type: 'pick', seat: 2, pick: false },
      { type: 'pick', seat: 3, pick: false },
      { type: 'pick', seat: 4, pick: false },
    ],
    scriptedBotActions: [
      { phase: 'playing', trickNumber: 1, playsCount: 0, seat: 1, action: { type: 'play-card', seat: 1, cardId: 'A-clubs' } },
      { phase: 'playing', trickNumber: 1, playsCount: 1, seat: 2, action: { type: 'play-card', seat: 2, cardId: '9-clubs' } },
      { phase: 'playing', trickNumber: 1, playsCount: 2, seat: 3, action: { type: 'play-card', seat: 3, cardId: '8-clubs' } },
      { phase: 'playing', trickNumber: 1, playsCount: 3, seat: 4, action: { type: 'play-card', seat: 4, cardId: '7-clubs' } },
      // Trick 2: Seat 1 leads 7♠ (0 pts!), Seats 2, 3, 4 play 0-pt / low cards -> Seat 0 wins Trick 2 cheap!
      { phase: 'playing', trickNumber: 2, playsCount: 0, seat: 1, action: { type: 'play-card', seat: 1, cardId: '7-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 1, seat: 2, action: { type: 'play-card', seat: 2, cardId: '10-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 2, seat: 3, action: { type: 'play-card', seat: 3, cardId: 'K-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 3, seat: 4, action: { type: 'play-card', seat: 4, cardId: 'J-spades' } },
    ],
    checkpoints: [
      {
        id: 't0-pass-leaster',
        match: { phase: 'picking', passedCount: 4 },
        tacticTag: 'TRIGGER LEASTER',
        headline: 'Pass to play a Leaster!',
        why: 'All 4 opponents passed! With only 1 low trump (8♦), pass too—that starts a Leaster where the LOWEST point total wins!',
        expected: { type: 'pick', pick: false },
        successNote: 'Leaster on! Remember: take at least 1 trick, stay as close to 0 points as possible, and beware the last-trick blind.',
        defaultWrongFeedback: 'With a weak hand and everyone passing, tap "Pass" to trigger a Leaster!',
      },
      {
        id: 't1-shed-10c',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'SHED HIGH POINTS',
        headline: 'Shed 10♣ onto Seat 1’s A♣!',
        why: 'In a Leaster, points are POISON! A♣ is already winning this trick—dump 10♣ (+10 pts) right into Seat 1’s lap!',
        expected: { type: 'play-card', cardId: '10-clubs' },
        highlightCardIds: ['10-clubs'],
        successNote: 'Genius! You dumped 10 dangerous points onto someone else’s winning trick.',
        defaultWrongFeedback: 'In a Leaster you want FEWER points. Dump 10♣ (+10) instead of K♣ (+4)!',
        wrongMoveRules: [
          {
            matchCardId: 'K-clubs',
            feedback: 'K♣ is only 4 pts—dump 10♣ (10 pts!) onto Seat 1’s winning Ace to stay low!',
          },
        ],
      },
      {
        id: 't2-dodge-trick',
        match: { phase: 'playing', trickNumber: 2, playsCount: 4 },
        tacticTag: 'DUCK THE POINTS',
        headline: 'Play 8♠ to dodge 16 points!',
        why: 'J♠ is winning 16 points right now (10♠ + K♠ + J♠)! Duck safely under it with 8♠ and save 8♦ to qualify cheaply later.',
        expected: { type: 'play-card', cardId: '8-spades' },
        highlightCardIds: ['8-spades'],
        successNote: 'Textbook Leaster defense! Finish out the hand—remember to grab 1 cheap trick before Trick 6 ends!',
        defaultWrongFeedback: 'Play 8♠ (0 pts) to follow suit and let J♠ eat those 16 points.',
      },
    ],
    completionSummary:
      'You mastered Leasters: dump 10s onto others, dodge bloated tricks, and snag 1 cheap trick to qualify!',
  },
  {
    ...getAcademyCatalogEntry('house-cracking-doublers'),
    conceptSummary:
      'House rules let bold Defenders raise the stakes! Doublers carry 2×–8× from all-pass redeals, Cracking doubles stakes against the Picker (who can Recrack for 4×!), and Double on the Bump doubles payouts whenever the Picker loses.',
    keyTakeaways: [
      'Doublers: in Doublers mode, every all-pass redeal doubles the next hand (2× → 4× → 8× max).',
      'Cracking: Defenders who did NOT pass can Crack (2×) right after the Picker calls.',
      'Recracking: the Picker can accept 2× or Recrack right back to 4×!',
      'Double on the Bump: losing as the Picker (getting "bumped") doubles the payout automatically.',
      'Multipliers stack! Doubler (2×) × Crack (2×) × Bump (2×) = HUGE swings.',
    ],
    visualAid: 'house-rules-summary',
    rules: {
      ...BASE_5P_RULES,
      allPassRule: 'doublers',
      allowCracking: true,
      doubleOnTheBump: true,
    },
    doublerMultiplier: 2,
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0 (Monster Defender!): Q♣, Q♠, J♣, J♠, A♦, 10♠
        ['Q-clubs', 'Q-spades', 'J-clubs', 'J-spades', 'A-diamonds', '10-spades'],
        // Seat 1 (Reckless Picker): Q♥, Q♦, 9♦, 8♦, 7♥, A♣
        ['Q-hearts', 'Q-diamonds', '9-diamonds', '8-diamonds', '7-hearts', 'A-clubs'],
        // Seat 2: J♥, 10♦, K♦, 9♣, 8♣, 7♠
        ['J-hearts', '10-diamonds', 'K-diamonds', '9-clubs', '8-clubs', '7-spades'],
        // Seat 3 (Partner holding A♥): J♦, 7♦, A♥, 10♥, K♥, 9♥
        ['J-diamonds', '7-diamonds', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'],
        // Seat 4: 10♣, K♣, 7♣, A♠, K♠, 9♠
        ['10-clubs', 'K-clubs', '7-clubs', 'A-spades', 'K-spades', '9-spades'],
      ],
      blind: ['8-hearts', '8-spades'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['8-hearts', '8-spades'] },
      {
        type: 'call',
        seat: 1,
        option: {
          type: 'call',
          suit: 'hearts',
          rank: 'A',
          cardId: 'A-hearts',
          label: 'Call A♥',
          description: 'Holder of the Ace of Hearts becomes your secret partner.',
        },
      },
      { type: 'crack', seat: 2, crack: false },
      { type: 'crack', seat: 3, crack: false },
      { type: 'crack', seat: 4, crack: false },
    ],
    scriptedBotActions: [
      // Seat 1 accepts the crack (no recrack) so we proceed cleanly to Trick 1
      { phase: 'cracking', seat: 1, action: { type: 'crack', seat: 1, crack: false } },
      { phase: 'playing', trickNumber: 1, playsCount: 0, seat: 1, action: { type: 'play-card', seat: 1, cardId: 'Q-hearts' } },
      { phase: 'playing', trickNumber: 1, playsCount: 1, seat: 2, action: { type: 'play-card', seat: 2, cardId: '10-diamonds' } },
      { phase: 'playing', trickNumber: 1, playsCount: 2, seat: 3, action: { type: 'play-card', seat: 3, cardId: '7-diamonds' } },
      { phase: 'playing', trickNumber: 1, playsCount: 3, seat: 4, action: { type: 'play-card', seat: 4, cardId: '7-clubs' } },
    ],
    checkpoints: [
      {
        id: 't0-crack',
        match: { phase: 'cracking' },
        tacticTag: 'CRACK FOR 2×',
        headline: 'Crack (2x) the Picker!',
        why: 'You hold Q♣, Q♠, J♣, J♠, and A♦! On a 2× Doubler with Double on the Bump enabled, Cracking punishes the Picker for massive stakes.',
        expected: { type: 'crack', crack: true },
        successNote: 'Cracked! That also proves to the table you are a Defender (the secret partner can never crack).',
        defaultWrongFeedback: 'With Q♣, Q♠, J♣, J♠, and A♦, tap "Crack (2x)!" to double the stakes!',
      },
      {
        id: 't1-overpower-qs',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'BUMP THE PICKER',
        headline: 'Play Q♠ to crush Q♥!',
        why: 'Beat the Picker’s Q♥ cheaply with Q♠ (saving Q♣ for later!). Winning Tricks 1–5 bumps the Picker and multiplies your payout!',
        expected: { type: 'play-card', cardId: 'Q-spades' },
        highlightCardIds: ['Q-spades'],
        successNote: 'Crushed! Finish the hand and watch Doubler × Crack × Bump stack on the score sheet!',
        defaultWrongFeedback: 'Play Q♠ to beat Q♥ while keeping Q♣ for the next trump lead.',
        wrongMoveRules: [
          {
            matchCardId: 'Q-clubs',
            feedback: 'Q♠ beats Q♥ too—save Q♣ as a guaranteed boss trick!',
          },
        ],
      },
    ],
    completionSummary:
      'Now you know the high-stakes Wisconsin multipliers: Doublers, Cracking, Recracking, and Double on the Bump!',
  },
  {
    ...getAcademyCatalogEntry('house-jack-of-diamonds'),
    conceptSummary:
      'In Jack of Diamonds (J♦) mode, the Picker never calls a fail Ace—the game skips calling completely! Whoever holds J♦ is automatically the secret partner. If the Picker holds or buries J♦, they are secretly playing alone.',
    keyTakeaways: [
      'No calling phase: right after the Picker buries 2 cards, play starts immediately!',
      'The holder of J♦ is automatically the Picker’s secret partner until J♦ hits the felt.',
      'Secret solo: if the Picker holds or buries J♦, nobody else knows they are playing 1 vs. 4!',
      'You do NOT have to keep any fail hold card in J♦ mode.',
    ],
    visualAid: 'house-rules-summary',
    rules: {
      ...BASE_5P_RULES,
      partnerRule: 'jack-of-diamonds',
    },
    dealerSeat: 0,
    deal: {
      hands: [
        // Seat 0 (Automatic J♦ secret partner!): J♦, 10♦, K♣, 9♣, 8♥, 7♠
        ['J-diamonds', '10-diamonds', 'K-clubs', '9-clubs', '8-hearts', '7-spades'],
        // Seat 1 (Picker): Q♣, Q♠, J♣, A♦, 9♦, 8♠
        ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '9-diamonds', '8-spades'],
        // Seat 2: Q♥, J♠, 7♦, A♣, 10♣, 9♠
        ['Q-hearts', 'J-spades', '7-diamonds', 'A-clubs', '10-clubs', '9-spades'],
        // Seat 3: Q♦, J♥, 8♦, 8♣, 10♠, A♠
        ['Q-diamonds', 'J-hearts', '8-diamonds', '8-clubs', '10-spades', 'A-spades'],
        // Seat 4: K♦, 7♣, A♥, 10♥, K♥, 9♥
        ['K-diamonds', '7-clubs', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'],
      ],
      blind: ['K-spades', '7-hearts'],
    },
    setupActions: [
      { type: 'pick', seat: 1, pick: true },
      { type: 'bury', seat: 1, cardIds: ['K-spades', '7-hearts'] },
      // Notice: NO call action! J♦ mode jumps straight to playing Trick 1.
      { type: 'play-card', seat: 1, cardId: 'Q-clubs' },
      { type: 'play-card', seat: 2, cardId: '7-diamonds' },
      { type: 'play-card', seat: 3, cardId: '8-diamonds' },
      { type: 'play-card', seat: 4, cardId: 'K-diamonds' },
    ],
    scriptedBotActions: [
      { phase: 'playing', trickNumber: 2, playsCount: 0, seat: 1, action: { type: 'play-card', seat: 1, cardId: 'Q-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 1, seat: 2, action: { type: 'play-card', seat: 2, cardId: 'J-spades' } },
      { phase: 'playing', trickNumber: 2, playsCount: 2, seat: 3, action: { type: 'play-card', seat: 3, cardId: 'J-hearts' } },
      { phase: 'playing', trickNumber: 2, playsCount: 3, seat: 4, action: { type: 'play-card', seat: 4, cardId: '10-hearts' } },
    ],
    checkpoints: [
      {
        id: 't1-jd-feed-10d',
        match: { phase: 'playing', trickNumber: 1, playsCount: 4 },
        tacticTag: 'SECRET J♦ PARTNER',
        headline: 'Feed 10♦ (+10 pts) to your Picker!',
        why: 'No Ace was called—you hold J♦, so you are automatically the Picker’s SECRET partner! Feed 10♦ (+10 pts) and stay disguised!',
        expected: { type: 'play-card', cardId: '10-diamonds' },
        highlightCardIds: ['10-diamonds'],
        successNote: 'Sneaky! You fed +10 pts to the Picker without revealing J♦ yet.',
        defaultWrongFeedback: 'Play 10♦ (NOT J♦!) so you feed 10 points and keep your J♦ identity secret.',
        wrongMoveRules: [
          {
            matchCardId: 'J-diamonds',
            feedback: 'Playing J♦ now only gives 2 pts AND blows your cover! Play 10♦ (+10 pts) and stay secret.',
          },
        ],
      },
      {
        id: 't2-jd-reveal',
        match: { phase: 'playing', trickNumber: 2, playsCount: 4 },
        tacticTag: 'PARTNER REVEAL',
        headline: 'Play J♦ to reveal the team!',
        why: 'J♦ is your last trump, so you must follow trump now—revealing yourself as the Picker’s partner and adding +2 pts to the sweep!',
        expected: { type: 'play-card', cardId: 'J-diamonds' },
        highlightCardIds: ['J-diamonds'],
        successNote: 'Now everyone sees it! Finish the hand in J♦ mode.',
        defaultWrongFeedback: 'Tap J♦ to follow trump and reveal your partnership!',
      },
    ],
    completionSummary:
      'You know Jack of Diamonds mode—no call phase, instant secret partner, and hidden solos when the Picker holds J♦!',
  },
  {
    ...getAcademyCatalogEntry('house-call-ten'),
    conceptSummary:
      'Normally you call a fail Ace you don’t hold. With the Call-10 house rule enabled, if the Picker holds ALL 3 fail Aces (across hand + bury), they unlock the option to call a fail 10 instead of going alone!',
    keyTakeaways: [
      'Call-10 is ONLY allowed when the Picker holds all three fail Aces: A♣, A♠, and A♥ (hand + bury).',
      'You must still keep a hold card (typically the Ace!) of the 10’s suit.',
      'Bonus superpower: leading your Ace forces your partner’s 10 right into your winning trick for 21+ points!',
    ],
    visualAid: 'house-rules-summary',
    rules: {
      ...BASE_5P_RULES,
      allowCallTen: true,
      allowUnknown: false,
    },
    dealerSeat: 4,
    deal: {
      hands: [
        // Seat 0 (All 3 fail Aces!): Q♣, Q♥, J♣, A♣, A♠, A♥ (+ blind J♥, 9♦)
        ['Q-clubs', 'Q-hearts', 'J-clubs', 'A-clubs', 'A-spades', 'A-hearts'],
        // Seat 1: Q♠, 10♣, 9♣, 8♠, 7♠, 7♥
        ['Q-spades', '10-clubs', '9-clubs', '8-spades', '7-spades', '7-hearts'],
        // Seat 2 (Partner holding 10♥): J♠, 10♦, 10♥, K♥, 9♥, 8♥
        ['J-spades', '10-diamonds', '10-hearts', 'K-hearts', '9-hearts', '8-hearts'],
        // Seat 3: Q♦, A♦, K♦, 8♣, 7♣, K♠
        ['Q-diamonds', 'A-diamonds', 'K-diamonds', '8-clubs', '7-clubs', 'K-spades'],
        // Seat 4: J♦, 8♦, 7♦, K♣, 10♠, 9♠
        ['J-diamonds', '8-diamonds', '7-diamonds', 'K-clubs', '10-spades', '9-spades'],
      ],
      blind: ['J-hearts', '9-diamonds'],
    },
    checkpoints: [
      {
        id: 't0-pick-c10',
        match: { phase: 'picking' },
        tacticTag: 'ALL 3 FAIL ACES',
        headline: 'Pick Up the Blind!',
        why: 'You hold Q♣, Q♥, J♣, AND all 3 fail Aces (A♣, A♠, A♥ = 33 pts)! Let’s unlock the rare Call-10 rule.',
        expected: { type: 'pick', pick: true },
        successNote: 'Awesome—blind gave you J♥ and 9♦! Now bury two Aces safely.',
        defaultWrongFeedback: 'With 3 trumps and all 3 fail Aces, tap "Pick Up Blind"!',
      },
      {
        id: 't0-bury-c10',
        match: { phase: 'burying' },
        tacticTag: 'BURY 22 SAFE PTS',
        headline: 'Bury A♣ & A♠ (+22 pts!)',
        why: 'Burying A♣ + A♠ locks in 22 points and voids two suits, while keeping A♥ in hand so you can call 10♥!',
        expected: { type: 'bury', cardIds: ['A-clubs', 'A-spades'] },
        highlightCardIds: ['A-clubs', 'A-spades'],
        successNote: '22 points buried! Because you hold all 3 fail Aces (hand + bury), Call-10 is unlocked!',
        defaultWrongFeedback: 'Bury A♣ and A♠ (+22 pts) while keeping all 5 trumps and A♥!',
      },
      {
        id: 't0-call-10h',
        match: { phase: 'calling' },
        tacticTag: 'RARE CALL-10',
        headline: 'Call 10♥ (10 of Hearts)!',
        why: 'A♣ & A♠ are buried and A♥ is in your hand—you own all 3 fail Aces, so the table lets you call 10♥ as your secret partner!',
        expected: { type: 'call', cardId: '10-hearts' },
        successNote: 'Brilliant! Whoever holds 10♥ MUST play it when you lead Hearts.',
        defaultWrongFeedback: 'Tap "Call 10♥" to try out the Call-10 fallback rule!',
      },
      {
        id: 't1-lead-ah-c10',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'SUMMON 10♥',
        headline: 'Lead A♥ to draw your partner’s 10♥!',
        why: 'Watch this magic combo: your A♥ forces your partner to drop 10♥ right into your winning trick for 21+ points!',
        expected: { type: 'play-card', cardId: 'A-hearts' },
        highlightCardIds: ['A-hearts'],
        successNote: 'Classic Call-10 cash-in! Enjoy playing out the rest of the hand.',
        defaultWrongFeedback: 'Lead A♥ now to immediately summon your partner’s 10♥!',
      },
    ],
    completionSummary:
      'You pulled off the rare Call-10—burying 22 points in Aces and summoning your partner’s 10♥ straight onto A♥!',
  },
  {
    ...getAcademyCatalogEntry('house-unknown-card-under'),
    conceptSummary:
      'With the Unknown / Card Under house rule enabled, if you have NO fail card of a missing Ace’s suit (and don’t hold all 3 fail Aces), you can still call that Ace by placing 1 fail card face-down as your "Card Under." That card cannot win when the called suit is played.',
    keyTakeaways: [
      'Pick any fail card (usually your cheapest: 7/8/9) to place face-down as your Card Under.',
      'Your Card Under is marked with an "UNDER" badge in your hand.',
      'You must play your Card Under when the called suit is led (or you may lead it yourself!).',
      'Even if it were higher, a Card Under can NEVER win the trick it goes under on.',
    ],
    visualAid: 'house-rules-summary',
    rules: {
      ...BASE_5P_RULES,
      allowUnknown: true,
      allowCallTen: true,
    },
    dealerSeat: 4,
    deal: {
      hands: [
        // Seat 0: Q♣, Q♠, J♣, J♥, A♣, 7♣ (+ blind K♦, 10♣ -> bury A♣+10♣ = 21 pts; void in Spades & Hearts, holds 7♣!)
        ['Q-clubs', 'Q-spades', 'J-clubs', 'J-hearts', 'A-clubs', '7-clubs'],
        // Seat 1: Q♥, 9♦, 9♣, 8♣, 10♠, 9♠
        ['Q-hearts', '9-diamonds', '9-clubs', '8-clubs', '10-spades', '9-spades'],
        // Seat 2 (Partner holding A♠): J♠, A♦, A♠, K♠, 8♠, 7♠
        ['J-spades', 'A-diamonds', 'A-spades', 'K-spades', '8-spades', '7-spades'],
        // Seat 3: Q♦, J♦, 10♦, K♣, A♥, 10♥
        ['Q-diamonds', 'J-diamonds', '10-diamonds', 'K-clubs', 'A-hearts', '10-hearts'],
        // Seat 4: 8♦, 7♦, K♥, 9♥, 8♥, 7♥
        ['8-diamonds', '7-diamonds', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
      ],
      blind: ['K-diamonds', '10-clubs'],
    },
    checkpoints: [
      {
        id: 't0-pick-unk',
        match: { phase: 'picking' },
        tacticTag: 'STRONG PICK',
        headline: 'Pick Up the Blind!',
        why: 'Four trumps (Q♣, Q♠, J♣, J♥) and A♣—pick it up!',
        expected: { type: 'pick', pick: true },
        successNote: 'Score! Blind gave you K♦ and 10♣ (a 21-point Clubs bury!).',
        defaultWrongFeedback: 'Tap "Pick Up Blind" with this powerhouse hand.',
      },
      {
        id: 't0-bury-unk',
        match: { phase: 'burying' },
        tacticTag: 'BANK 21 PTS',
        headline: 'Bury A♣ & 10♣ (+21 pts!)',
        why: 'Banking A♣ + 10♣ puts 21 points in your pile and leaves you void in BOTH Spades and Hearts—unlocking Unknown Ace calls!',
        expected: { type: 'bury', cardIds: ['A-clubs', '10-clubs'] },
        highlightCardIds: ['A-clubs', '10-clubs'],
        successNote: 'Look at the Call dock: because you are void in Spades & Hearts (and hold 7♣), Unknown Ace calls just unlocked!',
        defaultWrongFeedback: 'Bury A♣ and 10♣ (+21 pts) while keeping 7♣ to put face-down as your Card Under!',
      },
      {
        id: 't0-call-unk-as',
        match: { phase: 'calling' },
        tacticTag: 'UNKNOWN + UNDER',
        headline: 'Call A♠ (Unknown) using 7♣ Under!',
        why: 'Tap "Call A♠ (Unknown)"—then select 7♣ as your Card Under and confirm. Watch the UNDER badge appear!',
        expected: { type: 'call', cardId: 'A-spades', isUnknown: true, underCardId: '7-clubs' },
        successNote: 'Look at the gold UNDER badge on 7♣! It now acts as your lowest Spade and cannot win that trick.',
        defaultWrongFeedback: 'Tap "Call A♠ (Unknown)" (then keep 7♣ selected as Card Under and confirm)!',
      },
      {
        id: 't1-lead-under',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'PLAY CARD UNDER',
        headline: 'Lead 7♣ (Card Under) to call out A♠!',
        why: 'Leading your Card Under plays it face-down as a Spade and forces your partner’s A♠ out—even though 7♣ itself cannot win the trick!',
        expected: { type: 'play-card', cardId: '7-clubs' },
        highlightCardIds: ['7-clubs'],
        successNote: 'Look at the UNDER badge on the felt! Your partner’s A♠ wins the trick for your team.',
        defaultWrongFeedback: 'Lead your reserved 7♣ (marked UNDER) to force out your partner’s A♠!',
      },
    ],
    completionSummary:
      'You mastered the Unknown / Card Under house rule—turning a void suit into a secret partner!',
  },
  {
    ...getAcademyCatalogEntry('house-three-player'),
    conceptSummary:
      'With 3 players, the 32-card deck splits into 10 cards each plus the 2-card blind (10 tricks total!). There is NO calling phase and NO secret partner—the Picker always plays 1 vs. 2 Defenders.',
    keyTakeaways: [
      '10 cards per player, 2-card blind, 10 tricks per hand.',
      'No partner calls! Right after burying 2 cards, Trick 1 begins immediately.',
      'Picker wins +2 on a normal win (or −2 on a loss), ±1 for each Defender.',
      'With longer hands, tracking remaining trumps and counting fail cards becomes super rewarding!',
    ],
    visualAid: 'house-rules-summary',
    rules: {
      ...BASE_5P_RULES,
      playerCount: 3,
    },
    dealerSeat: 2,
    deal: {
      hands: [
        // Seat 0 (10 cards): Q♣, Q♠, J♣, J♥, A♦, 9♦, 10♣, K♣, A♥, 7♠ (+ blind Q♦, 10♠)
        ['Q-clubs', 'Q-spades', 'J-clubs', 'J-hearts', 'A-diamonds', '9-diamonds', '10-clubs', 'K-clubs', 'A-hearts', '7-spades'],
        // Seat 1 (10 cards): Q♥, J♠, 10♦, 8♦, A♣, 9♣, 8♣, A♠, K♠, 10♥
        ['Q-hearts', 'J-spades', '10-diamonds', '8-diamonds', 'A-clubs', '9-clubs', '8-clubs', 'A-spades', 'K-spades', '10-hearts'],
        // Seat 2 (10 cards): J♦, K♦, 7♦, 7♣, 9♠, 8♠, K♥, 9♥, 8♥, 7♥
        ['J-diamonds', 'K-diamonds', '7-diamonds', '7-clubs', '9-spades', '8-spades', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
      ],
      blind: ['Q-diamonds', '10-spades'],
    },
    checkpoints: [
      {
        id: 't0-pick-3p',
        match: { phase: 'picking' },
        tacticTag: '3-PLAYER PICK',
        headline: 'Pick Up the Blind (1 vs. 2)!',
        why: 'In 3-player mode you hold 10 cards and play 10 tricks. With Q♣, Q♠, J♣, J♥, A♦, and A♥, take the blind!',
        expected: { type: 'pick', pick: true },
        successNote: 'Blind gave you Q♦ (7th trump!) and 10♠. Now bury 2 cards—no calling phase in 3-player!',
        defaultWrongFeedback: 'With Q♣, Q♠, J♣, J♥, A♦, and A♥, tap "Pick Up Blind"!',
      },
      {
        id: 't0-bury-3p',
        match: { phase: 'burying' },
        tacticTag: 'BURY + VOID CLUBS',
        headline: 'Bury 10♣ & K♣ (+14 pts!)',
        why: 'Banking 10♣ + K♣ banks 14 safe points AND gives you a clean Clubs void across all 10 tricks—jumping straight to Trick 1!',
        expected: { type: 'bury', cardIds: ['10-clubs', 'K-clubs'] },
        highlightCardIds: ['10-clubs', 'K-clubs'],
        successNote: 'Straight to Trick 1—no partner call in 3-player Sheepshead! Keep all 7 trumps and boss A♥.',
        defaultWrongFeedback: 'Bury 10♣ and K♣ (+14 pts) to void Clubs and keep all 7 trumps!',
      },
      {
        id: 't1-lead-qc-3p',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'LEAD TRUMP',
        headline: 'Lead Q♣ to bleed both Defenders!',
        why: 'With 7 trumps vs. only 7 left between both opponents combined, bleeding trump guarantees total control!',
        expected: { type: 'play-card', cardId: 'Q-clubs' },
        highlightCardIds: ['Q-clubs'],
        successNote: 'Total domination! Finish all 10 tricks to graduate from the Coach Academy!',
        defaultWrongFeedback: 'Lead Q♣ first to pull trump from both opponents.',
      },
    ],
    completionSummary:
      'Congratulations! You graduated from 3-player Sheepshead—try the Blitz and Misdeal house rules next!',
  },
  {
    ...getAcademyCatalogEntry('house-blitz'),
    conceptSummary:
      'Blitz lets a Picker double the hand stakes (2×) right when taking the blind—before seeing the 2 blind cards—by showing a matching Queen pair. For 4-color deck clarity we call them High Queens (Q♣ Q♠, traditionally "Black Queens") and Low Queens (Q♥ Q♦, traditionally "Red Queens").',
    keyTakeaways: [
      'Blitz must be declared right as you pick up the blind—never after looking at the 2 blind cards.',
      'High Queens (Q♣ Q♠, "Black Queens") dominate trump; Low Queens (Q♥ Q♦, "Red Queens") need extra trump or Ace support.',
      'Blitz adds a 2× multiplier that stacks with Schneider (2×), Schwarz (3×), Cracking (2×), Recracking (2×), Bump (2×), and Doublers.',
      'In Settings, pick Off, High Queens (Q♣ Q♠) only, or High & Low Queens (both options).',
    ],
    visualAid: 'house-rules-summary',
    rules: {
      ...BASE_5P_RULES,
      blitzRule: 'both-queens',
    },
    dealerSeat: 4,
    deal: {
      hands: [
        // Seat 0: High Queens (Q♣, Q♠) + J♣, A♦, 10♥, K♥ (+ blind 10♦, 7♣)
        ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-hearts', 'K-hearts'],
        ['Q-hearts', 'J-spades', 'K-diamonds', 'A-clubs', '9-clubs', '8-clubs'],
        ['Q-diamonds', 'J-hearts', '9-diamonds', 'A-spades', '10-spades', 'K-spades'],
        ['J-diamonds', '8-diamonds', '7-diamonds', '9-spades', '8-spades', '7-spades'],
        ['A-hearts', '9-hearts', '8-hearts', '7-hearts', '10-clubs', 'K-clubs'],
      ],
      blind: ['10-diamonds', '7-clubs'],
    },
    checkpoints: [
      {
        id: 't0-blitz-pick',
        match: { phase: 'picking' },
        tacticTag: 'BLITZ (2×)',
        headline: 'Tap "Blitz & Pick (Q♣ Q♠)" to double stakes!',
        why: 'You hold both High Queens (Q♣ Q♠) plus J♣ and A♦—a textbook Blitz pick! Revealing Q♣ Q♠ before seeing the blind locks in 2× stakes.',
        expected: { type: 'pick', pick: true, blitz: 'high-queens' },
        highlightCardIds: ['Q-clubs', 'Q-spades'],
        successNote: 'Blitzed for 2× stakes! The blind added 10♦ (5th trump!) and 7♣. Now bury 10♥ & K♥.',
        defaultWrongFeedback: 'With Q♣ Q♠, J♣, and A♦, tap the gold "Blitz & Pick (Q♣ Q♠)" button to double stakes!',
        wrongMoveRules: [
          {
            matchPick: true,
            matchBlitz: null,
            feedback: 'Picking normally leaves 2× value on the table! Tap the gold "Blitz & Pick (Q♣ Q♠)" button instead.',
          },
          {
            matchPick: false,
            feedback: 'Never pass High Queens (Q♣ Q♠) with trump support—tap "Blitz & Pick (Q♣ Q♠)"!',
          },
        ],
      },
      {
        id: 't0-blitz-bury',
        match: { phase: 'burying' },
        tacticTag: 'BURY + VOID HEARTS',
        headline: 'Bury 10♥ & K♥ (+14 pts!)',
        why: 'Banking 10♥ + K♥ locks in 14 safe points AND gives you a clean Hearts void while keeping 7♣ to call A♣.',
        expected: { type: 'bury', cardIds: ['10-hearts', 'K-hearts'] },
        highlightCardIds: ['10-hearts', 'K-hearts'],
        successNote: '14 points banked and Hearts voided! Now call your secret partner.',
        defaultWrongFeedback: 'Bury 10♥ and K♥ (+14 pts) to void Hearts and keep all 5 trumps plus 7♣.',
      },
      {
        id: 't0-blitz-call',
        match: { phase: 'calling' },
        tacticTag: 'CALL PARTNER',
        headline: 'Call A♣ as your secret partner!',
        why: 'Your 7♣ is a clean hold card for A♣. Calling A♣ pairs you with Seat 1 while your 2× Blitz stays active.',
        expected: { type: 'call', cardId: 'A-clubs' },
        successNote: 'A♣ called at 2× Blitz stakes! Now lead trump to control the hand.',
        defaultWrongFeedback: 'Tap "Call A♣" so the holder of the Ace of Clubs joins your 2× Blitz team.',
      },
      {
        id: 't1-blitz-lead-qc',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'PROTECT BLITZ',
        headline: 'Lead Q♣ to pull defenders’ trumps!',
        why: 'At 2× Blitz stakes, pulling trump immediately with Q♣ keeps defenders from ruffing your points and protects the multiplier.',
        expected: { type: 'play-card', cardId: 'Q-clubs' },
        highlightCardIds: ['Q-clubs'],
        successNote: 'Textbook Blitz lead! Finish the hand to lock in your 2× payout.',
        defaultWrongFeedback: 'Lead Q♣ to bleed trump and protect your 2× Blitz stakes.',
      },
    ],
    completionSummary:
      'You mastered Blitz! Both High Queens (Q♣ Q♠) and Low Queens (Q♥ Q♦) can double stakes right on the pick.',
  },
  {
    ...getAcademyCatalogEntry('house-no-ace-no-face-no-trump'),
    conceptSummary:
      'When enabled, No Ace, No Face, No Trump forces an automatic 0-score misdeal and redeal whenever any player is dealt ONLY fail 7, 8, 9, or 10 cards (zero Aces, zero Kings/Queens/Jacks, and zero Diamonds/Trump). Any active Doubler multiplier carries straight onto the redeal without doubling again.',
    keyTakeaways: [
      'Strictly fail 7, 8, 9, and 10 only qualifies: no Aces, no face cards (K, Q, J), and no trump (Q, J, ♦).',
      'Even a single Ace, King, Queen, Jack, or Diamond keeps the hand live—like your K♥ in this lesson!',
      'When a misdeal triggers, no tricks are played, every player scores 0, and any Doubler multiplier carries over unchanged.',
      'Enable it in Settings → Stakes & Scoring Rules, or in Quick Table Setup on the New Game screen.',
    ],
    visualAid: 'house-rules-summary',
    rules: {
      ...BASE_5P_RULES,
      allowNoAceNoFaceNoTrump: true,
    },
    dealerSeat: 4,
    deal: {
      hands: [
        // Seat 0: 5 fail 7–10 + K♥ (one face card keeps this borderline hand LIVE!)
        ['7-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', 'K-hearts'],
        ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', '9-spades'],
        ['Q-hearts', 'Q-diamonds', 'J-spades', 'K-diamonds', 'K-clubs', 'A-spades'],
        ['J-hearts', 'J-diamonds', '7-diamonds', '10-spades', 'K-spades', 'A-clubs'],
        ['8-spades', 'A-hearts', '10-hearts', '9-hearts', '8-hearts', '7-hearts'],
      ],
      blind: ['9-diamonds', '8-diamonds'],
    },
    scriptedBotActions: [
      {
        phase: 'picking',
        passedCount: 1,
        seat: 1,
        action: { type: 'pick', seat: 1, pick: true },
      },
      {
        phase: 'burying',
        seat: 1,
        action: { type: 'bury', seat: 1, cardIds: ['9-diamonds', '8-diamonds'] },
      },
      {
        phase: 'calling',
        seat: 1,
        action: {
          type: 'call',
          seat: 1,
          option: {
            type: 'call',
            suit: 'spades',
            rank: 'A',
            cardId: 'A-spades',
            label: 'Call A♠',
            description: 'Holder of A♠ is partner.',
          },
        },
      },
    ],
    checkpoints: [
      {
        id: 't0-misdeal-pass',
        match: { phase: 'picking' },
        tacticTag: 'NOT A MISDEAL',
        headline: 'Pass—K♥ keeps this hand live!',
        why: 'If you held only fail 7–10 cards, the Misdeal rule would automatically redeal at 0 pts. Your single K♥ (a face card!) keeps the hand alive—so pass cleanly!',
        expected: { type: 'pick', pick: false },
        highlightCardIds: ['K-hearts'],
        successNote: 'Good eye! Because K♥ is a face card, play continues—if all 6 were fail 7–10, the table would redeal automatically.',
        defaultWrongFeedback: 'With 0 trump and 0 Aces, pass! Notice how your single K♥ prevents a No Ace, No Face, No Trump misdeal.',
        wrongMoveRules: [
          {
            matchPick: true,
            feedback: 'Never pick a near-misdeal hand with zero trump! Pass and play defense.',
          },
        ],
      },
      {
        id: 't1-misdeal-duck',
        match: { phase: 'playing', trickNumber: 1, playsCount: 0 },
        tacticTag: 'SAFE LEAD',
        headline: 'Lead 7♣ (0 pts) safely!',
        why: 'With a weak near-misdeal hand, avoid feeding 10♣ or K♥ on Trick 1. Lead 7♣ to keep risk at zero.',
        expected: { type: 'play-card', cardId: '7-clubs', acceptedCardIds: ['8-clubs', '9-clubs', '7-spades'] },
        highlightCardIds: ['7-clubs'],
        successNote: 'Smart zero-point lead! You graduated from all 17 Coach Academy lessons—including every house rule.',
        defaultWrongFeedback: 'Don’t lead 10♣ or K♥ here—play a 0-point fail card like 7♣ to stay safe!',
      },
    ],
    completionSummary:
      'Congratulations! You graduated from all 17 Coach Academy lessons—from your very first trick to Blitz, Misdeals, and every house rule!',
  },
];

export function getAcademyLessonById(id?: string | null): AcademyLesson {
  if (id) {
    const mapped = LEGACY_LESSON_ID_MAP[id] ?? id;
    const found = ACADEMY_LESSONS.find((l) => l.id === mapped);
    if (found) return found;
  }
  return ACADEMY_LESSONS[0];
}

export function getNextAcademyLesson(currentId: string): AcademyLesson | null {
  const idx = ACADEMY_LESSONS.findIndex((l) => l.id === currentId);
  if (idx < 0 || idx >= ACADEMY_LESSONS.length - 1) return null;
  return ACADEMY_LESSONS[idx + 1];
}

export function getFirstUncompletedLesson(completedIds: readonly string[]): AcademyLesson {
  const done = new Set(normalizeCompletedLessonIds(completedIds));
  return ACADEMY_LESSONS.find((l) => !done.has(l.id)) ?? ACADEMY_LESSONS[0];
}

export function createAcademyPlayers(playerCount: 3 | 5): PlayerConfig[] {
  const players = createDefaultPlayers(playerCount, 'hard');
  return players.map((p, idx) =>
    idx === 0
      ? {
          ...p,
          name: 'You',
          isHuman: true,
          seatType: 'local-human',
        }
      : p,
  );
}

/**
 * Validates that a lesson's preset deal contains all 32 unique cards of MASTER_DECK
 * with correct per-seat hand counts and blind count.
 */
export function validateAcademyDeal(lesson: AcademyLesson): string[] {
  const errors: string[] = [];
  const expectedPlayers = lesson.rules.playerCount;
  const expectedCardsPerHand = expectedPlayers === 5 ? 6 : 10;

  if (lesson.deal.hands.length !== expectedPlayers) {
    errors.push(`Expected ${expectedPlayers} hands, got ${lesson.deal.hands.length}`);
  }
  if (lesson.deal.blind.length !== 2) {
    errors.push(`Expected 2 blind cards, got ${lesson.deal.blind.length}`);
  }

  const seen = new Map<string, string>();
  lesson.deal.hands.forEach((hand, seat) => {
    if (hand.length !== expectedCardsPerHand) {
      errors.push(`Seat ${seat} has ${hand.length} cards, expected ${expectedCardsPerHand}`);
    }
    for (const id of hand) {
      if (seen.has(id)) {
        errors.push(`Duplicate card ${id} in Seat ${seat} and ${seen.get(id)}`);
      }
      seen.set(id, `Seat ${seat}`);
    }
  });

  for (const id of lesson.deal.blind) {
    if (seen.has(id)) {
      errors.push(`Duplicate card ${id} in blind and ${seen.get(id)}`);
    }
    seen.set(id, 'blind');
  }

  if (seen.size !== MASTER_DECK.length) {
    const missing = MASTER_DECK.map((c) => c.id).filter((id) => !seen.has(id));
    errors.push(`Expected 32 cards, got ${seen.size} (missing: ${missing.join(', ')})`);
  }

  return errors;
}

export function createAcademyLessonState(
  lesson: AcademyLesson,
  playersOverride?: PlayerConfig[],
): GameState {
  const players =
    playersOverride && playersOverride.length === lesson.rules.playerCount
      ? playersOverride.map((p, idx) =>
          idx === 0 ? { ...p, seat: 0, isHuman: true, seatType: 'local-human' as const } : { ...p, seat: idx },
        )
      : createAcademyPlayers(lesson.rules.playerCount);

  let state = startNewHand({
    players,
    rules: lesson.rules,
    dealerSeat: lesson.dealerSeat,
    handNumber: lesson.number,
    doublerMultiplier: lesson.doublerMultiplier ?? 1,
    customDeal: {
      hands: lesson.deal.hands.map((h) => h.map(getCard)),
      blind: lesson.deal.blind.map(getCard),
    },
  });

  if (lesson.setupActions) {
    for (const action of lesson.setupActions) {
      state = dispatchGameAction(state, action, { players, rules: lesson.rules });
    }
  }

  return state;
}

function matchesCheckpoint(match: AcademyCheckpointMatch, state: GameState): boolean {
  if (match.phase !== state.phase) return false;
  if (match.trickNumber !== undefined && state.currentTrick.number !== match.trickNumber) {
    return false;
  }
  if (match.playsCount !== undefined && state.currentTrick.plays.length !== match.playsCount) {
    return false;
  }
  if (match.passedCount !== undefined && state.passedSeats.length !== match.passedCount) {
    return false;
  }
  return true;
}

export function findActiveCheckpoint(
  lesson: AcademyLesson,
  state: GameState,
  viewerSeat = 0,
): AcademyCheckpoint | null {
  if (state.turnSeat !== viewerSeat) return null;
  if (state.phase === 'trick-over' || state.phase === 'hand-over') return null;
  return lesson.checkpoints.find((cp) => matchesCheckpoint(cp.match, state)) ?? null;
}

function isSamePair(a: readonly CardId[], b: readonly CardId[]): boolean {
  return (
    a.length === 2 &&
    b.length === 2 &&
    ((a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]))
  );
}

export function evaluateCheckpointAction(
  checkpoint: AcademyCheckpoint,
  action: GameAction,
): CheckpointEvaluationResult {
  const exp = checkpoint.expected;

  if (exp.type === 'pick' && action.type === 'pick') {
    const blitzMatch = exp.blitz === undefined || action.blitz === exp.blitz;
    if (action.pick === exp.pick && blitzMatch) {
      return { ok: true, feedback: checkpoint.successNote };
    }
    const exactRule = checkpoint.wrongMoveRules?.find(
      (r) =>
        r.matchPick === action.pick &&
        r.matchBlitz !== undefined &&
        (r.matchBlitz === null ? action.blitz === undefined : r.matchBlitz === action.blitz),
    );
    const rule =
      exactRule ??
      checkpoint.wrongMoveRules?.find(
        (r) => r.matchPick === action.pick && r.matchBlitz === undefined,
      );
    return { ok: false, feedback: rule?.feedback ?? checkpoint.defaultWrongFeedback };
  }

  if (exp.type === 'bury' && action.type === 'bury') {
    if (isSamePair(action.cardIds, exp.cardIds)) {
      return { ok: true, feedback: checkpoint.successNote };
    }
    for (const rule of checkpoint.wrongMoveRules ?? []) {
      if (rule.matchCardId && action.cardIds.includes(rule.matchCardId)) {
        return { ok: false, feedback: rule.feedback };
      }
    }
    return { ok: false, feedback: checkpoint.defaultWrongFeedback };
  }

  if (exp.type === 'call' && action.type === 'call') {
    if (exp.alone && action.option.type === 'alone') {
      return { ok: true, feedback: checkpoint.successNote };
    }
    if (!exp.alone && action.option.type === 'call') {
      const cardMatch = !exp.cardId || action.option.cardId === exp.cardId;
      const unknownMatch = Boolean(exp.isUnknown) === Boolean(action.option.isUnknown);
      const underMatch = !exp.underCardId || action.option.underCardId === exp.underCardId;
      if (cardMatch && unknownMatch && underMatch) {
        return { ok: true, feedback: checkpoint.successNote };
      }
    }
    for (const rule of checkpoint.wrongMoveRules ?? []) {
      if (rule.matchAlone && action.option.type === 'alone') {
        return { ok: false, feedback: rule.feedback };
      }
      if (
        rule.matchCallCardId &&
        action.option.type === 'call' &&
        action.option.cardId === rule.matchCallCardId
      ) {
        return { ok: false, feedback: rule.feedback };
      }
    }
    if (
      exp.isUnknown &&
      action.option.type === 'call' &&
      action.option.cardId === exp.cardId &&
      exp.underCardId &&
      action.option.underCardId !== exp.underCardId
    ) {
      return {
        ok: false,
        feedback: `Good call on ${formatCardShort(action.option.cardId)}! Select ${formatCardShort(exp.underCardId)} as your Card Under for this lesson.`,
      };
    }
    return { ok: false, feedback: checkpoint.defaultWrongFeedback };
  }

  if (exp.type === 'crack' && action.type === 'crack') {
    if (action.crack === exp.crack) {
      return { ok: true, feedback: checkpoint.successNote };
    }
    const rule = checkpoint.wrongMoveRules?.find((r) => r.matchCrack === action.crack);
    return { ok: false, feedback: rule?.feedback ?? checkpoint.defaultWrongFeedback };
  }

  if (exp.type === 'play-card' && action.type === 'play-card') {
    const accepted = new Set<CardId>([
      exp.cardId,
      ...(exp.acceptedCardIds ?? []),
    ]);
    if (accepted.has(action.cardId)) {
      return { ok: true, feedback: checkpoint.successNote };
    }
    const rule = checkpoint.wrongMoveRules?.find((r) => r.matchCardId === action.cardId);
    return { ok: false, feedback: rule?.feedback ?? checkpoint.defaultWrongFeedback };
  }

  return { ok: false, feedback: checkpoint.defaultWrongFeedback };
}

export function getExpectedGameAction(
  checkpoint: AcademyCheckpoint,
  state: GameState,
  seat = 0,
): GameAction | null {
  const exp = checkpoint.expected;
  switch (exp.type) {
    case 'pick':
      return {
        type: 'pick',
        seat,
        pick: exp.pick,
        ...(exp.blitz ? { blitz: exp.blitz } : {}),
      };
    case 'bury':
      return { type: 'bury', seat, cardIds: exp.cardIds };
    case 'call': {
      if (exp.alone) {
        return {
          type: 'call',
          seat,
          option: {
            type: 'alone',
            label: 'Go It Alone',
            description: 'Play 1 vs. 4 for 4x stakes—no partner!',
          },
        };
      }
      if (!exp.cardId) return null;
      const card = getCard(exp.cardId);
      const suit = card.suit === 'diamonds' ? 'hearts' : card.suit;
      const rank: 'A' | '10' = card.rank === '10' ? '10' : 'A';
      return {
        type: 'call',
        seat,
        option: {
          type: 'call',
          suit,
          rank,
          cardId: exp.cardId,
          label: exp.isUnknown
            ? `Call ${formatCardShort(exp.cardId)} (Unknown)`
            : `Call ${formatCardShort(exp.cardId)}`,
          description: checkpoint.headline,
          ...(exp.isUnknown
            ? {
                isUnknown: true,
                underCardId: exp.underCardId,
              }
            : {}),
        },
      };
    }
    case 'crack':
      return { type: 'crack', seat, crack: exp.crack };
    case 'play-card':
      if (state.phase !== 'playing') return null;
      return { type: 'play-card', seat, cardId: exp.cardId };
  }
}

export function getScriptedBotAction(
  lesson: AcademyLesson,
  state: GameState,
  seat: number,
): GameAction | null {
  const step = lesson.scriptedBotActions?.find(
    (s) =>
      s.seat === seat &&
      s.phase === state.phase &&
      (s.trickNumber === undefined || state.currentTrick.number === s.trickNumber) &&
      (s.playsCount === undefined || state.currentTrick.plays.length === s.playsCount) &&
      (s.passedCount === undefined || state.passedSeats.length === s.passedCount),
  );
  return step?.action ?? null;
}

export function getPostTrickNote(
  lesson: AcademyLesson,
  trickNumber: number,
): string | null {
  return lesson.postTrickNotes?.find((n) => n.trickNumber === trickNumber)?.text ?? null;
}

export interface AcademyCardLockState {
  allowedCardIds: Set<CardId> | null;
  blockedReasons: Partial<Record<CardId, string>>;
}

const UNDER_TRUMP_BLOCKED_REASON = 'Only fail cards (non-trump) can be placed as Card Under.';

/**
 * Computes which cards in the learner's hand are playable/selectable in Coach Academy
 * and explains why every locked card shouldn't be played, buried, or chosen as Card Under.
 */
export function getAcademyCardLockState(params: {
  state: GameState;
  viewerSeat: number;
  guidedMode: boolean;
  isHumanTurn: boolean;
  activeCheckpoint: AcademyCheckpoint | null;
  fallbackAdvice: AdviceSuggestion | null;
  legalPlayIds: ReadonlySet<CardId>;
  illegalPlayReasons: Partial<Record<CardId, string>>;
  isSelectingUnderCard: boolean;
}): AcademyCardLockState {
  const {
    state,
    viewerSeat,
    guidedMode,
    isHumanTurn,
    activeCheckpoint,
    fallbackAdvice,
    legalPlayIds,
    illegalPlayReasons,
    isSelectingUnderCard,
  } = params;

  if (!isHumanTurn) {
    return { allowedCardIds: null, blockedReasons: {} };
  }

  const hand = state.hands[viewerSeat] ?? [];

  if (state.phase === 'calling' && isSelectingUnderCard) {
    if (guidedMode) {
      const recUnderId =
        activeCheckpoint?.expected.type === 'call'
          ? activeCheckpoint.expected.underCardId
          : fallbackAdvice?.recommendedAction?.type === 'call' &&
              fallbackAdvice.recommendedAction.option.type === 'call'
            ? fallbackAdvice.recommendedAction.option.underCardId
            : undefined;
      if (recUnderId && hand.some((c) => c.id === recUnderId && !c.isTrump)) {
        const blockedReasons: Partial<Record<CardId, string>> = {};
        for (const card of hand) {
          if (card.id === recUnderId) continue;
          if (card.isTrump) {
            blockedReasons[card.id] = UNDER_TRUMP_BLOCKED_REASON;
            continue;
          }
          const rule = activeCheckpoint?.wrongMoveRules?.find((r) => r.matchCardId === card.id);
          if (rule) {
            blockedReasons[card.id] = rule.feedback;
            continue;
          }
          const suffix = activeCheckpoint?.defaultWrongFeedback ?? fallbackAdvice?.detail;
          blockedReasons[card.id] = suffix
            ? `Place ${formatCardShort(recUnderId)} as your Card Under instead of ${formatCardShort(card.id)}. ${suffix}`
            : `Place ${formatCardShort(recUnderId)} as your Card Under instead of ${formatCardShort(card.id)}.`;
        }
        return { allowedCardIds: new Set<CardId>([recUnderId]), blockedReasons };
      }
    }

    const failIds = new Set<CardId>();
    const blockedReasons: Partial<Record<CardId, string>> = {};
    for (const card of hand) {
      if (card.isTrump) {
        blockedReasons[card.id] = UNDER_TRUMP_BLOCKED_REASON;
      } else {
        failIds.add(card.id);
      }
    }
    return { allowedCardIds: failIds, blockedReasons };
  }

  if (state.phase === 'burying') {
    if (!guidedMode) {
      return { allowedCardIds: null, blockedReasons: {} };
    }

    if (activeCheckpoint?.expected.type === 'bury') {
      const allowed = new Set<CardId>(
        activeCheckpoint.expected.cardIds.filter((id) => hand.some((c) => c.id === id)),
      );
      if (allowed.size === 2) {
        const blockedReasons: Partial<Record<CardId, string>> = {};
        for (const card of hand) {
          if (allowed.has(card.id)) continue;
          const rule = activeCheckpoint.wrongMoveRules?.find((r) => r.matchCardId === card.id);
          if (rule) {
            blockedReasons[card.id] = rule.feedback;
          } else if (card.isTrump) {
            blockedReasons[card.id] =
              `Keep trump ${formatCardShort(card.id)} in your hand! ${activeCheckpoint.defaultWrongFeedback}`;
          } else {
            blockedReasons[card.id] =
              `Keep ${formatCardShort(card.id)} in your hand. ${activeCheckpoint.defaultWrongFeedback}`;
          }
        }
        return { allowedCardIds: allowed, blockedReasons };
      }
    } else if (!activeCheckpoint && fallbackAdvice?.recommendedAction?.type === 'bury') {
      const rec = fallbackAdvice.recommendedAction.cardIds;
      const allowed = new Set<CardId>(rec.filter((id) => hand.some((c) => c.id === id)));
      if (allowed.size === 2) {
        const blockedReasons: Partial<Record<CardId, string>> = {};
        for (const card of hand) {
          if (allowed.has(card.id)) continue;
          blockedReasons[card.id] =
            `Keep ${formatCardShort(card.id)} — bury ${formatCardShort(rec[0])} & ${formatCardShort(rec[1])} instead. ${fallbackAdvice.detail}`;
        }
        return { allowedCardIds: allowed, blockedReasons };
      }
    }

    return { allowedCardIds: null, blockedReasons: {} };
  }

  if (state.phase === 'playing') {
    if (!guidedMode) {
      return {
        allowedCardIds: new Set<CardId>(legalPlayIds),
        blockedReasons: { ...illegalPlayReasons },
      };
    }

    if (activeCheckpoint?.expected.type === 'play-card') {
      const exp = activeCheckpoint.expected;
      const rawAllowed = [exp.cardId, ...(exp.acceptedCardIds ?? [])].filter((id) =>
        legalPlayIds.has(id),
      );
      if (rawAllowed.length > 0) {
        const allowed = new Set<CardId>(rawAllowed);
        const blockedReasons: Partial<Record<CardId, string>> = {};
        for (const card of hand) {
          if (allowed.has(card.id)) continue;
          const ruleReason = illegalPlayReasons[card.id];
          if (ruleReason) {
            blockedReasons[card.id] = ruleReason;
          } else {
            blockedReasons[card.id] = evaluateCheckpointAction(activeCheckpoint, {
              type: 'play-card',
              seat: viewerSeat,
              cardId: card.id,
            }).feedback;
          }
        }
        return { allowedCardIds: allowed, blockedReasons };
      }
    }

    if (!activeCheckpoint && fallbackAdvice?.recommendedAction?.type === 'play') {
      const bestCardId = fallbackAdvice.recommendedAction.cardId;
      const equivalents = legalPlayIds.has(bestCardId)
        ? getEquivalentLegalPlays(state, viewerSeat, getCard(bestCardId))
            .map((c) => c.id)
            .filter((id) => legalPlayIds.has(id))
        : [];
      const allowed = new Set<CardId>(
        equivalents.length > 0 ? equivalents : legalPlayIds.has(bestCardId) ? [bestCardId] : [],
      );
      if (allowed.size > 0) {
        const blockedReasons: Partial<Record<CardId, string>> = {};
        for (const card of hand) {
          if (allowed.has(card.id)) continue;
          const ruleReason = illegalPlayReasons[card.id];
          if (ruleReason) {
            blockedReasons[card.id] = ruleReason;
            continue;
          }
          const review = evaluateHumanDecision(state, {
            type: 'play-card',
            seat: viewerSeat,
            cardId: card.id,
          });
          if (
            review &&
            (review.classification === 'mistake' || review.classification === 'blunder') &&
            review.coachComment
          ) {
            blockedReasons[card.id] = review.coachComment;
          } else {
            blockedReasons[card.id] =
              `Coach recommends ${formatCardShort(bestCardId)} instead of ${formatCardShort(card.id)} — ${fallbackAdvice.detail}`;
          }
        }
        return { allowedCardIds: allowed, blockedReasons };
      }
    }

    return {
      allowedCardIds: new Set<CardId>(legalPlayIds),
      blockedReasons: { ...illegalPlayReasons },
    };
  }

  return { allowedCardIds: null, blockedReasons: {} };
}
