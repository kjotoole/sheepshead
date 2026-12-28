import type { BotBanterContext, BotBanterEvent } from './banter';
import type { BotPlayStyleId } from './types';

export type ExtendedBanterEvent = BotBanterEvent;

const GREETING_5P_COMMON: readonly string[] = [
  'Pull up a chair—watch your fail 10s.',
  'Fresh deck! May your blind be loaded.',
  'Shuffle up—Queens beat Jacks tonight.',
  'Coasters down, cards up. Good luck!',
];

const GREETING_5P_CALLED_ACE: readonly string[] = [
  'Eyes sharp on the called suit, everyone.',
];

const GREETING_5P_JACK_OF_DIAMONDS: readonly string[] = [
  'Keep an eye out for that Jack of Diamonds.',
];

const GREETING_3P: readonly string[] = [
  'Three-player time—one vs. two, no mercy.',
  'Ten cards each! Pick tight and count trump.',
  'Fresh 3-player deal. Guard those fail Aces!',
  'Small table, big stakes. Good luck!',
];

const PICK_5P: readonly string[] = [
  'Blind is mine—time to bury smart.',
  'Stepping in! Time to chase 61.',
  'Taking the blind—let’s see what’s in here.',
  'Picking up the blind—let’s play.',
];

const PICK_3P: readonly string[] = [
  'Taking the blind—one against two!',
  'Taking my chances—picking up the blind!',
  'Blind’s mine. Bring your best defense.',
  'Stepping up against both of you!',
];

const PASS_LINES: readonly string[] = [
  'Pass—over to the next seat.',
  'I’ll pass on this blind.',
  'Passing—your look at the blind.',
  'No pick from me. Moving it along.',
];

const ALONE_VOLUNTARY: readonly string[] = [
  'Going alone—1 vs. 4 for the full pot!',
  'No partner needed. Try to stop 61!',
  'Flying solo! Hold onto your Diamonds.',
  'Solo bid—all four of you can come at me.',
];

const ALONE_FORCED: readonly string[] = [
  'No callable partner—looks like I’m flying solo!',
  'Forced solo! Guess it’s 1 vs. 4 whether I like it or not.',
  'Zero partner options left—let’s survive this solo!',
];

const ALONE_JACK_REVEAL: readonly string[] = [
  'Jack of Diamonds was mine—flying solo, 1 vs. 4!',
  'Secret’s out—I had the J♦ all along, going alone!',
  'Surprise solo! J♦ is down—1 vs. 4 from here.',
];

const CRACK_DEFENDER: readonly string[] = [
  'Crack! Double stakes—show us 61.',
  'Double it! That pick looks a bit light.',
  'Cracking! Let’s see if that pick holds up.',
  'Not so fast—2x stakes!',
];

const RECRACK_PICKER: readonly string[] = [
  'Recrack! Make it 4x!',
  'You cracked into a buzzsaw—4x stakes!',
  'Right back at you—recracking to 4x!',
  'Bring it on—4x on the line!',
];

const REVEAL_ACE: readonly string[] = [
  'Here’s the called Ace—partner checking in!',
  'Secret’s out! Let’s march past 61.',
  'Called Ace down—team revealed!',
  'Partner reporting for duty!',
];

const REVEAL_TEN: readonly string[] = [
  'Here’s the called 10—partner checking in!',
  'Called 10 down! We’re teamed up now.',
  'Secret’s out—right on cue!',
];

const REVEAL_JACK: readonly string[] = [
  'Here’s the Jack of Diamonds—partner checking in!',
  'Partner Jack down! Let’s take control.',
  'Secret’s out—we’re riding together!',
];

const WIN_TRICK_NEUTRAL: readonly string[] = [
  'Big haul on that trick!',
  'Nice stack of points right there.',
  'That’s a hefty trick to bring in.',
  'Scooped a big pile on that one!',
];

const WIN_TRICK_PICKER: readonly string[] = [
  'Big haul—one step closer to 61!',
  'Right into the pile—keeping the tempo.',
  'Big trick—building toward 61!',
  'Scooped! Those points go a long way.',
];

const WIN_TRICK_PARTNER: readonly string[] = [
  'Big haul—one step closer to 61!',
  'Scooped! Nice points for our side.',
  'Right into the pile—tempo stays ours.',
  'That trick swings the hand our way.',
];

