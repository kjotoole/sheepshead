import type { BotBanterContext, BotBanterEvent } from './banter';
import { getBankBanterLine } from './banterBank';
import {
  AIPersonality,
  AvatarId,
  BotPlayStyleId,
  Difficulty,
  PlayerConfig,
  PlayerCount,
  SeatType,
} from './types';

export type { BotBanterEvent, BotBanterContext };

export interface BotProfile {
  id: string;
  name: string;
  fullName: string;
  alternateNames: readonly string[];
  playStyleId: BotPlayStyleId;
  playstyleLabel: string;
  shortStyleLabel: string;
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
    shortStyleLabel: 'Balanced',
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
    shortStyleLabel: 'Aggressive',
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
    shortStyleLabel: 'Mauerer',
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
    shortStyleLabel: 'Trump Boss',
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
    shortStyleLabel: 'Schmearer',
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
    shortStyleLabel: 'Partner',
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
    shortStyleLabel: 'Cracker',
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

export const HUMAN_AVATAR_OPTIONS: readonly { id: AvatarId; label: string }[] = [
  { id: 'human-classic', label: 'Tavern Classic' },
  { id: 'human-cap', label: 'Tailgate Cap' },
  { id: 'human-glasses', label: 'Keller Cardsharp' },
  { id: 'human-crown', label: 'Supper Club King' },
];

export function getBotById(botId?: string): BotProfile | undefined {
  if (!botId) return undefined;
  const normalized = botId.toLowerCase();
  const direct = BOT_CATALOG.find((b) => b.id === normalized);
  if (direct) return direct;
  const mapped = LEGACY_BOT_ID_MAP[normalized];
  return mapped ? BOT_CATALOG.find((b) => b.id === mapped) : undefined;
}

function findBotByNameOrLegacy(name: string): BotProfile | undefined {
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

export function getBotPlayStyleShort(player: PlayerConfig): string {
  if (player.isHuman) return '';
  const bot = getBotById(player.botId) ?? findBotByNameOrLegacy(player.name);
  if (bot) return bot.shortStyleLabel;
  return getPlayerPlayStyleLabel(player);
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

/**
 * Legacy helper kept only for backward compatibility with older stored payloads.
 * Ranking scores are no longer displayed or mutated in gameplay.
 */
export function getPlayerRating(player: PlayerConfig): number {
  if (typeof player.rating === 'number' && Number.isFinite(player.rating)) {
    return player.rating;
  }
  return 1200;
}

export function createPlayerFromBot(
  seat: number,
  bot: BotProfile,
  _difficultyOverride?: Difficulty,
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

export function getBotBanterLine(
  player: PlayerConfig,
  event: BotBanterEvent,
  seed: number = 0,
  context?: BotBanterContext,
): string | null {
  if (player.isHuman) return null;
  const bot =
    getBotById(player.botId) ??
    findBotByNameOrLegacy(player.name) ??
    BOT_CATALOG[player.seat % BOT_CATALOG.length];

  const s = Math.abs(Math.floor(seed + player.seat * 7));
  const signatureLines = bot?.banter[event] ?? [];

  // Guard signature lines against 3P/5P or Leaster/Defender/J♦ mismatches
  const isSafeSignature =
    signatureLines.length > 0 &&
    !(event === 'pick' && context?.playerCount === 3 && /partner/i.test(signatureLines[0])) &&
    !(event === 'alone' && (context?.isForcedAlone || context?.partnerRule === 'jack-of-diamonds'));

  if (isSafeSignature && s % 3 === 0) {
    return signatureLines[s % signatureLines.length];
  }

  return getBankBanterLine(event, s, {
    style: bot?.playStyleId,
    context,
  });
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clampExpertTrait(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

/**
 * Returns the unified 7-bot play-style roster for online tables (identical to Solo vs. Bots).
 */
export function getOnlineExpertBotProfiles(): BotProfile[] {
  return BOT_CATALOG.map((bot) => ({
    ...bot,
    personality: { ...bot.personality, difficulty: 'hard' },
  }));
}

export function pickRandomBot(rng: () => number = Math.random): BotProfile {
  const r = rng();
  const norm = Number.isFinite(r) ? Math.max(0, Math.min(0.9999999999, r)) : 0;
  return BOT_CATALOG[Math.floor(norm * BOT_CATALOG.length)];
}

export function resolveBotDisplayName(
  bot: BotProfile,
  usedNames: ReadonlySet<string>,
): string {
  const candidates = [bot.name, ...bot.alternateNames, ...FALLBACK_BOT_ALTERNATE_NAMES];
  for (const candidate of candidates) {
    if (!usedNames.has(candidate.trim().toLowerCase())) {
      return candidate;
    }
  }
  let counter = 1;
  while (usedNames.has(`${bot.name} (${counter})`.toLowerCase())) {
    counter += 1;
  }
  return `${bot.name} (${counter})`;
}

export function createRandomSoloPlayers(params: {
  playerCount: PlayerCount;
  humanPlayer?: Partial<PlayerConfig>;
  rng?: () => number;
}): PlayerConfig[] {
  const { playerCount, humanPlayer, rng = Math.random } = params;
  const seat0: PlayerConfig = {
    seat: 0,
    id: humanPlayer?.id ?? 'local-human-0',
    name: humanPlayer?.name ?? 'You',
    isHuman: true,
    seatType: 'local-human',
    avatar: humanPlayer?.avatar ?? '★',
    avatarId: humanPlayer?.avatarId ?? 'human-classic',
    region: humanPlayer?.region ?? 'WI',
    ...(humanPlayer?.rating !== undefined ? { rating: humanPlayer.rating } : {}),
    connectionStatus: 'connected',
    personality: humanPlayer?.personality ?? {
      preset: 'balanced',
      difficulty: 'hard',
      riskAppetite: 52,
      goAloneTendency: 38,
      schmearAggression: 58,
      trumpAggression: 58,
      earlyPassTightness: 0,
    },
  };

  const usedNames = new Set<string>([seat0.name.trim().toLowerCase()]);
  const players: PlayerConfig[] = [seat0];
  for (let seat = 1; seat < playerCount; seat++) {
    const bot = pickRandomBot(rng);
    const displayName = resolveBotDisplayName(bot, usedNames);
    usedNames.add(displayName.trim().toLowerCase());
    players.push({
      ...createPlayerFromBot(seat, bot, 'hard'),
      name: displayName,
    });
  }
  return players;
}

/**
 * Picks a play-style bot for an online seat by sampling with replacement from
 * the full 7-bot catalog so any play style can appear multiple times at a table.
 */
export function pickOnlineExpertBot(
  seatIndex: number,
  _usedBotIds: ReadonlySet<string>,
  _usedNames: ReadonlySet<string>,
  roomSeed = 'online',
  rng?: () => number,
): BotProfile {
  const pool = getOnlineExpertBotProfiles();
  if (typeof rng === 'function') {
    const r = rng();
    const norm = Number.isFinite(r) ? Math.max(0, Math.min(0.9999999999, r)) : 0;
    return pool[Math.floor(norm * pool.length)];
  }
  const idx = hashSeed(`${roomSeed}:pick:${seatIndex}`) % pool.length;
  return pool[idx];
}

/**
 * Creates a top-level (`hard`) `PlayerConfig` for an online bot seat with its
 * signature play style and tiny deterministic room variation (±3 pts).
 */
export function createOnlineExpertPlayer(
  seat: number,
  bot: BotProfile,
  roomSeed = 'online',
): PlayerConfig {
  const h = hashSeed(`${roomSeed}:seat:${seat}:${bot.id}`);
  const jitter = (shift: number) => ((h >>> shift) % 7) - 3; // -3..+3

  const personality: AIPersonality = {
    preset: bot.personality.preset,
    difficulty: 'hard',
    riskAppetite: clampExpertTrait(bot.personality.riskAppetite + jitter(0), 36, 76),
    goAloneTendency: clampExpertTrait(bot.personality.goAloneTendency + jitter(4), 14, 68),
    schmearAggression: clampExpertTrait(bot.personality.schmearAggression + jitter(8), 44, 82),
    trumpAggression: clampExpertTrait(bot.personality.trumpAggression + jitter(12), 46, 82),
    earlyPassTightness: bot.personality.earlyPassTightness ?? 0,
  };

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
    personality,
  };
}
