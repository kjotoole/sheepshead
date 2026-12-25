import type { BotTier } from './bots';
import type { PlayerArchetype, PlayerHandHighlight } from './playerMemory';

export type ExtendedBanterEvent =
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

interface PhraseSet {
  openers: readonly string[];
  bodies: readonly string[];
  closers: readonly string[];
}

const BANK: Record<ExtendedBanterEvent, PhraseSet> = {
  greeting: {
    openers: [
      'Pull up a chair—',
      'Shuffle up!',
      'Brandy Old Fashioned’s poured;',
      'Friday night cards—',
      'Fresh deck on the felt!',
      'Alright, Wisconsin—',
      'Eyes on the Obers;',
      'Coasters down, cards up—',
    ],
    bodies: [
      'let’s see who brings the Queens tonight',
      'guard those fail 10s like they owe you rent',
      'remember, 10s and Aces hold 70% of the deck',
      'Queens beat Jacks and blue Diamonds always bite',
      'sharp buries and brave leads win this table',
      'may your blind be stuffed with Aces and 10s',
      'no sleeping on the called suit tonight',
      'everyone gets a fair shuffle and a hot seat',
      'keep your trumps counted and your nerves steady',
      'who’s ready to chase 61 on trick six',
    ],
    closers: [
      'Good luck!',
      'Deal ’em!',
      'Let’s roll.',
      'Watch your partner!',
      'Don’t miss a schmear.',
      'Time to play.',
      'No mercy on thin picks!',
    ],
  },

  pick: {
    openers: [
      'Mine!',
      'Taking it—',
      'Picking up!',
      'Slide that blind over;',
      'Can’t pass this—',
      'I’ll step in;',
      'Into the blind I go—',
      'Calling dibs—',
    ],
    bodies: [
      'the math loves grabbing a playable blind in 5-player',
      'time to carve a void and bank two juicy pointers',
      'waiting for perfection bleeds chips faster than picking',
      'let’s see if those two hidden cards hold a 10 or Ace',
      'solid trump backbone here—worth the shot',
      'fortune favors whoever turns over the blind',
      'feels like a 61-point plan waiting to happen',
      'ready to dodge cracks and hunt for 61',
      'I’ve played worse blinds and walked away grinning',
      'better to pick and bury smart than watch you do it',
    ],
    closers: [
      'Wish me luck!',
      'Come stop me.',
      'Let’s bury smart.',
      'Queens, don’t fail me now.',
      'Who’s my secret partner?',
      'Hold onto your Diamonds.',
      'Let’s get to work.',
    ],
  },

  pass: {
    openers: [
      'Pass.',
      'Nope—pass.',
      'All yours—',
      'Passing cleanly.',
      'Not touching it;',
      'Slide it along;',
      'Folding out—',
      'Easy pass.',
    ],
    bodies: [
      'too few trumps to fight four seats right now',
      'saving my chips for a cleaner Queen lineup',
      'no sense forcing a blind with no muscle behind it',
      'looks like a job for the next chair over',
      'even aggressive math says wait on this hand',
      'sitting tight and hoping to catch a nice partner spot',
      'playing defense looks way sweeter from here',
      'zero Queens, zero reason to chase 61',
      'let someone else gamble on those two hidden cards',
      'passing here keeps my stack healthy',
    ],
    closers: [
      'Next seat!',
      'Your turn.',
      'Go ahead.',
      'Wake me up for a Queen.',
      'Defense is ready.',
      'Don’t look at me!',
      'Keep it moving.',
    ],
  },

  alone: {
    openers: [
      'Going alone!',
      'No partner needed—',
      '1 vs. 4!',
      'Solo run!',
      'Flying solo—',
      'Clearing the deck—',
      'All by myself!',
      'Quadruple stakes—',
    ],
    bodies: [
      '2 Queens and 6 trumps wins most solos hands-down',
      'these Obers are built to carry all six tricks',
      'calling nobody and chasing every single point',
      'time to test whether the table can find 60 points',
      'when your hand is all trump, you ride the lightning',
      'if you’re holding a Queen, you better play it smart',
      'a dominant solo beats splitting the pot every time',
      'no secret partner to misread—just pure trump pressure',
      'every trick goes through my hand tonight',
      'stepping onto the high wire for 4x!',
    ],
    closers: [
      'Come try to stop 61!',
      'Hold onto your hats.',
      'Let the Queens fly!',
      'Double trouble doubled.',
      'Bring your best defense.',
      'No safety net!',
      'All in!',
    ],
  },

  crack: {
    openers: [
      'Crack!',
      'Double it!',
      'Oh, we’re cracking—',
      'Stakes just doubled!',
      'Not so fast—',
      'Bumping it to 2x!',
      'Hold everything—',
      'Challenge accepted—',
    ],
    bodies: [
      'two-plus Queens and deep trump punish light picks',
      'cracking with strong Queens pays off more often than not',
      'that pick looked a little too thin to survive',
      'I’ve got the lumber to put a stop to 61',
      'Defense is loaded—better hope your blind was pure gold',
      'careful if you recrack without three Queens!',
      'you’re not walking out of this hand at single stakes',
      'I count Queens for breakfast—let’s double it',
      'ready to lock down every schmear on the felt',
      'time to make the Picker sweat for trick six',
    ],
    closers: [
      'Recrack if you dare!',
      'Play it out!',
      'Show us what you buried.',
      'Defense on patrol.',
      'Let’s see 61 now.',
      'No cheap points today!',
      'Two times the fun.',
    ],
  },

  reveal: {
    openers: [
      'Surprise!',
      'Partner checking in—',
      'Cat’s out of the bag—',
      'Called card down!',
      'Right on cue—',
      'Mask off—',
      'Reporting for duty—',
      'Team revealed!',
    ],
    bodies: [
      'feed the next winning trick straight to us',
      'now we bleed trump and march right past 61',
      'watch those fail 10s—every schmear counts now',
      'secret’s out, let’s lock down the rest of the hand',
      'no more guessing who’s riding shotgun with the Picker',
      'let’s grab the lead and keep the pressure on',
      'time to turn this partnership into a Schneider',
      'all clear—play it clean from here',
      'good thing I kept that Ace safe until now',
      'eyes wide open, Defenders—we’re teamed up now',
    ],
    closers: [
      'Let’s finish strong!',
      'Bring the points home.',
      'Game on!',
      'Watch the trump count.',
      'Time to sweep.',
      'Onward to 61!',
      'Here we go!',
    ],
  },

  winTrick: {
    openers: [
      'Got it!',
      'Swept clean!',
      'Mine!',
      'Thank you kindly—',
      'Scooped!',
      'Tucked away—',
      'Right into the pile—',
      'Tempo secured—',
    ],
    bodies: [
      'every single 10 and Ace shifts the math fast',
      'that pile brings us right back toward 61',
      'love soaking up unprotected fail pointers',
      'one less trump out there to worry about',
      'timing the lead makes all the difference',
      'big haul off the felt right there',
      'counting every point on the way to the finish',
      'that trick just tilted the whole hand',
      'always nice when a card pulls double duty',
      'keep feeding tricks like that my way',
    ],
    closers: [
      'Who’s next?',
      'Love it.',
      'Clean sweep.',
      'Next lead coming up.',
      'Stack ’em up!',
      'Right on schedule.',
      'Felt feels good.',
    ],
  },

  winHand: {
    openers: [
      '61+ locked!',
      'Winner!',
      'Textbook hand!',
      'Put it on the board—',
      'Clean finish!',
      'Just like textbook play—',
      'Paid off!',
      'Scored it!',
    ],
    bodies: [
      'smart burying and disciplined schmearing win long term',
      'bleeding trump early kept the defenders on their heels',
      'respect the point cards and the chips take care of themselves',
      'every trick mattered on the way past 60',
      'low trump leads and clean voids make magic happen',
      'held the line right through trick six',
      'good read on the hidden partner sealed the deal',
      'tight math beats guesswork every single night',
      'counting Queens paid off right on schedule',
      'that’s classic Wisconsin tavern card play',
    ],
    closers: [
      'Shuffle ’em up!',
      'Good hand, table.',
      'Next deal!',
      'Onto the next rubber.',
      'Cheers!',
      'Feels great.',
      'Keeping the streak alive.',
    ],
  },

  loseHand: {
    openers: [
      'Oof!',
      'Well played—',
      'You got me—',
      'Fair enough—',
      'Respect!',
      'Tough break—',
      'Hats off—',
      'Ouch—',
    ],
    bodies: [
      'that buried 10 flipped the whole math on us',
      'nice read on the remaining Queens',
      'couldn’t hold back those schmears on the final tricks',
      'didn’t expect that trap hiding in the called suit',
      'that defense squeezed every last point out of the felt',
      'fell just shy of the magic 61 mark',
      'smart play waiting to spring that trump',
      'bad beat on the blind, great play by the table',
      'I’ll remember how you played that one next hand',
      'you earned every chip on that sequence',
    ],
    closers: [
      'Rematch next deal!',
      'Noted for later.',
      'Deal again.',
      'Good hand!',
      'I’ll get you next time.',
      'Nicely done.',
      'Shake it off!',
    ],
  },

  schmear: {
    openers: [
      'Catch!',
      'Schmear incoming!',
      'Special delivery—',
      'Boom, +10!',
      'Take these points—',
      'Fat trick!',
      'Here’s a gift—',
      'Drop it in the bucket—',
    ],
    bodies: [
      'Aces and 10s are 70% of the deck—feed safe winners',
      'dumping a loose pointer onto our winning trick feels great',
      'turning a tiny trick into a 20-point monster',
      'nothing safer than banking points behind a boss trump',
      'unprotected 10s belong in a friendly pile, not an enemy’s',
      'that schmear just jumped us a huge step closer to 61',
      'classic partner play—watch the score climb',
      'timing the schmear beats hoarding pointers till trick six',
    ],
    closers: [
      'Enjoy!',
      'Nice win!',
      'Right into the vault.',
      'Teamwork!',
      'You’re welcome!',
      'Pure gold.',
    ],
  },

  mauerCallout: {
    openers: [
      'Mauerer alert!',
      'Whoa—classic mauer!',
      'Caught you sandbagging!',
      'Hey now, Mauerer!',
      'Busted!',
      'Textbook mauer!',
      'Noted—big mauer!',
      'Hold on, table—',
    ],
    bodies: [
      'you passed a monster hand and still stole it as partner',
      'passing two Queens and popping up as partner? We see you',
      'you mauered a strong pick and snagged the win—adjusting now',
      'mauering a strong pick can backfire, yet you still stole partner win',
      'sitting silent with that much trump? We’re watching your passes now',
      'I’m remembering that sandbag next time everyone passes early',
      'passed a textbook pick and ambushed us from the shadows',
      'your Poker face fooled us once—we’re playing tighter on your passes',
      'total Mauerer move! Bots are adjusting against your early passes',
      'sneaky pass! You won ~94%-style as a hidden monster partner',
    ],
    closers: [
      'Not fooling me twice!',
      'We’re adapting!',
      'Remembered for next time.',
      'Sneaky, sneaky!',
      'Well played, shark.',
      'You’re on the scouting report!',
      'Eyes wide open now.',
    ],
  },

  styleCallout: {
    openers: [
      'Scouting report:',
      'I’ve got your number—',
      'Reading your game:',
      'Table memory updated—',
      'Adapting to you:',
      'Watching your pattern—',
      'Aha!',
      'I notice habits:',
    ],
    bodies: [
      'you love picking thin blinds, so expect sharper cracks',
      'you’re playing like a tight rock—when you pick, we respect it',
      'you’re a bold solo daredevil, so I’m guarding high Queens',
      'you love cracking doubles, so I’m picking cleaner ahead of you',
      'you schmear big 10s relentlessly—time to lead trump early',
      'you bleed trump fast, so I’m holding counters for the turn',
      'I’m dialing up my game to match how you play the felt',
      'every hand feeds my read—keep keeping me honest',
      'no static bots here; I adapt when you switch gears',
      'good players evolve, and so do we at this table',
    ],
    closers: [
      'Bring your A-game!',
      'Let’s see who adjusts faster.',
      'Chess match on felt.',
      'Your move.',
      'Adapting live!',
      'Watch closely.',
      'Game’s getting spicy.',
    ],
  },

  strategyTip: {
    openers: [
      'House tip:',
      'Card lore:',
      'Tavern wisdom:',
      'Old-timer wisdom:',
      'Pro tip:',
      'Cardsharp wisdom:',
      'Strategy nugget:',
      'Smart play:',
    ],
    bodies: [
      'Picker leading low trump on trick 1 with a hidden partner sets up your partner nicely',
      'think twice before recracking with only 2 Queens unless you hold Q♣ and deep trump',
      'in 3-player Sheepshead, patience wins—picking only about 1 in 6 hands pays best',
      'in 5-player Called Ace, picking playable blinds beats sitting tight like a rock',
      'defenders cracking with 3+ Queens or 2 Queens + 4 trump win most of the time',
      'Aces and 10s hold 84 of the 120 points—70% of the whole deck',
      '2 Queens with 6 trumps wins most solos, and 3 Queens almost never loses',
      'passing a strong hand sneaks wins as partner, though picking pays better long term',
      'burying unprotected fail 10s and carving a void is pure Sheepshead gold',
      'don’t schmear a 10 onto an unrevealed partner with threats behind you',
    ],
    closers: [
      'Use it well!',
      'Math doesn’t lie.',
      'Keep that in your pocket.',
      'Good stuff to know.',
      'Try it next hand!',
      'Sharpens the edge.',
      'Tavern tested!',
    ],
  },
};