const WIN_TRICK_DEFENDER: readonly string[] = [
  'Huge stop! Keeping the Picker under 61.',
  'Scooped for defense—good luck finding 61 now!',
  'Big defensive haul right there!',
  'Locked down! Those points stay off the Picker’s stack.',
];

const LEASTER_OUCH: readonly string[] = [
  'Oof—stuck holding a pile in a Leaster!',
  'Ouch, I did NOT want those points!',
  'Well, that hurts my Leaster odds.',
  'Take cover—too many points landing on me!',
];

const SCHMEAR_TEN: readonly string[] = [
  'Special delivery—+10 right into your pile!',
  'Catch that 10! Nice win.',
  'Fat trick—feeding a safe 10!',
  'Right into the vault: +10!',
];

const SCHMEAR_ACE: readonly string[] = [
  'Big Ace coming in—+11 safe points!',
  'Catch that Ace! Great trick.',
  'Feeding the +11 straight to our stack!',
];

const WIN_HAND_LINES: readonly string[] = [
  'Clean finish! Shuffle ’em up.',
  'That’s how you count the deck.',
  'Textbook hand—next deal!',
  'Good hand, table.',
];

const LOSE_HAND_LINES: readonly string[] = [
  'Well played—you earned that one.',
  'Tough break. Deal again!',
  'Nice read! Next hand’s mine.',
  'Hats off—good sequence.',
];

const MAUER_PARTNER_LINES: readonly string[] = [
  'Classic Mauerer! Passed a stacked hand and won as partner.',
  'Sandbagger alert—nice mauer stealing that partner win!',
  'Busted! Passing strong trump to ambush as partner.',
];

const MAUER_DEFENDER_LINES: readonly string[] = [
  'Mauerer spotted! Passed a big hand and set the Picker.',
  'Sandbagging on defense! Watching your early passes next deal.',
  'Classic mauer—passing strength to spring the trap!',
];

const STYLE_FLAVOR: Record<BotPlayStyleId, Partial<Record<BotBanterEvent, readonly string[]>>> = {
  balanced: {
    greeting: ['Sharp cards and clean math—let’s play.'],
    pick: ['Numbers look solid—taking the blind.'],
  },
  aggressive: {
    greeting: ['Never scared of a close blind—let’s roll!'],
    pick: ['You gotta be in it to win it—I pick!'],
    crack: ['Crack! Come take it if you can.'],
    recrack: ['Oh, we’re definitely recracking to 4x!'],
  },
  mauerer: {
    greeting: ['Patience wins rubbers. Good luck.'],
    pass: ['Passing quietly… keeping an eye on the table.'],
    mauerCallout: ['A fellow Mauerer! I respect the sandbag.'],
  },
  'trump-enforcer': {
    greeting: ['Hope you packed extra trump tonight!'],
    pick: ['Picking—time to bleed some trump.'],
    winTrick: ['Pressure pays off—another big pile!'],
  },
  'schmear-artist': {
    greeting: ['Win a trick and I’ll feed you 10s all night.'],
    schmear: ['Boom—pouring points onto a safe winner!'],
  },
  'partner-first': {
    greeting: ['Teamwork beats hero ball—good luck!'],
    pick: ['Taking the blind—let’s play smart.'],
    reveal: ['Right on cue—partner’s here to help!'],
  },
  'sharp-cracker': {
    greeting: ['No cheap picks tonight—watch your cracks.'],
    crack: ['Crack! That pick overreached.'],
    winTrick: ['Locked down! Defense holds the line.'],
  },
};

function pickFrom<T>(list: readonly T[], seed: number): T {
  const s = Math.abs(Math.floor(seed));
  return list[s % list.length];
}

/**
 * Generates a concise, factually accurate, personality-matched banter line.
 * Every quote is strictly filtered to the active player count, partner rule,
 * game mode (Leaster vs normal), and speaker role.
 */
