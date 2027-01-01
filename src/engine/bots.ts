import type { BotBanterContext, BotBanterEvent } from './banter';
import { getBankBanterLine } from './banterBank';
import {
  BOT_CATALOG,
  type BotProfile,
  createPlayerFromBot,
  FALLBACK_BOT_ALTERNATE_NAMES,
  findBotByNameOrLegacy,
  getBotAlternateNames,
  getBotById,
  getPlayerAvatarId,
  getPlayerPlayStyleLabel,
  getSeatType,
  normalizePlayerConfig,
} from './tableDefaults';
import type { AIPersonality, AvatarId, PlayerConfig, PlayerCount } from './types';

export type { BotBanterEvent, BotBanterContext, BotProfile };
export {
  BOT_CATALOG,
  createPlayerFromBot,
  FALLBACK_BOT_ALTERNATE_NAMES,
  getBotAlternateNames,
  getBotById,
  getPlayerAvatarId,
  getPlayerPlayStyleLabel,
  getSeatType,
  normalizePlayerConfig,
};

export const HUMAN_AVATAR_OPTIONS: readonly { id: AvatarId; label: string }[] = [
  { id: 'human-classic', label: 'Tavern Classic' },
  { id: 'human-cap', label: 'Tailgate Cap' },
  { id: 'human-glasses', label: 'Keller Cardsharp' },
  { id: 'human-crown', label: 'Supper Club King' },
];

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
      ...createPlayerFromBot(seat, bot),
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
  roomSeed = 'online',
  rng?: () => number,
): BotProfile {
  let idx: number;
  if (typeof rng === 'function') {
    const r = rng();
    const norm = Number.isFinite(r) ? Math.max(0, Math.min(0.9999999999, r)) : 0;
    idx = Math.floor(norm * BOT_CATALOG.length);
  } else {
    idx = hashSeed(`${roomSeed}:pick:${seatIndex}`) % BOT_CATALOG.length;
  }
  const bot = BOT_CATALOG[idx];
  return {
    ...bot,
    personality: { ...bot.personality, difficulty: 'hard' },
  };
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