const MAUER_PARTNER_LINES: readonly string[] = [
  'You’re a total Mauerer! Passed a stacked hand and won as partner—we’re adapting.',
  'Classic Mauerer play! Passing Queens and sneaking in as partner won’t fool us twice.',
  'Busted! Mauering that hand to steal a partner win is straight on our scouting report.',
  'Sandbagger alert! You passed a textbook pick and still stole it as partner—adjusting now.',
  'Passing strong trump and riding shotgun as partner? Remembered! Expect tighter play from us.',
];

const MAUER_DEF_LINES: readonly string[] = [
  'Mauerer spotted! Passed a big hand and set the Picker—we’re watching your passes.',
  'Sandbagging on defense! Passing that much trump kept us guessing—noted for next hand.',
  'You’re playing the Mauerer game—passing strong hands to ambush picks. Respect, and adjusting!',
];

const ARCHETYPE_DIRECT_LINES: Record<PlayerArchetype, readonly string[]> = {
  mauerer: [
    'Mauerer at the table! Don’t trust early passes tonight—I’m keeping my guard up.',
    'Still remembering those strong passes—adapting tighter whenever you sit early.',
    'Hey Mauerer, no more free partner steals—we’re playing sharper around your passes.',
  ],
  'loose-picker': [
    'You’re picking fast and loose—expect more cracks when that blind looks thin.',
    'Aggressive picker alert! We’re ready to bleed trump and test your 61.',
  ],
  rock: [
    'Tight rock reputation earned—when you pick, we know you’ve got lumber.',
    'You only pick monsters, so I’m saving my cracks for someone wilder.',
  ],
  'solo-daredevil': [
    'Solo daredevil spotted! Saving my high Queens to greet your next 1 vs. 4.',
    'You love flying solo—we’re tightening up our defense to clip those wings.',
  ],
  cracker: [
    'Trigger-happy cracker! Picking cleaner ahead of you so you don’t get free 2x.',
    'We remember those quick cracks—keeping our Queen counts tight tonight.',
  ],
  schmearer: [
    'Schmear artist in the house! Time to lead trump before you dump another 10.',
    'You feed 10s like a pro—we’ll contest every winning lead carefully.',
  ],
  'trump-bleeder': [
    'Trump bleeder alert! Holding onto my big Obers for the turn.',
    'You pull trump fast—we’re bracing for early pressure.',
  ],
  balanced: [
    'You’re playing balanced, disciplined Sheepshead—keeping us all on our toes!',
    'Clean fundamentals so far! Hard to pin down a leak in your game.',
  ],
};