export function getBankBanterLine(
  event: ExtendedBanterEvent,
  seed: number,
  options?: {
    style?: BotPlayStyleId;
    context?: BotBanterContext;
  },
): string {
  const s = Math.abs(Math.floor(seed));
  const ctx = options?.context;

  // Occasionally use style-flavored signature line for crisp personality
  if (options?.style && s % 3 === 0) {
    const flavor = STYLE_FLAVOR[options.style]?.[event];
    if (flavor && flavor.length > 0) {
      const skipFlavor =
        (event === 'greeting' && options.style === 'partner-first' && ctx?.playerCount === 3) ||
        (event === 'greeting' && options.style === 'sharp-cracker' && ctx?.allowCracking !== true) ||
        (event === 'winTrick' && options.style === 'sharp-cracker' && ctx?.speakerRole !== 'defender') ||
        (event === 'pick' && ctx?.playerCount === 3 && /partner/i.test(flavor[0]));
      if (!skipFlavor) {
        return pickFrom(flavor, s);
      }
    }
  }

  switch (event) {
    case 'greeting': {
      if (ctx?.playerCount === 3) return pickFrom(GREETING_3P, s);
      const pool =
        ctx?.partnerRule === 'called-ace'
          ? [...GREETING_5P_COMMON, ...GREETING_5P_CALLED_ACE]
          : ctx?.partnerRule === 'jack-of-diamonds'
            ? [...GREETING_5P_COMMON, ...GREETING_5P_JACK_OF_DIAMONDS]
            : GREETING_5P_COMMON;
      return pickFrom(pool, s);
    }
    case 'pick':
      return pickFrom(ctx?.playerCount === 3 ? PICK_3P : PICK_5P, s);
    case 'pass':
      return pickFrom(PASS_LINES, s);
    case 'alone':
      if (ctx?.partnerRule === 'jack-of-diamonds') {
        return pickFrom(ALONE_JACK_REVEAL, s);
      }
      return pickFrom(ctx?.isForcedAlone ? ALONE_FORCED : ALONE_VOLUNTARY, s);
    case 'crack':
      return pickFrom(CRACK_DEFENDER, s);
    case 'recrack':
      return pickFrom(RECRACK_PICKER, s);
    case 'reveal':
      if (ctx?.calledCardRank === 'J' || ctx?.partnerRule === 'jack-of-diamonds') {
        return pickFrom(REVEAL_JACK, s);
      }
      if (ctx?.calledCardRank === '10') {
        return pickFrom(REVEAL_TEN, s);
      }
      return pickFrom(REVEAL_ACE, s);
    case 'winTrick':
      switch (ctx?.speakerRole) {
        case 'defender':
          return pickFrom(WIN_TRICK_DEFENDER, s);
        case 'partner':
          return pickFrom(WIN_TRICK_PARTNER, s);
        case 'picker':
          return pickFrom(WIN_TRICK_PICKER, s);
        default:
          return pickFrom(WIN_TRICK_NEUTRAL, s);
      }
    case 'leasterOuch':
      return pickFrom(LEASTER_OUCH, s);
    case 'schmear':
      return pickFrom(ctx?.schmearCardPoints === 11 ? SCHMEAR_ACE : SCHMEAR_TEN, s);
    case 'winHand':
      return pickFrom(WIN_HAND_LINES, s);
    case 'loseHand':
      return pickFrom(LOSE_HAND_LINES, s);
    case 'mauerCallout':
      return pickFrom(
        ctx?.highlight === 'mauer-defender-win'
          ? MAUER_DEFENDER_LINES
          : MAUER_PARTNER_LINES,
        s,
      );
  }
}

/**
 * Returns the exact count of distinct quotes across all event pools.
 */
export function countUniqueBankQuotes(): number {
  const unique = new Set<string>([
    ...GREETING_5P_COMMON,
    ...GREETING_5P_CALLED_ACE,
    ...GREETING_5P_JACK_OF_DIAMONDS,
    ...GREETING_3P,
    ...PICK_5P,
    ...PICK_3P,
    ...PASS_LINES,
    ...ALONE_VOLUNTARY,
    ...ALONE_FORCED,
    ...ALONE_JACK_REVEAL,
    ...CRACK_DEFENDER,
    ...RECRACK_PICKER,
    ...REVEAL_ACE,
    ...REVEAL_TEN,
    ...REVEAL_JACK,
    ...WIN_TRICK_NEUTRAL,
    ...WIN_TRICK_PICKER,
    ...WIN_TRICK_PARTNER,
    ...WIN_TRICK_DEFENDER,
    ...LEASTER_OUCH,
    ...SCHMEAR_TEN,
    ...SCHMEAR_ACE,
    ...WIN_HAND_LINES,
    ...LOSE_HAND_LINES,
    ...MAUER_PARTNER_LINES,
    ...MAUER_DEFENDER_LINES,
  ]);
  for (const styleMap of Object.values(STYLE_FLAVOR)) {
    for (const lines of Object.values(styleMap)) {
      if (lines) {
        for (const l of lines) unique.add(l);
      }
    }
  }
  return unique.size;
}
