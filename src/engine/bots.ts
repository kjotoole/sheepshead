import { getBankBanterLine } from './banterBank';
import type { PlayerArchetype, PlayerHandHighlight } from './playerMemory';
import {
  AIPersonality,
  AIPersonalityPreset,
  AvatarId,
  Difficulty,
  PlayerConfig,
  SeatType,
} from './types';

export type BotTier = 'backyard' | 'garage' | 'basement' | 'bar' | 'supper-club';

export interface TierDefinition {
  id: BotTier;
  label: string;
  heritageTitle: string;
  minRating: number;
  maxRating: number;
  ratingRange: string;
  description: string;
}

export type BotBanterEvent =
  | 'greeting'
  | 'pick'
  | 'pass'
  | 'alone'
  | 'crack'
  | 'reveal'
  | 'winTrick'
  | 'winHand'
  | 'loseHand'
  | 'schmear'
  | 'mauerCallout'
  | 'styleCallout'
  | 'strategyTip';

export interface BotProfile {
  id: string;
  name: string;
  fullName: string;
  rating: number;
  tier: BotTier;
  avatarId: AvatarId;
  accentColor: string;
  region: string;
  bio: string;
  playstyleLabel: string;
  legacySymbol: string;
  isAdaptive?: boolean;
  personality: AIPersonality;
  banter: Record<BotBanterEvent, readonly string[]>;
}

const LEGACY_BOT_ID_MAP: Record<string, string> = {
  martin: 'fritz',
  barnaby: 'merlin',
  clara: 'klara',
  gus: 'danny',
  otto: 'otto',
  marge: 'greta',
  vince: 'loren',
  evelyn: 'heidi',
  nelson: 'tim',
  magnus: 'karl',
};

const LEGACY_AVATAR_ID_MAP: Record<string, AvatarId> = {
  'bot-martin': 'bot-fritz',
  'bot-barnaby': 'bot-merlin',
  'bot-clara': 'bot-klara',
  'bot-gus': 'bot-danny',
  'bot-otto': 'bot-otto',
  'bot-marge': 'bot-greta',
  'bot-vince': 'bot-loren',
  'bot-evelyn': 'bot-heidi',
  'bot-nelson': 'bot-tim',
  'bot-magnus': 'bot-karl',
};

export const BOT_TIERS: readonly TierDefinition[] = [
  {
    id: 'backyard',
    label: 'Backyard',
    heritageTitle: 'Backyard Biergarten Rookie',
    minRating: 400,
    maxRating: 899,
    ratingRange: '400–899',
    description: 'Lawn chairs, brats on the grill, and someone asking whether Jacks are trump.',
  },
  {
    id: 'garage',
    label: 'Garage',
    heritageTitle: 'Garage Beer-Fridge Regular',
    minRating: 900,
    maxRating: 1299,
    ratingRange: '900–1299',
    description: 'Folding table by the snowblower, polka on the AM radio, and cold cans within arm’s reach.',
  },
  {
    id: 'basement',
    label: 'Basement',
    heritageTitle: 'Basement Rathskeller Shark',
    minRating: 1300,
    maxRating: 1649,
    ratingRange: '1300–1649',
    description: 'Wood-paneled rec room, drop ceiling, and serious trump-counting under the neon beer sign.',
  },
  {
    id: 'bar',
    label: 'Corner Bar',
    heritageTitle: 'Corner Bar Stammtisch',
    minRating: 1650,
    maxRating: 1999,
    ratingRange: '1650–1999',
    description: 'Reserved regulars’ table by the pull-tabs—miss a schmear and the whole tavern hears about it.',
  },
  {
    id: 'supper-club',
    label: 'Supper Club',
    heritageTitle: 'Supper Club Obermeister',
    minRating: 2000,
    maxRating: 2600,
    ratingRange: '2000+',
    description: 'Friday fish fry, Brandy Old Fashioned Sweet, relish tray, and total command of the Queens (Obers).',
  },
];

/** Returns the Wisconsin/German heritage tier matching a numeric rating. */
export function getTierForRating(rating: number): TierDefinition {
  if (rating < 900) return BOT_TIERS[0];
  if (rating < 1300) return BOT_TIERS[1];
  if (rating < 1650) return BOT_TIERS[2];
  if (rating < 2000) return BOT_TIERS[3];
  return BOT_TIERS[4];
}

