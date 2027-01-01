export type Suit = 'clubs' | 'spades' | 'hearts' | 'diamonds';
export type FailSuit = 'clubs' | 'spades' | 'hearts';
export type EffectiveSuit = 'trump' | FailSuit;
export type Rank = '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A';
export type CardId = `${Rank}-${Suit}`;

export interface Card {
  id: CardId;
  suit: Suit;
  rank: Rank;
  isTrump: boolean;
  /** 14 (Q-clubs) down to 1 (7-diamonds); 0 for fail cards */
  trumpOrder: number;
  /** 6 (A) down to 1 (7) for fail cards; 0 for trump */
  failOrder: number;
  /** Point value: A=11, 10=10, K=4, Q=3, J=2, 9/8/7=0 */
  points: number;
  effectiveSuit: EffectiveSuit;
}

export type PlayerCount = 3 | 5;
export type PartnerRule = 'called-ace' | 'jack-of-diamonds';
export type AllPassRule = 'leasters' | 'doublers';
export type BlitzRule = 'none' | 'high-queens' | 'both-queens';
export type BlitzType = 'high-queens' | 'low-queens';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type DeckStyleId = 'classic' | 'heritage' | 'modern' | 'jumbo';
export type DeckColorMode = '4-color' | '2-color';
export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export type BotPlayStyleId =
  | 'balanced'
  | 'aggressive'
  | 'mauerer'
  | 'trump-enforcer'
  | 'schmear-artist'
  | 'partner-first'
  | 'sharp-cracker';

export type AIPersonalityPreset =
  | BotPlayStyleId
  | 'maverick'
  | 'bold'
  | 'cautious'
  | 'rock'
  | 'custom';

export interface AIPersonality {
  preset: AIPersonalityPreset;
  difficulty: Difficulty;
  /** 0-100: willingness to pick marginal hands & crack */
  riskAppetite: number;
  /** 0-100: willingness to go alone instead of calling a partner */
  goAloneTendency: number;
  /** 0-100: aggressiveness feeding 10s/As into friendly tricks */
  schmearAggression: number;
  /** 0-100: willingness to lead trump early to bleed opponents */
  trumpAggression: number;
  /** 0-30: extra picking threshold in early position (Mauerer sandbag tendency) */
  earlyPassTightness?: number;
}

export type SeatType = 'local-human' | 'remote-human' | 'bot';
export type ConnectionStatus = 'connected' | 'reconnecting' | 'disconnected' | 'ready';
export type GameModeId = 'solo-bots' | 'online-multiplayer';
export type CoachAssistMode = 'coach' | 'hints' | 'challenge';

export type MoveClassification = 'best' | 'good' | 'mistake' | 'blunder';

export type AvatarId =
  | 'human-classic'
  | 'human-cap'
  | 'human-glasses'
  | 'human-crown'
  | 'coach'
  | 'bot-fritz'
  | 'bot-merlin'
  | 'bot-klara'
  | 'bot-danny'
  | 'bot-otto'
  | 'bot-greta'
  | 'bot-loren'
  | 'bot-heidi'
  | 'bot-tim'
  | 'bot-karl'
  | 'bot-liesl';

export interface PlayerConfig {
  seat: number;
  name: string;
  isHuman: boolean;
  avatar: string;
  personality: AIPersonality;
  id?: string;
  seatType?: SeatType;
  botId?: string;
  avatarId?: AvatarId;
  rating?: number;
  playStyleLabel?: string;
  region?: string;
  bio?: string;
  connectionStatus?: ConnectionStatus;
}

export interface HouseRules {
  playerCount: PlayerCount;
  partnerRule: PartnerRule;
  allPassRule: AllPassRule;
  allowCracking: boolean;
  allowCallTen: boolean;
  allowUnknown: boolean;
  schneiderBonus: boolean;
  noTrickerBonus: boolean;
  doubleOnTheBump: boolean;
  blitzRule: BlitzRule;
  allowNoAceNoFaceNoTrump: boolean;
}

export type GamePhase =
  | 'picking'
  | 'burying'
  | 'calling'
  | 'cracking'
  | 'playing'
  | 'trick-over'
  | 'hand-over';

export interface CalledCardInfo {
  suit: FailSuit;
  rank: 'A' | '10';
  cardId: CardId;
  /** True when calling a void-suit Ace using the Unknown / Card Under house rule */
  isUnknown?: boolean;
  /** Picker's face-down card reserved for the first lead of the unknown called suit */
  underCardId?: CardId;
}

export type CallOption =
  | { type: 'alone'; label: string; description: string }
  | {
      type: 'call';
      suit: FailSuit;
      rank: 'A' | '10';
      cardId: CardId;
      label: string;
      description: string;
      isUnknown?: boolean;
      underCardId?: CardId;
    };

