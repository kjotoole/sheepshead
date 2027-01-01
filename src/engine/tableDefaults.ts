import type { BotBanterEvent } from './banter';
import type {
  AIPersonality,
  AIPersonalityPreset,
  AvatarId,
  BotPlayStyleId,
  Difficulty,
  GameState,
  HouseRules,
  PlayerConfig,
  PlayerCount,
  SeatType,
} from './types';

export const DEFAULT_HOUSE_RULES: HouseRules = {
  playerCount: 5,
  partnerRule: 'called-ace',
  allPassRule: 'leasters',
  allowCracking: false,
  allowCallTen: true,
  allowUnknown: false,
  schneiderBonus: true,
  noTrickerBonus: true,
  doubleOnTheBump: false,
  blitzRule: 'none',
  allowNoAceNoFaceNoTrump: false,
};

interface PresetDefinition {
  id: BotPlayStyleId;
  name: string;
  tagline: string;
  riskAppetite: number;
  goAloneTendency: number;
  schmearAggression: number;
  trumpAggression: number;
  earlyPassTightness: number;
}

const PERSONALITY_PRESETS: readonly PresetDefinition[] = [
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

function normalizePresetId(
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

export interface BotProfile {
  id: string;
  name: string;
  fullName: string;
  alternateNames: readonly string[];
  playStyleId: BotPlayStyleId;
  playstyleLabel: string;
  avatarId: AvatarId;
  accentColor: string;
  region: string;
  bio: string;
  legacySymbol: string;
  personality: AIPersonality;
  banter: Partial<Record<BotBanterEvent, readonly string[]>>;
}

const LEGACY_BOT_ID_MAP: Record<string, string> = {
  // Retired tiered bots -> closest top-level play style
  fritz: 'otto',
  martin: 'otto',
  merlin: 'loren',
  barnaby: 'loren',
  danny: 'tim',
  gus: 'tim',
  liesl: 'karl',
  // Legacy names -> current IDs
  clara: 'klara',
  otto: 'otto',
  marge: 'greta',
  vince: 'loren',
  evelyn: 'heidi',
  nelson: 'tim',
  magnus: 'karl',
};

const LEGACY_AVATAR_ID_MAP: Record<string, AvatarId> = {
  'bot-martin': 'bot-otto',
  'bot-barnaby': 'bot-loren',
  'bot-clara': 'bot-klara',
  'bot-gus': 'bot-tim',
  'bot-otto': 'bot-otto',
  'bot-marge': 'bot-greta',
  'bot-vince': 'bot-loren',
  'bot-evelyn': 'bot-heidi',
  'bot-nelson': 'bot-tim',
  'bot-magnus': 'bot-karl',
  'bot-fritz': 'bot-otto',
  'bot-merlin': 'bot-loren',
  'bot-danny': 'bot-tim',
  'bot-liesl': 'bot-karl',
};

/**
 * Unified 7-bot Wisconsin Sheepshead roster.
 * Every bot plays at the highest level (`difficulty: 'hard'`) with a slight,
 * authentic play-style personality — identical for Solo vs. Bots and Online tables.
 */
export const BOT_CATALOG: readonly BotProfile[] = [
  {
    id: 'karl',
    name: 'Karl',
    fullName: 'Karl der Große',
    alternateNames: ['Kurt', 'Hans', 'Fritz', 'Walter'],
    playStyleId: 'balanced',
    playstyleLabel: 'Balanced',
    avatarId: 'bot-karl',
    accentColor: '#38BDF8',
    region: 'WI',
    bio: 'Steady all-around cardsharp tuned for top long-term EV. Tracks every Queen and plays textbook Wisconsin Sheepshead.',
    legacySymbol: '♦',
    personality: {
      preset: 'balanced',
      difficulty: 'hard',
      riskAppetite: 52,
      goAloneTendency: 38,
      schmearAggression: 58,
      trumpAggression: 58,
      earlyPassTightness: 0,
    },
    banter: {
      greeting: ['Every card tells a story. Good luck!'],
      pick: ['The math checks out—taking the blind.'],
      pass: ['Discipline first—pass.'],
      reveal: ['Secret’s out—tempo stays ours.'],
      winHand: ['Clean card play wins in the long run.'],
      loseHand: ['Well contested. Respect!'],
    },
  },
  {
    id: 'tim',
    name: 'Tim',
    fullName: 'Tim Bechwar',
    alternateNames: ['Tom', 'Dale', 'Dan', 'Brad'],
    playStyleId: 'aggressive',
    playstyleLabel: 'Aggressive',
    avatarId: 'bot-tim',
    accentColor: '#F7C631',
    region: 'WB',
    bio: 'Fearless picker who takes slightly thinner blinds, pushes strong solo bids, and applies relentless pressure.',
    legacySymbol: '♣',
    personality: {
      preset: 'aggressive',
      difficulty: 'hard',
      riskAppetite: 68,
      goAloneTendency: 58,
      schmearAggression: 64,
      trumpAggression: 66,
      earlyPassTightness: 0,
    },
    banter: {
      greeting: ['Hope you brought your big Queens!'],
      pick: ['Blind is mine—watch out!'],
      alone: ['Going alone—come try to stop 61!'],
      crack: ['Crack! Let’s raise the stakes.'],
      recrack: ['Recrack! Make it 4x!'],
      loseHand: ['Swung hard and came up short—well played!'],
    },
  },
  {
    id: 'otto',
    name: 'Otto',
    fullName: 'Otto Krueger',
    alternateNames: ['Oskar', 'Ernst', 'Herman', 'Bruno'],
    playStyleId: 'mauerer',
    playstyleLabel: 'Mauerer',
    avatarId: 'bot-otto',
    accentColor: '#8B7355',
    region: 'OSH',
    bio: 'Classic Oshkosh Mauerer. Tighter in early position to ambush light picks from the partner or defense seats.',
    legacySymbol: '♣',
    personality: {
      preset: 'mauerer',
      difficulty: 'hard',
      riskAppetite: 44,
      goAloneTendency: 30,
      schmearAggression: 52,
      trumpAggression: 54,
      earlyPassTightness: 11,
    },
    banter: {
      greeting: ['Count the trump and wait your spot.'],
      pass: ['Passing cleanly—don’t read too much into it.'],
      pick: ['Worth stepping in here—taking the blind.'],
      mauerCallout: ['Respect the mauer—watching early passes closely!'],
      winHand: ['Patience pays off every time.'],
    },
  },
  {
    id: 'greta',
    name: 'Greta',
    fullName: 'Greta Bauer',
    alternateNames: ['Gretchen', 'Ingrid', 'Hilda', 'Astrid'],
    playStyleId: 'trump-enforcer',
    playstyleLabel: 'Trump Enforcer',
    avatarId: 'bot-greta',
    accentColor: '#CA3431',
    region: 'EC',
    bio: 'Leads trump earlier than most to drain defenders, expose weak hands, and dictate every trick.',
    legacySymbol: '♦',
    personality: {
      preset: 'trump-enforcer',
      difficulty: 'hard',
      riskAppetite: 56,
      goAloneTendency: 42,
      schmearAggression: 56,
      trumpAggression: 76,
      earlyPassTightness: 0,
    },
    banter: {
      greeting: ['Watch your trump—I like setting the pace early!'],
      pick: ['Picking! Time to clear some Diamonds.'],
      winTrick: ['Pressure pays off—swept clean!'],
      loseHand: ['Nice counterplay around my trump leads.'],
    },
  },
  {
    id: 'klara',
    name: 'Klara',
    fullName: 'Klara Hoffmann',
    alternateNames: ['Berta', 'Marta', 'Elsa', 'Lina'],
    playStyleId: 'schmear-artist',
    playstyleLabel: 'Schmear Artist',
    avatarId: 'bot-klara',
    accentColor: '#1BADA6',
    region: 'MKE',
    bio: 'Sharp table reader with an eye for point swings—slightly bolder feeding 10s and Aces into promising ally tricks.',
    legacySymbol: '♥',
    personality: {
      preset: 'schmear-artist',
      difficulty: 'hard',
      riskAppetite: 50,
      goAloneTendency: 34,
      schmearAggression: 76,
      trumpAggression: 54,
      earlyPassTightness: 0,
    },
    banter: {
      greeting: ['Win a safe trick and I’ll bring the points!'],
      schmear: ['Special delivery—big points into the pile!'],
      pick: ['Solid holding—let’s bury clean.'],
      winHand: ['Every 10 and Ace landed right where it belonged.'],
    },
  },
  {
    id: 'loren',
    name: 'Loren',
    fullName: 'Loren Bonlender',
    alternateNames: ['Leon', 'Earl', 'Glenn', 'Vern'],
    playStyleId: 'partner-first',
    playstyleLabel: 'Partner-First',
    avatarId: 'bot-loren',
    accentColor: '#95BB4A',
    region: 'BD',
    bio: 'Methodical Beaver Dam player who favors calling a partner on close solos and protects clean singleton holds.',
    legacySymbol: '♠',
    personality: {
      preset: 'partner-first',
      difficulty: 'hard',
      riskAppetite: 48,
      goAloneTendency: 18,
      schmearAggression: 60,
      trumpAggression: 56,
      earlyPassTightness: 2,
    },
    banter: {
      greeting: ['Smart plays and sharp card reading tonight.'],
      pick: ['Taking the blind—time to chase 61.'],
      pass: ['Pass—over to the next seat.'],
      winHand: ['Clean cards and smart play!'],
    },
  },
  {
    id: 'heidi',
    name: 'Heidi',
    fullName: 'Heidi Schneider',
    alternateNames: ['Helga', 'Frieda', 'Anja', 'Katrin'],
    playStyleId: 'sharp-cracker',
    playstyleLabel: 'Sharp Cracker',
    avatarId: 'bot-heidi',
    accentColor: '#A855F7',
    region: 'MSN',
    bio: 'Disciplined picker and feared defender—ready to crack hard whenever she catches strong Queens against a light pick.',
    legacySymbol: '♥',
    personality: {
      preset: 'sharp-cracker',
      difficulty: 'hard',
      riskAppetite: 62,
      goAloneTendency: 36,
      schmearAggression: 56,
      trumpAggression: 62,
      earlyPassTightness: 4,
    },
    banter: {
      greeting: ['No mercy on thin picks—keep your guard up!'],
      crack: ['Crack! That pick overreached.'],
      pick: ['Picking—let’s put the pressure on.'],
      loseHand: ['Sharp play! You earned every point.'],
    },
  },
];

export const FALLBACK_BOT_ALTERNATE_NAMES: readonly string[] = [
  'Alvin',
  'Mabel',
  'Roy',
  'Clara',
  'Vernon',
  'Elsie',
  'Ralph',
  'Nora',
];

export function getBotById(botId?: string): BotProfile | undefined {
  if (!botId) return undefined;
  const normalized = botId.toLowerCase();
  const direct = BOT_CATALOG.find((b) => b.id === normalized);
  if (direct) return direct;
  const mapped = LEGACY_BOT_ID_MAP[normalized];
  return mapped ? BOT_CATALOG.find((b) => b.id === mapped) : undefined;
}

export function findBotByNameOrLegacy(name: string): BotProfile | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return undefined;
  return (
    BOT_CATALOG.find(
      (b) =>
        b.name.toLowerCase() === normalized ||
        b.fullName.toLowerCase() === normalized,
    ) ?? getBotById(normalized)
  );
}

export function getSeatType(player: Pick<PlayerConfig, 'isHuman' | 'seatType'>): SeatType {
  if (player.seatType) return player.seatType;
  return player.isHuman ? 'local-human' : 'bot';
}

export function getPlayerPlayStyleLabel(player: PlayerConfig): string {
  if (player.isHuman) return 'Player';
  if (player.playStyleLabel) return player.playStyleLabel;
  const bot = getBotById(player.botId) ?? findBotByNameOrLegacy(player.name);
  if (bot) return bot.playstyleLabel;
  switch (player.personality.preset) {
    case 'aggressive':
    case 'maverick':
      return 'Aggressive';
    case 'mauerer':
    case 'rock':
      return 'Mauerer';
    case 'trump-enforcer':
    case 'bold':
      return 'Trump Enforcer';
    case 'schmear-artist':
      return 'Schmear Artist';
    case 'partner-first':
    case 'cautious':
      return 'Partner-First';
    case 'sharp-cracker':
      return 'Sharp Cracker';
    case 'custom':
      return 'Custom';
    default:
      return 'Balanced';
  }
}

export function getPlayerAvatarId(player: PlayerConfig): AvatarId {
  if (player.avatarId) {
    return LEGACY_AVATAR_ID_MAP[player.avatarId as string] ?? player.avatarId;
  }
  if (player.isHuman) return 'human-classic';
  const bot = getBotById(player.botId);
  if (bot) return bot.avatarId;
  const nameMatch = findBotByNameOrLegacy(player.name);
  if (nameMatch) return nameMatch.avatarId;
  const fallbacks: AvatarId[] = ['bot-karl', 'bot-tim', 'bot-otto', 'bot-klara'];
  return fallbacks[player.seat % fallbacks.length];
}

export function createPlayerFromBot(
  seat: number,
  bot: BotProfile,
): PlayerConfig {
  return {
    seat,
    id: `bot-${bot.id}-${seat}`,
    name: bot.name,
    isHuman: false,
    seatType: 'bot',
    botId: bot.id,
    avatar: bot.legacySymbol,
    avatarId: bot.avatarId,
    playStyleLabel: bot.playstyleLabel,
    region: bot.region,
    bio: bot.bio,
    connectionStatus: 'connected',
    personality: {
      ...bot.personality,
      difficulty: 'hard',
    },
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
    ...botProfiles.map((bot, idx) => createPlayerFromBot(idx + 1, bot)),
  ];
  return fullRoster.slice(0, playerCount).map((p, idx) => ({ ...p, seat: idx }));
}

export function getBotAlternateNames(botId?: string, name?: string): readonly string[] {
  const bot = getBotById(botId) ?? (name ? findBotByNameOrLegacy(name) : undefined);
  return [...(bot?.alternateNames ?? []), ...FALLBACK_BOT_ALTERNATE_NAMES];
}

export function normalizePlayerConfig(player: PlayerConfig): PlayerConfig {
  const seatType = getSeatType(player);
  const isHuman = seatType !== 'bot';
  const matchedBot =
    getBotById(player.botId) ?? (!isHuman ? findBotByNameOrLegacy(player.name) : undefined);

  if (!isHuman && matchedBot) {
    return {
      ...player,
      id: player.id ?? `${seatType}-${player.seat}`,
      name: matchedBot.name,
      isHuman: false,
      seatType,
      botId: matchedBot.id,
      avatarId: matchedBot.avatarId,
      playStyleLabel: matchedBot.playstyleLabel,
      region: matchedBot.region,
      bio: matchedBot.bio,
      connectionStatus: player.connectionStatus ?? 'connected',
      personality: {
        ...matchedBot.personality,
        difficulty: 'hard',
      },
    };
  }

  return {
    ...player,
    id: player.id ?? `${seatType}-${player.seat}`,
    name: player.name,
    isHuman,
    seatType,
    botId: matchedBot?.id ?? player.botId,
    avatarId: getPlayerAvatarId({ ...player, botId: matchedBot?.id ?? player.botId }),
    playStyleLabel: !isHuman
      ? (player.playStyleLabel ?? getPlayerPlayStyleLabel(player))
      : undefined,
    region: player.region ?? 'WI',
    bio: player.bio,
    connectionStatus: player.connectionStatus ?? 'connected',
    personality: !isHuman
      ? {
          ...player.personality,
          difficulty: 'hard',
        }
      : player.personality,
  };
}

export const RULE_REMINDER_IDS = [
  'leaster',
  'doubler',
  'crack',
  'recrack',
  'blitz',
  'no-ace-no-face-no-trump',
  'going-alone',
  'call-ten',
  'call-unknown',
] as const;

export type RuleReminderId = (typeof RULE_REMINDER_IDS)[number];

const VALID_RULE_REMINDER_ID_SET = new Set<string>(RULE_REMINDER_IDS);

export function sanitizeRuleReminderIds(raw: unknown): RuleReminderId[] {
  if (!Array.isArray(raw)) return [];
  const out: RuleReminderId[] = [];
  const seen = new Set<RuleReminderId>();
  for (const item of raw) {
    if (typeof item === 'string' && VALID_RULE_REMINDER_ID_SET.has(item)) {
      const id = item as RuleReminderId;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

export type PlayerArchetype =
  | 'mauerer'
  | 'loose-picker'
  | 'rock'
  | 'solo-daredevil'
  | 'cracker'
  | 'schmearer'
  | 'trump-bleeder'
  | 'balanced';

export type PlayerHandHighlight =
  | 'mauer-partner-win'
  | 'mauer-defender-win'
  | 'mauer-loss'
  | 'thin-pick-win'
  | 'thin-pick-loss'
  | 'solo-win'
  | 'solo-loss'
  | 'crack-win'
  | 'crack-loss'
  | 'heavy-schmear'
  | 'trump-bleed'
  | 'rock-pass';

export interface PlayerStyleMemory {
  handsObserved: number;
  pickOpportunities: number;
  picks: number;
  thinPicks: number;
  thinPickWins: number;
  passStrongCount: number;
  mauerWinsAsPartner: number;
  mauerWinsAsDefender: number;
  mauerLosses: number;
  aloneCalls: number;
  aloneWins: number;
  crackOpportunities: number;
  cracks: number;
  crackWins: number;
  schmearPlays: number;
  earlyTrumpLeads: number;
  highBuryCount: number;
  trumpBuryCount: number;
  lastHandHighlight: PlayerHandHighlight | null;
}

export interface HandStyleObservation {
  seat: number;
  hadPickOpportunity: boolean;
  picked: boolean;
  evalScoreAtPick: number | null;
  queenCountAtPick: number;
  trumpCountAtPick: number;
  failAceCountAtPick: number;
  passedStrongHand: boolean;
  hadCrackOpportunity: boolean;
  cracked: boolean;
  schmearPlays: number;
  earlyTrumpLeads: number;
  buriedPoints: number;
  buriedTrumpCount: number;
}

export function createEmptyPlayerMemory(): PlayerStyleMemory {
  return {
    handsObserved: 0,
    pickOpportunities: 0,
    picks: 0,
    thinPicks: 0,
    thinPickWins: 0,
    passStrongCount: 0,
    mauerWinsAsPartner: 0,
    mauerWinsAsDefender: 0,
    mauerLosses: 0,
    aloneCalls: 0,
    aloneWins: 0,
    crackOpportunities: 0,
    cracks: 0,
    crackWins: 0,
    schmearPlays: 0,
    earlyTrumpLeads: 0,
    highBuryCount: 0,
    trumpBuryCount: 0,
    lastHandHighlight: null,
  };
}

/**
 * Commits a completed hand's observation and result into the persistent PlayerStyleMemory.
 * Returns both the updated memory and any immediate highlight event for bot banter!
 */
export function commitHandToPlayerMemory(
  prev: PlayerStyleMemory,
  obs: HandStyleObservation,
  endState: GameState,
): { next: PlayerStyleMemory; highlight: PlayerHandHighlight | null } {
  const res = endState.lastHandResult;
  if (!res || res.isDoublerRedeal) {
    return { next: prev, highlight: null };
  }

  const s = obs.seat;
  const isPicker = endState.pickerSeat === s;
  const isPartner = !endState.goingAlone && endState.partnerSeat === s;
  const isSolo = isPicker && endState.goingAlone && endState.rules.playerCount === 5;
  const wonAsPickerSide = !res.isLeaster && res.pickerWon;
  const wonAsDefender = !res.isLeaster && !res.pickerWon;
  const isThinPick =
    isPicker && obs.evalScoreAtPick !== null && obs.evalScoreAtPick < (endState.rules.playerCount === 3 ? 52 : 49);

  let mauerWinsAsPartner = prev.mauerWinsAsPartner;
  let mauerWinsAsDefender = prev.mauerWinsAsDefender;
  let mauerLosses = prev.mauerLosses;
  let passStrongCount = prev.passStrongCount;
  let highlight: PlayerHandHighlight | null = null;

  if (obs.passedStrongHand && !res.isLeaster && !isPicker) {
    passStrongCount++;
    if (isPartner && wonAsPickerSide) {
      mauerWinsAsPartner++;
      highlight = 'mauer-partner-win';
    } else if (!isPartner && wonAsDefender) {
      mauerWinsAsDefender++;
      highlight = 'mauer-defender-win';
    } else {
      mauerLosses++;
      highlight = 'mauer-loss';
    }
  } else if (isSolo) {
    highlight = wonAsPickerSide ? 'solo-win' : 'solo-loss';
  } else if (obs.cracked && !res.isLeaster) {
    const crackWon = isPicker ? wonAsPickerSide : wonAsDefender;
    highlight = crackWon ? 'crack-win' : 'crack-loss';
  } else if (isThinPick && !res.isLeaster) {
    highlight = wonAsPickerSide ? 'thin-pick-win' : 'thin-pick-loss';
  } else if (obs.schmearPlays >= 1) {
    highlight = 'heavy-schmear';
  } else if (obs.earlyTrumpLeads >= 1) {
    highlight = 'trump-bleed';
  } else if (obs.hadPickOpportunity && !obs.picked && (obs.evalScoreAtPick ?? 0) >= 50) {
    highlight = 'rock-pass';
  }

  const next: PlayerStyleMemory = {
    handsObserved: Math.min(99999, prev.handsObserved + 1),
    pickOpportunities: Math.min(99999, prev.pickOpportunities + (obs.hadPickOpportunity ? 1 : 0)),
    picks: Math.min(99999, prev.picks + (obs.picked ? 1 : 0)),
    thinPicks: Math.min(99999, prev.thinPicks + (isThinPick ? 1 : 0)),
    thinPickWins: Math.min(99999, prev.thinPickWins + (isThinPick && wonAsPickerSide ? 1 : 0)),
    passStrongCount: Math.min(99999, passStrongCount),
    mauerWinsAsPartner: Math.min(99999, mauerWinsAsPartner),
    mauerWinsAsDefender: Math.min(99999, mauerWinsAsDefender),
    mauerLosses: Math.min(99999, mauerLosses),
    aloneCalls: Math.min(99999, prev.aloneCalls + (isSolo ? 1 : 0)),
    aloneWins: Math.min(99999, prev.aloneWins + (isSolo && wonAsPickerSide ? 1 : 0)),
    crackOpportunities: Math.min(99999, prev.crackOpportunities + (obs.hadCrackOpportunity ? 1 : 0)),
    cracks: Math.min(99999, prev.cracks + (obs.cracked ? 1 : 0)),
    crackWins: Math.min(
      99999,
      prev.crackWins +
        (obs.cracked && !res.isLeaster && (isPicker ? wonAsPickerSide : wonAsDefender) ? 1 : 0),
    ),
    schmearPlays: Math.min(99999, prev.schmearPlays + obs.schmearPlays),
    earlyTrumpLeads: Math.min(99999, prev.earlyTrumpLeads + obs.earlyTrumpLeads),
    highBuryCount: Math.min(99999, prev.highBuryCount + (obs.buriedPoints >= 14 ? 1 : 0)),
    trumpBuryCount: Math.min(99999, prev.trumpBuryCount + (obs.buriedTrumpCount > 0 ? 1 : 0)),
    lastHandHighlight: highlight ?? prev.lastHandHighlight,
  };

  return { next, highlight };
}

/**
 * Strict runtime sanitizer for persisted PlayerStyleMemory loaded from AsyncStorage.
 */
export function sanitizePlayerStyleMemory(raw: unknown): PlayerStyleMemory {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return createEmptyPlayerMemory();
  }
  const obj = raw as Record<string, unknown>;
  const c = (key: string): number => {
    const v = obj[key];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0
      ? Math.min(99999, Math.floor(v))
      : 0;
  };
  const validHighlights = new Set<PlayerHandHighlight>([
    'mauer-partner-win',
    'mauer-defender-win',
    'mauer-loss',
    'thin-pick-win',
    'thin-pick-loss',
    'solo-win',
    'solo-loss',
    'crack-win',
    'crack-loss',
    'heavy-schmear',
    'trump-bleed',
    'rock-pass',
  ]);
  const hl = obj.lastHandHighlight;
  return {
    handsObserved: c('handsObserved'),
    pickOpportunities: c('pickOpportunities'),
    picks: c('picks'),
    thinPicks: c('thinPicks'),
    thinPickWins: c('thinPickWins'),
    passStrongCount: c('passStrongCount'),
    mauerWinsAsPartner: c('mauerWinsAsPartner'),
    mauerWinsAsDefender: c('mauerWinsAsDefender'),
    mauerLosses: c('mauerLosses'),
    aloneCalls: c('aloneCalls'),
    aloneWins: c('aloneWins'),
    crackOpportunities: c('crackOpportunities'),
    cracks: c('cracks'),
    crackWins: c('crackWins'),
    schmearPlays: c('schmearPlays'),
    earlyTrumpLeads: c('earlyTrumpLeads'),
    highBuryCount: c('highBuryCount'),
    trumpBuryCount: c('trumpBuryCount'),
    lastHandHighlight:
      typeof hl === 'string' && validHighlights.has(hl as PlayerHandHighlight)
        ? (hl as PlayerHandHighlight)
        : null,
  };
}