/** Returns the next heritage tier above the given rating, or null at the top table. */
export function getNextTierForRating(rating: number): TierDefinition | null {
  const current = getTierForRating(rating);
  const idx = BOT_TIERS.findIndex((t) => t.id === current.id);
  return idx >= 0 && idx < BOT_TIERS.length - 1 ? BOT_TIERS[idx + 1] : null;
}

function buildPersonality(
  preset: Exclude<AIPersonalityPreset, 'custom'>,
  difficulty: Difficulty,
  overrides?: Partial<AIPersonality>,
): AIPersonality {
  const base: Record<Exclude<AIPersonalityPreset, 'custom'>, Omit<AIPersonality, 'preset' | 'difficulty'>> = {
    maverick: { riskAppetite: 88, goAloneTendency: 86, schmearAggression: 80, trumpAggression: 84 },
    bold: { riskAppetite: 72, goAloneTendency: 60, schmearAggression: 70, trumpAggression: 74 },
    balanced: { riskAppetite: 50, goAloneTendency: 35, schmearAggression: 55, trumpAggression: 55 },
    cautious: { riskAppetite: 28, goAloneTendency: 16, schmearAggression: 40, trumpAggression: 38 },
    rock: { riskAppetite: 12, goAloneTendency: 5, schmearAggression: 25, trumpAggression: 22 },
  };
  return {
    preset,
    difficulty,
    ...base[preset],
    ...overrides,
  };
}