export interface PlayedCard {
  seat: number;
  card: Card;
  /** True when this card was played as the Picker's face-down Card Under (cannot win the trick) */
  isCardUnder?: boolean;
}

export interface Trick {
  number: number;
  leadSeat: number;
  leadEffectiveSuit: EffectiveSuit | null;
  plays: PlayedCard[];
  winnerSeat: number | null;
  points: number;
}

export interface HandScoreBreakdown {
  isLeaster: boolean;
  isDoublerRedeal: boolean;
  isMisdealRedeal?: boolean;
  misdealBySeat?: number | null;
  pickerWon: boolean;
  pickerPoints: number;
  defenderPoints: number;
  buryPoints: number;
  pickerTricks: number;
  defenderTricks: number;
  multiplier: number;
  reasons: string[];
  seatDeltas: number[];
  leasterWinnerSeats: number[];
  leasterSeatPoints: number[];
  leasterSeatTricks: number[];
}

export interface ActionLogEntry {
  id: string;
  text: string;
  seat?: number;
  emphasis?: 'normal' | 'highlight' | 'warn';
}

export interface GameState {
  handNumber: number;
  dealerSeat: number;
  doublerMultiplier: number;
  rules: HouseRules;
  players: PlayerConfig[];
  hands: Card[][];
  blind: Card[];
  buried: Card[];
  phase: GamePhase;
  turnSeat: number;
  /** Seats that have already passed during picking */
  passedSeats: number[];
  pickerSeat: number | null;
  partnerSeat: number | null;
  partnerRevealed: boolean;
  goingAlone: boolean;
  isLeaster: boolean;
  calledCard: CalledCardInfo | null;
  /** Used for J♦ mode ('J-diamonds') or Called Ace/10 */
  calledPartnerCardId: CardId | null;
  calledSuitLed: boolean;
  /** Cracking state */
  crackingQueue: number[];
  crackedBySeat: number | null;
  recracked: boolean;
  /** Blitz state (declared on pick) */
  blitzedBySeat: number | null;
  blitzType: BlitzType | null;
  blitzCards: CardId[];
  /** Trick play state */
  currentTrick: Trick;
  completedTricks: Trick[];
  trickPoints: number[];
  trickCounts: number[];
  /** Cumulative scores across hands */
  scores: number[];
  lastHandResult: HandScoreBreakdown | null;
  actionLog: ActionLogEntry[];
}

export interface AdviceBadge {
  label: string;
  tone?: 'clubs' | 'spades' | 'hearts' | 'diamonds' | 'trump' | 'neutral';
}

export interface AdviceSuggestion {
  headline: string;
  detail: string;
  badges?: AdviceBadge[];
  recommendedAction?:
    | { type: 'pick'; blitz?: BlitzType }
    | { type: 'pass' }
    | { type: 'bury'; cardIds: [CardId, CardId] }
    | { type: 'call'; option: CallOption }
    | { type: 'crack' }
    | { type: 'no-crack' }
    | { type: 'play'; cardId: CardId };
  highlightedCardIds: CardId[];
  confidence: 'strong' | 'moderate' | 'close';
  tacticTag?: string;
  coachMood?: 'encouraging' | 'warning' | 'excited' | 'neutral';
}

export interface MoveReviewPriorPlay {
  seat: number;
  cardId: CardId;
}

export interface MoveReviewPlayContext {
  playedCardId: CardId;
  bestCardId: CardId | null;
  equivalentBestCardIds?: CardId[];
  leadSeat: number;
  leadEffectiveSuit: EffectiveSuit | null;
  playsBefore: MoveReviewPriorPlay[];
  winningPlayBefore: MoveReviewPriorPlay | null;
  trickPointsBefore: number;
  handBeforeIds: CardId[];
  legalPlayIds: CardId[];
  partnerRevealedBefore: boolean;
  pickerSeat: number | null;
  partnerSeat: number | null;
  goingAlone: boolean;
  isLeaster: boolean;
  tacticTag?: string;
}

export interface MoveReviewMcStats {
  rollouts: number;
  playedWinPct: number;
  bestWinPct: number;
  playedAvgDelta: number;
  bestAvgDelta: number;
  evDiff: number;
  upgraded?: boolean;
}

export interface MoveReviewEntry {
  id: string;
  seat: number;
  phase: GamePhase;
  trickNumber: number;
  playerActionLabel: string;
  bestActionLabel: string;
  classification: MoveClassification;
  accuracyScore: number;
  coachComment: string;
  playContext?: MoveReviewPlayContext;
  mcStats?: MoveReviewMcStats;
}

export interface HandReviewSummary {
  seat: number;
  accuracy: number;
  counts: Record<MoveClassification, number>;
  entries: MoveReviewEntry[];
  coachSummary: string;
}