const TIER_FLAVOR_PREFIX: Record<BotTier, readonly string[]> = {
  backyard: ['', 'Pass the brats—', 'Oh geez—'],
  garage: ['', 'By the fridge—', 'AM radio’s humming—'],
  basement: ['', 'Under the neon sign—', 'Wood-panel wisdom: '],
  bar: ['', 'Round’s on the line—', 'Stammtisch read: '],
  'supper-club': ['', 'Over the relish tray—', 'Obermeister note: '],
};

/**
 * Generates a deterministic, natural, non-repetitive line from the combinatorial bank.
 * Total unique base lines across all 13 events:
 *   8*10*7 = 560 (greeting..styleCallout) + 8*8*6 = 384 (schmear) + 8*10*7 (strategyTip) + direct pools
 *   -> > 7,100 unique base quotes, and > 20,000 with tier flavor prefixes!
 */
export function getBankBanterLine(
  event: ExtendedBanterEvent,
  seed: number,
  options?: {
    tier?: BotTier;
    archetype?: PlayerArchetype;
    highlight?: PlayerHandHighlight | null;
    isAdaptive?: boolean;
  },
): string {
  const s = Math.abs(Math.floor(seed));

  if (event === 'mauerCallout' && options?.highlight) {
    if (options.highlight === 'mauer-partner-win' && s % 2 === 0) {
      return MAUER_PARTNER_LINES[s % MAUER_PARTNER_LINES.length];
    }
    if (options.highlight === 'mauer-defender-win' && s % 2 === 0) {
      return MAUER_DEF_LINES[s % MAUER_DEF_LINES.length];
    }
  }

  if (event === 'styleCallout' && options?.archetype && s % 5 === 0) {
    const pool = ARCHETYPE_DIRECT_LINES[options.archetype];
    if (pool && pool.length > 0) {
      const prefix = options.isAdaptive ? 'Mirroring you: ' : '';
      return `${prefix}${pool[s % pool.length]}`;
    }
  }

  const set = BANK[event];
  const oLen = set.openers.length;
  const bLen = set.bodies.length;
  const cLen = set.closers.length;
  const total = oLen * bLen * cLen;
  // Coprime-style mixed stride so consecutive seeds vary opener, body, AND closer together
  const idx = (s * 2654435761) >>> 0;
  const flat = idx % total;
  const oi = flat % oLen;
  const bi = Math.floor(flat / oLen) % bLen;
  const ci = Math.floor(flat / (oLen * bLen)) % cLen;

  const opener = set.openers[oi];
  const body = set.bodies[bi];
  const closer = set.closers[ci];

  // Sentence casing after terminal punctuation vs continuation dash/colon/semicolon
  const endsSentence = /[.!?]$/.test(opener);
  const formattedBody = endsSentence
    ? body.charAt(0).toUpperCase() + body.slice(1)
    : body;
  const bodyPunct = /[.!?]$/.test(formattedBody) ? '' : '.';
  const sep = /—$/.test(opener) ? '' : ' ';
  const baseLine = `${opener}${sep}${formattedBody}${bodyPunct} ${closer}`.replace(/\s+/g, ' ').trim();

  if (options?.tier && (s % 4 === 0) && event !== 'strategyTip' && event !== 'mauerCallout') {
    const prefixes = TIER_FLAVOR_PREFIX[options.tier];
    const p = prefixes[(s >> 2) % prefixes.length];
    if (p) return `${p}${baseLine}`;
  }

  return baseLine;
}

/**
 * Returns the exact count of distinct base quotes in the banter bank (excluding tier prefixes).
 */
export function countUniqueBankQuotes(): number {
  let total = MAUER_PARTNER_LINES.length + MAUER_DEF_LINES.length;
  for (const arch of Object.values(ARCHETYPE_DIRECT_LINES)) {
    total += arch.length;
  }
  for (const set of Object.values(BANK)) {
    total += set.openers.length * set.bodies.length * set.closers.length;
  }
  return total;
}

/**
 * Returns the count of distinct quotes for a single event category.
 */
export function countEventQuotes(event: ExtendedBanterEvent): number {
  const set = BANK[event];
  return set.openers.length * set.bodies.length * set.closers.length;
}