export const BOT_CATALOG: readonly BotProfile[] = [
  // Backyard Tier (400 - 899)
  {
    id: 'fritz',
    name: 'Fritz',
    fullName: 'Fritz Mueller',
    rating: 450,
    tier: 'backyard',
    avatarId: 'bot-fritz',
    accentColor: '#5C8BB0',
    region: 'MKE',
    bio: 'Always forgets Jacks are trump, but brings warm Bavarian pretzels and Usinger’s brats to the backyard picnic table.',
    playstyleLabel: 'Backyard Brat-Flipper',
    legacySymbol: '♣',
    personality: buildPersonality('rock', 'easy'),
    banter: {
      greeting: ['Wait—Queens beat Jacks again, right?', 'Deal me in! Still learning the blue ones.'],
      pick: ['Ooh, shiny blind! I think I will pick this up!', 'Looks good enough to me!'],
      pass: ['No thanks, passing safely.', 'Too many fail cards for me—pass!'],
      alone: ['Going alone?! Hope these Queens hold up!'],
      crack: ['I have two Queens! Let us double it!'],
      reveal: ['Surprise! I was the partner the whole time!'],
      winTrick: ['Hey, I actually won that trick!', 'Nice! Points for our side!'],
      winHand: ['Backyard luck! Pass the mustard—was that 61?', 'Not bad for a picnic-table deal!'],
      loseHand: ['Oops, forgot about the Queen of Clubs again.', 'Good hand! Teach me that bury next time.'],
      schmear: ['Ooh, a shiny 10! Hope that’s our trick!'],
      mauerCallout: ['Wait—you passed with ALL those Queens? Sneaky!'],
      styleCallout: ['Huh, you play the same move a lot—even I noticed!'],
      strategyTip: ['Did you know 10s are worth more than Queens?!'],
    },
  },
  {
    id: 'merlin',
    name: 'Merlin',
    fullName: 'Merlin Kienest',
    rating: 650,
    tier: 'backyard',
    avatarId: 'bot-merlin',
    accentColor: '#7FA650',
    region: 'BD',
    bio: 'Named for a Beaver Dam Diamond Jacks Sheepshead placer. Careful backyard Sunday player who guards his 10s between Brewers innings.',
    playstyleLabel: 'Biergarten Newcomer',
    legacySymbol: '♦',
    personality: buildPersonality('cautious', 'easy'),
    banter: {
      greeting: ['Ready for a friendly rubber.', 'Let us keep the stakes cozy!'],
      pick: ['I have a few trumps—let us see the blind.', 'Alright, I will take a shot at it.'],
      pass: ['Passing—safety first.', 'Not quite enough Diamonds to pick.'],
      alone: ['Whoa, flying solo here! Wish me luck!'],
      crack: ['Cracking! Even I know this hand is strong!'],
      reveal: ['Here is the partner card!'],
      winTrick: ['Got one! Tucked those points away.', 'That felt pretty clean!'],
      winHand: ['Slow and steady wins the trick!', '61 points right on schedule.'],
      loseHand: ['Tricky spot—well played!', 'You got me on that trump lead.'],
      schmear: ['Tossing a pointer onto your pile!'],
      mauerCallout: ['Whoa, passing a strong hand? Good thing I watch!'],
      styleCallout: ['Starting to spot your favorite moves over there.'],
      strategyTip: ['Safety first—hold your 10s till your side locks the trick!'],
    },
  },

  // Garage Tier (900 - 1299)
  {
    id: 'klara',
    name: 'Klara',
    fullName: 'Klara Hoffmann',
    rating: 1150,
    tier: 'garage',
    avatarId: 'bot-klara',
    accentColor: '#1BADA6',
    region: 'MKE',
    bio: 'South-side Milwaukee garage-game regular who reads partner signals over polka on the AM radio.',
    playstyleLabel: 'Garage Card-Table Regular',
    legacySymbol: '♥',
    personality: buildPersonality('balanced', 'medium'),
    banter: {
      greeting: ['Good luck! Watch your fail Aces.', 'Let us see who takes the first blind.'],
      pick: ['Solid holding—picking it up.', 'Let us see what is hiding in the blind.'],
      pass: ['Pass. Keeping my powder dry.', 'Too thin—I will pass.'],
      alone: ['Going alone! Let us test the table.'],
      crack: ['Crack! That pick looks a bit light.', 'Double stakes—let us play it out!'],
      reveal: ['Right on cue—partner checking in!'],
      winTrick: ['Nicely timed—sweeping those points.', 'Every 10 counts!'],
      winHand: ['Textbook teamwork right there.', 'Cleanly played to 61+.'],
      loseHand: ['Well earned! That bury caught me off guard.', 'Tough break—next hand!'],
      schmear: ['Right into the safe pile—boom!'],
      mauerCallout: ['Classic mauer! I’m keeping an eye on your passes now.'],
      styleCallout: ['I’m reading your rhythm pretty well tonight!'],
      strategyTip: ['Sims love a Picker leading low trump on trick 1 with a hidden partner!'],
    },
  },
  {
    id: 'danny',
    name: 'Danny',
    fullName: 'Danny Schmidt',
    rating: 1250,
    tier: 'garage',
    avatarId: 'bot-danny',
    accentColor: '#E58F2A',
    region: 'BD',
    bio: 'Named for a Beaver Dam Diamond Jacks Sheepshead placer. Fearless garage-fridge tailgater who cracks fast and keeps the space heater cranked.',
    playstyleLabel: 'Garage Fridge Daredevil',
    legacySymbol: '♠',
    personality: buildPersonality('maverick', 'medium'),
    banter: {
      greeting: ['Never pass a playable blind! Let us roll.', 'Hope you brought your big Queens!'],
      pick: ['You gotta be in it to win it—I pick!', 'Blind’s mine! Watch out!'],
      pass: ['Even I cannot pick that rag—pass.', 'Fine, take it—pass.'],
      alone: ['1 vs. 4! Stepping onto the high wire!', 'No partner needed—I am going ALONE!'],
      crack: ['CRACK! Come and take my 61!', 'Double it up! Show me what you got!'],
      reveal: ['Boom! Partner reporting for duty!'],
      winTrick: ['Ha! Scooped up a juicy pile!', 'That trick belongs to me!'],
      winHand: ['Fortune favors the bold!', 'Told you that blind had magic in it!'],
      loseHand: ['Haha, swung for the fences and missed!', 'Alright, you caught me—deal again!'],
      schmear: ['BOOM! Heavy schmear coming in hot!'],
      mauerCallout: ['You sandbagging Mauerer! Love the hustle—watch out next deal!'],
      styleCallout: ['Hey, I’m taking notes on how wild you play!'],
      strategyTip: ['Grab the blind! Sitting tight like a rock bleeds chips in 5-player!'],
    },
  },

  // Basement Tier (1300 - 1649)
  {
    id: 'otto',
    name: 'Otto',
    fullName: 'Otto Krueger',
    rating: 1350,
    tier: 'basement',
    avatarId: 'bot-otto',
    accentColor: '#8B7355',
    region: 'OSH',
    bio: 'Old-school Oshkosh wood-paneled basement regular who waits for Obers (Queens) and guards his Aces.',
    playstyleLabel: 'Basement Keller Grinder',
    legacySymbol: '♣',
    personality: buildPersonality('cautious', 'medium'),
    banter: {
      greeting: ['Count the trump, count the points.', 'Patience wins more hands than bravado.'],
      pick: ['The math checks out. Picking.', 'Two Queens and a void—I will pick.'],
      pass: ['No value here. Pass.', 'Let someone else gamble on that blind.'],
      alone: ['Rarely go alone, so take this seriously.'],
      crack: ['That pick overreached. Cracking for 2x.'],
      reveal: ['Here is the called card—let us bring it home.'],
      winTrick: ['Right into the vault.', 'Clean pickup.'],
      winHand: ['Just as planned—no wasted points.', 'Solid defense pays off.'],
      loseHand: ['Good play. You earned every point of that.', 'Hats off—tough line.'],
      schmear: ['Safe points straight to our stack.'],
      mauerCallout: ['Passing strong hands? Noted in the ledger, Mauerer.'],
      styleCallout: ['Your tendencies are clear as day—adjusting.'],
      strategyTip: ['In 3-player, tight picking near 16% beats chasing thin blinds.'],
    },
  },
  {
    id: 'greta',
    name: 'Greta',
    fullName: 'Greta Bauer',
    rating: 1450,
    tier: 'basement',
    avatarId: 'bot-greta',
    accentColor: '#CA3431',
    region: 'EC',
    bio: 'Thursday-night basement Rathskeller legend who bleeds trump on trick one without blinking.',
    playstyleLabel: 'Rathskeller Trump Enforcer',
    legacySymbol: '♦',
    personality: buildPersonality('bold', 'medium'),
    banter: {
      greeting: ['Hope you saved a Queen for trick six!', 'Let us bleed some trump tonight.'],
      pick: ['Mine! Time to clear out a fail suit.', 'Picking! Let us get to work.'],
      pass: ['Pass—waiting for real ammunition.', 'Pass. Let the blind ride.'],
      alone: ['Going alone! Hold onto your Diamonds!'],
      crack: ['Oh, we are definitely cracking that pick!'],
      reveal: ['Partner in the house—feed the next one!'],
      winTrick: ['Swept clean! Who is next?', 'Keep the schmears coming!'],
      winHand: ['League night form right there!', 'That is how you manage trump!'],
      loseHand: ['Nice schmear! Sneaky partner.', 'You slipped past me that time.'],
      schmear: ['Pouring fuel on the trick—take that 10!'],
      mauerCallout: ['Caught you mauering! Next time I’m not biting on early passes!'],
      styleCallout: ['I adjust faster than a Friday fish fry sells out!'],
      strategyTip: ['Lead trump early to bleed defenders—sims confirm it dominates!'],
    },
  },

  // Corner Bar Tier (1650 - 1999)
  {
    id: 'loren',
    name: 'Loren',
    fullName: 'Loren Bonlender',
    rating: 1750,
    tier: 'bar',
    avatarId: 'bot-loren',
    accentColor: '#95BB4A',
    region: 'BD',
    bio: 'Named for Beaver Dam’s Diamond Jacks Sheepshead champ. Tracks every Diamond between pull-tabs and denies free schmears.',
    playstyleLabel: 'Corner Bar Cardsharp',
    legacySymbol: '♠',
    personality: buildPersonality('balanced', 'hard'),
    banter: {
      greeting: ['Sharp reads only. Good luck.', 'Counting every Queen from trick one.'],
      pick: ['Positive EV pick. Taking the blind.', 'Picking—let us lock down the trump count.'],
      pass: ['Pass. Marginal equity.', 'Zero reason to force this—pass.'],
      alone: ['Optimal solo equity. Going alone.'],
      crack: ['That pick is vulnerable. Crack.'],
      reveal: ['Called card down—watch the remaining trump.'],
      winTrick: ['Calculated.', 'Secured the tempo and the points.'],
      winHand: ['Clinical endgame.', 'Every point accounted for.'],
      loseHand: ['Strong line—well played.', 'Accurate defense on trick four.'],
      schmear: ['Optimal schmear—high-EV point transfer.'],
      mauerCallout: ['Detected a classic mauer. Updating risk parameters against your passes.'],
      styleCallout: ['Your play pattern is logged—adjusting thresholds.'],
      strategyTip: ['Only recrack with 3+ Queens or Q♣ plus deep trump—2 Queens loses EV.'],
    },
  },
  {
    id: 'liesl',
    name: 'Liesl',
    fullName: 'Liesl Berg',
    rating: 1875,
    tier: 'bar',
    avatarId: 'bot-liesl',
    accentColor: '#14B8A6',
    region: 'GB',
    bio: 'Green Bay’s famous Chameleon Cardsharp. Remembers every mauer, thin pick, crack, and schmear—adapting her strategy live to match and counter your style.',
    playstyleLabel: 'Adaptive Mirror Bot',
    legacySymbol: '♥',
    isAdaptive: true,
    personality: buildPersonality('balanced', 'hard', { schmearAggression: 58, trumpAggression: 60 }),
    banter: {
      greeting: [
        'Show me how you play—I adapt to every habit!',
        'Fair warning: I remember every mauer, crack, and thin pick.',
      ],
      pick: [
        'Adjusting my threshold to this table—picking.',
        'Reading your passes—time to grab the blind.',
      ],
      pass: [
        'Passing—watching how you handle the blind.',
        'Staying disciplined; gathering more data on you.',
      ],
      alone: [
        'Solo equity checks out—let’s test your defense!',
        'Going alone! Let’s see if you adapted.',
      ],
      crack: [
        'Cracking! My scouting report says you pushed too thin.',
        'Double stakes—adapted right to your picking range!',
      ],
      reveal: [
        'Partner revealed—let’s see who reads the endgame better!',
        'Here’s the called card. Switching to attack mode!',
      ],
      winTrick: [
        'Adapted and collected!',
        'Read that coming a trick ago.',
      ],
      winHand: [
        'The mirror cracked the code—61+ locked!',
        'Adaptation wins rubbers. Ready for the next adjustment?',
      ],
      loseHand: [
        'Nice pivot! You caught me adapting—updating my read.',
        'Sharp adjustment! I’ll recalibrate for next hand.',
      ],
      schmear: [
        'Textbook schmear—logged for how you value 10s!',
        'Feeding safely behind confirmed control.',
      ],
      mauerCallout: [
        'MAUERER! You passed a monster and stole it as partner—adapting my pass reads right now!',
        'Logged in permanent memory: don’t trust your early passes!',
      ],
      styleCallout: [
        'I’m actively mirroring and countering your style now!',
        'Every tendency you show shifts my sliders—keep me guessing!',
      ],
      strategyTip: [
        '450k sims agree: adapt to the seat behind you—don’t play every table identically!',
      ],
    },
  },
  {
    id: 'heidi',
    name: 'Heidi',
    fullName: 'Heidi Schneider',
    rating: 1950,
    tier: 'bar',
    avatarId: 'bot-heidi',
    accentColor: '#A855F7',
    region: 'MSN',
    bio: 'Relentless Madison corner-bar Stammtisch terror who punishes weak leads and lives up to her name by squeezing Schneider.',
    playstyleLabel: 'Tavern Stammtisch Boss',
    legacySymbol: '♥',
    personality: buildPersonality('bold', 'hard'),
    banter: {
      greeting: ['No mercy on unprotected 10s.', 'Show me your cleanest bury.'],
      pick: ['Picking—prepare for trump pressure.', 'Taking it. Let us push for Schneider.'],
      pass: ['Pass. Next deal.', 'Not worth the exposure—pass.'],
      alone: ['Solo run! Try to stop 61.', 'Going alone—no safety net needed.'],
      crack: ['Crack! Let us make this interesting.'],
      reveal: ['Partner revealed—let us turn the screws!'],
      winTrick: ['Another big pile off the table.', 'Pressure pays off.'],
      winHand: ['Look at that Schneider!', 'Precision from the first lead.'],
      loseHand: ['Impressive read. Noted.', 'Tough counterplay—respect.'],
      schmear: ['Boom—crushing points straight into our column!'],
      mauerCallout: ['Oh, you’re a Mauerer! Try stealing one past me next deal!'],
      styleCallout: ['Spotted your tell—tightening the screws!'],
      strategyTip: ['Cracking with 3+ Queens or 2 Queens + 4 trump hits ~68%+ in sims!'],
    },
  },

  // Supper Club Tier (2000+)
  {
    id: 'tim',
    name: 'Tim',
    fullName: 'Tim Bechwar',
    rating: 2050,
    tier: 'supper-club',
    avatarId: 'bot-tim',
    accentColor: '#F7C631',
    region: 'WB',
    bio: 'Named for West Bend’s GERMANfest Sheepshead champion. Famous for razor-thin cracks and fearless solo bids over a Brandy Old Fashioned.',
    playstyleLabel: 'Supper Club High-Roller',
    legacySymbol: '♣',
    personality: buildPersonality('maverick', 'hard'),
    banter: {
      greeting: ['Think you can stop a 4x solo?', 'Brace yourself for aggressive trump leads!'],
      pick: ['Picking—watch how fast I clear this suit.', 'Blind belongs to me!'],
      pass: ['Pass—even daredevils have standards.', 'Not this time—pass.'],
      alone: ['Solo time! 1 against the whole supper club!', 'Going it alone—let the Queens fly!'],
      crack: ['CRACK! Maximum stakes!', 'Double or nothing—let us go!'],
      reveal: ['Partner here—let us sweep the rest!'],
      winTrick: ['Just like I drew it up!', 'All mine!'],
      winHand: ['High stakes, high reward!', 'Never doubted it for a second.'],
      loseHand: ['Okay, that defense was surgical!', 'You earned every chip on that one.'],
      schmear: ['Sending +10 straight to the penthouse!'],
      mauerCallout: ['Mauerer alert! Respect the sneaky sandbag—I’m cracking tighter next time!'],
      styleCallout: ['I see how you roll—raising the stakes accordingly!'],
      strategyTip: ['2 Queens and 6 trumps wins ~85% going alone—ride the monster!'],
    },
  },
  {
    id: 'karl',
    name: 'Karl',
    fullName: 'Karl der Große',
    rating: 2200,
    tier: 'supper-club',
    avatarId: 'bot-karl',
    accentColor: '#38BDF8',
    region: 'WI',
    bio: 'Reigning Supper Club Obermeister—named for Karl der Große (“the Great”). Tracks all 32 cards without setting down his relish-tray olive.',
    playstyleLabel: 'Supper Club Obermeister',
    legacySymbol: '♦',
    personality: buildPersonality('balanced', 'hard', { schmearAggression: 65, trumpAggression: 62 }),
    banter: {
      greeting: ['Every card tells a story. Let us begin.', 'Play your best—Coach is watching!'],
      pick: ['I will take the blind.', 'Sufficient control—picking.'],
      pass: ['Pass.', 'Discipline first—pass.'],
      alone: ['Playing alone. Cleanest path to 61.'],
      crack: ['Cracking. The distribution favors defense.'],
      reveal: ['Here is the partner card. We control the tempo now.'],
      winTrick: ['Tempo secured.', 'A decisive capture.'],
      winHand: ['Accuracy decides the match.', 'Well contested—61 secured.'],
      loseHand: ['Brilliant play! You earned the head of the supper club table.', 'Wunderbar! Masterful card play.'],
      schmear: ['Precise schmear—efficiency above all.'],
      mauerCallout: ['A Mauerer! Passing strength wins ~94% as partner, though sims favor picking. Adjusted.'],
      styleCallout: ['Your tendencies are unmistakable. Adapting cleanly.'],
      strategyTip: ['70% of Sheepshead points live in the 4 Aces and 4 Tens. Guard them wisely.'],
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
  const resolved = LEGACY_BOT_ID_MAP[botId.toLowerCase()] ?? botId;
  return BOT_CATALOG.find((b) => b.id === resolved);
}

function findBotByNameOrLegacy(name: string): BotProfile | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return undefined;
  return (
    BOT_CATALOG.find(
      (b) => b.name.toLowerCase() === normalized || b.fullName.toLowerCase() === normalized,
    ) ?? getBotById(normalized)
  );
}

export function getSeatType(player: Pick<PlayerConfig, 'isHuman' | 'seatType'>): SeatType {
  if (player.seatType) return player.seatType;
  return player.isHuman ? 'local-human' : 'bot';
}

export function estimateRatingForPersonality(personality: AIPersonality): number {
  const base =
    personality.difficulty === 'easy'
      ? 550
      : personality.difficulty === 'hard'
        ? 1950
        : 1280;
  const offset = Math.round((personality.riskAppetite - 50) * 1.5);
  return Math.max(400, Math.min(2400, base + offset));
}

export function getPlayerRating(player: PlayerConfig): number {
  if (typeof player.rating === 'number' && Number.isFinite(player.rating)) {
    return player.rating;
  }
  if (player.isHuman) return 1200;
  const bot = getBotById(player.botId);
  if (bot) return bot.rating;
  return estimateRatingForPersonality(player.personality);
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
  const fallbacks: AvatarId[] = ['bot-danny', 'bot-klara', 'bot-otto', 'bot-greta'];
  return fallbacks[player.seat % fallbacks.length];
}

export function createPlayerFromBot(
  seat: number,
  bot: BotProfile,
  difficultyOverride?: Difficulty,
): PlayerConfig {
  const difficulty = difficultyOverride ?? bot.personality.difficulty;
  const rating =
    difficultyOverride && difficultyOverride !== bot.personality.difficulty
      ? estimateRatingForPersonality({ ...bot.personality, difficulty })
      : bot.rating;

  return {
    seat,
    id: `bot-${bot.id}-${seat}`,
    name: bot.name,
    isHuman: false,
    seatType: 'bot',
    botId: bot.id,
    avatar: bot.legacySymbol,
    avatarId: bot.avatarId,
    rating,
    region: bot.region,
    bio: bot.bio,
    connectionStatus: 'connected',
    personality: {
      ...bot.personality,
      difficulty,
    },
  };
}

export function normalizePlayerConfig(player: PlayerConfig): PlayerConfig {
  const seatType = getSeatType(player);
  const isHuman = seatType !== 'bot';
  const matchedBot =
    getBotById(player.botId) ?? (!isHuman ? findBotByNameOrLegacy(player.name) : undefined);

  const normalizedName = player.name.trim().toLowerCase();
  const isUneditedLegacyBotName =
    !isHuman && matchedBot !== undefined && normalizedName in LEGACY_BOT_ID_MAP;
  const resolvedBotId = matchedBot?.id ?? player.botId;

  return {
    ...player,
    id: player.id ?? `${seatType}-${player.seat}`,
    name: isUneditedLegacyBotName ? matchedBot.name : player.name,
    isHuman,
    seatType,
    botId: resolvedBotId,
    avatarId: getPlayerAvatarId({ ...player, botId: resolvedBotId }),
    rating: getPlayerRating({ ...player, botId: resolvedBotId }),
    region: isUneditedLegacyBotName ? matchedBot.region : (player.region ?? matchedBot?.region ?? 'WI'),
    bio: isUneditedLegacyBotName ? matchedBot.bio : (player.bio ?? matchedBot?.bio),
    connectionStatus: player.connectionStatus ?? 'connected',
  };
}

export function getBotBanterLine(
  player: PlayerConfig,
  event: BotBanterEvent,
  seed: number = 0,
  context?: {
    archetype?: PlayerArchetype;
    highlight?: PlayerHandHighlight | null;
  },
): string | null {
  if (player.isHuman) return null;
  const bot =
    getBotById(player.botId) ??
    findBotByNameOrLegacy(player.name) ??
    BOT_CATALOG[player.seat % BOT_CATALOG.length];

  // For mauer/style/strategy events, prefer sharp direct bank lines & signature lines
  const s = Math.abs(Math.floor(seed + player.seat * 7));
  const signatureLines = bot?.banter[event] ?? [];
  if (
    signatureLines.length > 0 &&
    (event === 'mauerCallout'
      ? s % 3 === 0
      : event === 'styleCallout'
        ? s % 3 === 0
        : s % 5 === 0)
  ) {
    return signatureLines[s % signatureLines.length];
  }

  return getBankBanterLine(event, s, {
    tier: bot?.tier,
    archetype: context?.archetype,
    highlight: context?.highlight,
    isAdaptive: bot?.isAdaptive,
  });
}

export interface OnlineExpertBotSpec {
  botId: string;
  rating: number;
  personality: AIPersonality;
}

/**
 * Curated Supper Club / expert-caliber online bot lineup.
 * Every online bot plays at `difficulty: 'hard'` with full per-player adaptive learning,
 * while carrying slight baseline aggression variations so tables feel distinct without weak EV bleed.
 */
export const ONLINE_EXPERT_BOT_SPECS: readonly OnlineExpertBotSpec[] = [
  {
    botId: 'karl',
    rating: 2200,
    personality: {
      preset: 'balanced',
      difficulty: 'hard',
      riskAppetite: 52,
      goAloneTendency: 42,
      schmearAggression: 62,
      trumpAggression: 60,
    },
  },
  {
    botId: 'liesl',
    rating: 2150,
    personality: {
      preset: 'balanced',
      difficulty: 'hard',
      riskAppetite: 48,
      goAloneTendency: 38,
      schmearAggression: 58,
      trumpAggression: 62,
    },
  },
  {
    botId: 'loren',
    rating: 2120,
    personality: {
      preset: 'balanced',
      difficulty: 'hard',
      riskAppetite: 42,
      goAloneTendency: 32,
      schmearAggression: 52,
      trumpAggression: 54,
    },
  },
  {
    botId: 'heidi',
    rating: 2140,
    personality: {
      preset: 'bold',
      difficulty: 'hard',
      riskAppetite: 60,
      goAloneTendency: 50,
      schmearAggression: 66,
      trumpAggression: 68,
    },
  },
  {
    botId: 'tim',
    rating: 2100,
    personality: {
      preset: 'bold',
      difficulty: 'hard',
      riskAppetite: 66,
      goAloneTendency: 58,
      schmearAggression: 68,
      trumpAggression: 66,
    },
  },
];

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
 * Returns the expert online bot profiles hydrated from `BOT_CATALOG`, all marked
 * `isAdaptive: true` and `difficulty: 'hard'`.
 */
export function getOnlineExpertBotProfiles(): BotProfile[] {
  return ONLINE_EXPERT_BOT_SPECS.map((spec) => {
    const base = getBotById(spec.botId) ?? BOT_CATALOG[BOT_CATALOG.length - 1];
    return {
      ...base,
      rating: spec.rating,
      isAdaptive: true,
      personality: { ...spec.personality },
    };
  });
}

/**
 * Picks a unique expert online bot for the given seat, deterministically rotating
 * across rooms when `roomSeed` is supplied.
 */
export function pickOnlineExpertBot(
  seatIndex: number,
  usedBotIds: ReadonlySet<string>,
  usedNames: ReadonlySet<string>,
  roomSeed = 'online',
): BotProfile {
  const pool = getOnlineExpertBotProfiles();
  const available = pool.filter(
    (b) => !usedBotIds.has(b.id) && !usedNames.has(b.name.toLowerCase()),
  );
  const candidates = available.length > 0 ? available : pool;
  const idx = (hashSeed(`${roomSeed}:pick:${seatIndex}`) + seatIndex) % candidates.length;
  const chosen = candidates[idx];
  return chosen;
}

/**
 * Creates a `hard`, adaptive expert `PlayerConfig` for online tables with subtle
 * deterministic per-room/per-seat aggression jitter (±5 pts within expert-safe bounds).
 */
export function createOnlineExpertPlayer(
  seat: number,
  bot: BotProfile,
  roomSeed = 'online',
): PlayerConfig {
  const spec = ONLINE_EXPERT_BOT_SPECS.find((s) => s.botId === bot.id);
  const baseP = spec?.personality ?? {
    preset: 'balanced' as const,
    difficulty: 'hard' as const,
    riskAppetite: 52,
    goAloneTendency: 42,
    schmearAggression: 60,
    trumpAggression: 60,
  };
  const h = hashSeed(`${roomSeed}:seat:${seat}:${bot.id}`);
  const jitter = (shift: number) => ((h >>> shift) % 11) - 5; // -5..+5

  const personality: AIPersonality = {
    preset: baseP.preset,
    difficulty: 'hard',
    riskAppetite: clampExpertTrait(baseP.riskAppetite + jitter(0), 36, 78),
    goAloneTendency: clampExpertTrait(baseP.goAloneTendency + jitter(4), 26, 72),
    schmearAggression: clampExpertTrait(baseP.schmearAggression + jitter(8), 42, 80),
    trumpAggression: clampExpertTrait(baseP.trumpAggression + jitter(12), 44, 80),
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
    rating: spec?.rating ?? Math.max(2080, bot.rating),
    region: bot.region,
    bio: bot.bio,
    connectionStatus: 'connected',
    personality,
  };
}

