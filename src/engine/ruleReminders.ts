import { formatCardShort } from './cards';
import {
  formatSubjectVerb,
  isSecondPerson,
  objectName,
  pluralize,
  possessiveName,
  verbForCount,
} from './grammar';
import {
  canSeatSeeGoingAlone,
  formatBlitzDisplayName,
  formatBlitzPairLabel,
  getBlitzOptionsForHand,
} from './rules';
import {
  RULE_REMINDER_IDS,
  type RuleReminderId,
  sanitizeRuleReminderIds,
} from './tableDefaults';
import { GameState } from './types';

export { RULE_REMINDER_IDS, sanitizeRuleReminderIds };
export type { RuleReminderId };

export interface RuleReminderMeta {
  id: RuleReminderId;
  label: string;
  description: string;
}

export const RULE_REMINDER_CATALOG: readonly RuleReminderMeta[] = [
  {
    id: 'leaster',
    label: 'Leaster Rules',
    description: 'Explain lowest-points scoring and last-trick blind when everyone passes in Leasters mode.',
  },
  {
    id: 'doubler',
    label: 'Doubler Stakes (2×–8×)',
    description: 'Explain carried multiplier stakes when a Doubler redeal begins.',
  },
  {
    id: 'crack',
    label: 'Cracking (2× Stakes)',
    description: 'Explain doubling stakes when you can Crack or when a Defender Cracks.',
  },
  {
    id: 'recrack',
    label: 'Recracking (4× Stakes)',
    description: 'Explain quadrupling stakes when deciding to Recrack or after a Picker Recracks.',
  },
  {
    id: 'blitz',
    label: 'Blitz (2× Queen Pair)',
    description: 'Explain showing High Queens (Q♣ Q♠) or Low Queens (Q♥ Q♦) on the pick to double stakes.',
  },
  {
    id: 'no-ace-no-face-no-trump',
    label: 'No Ace, No Face, No Trump (Misdeal)',
    description: 'Explain automatic redeals when any player is dealt only fail 7–10 cards (zero Aces, face cards, or trump).',
  },
  {
    id: 'going-alone',
    label: 'Going It Alone (1 vs. 4)',
    description: 'Explain solo 1-vs-4 scoring and open teams in 5-player hands.',
  },
  {
    id: 'call-ten',
    label: 'Called 10 Partner',
    description: 'Explain why a 10 is called instead of an Ace when the Picker holds all 3 fail Aces.',
  },
  {
    id: 'call-unknown',
    label: 'Unknown Call (Card Under)',
    description: 'Explain calling a void-suit Ace with a face-down Card Under that cannot win that trick.',
  },
];

interface RuleReminderRule {
  label: string;
  text: string;
}

export interface RuleReminderContent {
  id: RuleReminderId;
  kicker: string;
  title: string;
  intro: string;
  rules: RuleReminderRule[];
  tip: string;
  ctaLabel: string;
}

export function makeHandReminderKey(handNumber: number, id: RuleReminderId): string {
  return `${handNumber}:${id}`;
}

export interface ResolveRuleReminderParams {
  state: GameState;
  viewerSeat: number;
  disabledReminders: ReadonlySet<RuleReminderId>;
  dismissedForHand: ReadonlySet<string>;
}

/**
 * Resolves the single highest-priority rare-rule reminder dialog to display
 * for the current game snapshot, or `null` if none applies.
 */
export function resolveActiveRuleReminder({
  state,
  viewerSeat,
  disabledReminders,
  dismissedForHand,
}: ResolveRuleReminderParams): RuleReminderId | null {
  const isAvailable = (id: RuleReminderId): boolean =>
    !disabledReminders.has(id) &&
    !dismissedForHand.has(makeHandReminderKey(state.handNumber, id));

  // Automatic Misdeal redeal (No Ace, No Face, No Trump)
  if (
    state.phase === 'hand-over' &&
    state.lastHandResult?.isMisdealRedeal &&
    isAvailable('no-ace-no-face-no-trump')
  ) {
    return 'no-ace-no-face-no-trump';
  }

  // Doubler redeal hand begins (picking phase before anyone acts)
  if (
    state.phase === 'picking' &&
    state.doublerMultiplier > 1 &&
    state.passedSeats.length === 0 &&
    state.completedTricks.length === 0 &&
    isAvailable('doubler')
  ) {
    return 'doubler';
  }

  // Human decision moment when eligible to Blitz on pick
  if (
    state.phase === 'picking' &&
    state.turnSeat === viewerSeat &&
    getBlitzOptionsForHand(state.hands[viewerSeat] ?? [], state.rules).length > 0 &&
    isAvailable('blitz')
  ) {
    return 'blitz';
  }

  // Human decision moments during the cracking phase
  if (state.phase === 'cracking' && state.turnSeat === viewerSeat) {
    if (
      state.crackedBySeat !== null &&
      state.pickerSeat === viewerSeat &&
      isAvailable('recrack')
    ) {
      return 'recrack';
    }
    if (
      state.crackedBySeat === null &&
      state.pickerSeat !== viewerSeat &&
      (state.goingAlone || state.partnerSeat !== viewerSeat) &&
      !state.passedSeats.includes(viewerSeat) &&
      isAvailable('crack')
    ) {
      return 'crack';
    }
  }

  // Start of trick play (trick 1, before any card is played)
  if (
    state.phase === 'playing' &&
    state.completedTricks.length === 0 &&
    state.currentTrick.plays.length === 0
  ) {
    if (state.isLeaster && isAvailable('leaster')) {
      return 'leaster';
    }
    if (state.recracked && isAvailable('recrack')) {
      return 'recrack';
    }
    if (state.blitzedBySeat !== null && isAvailable('blitz')) {
      return 'blitz';
    }
    if (state.crackedBySeat !== null && isAvailable('crack')) {
      return 'crack';
    }
    if (
      state.rules.playerCount === 5 &&
      canSeatSeeGoingAlone(state, viewerSeat) &&
      isAvailable('going-alone')
    ) {
      return 'going-alone';
    }
    if (
      state.rules.playerCount === 5 &&
      state.calledCard?.rank === '10' &&
      isAvailable('call-ten')
    ) {
      return 'call-ten';
    }
    if (
      state.rules.playerCount === 5 &&
      state.calledCard?.isUnknown &&
      isAvailable('call-unknown')
    ) {
      return 'call-unknown';
    }
  }

  return null;
}

export function getRuleReminderContent(
  id: RuleReminderId,
  state: GameState,
  viewerSeat?: number,
): RuleReminderContent {
  const count = state.rules.playerCount;
  const totalTricks = count === 5 ? 6 : 10;
  const opponents = count - 1;
  const doublerMult = state.doublerMultiplier > 1 ? state.doublerMultiplier : 1;
  const blindCount = state.blind.length > 0 ? state.blind.length : 2;
  const pickerName =
    state.pickerSeat !== null ? (state.players[state.pickerSeat]?.name ?? 'The Picker') : 'The Picker';
  const crackerName =
    state.crackedBySeat !== null
      ? (state.players[state.crackedBySeat]?.name ?? 'A Defender')
      : 'A Defender';
  const pickerIsYou =
    typeof viewerSeat === 'number' ? state.pickerSeat === viewerSeat : isSecondPerson(pickerName);

  switch (id) {
    case 'leaster': {
      const totalPayout = opponents * doublerMult;
      return {
        id: 'leaster',
        kicker:
          doublerMult > 1
            ? `ALL PASSED · LEASTER · ${doublerMult}× DOUBLER`
            : 'ALL PASSED · LEASTER',
        title: 'Leaster Rules',
        intro:
          'Everyone passed—every player for themselves. No teams, no partner, no cracking.',
        rules: [
          {
            label: 'Goal: Lowest Points',
            text: 'Take at least 1 trick with the fewest points. Taking 0 tricks disqualifies you.',
          },
          {
            label: 'The Blind',
            text: `The ${pluralize(blindCount, 'card')} ${verbForCount(blindCount, 'goes', 'go')} to the winner of the last trick (trick ${totalTricks}).`,
          },
          {
            label: 'Scoring',
            text:
              doublerMult > 1
                ? `Winner collects ${doublerMult} from each of the other ${opponents} players (+${totalPayout} total).`
                : `Winner collects 1 from each of the other ${opponents} players (+${totalPayout} total).`,
          },
          {
            label: 'Ties & Bonuses',
            text: 'Point ties break by fewest tricks (exact tie is a push). Schneider, Schwarz, cracking, and Bump do not apply.',
          },
        ],
        tip: 'Tip: Shed A, 10, and K onto tricks others are winning, and avoid taking the last trick with a loaded blind.',
        ctaLabel: 'Got It — Play Leaster',
      };
    }

    case 'doubler':
      return {
        id: 'doubler',
        kicker: `ALL PASSED · ${doublerMult}× DOUBLER`,
        title: `Doubler Stakes (${doublerMult}×)`,
        intro: `Everyone passed on the previous hand, so this redeal plays for ${doublerMult}× stakes.`,
        rules: [
          {
            label: 'Carried Multiplier',
            text: `All stakes won or lost on this hand are multiplied by ${doublerMult}×, then reset to 1× after a hand is played out.`,
          },
          {
            label: 'Stacks With Bonuses',
            text: 'Multiplies with Schneider (2×), No-Tricker / Schwarz (3×), Cracking (2×), Recracking (2×), and Double on the Bump (2×).',
          },
          {
            label: 'Repeat All-Pass',
            text: 'If everyone passes again, stakes double once more (capped at 8× max).',
          },
        ],
        tip: 'Tip: High stakes magnify swings—be extra selective when picking and protect high-point cards.',
        ctaLabel: 'Got It — Deal & Pick',
      };

    case 'crack': {
      if (state.phase === 'cracking') {
        return {
          id: 'crack',
          kicker: 'CRACKING · 2× STAKES',
          title: 'Cracking Rules',
          intro: `${formatSubjectVerb(pickerName, 'pick', 'picks')} up the blind. As a Defender who hasn't passed, you can Crack to double the stakes.`,
          rules: [
            {
              label: 'Crack (2×)',
              text: 'Doubles all stakes won or lost on this hand before Schneider, Schwarz, Bump, or Doublers.',
            },
            {
              label: 'Picker May Recrack',
              text: 'If you Crack, the Picker can accept 2× or Recrack to push base stakes to 4×.',
            },
            {
              label: 'Public Signal',
              text: 'Only Defenders who have not already passed can Crack—never the secret partner.',
            },
          ],
          tip: 'Tip: Only Crack with real trump control—you are betting Defenders hold the Picker side under 61 points.',
          ctaLabel: 'Got It — Choose',
        };
      }
      const multNote = doublerMult > 1 ? ` (${2 * doublerMult}× with ${doublerMult}× Doubler)` : '';
      return {
        id: 'crack',
        kicker: `HAND CRACKED · 2× STAKES${doublerMult > 1 ? ` (${2 * doublerMult}× TOTAL)` : ''}`,
        title: 'Stakes Doubled (2×)',
        intro: `${formatSubjectVerb(crackerName, 'crack', 'cracks')} the hand and ${formatSubjectVerb(pickerName, 'accept', 'accepts')} without recracking—stakes are doubled${multNote}.`,
        rules: [
          {
            label: '2× Multiplier',
            text: 'All stakes won or lost double, stacking with Schneider (2×), Schwarz (3×), Bump (2×), and Doublers.',
          },
          {
            label: 'Known Defender',
            text: `${formatSubjectVerb(crackerName, 'are', 'is')} guaranteed to be a Defender—never the secret partner.`,
          },
          {
            label: 'No Further Cracks',
            text: 'Cracking is finished for this hand; trick play proceeds normally.',
          },
        ],
        tip: `Tip: Track trump closely—${objectName(crackerName)} signaled a strong hand against the Picker side.`,
        ctaLabel: 'Got It — Play Hand',
      };
    }

    case 'recrack': {
      const combinedMult = 4 * doublerMult;
      if (state.phase === 'cracking') {
        return {
          id: 'recrack',
          kicker: `CRACKED · RECRACK OPTION (4×${doublerMult > 1 ? ` → ${combinedMult}×` : ''})`,
          title: 'Hand Cracked — Recrack?',
          intro: `${formatSubjectVerb(crackerName, 'crack', 'cracks')} your pick, doubling stakes to 2×. Accept 2× or Recrack to 4×.`,
          rules: [
            {
              label: 'Accept 2×',
              text: 'Play the hand at doubled (2×) base stakes.',
            },
            {
              label: 'Recrack (4×)',
              text: 'Double again to 4× base stakes—winning or losing swings heavily.',
            },
            {
              label: 'Stacks With Bonuses',
              text: 'Applies on top of Schneider (2×), Schwarz (3×), Bump (2×), and Doublers.',
            },
            {
              label: 'Info Clue',
              text: `Cracking reveals ${objectName(crackerName)} as a Defender—never your secret partner.`,
            },
          ],
          tip: 'Tip: Recrack only when your trump strength and buried points can handle a strong Defender hand.',
          ctaLabel: 'Got It — Decide',
        };
      }
      const pickerUnit = count === 3 ? 2 : state.goingAlone ? 4 : 2;
      const baseUnit = 4 * doublerMult;
      return {
        id: 'recrack',
        kicker: `RECRACKED · ${baseUnit}× STAKES`,
        title: `Stakes Quadrupled (${baseUnit}×)`,
        intro: `${formatSubjectVerb(crackerName, 'crack', 'cracks')} and ${formatSubjectVerb(pickerName, 'recrack', 'recracks')}—this hand plays for ${baseUnit}× stakes!`,
        rules: [
          {
            label: '4× Base Stakes',
            text: `Crack (2×) × Recrack (2×) = 4× before extra bonuses${doublerMult > 1 ? ` (${baseUnit}× with ${doublerMult}× Doubler)` : ''}.`,
          },
          {
            label: 'Stacks With Bonuses',
            text: 'Multiplies further with Schneider (2×), Schwarz (3×), and Double on the Bump (2×).',
          },
          {
            label: 'Base Hand Swing',
            text: `Before extra bonuses: Picker ±${pickerUnit * baseUnit}; each other seat ±${baseUnit}.`,
          },
        ],
        tip: 'Tip: Every trick matters—protect Aces and 10s, and avoid risky schmears.',
        ctaLabel: 'Got It — Play Hand',
      };
    }

    case 'blitz': {
      const blitzOptions =
        state.phase === 'picking' && typeof viewerSeat === 'number'
          ? getBlitzOptionsForHand(state.hands[viewerSeat] ?? [], state.rules)
          : [];
      const activeType = state.blitzType ?? blitzOptions[0] ?? 'high-queens';
      const pairLabel = formatBlitzPairLabel(activeType);
      const displayName = formatBlitzDisplayName(activeType);
      const traditionalName =
        activeType === 'high-queens' ? 'Black Queens' : 'Red Queens';
      const blitzerName =
        state.blitzedBySeat !== null
          ? (state.players[state.blitzedBySeat]?.name ?? 'The Picker')
          : 'The Picker';

      if (state.phase === 'picking') {
        return {
          id: 'blitz',
          kicker: `BLITZ OPTION · ${pairLabel} (2×)`,
          title: 'Blitz on the Pick (2×)',
          intro: `You were dealt ${displayName} (traditionally called ${traditionalName}). You may reveal them now as you pick to double stakes.`,
          rules: [
            {
              label: '2× Stakes',
              text: 'Declaring a Blitz doubles the hand value and stacks with Schneider, Schwarz, Cracking, Bump, and Doublers.',
            },
            {
              label: 'Declare Before Blind',
              text: 'You must announce your Blitz right when taking the blind—before seeing the 2 blind cards.',
            },
            {
              label: '4-Color Deck Naming',
              text: 'High Queens = Q♣ Q♠ (Black Queens); Low Queens = Q♥ Q♦ (Red Queens).',
            },
          ],
          tip: 'Tip: High Queens control the top of trump; blitz Low Queens only when you also hold solid extra trump or Aces.',
          ctaLabel: 'Got It — Decide',
        };
      }

      return {
        id: 'blitz',
        kicker: `BLITZED · ${pairLabel} (2×)`,
        title: `Blitz Stakes (${pairLabel})`,
        intro: `${formatSubjectVerb(blitzerName, 'declare', 'declares')} a Blitz showing ${displayName} (${traditionalName}) on the pick.`,
        rules: [
          {
            label: '2× Multiplier',
            text: 'All stakes won or lost double, stacking with Schneider (2×), Schwarz (3×), Cracking (2×), Recracking (2×), Bump (2×), and Doublers.',
          },
          {
            label: 'Public Information',
            text: `${formatSubjectVerb(blitzerName, 'are', 'is')} guaranteed to hold both ${pairLabel} unless buried.`,
          },
        ],
        tip: 'Tip: Double-check your Queen count—both top trump pairs matter for trick control.',
        ctaLabel: 'Got It — Play Hand',
      };
    }

    case 'no-ace-no-face-no-trump': {
      const misdealSeat = state.lastHandResult?.misdealBySeat;
      const misdealName =
        typeof misdealSeat === 'number' && misdealSeat >= 0
          ? (state.players[misdealSeat]?.name ?? 'A player')
          : 'A player';
      const carriedMult = state.lastHandResult?.multiplier ?? state.doublerMultiplier;
      return {
        id: 'no-ace-no-face-no-trump',
        kicker:
          carriedMult > 1
            ? `MISDEAL REDEAL · ${carriedMult}× DOUBLER CARRIED`
            : 'HOUSE RULE · MISDEAL REDEAL',
        title: 'No Ace, No Face, No Trump',
        intro: `${formatSubjectVerb(misdealName, 'were', 'was')} dealt only fail 7, 8, 9, or 10 cards—triggering an automatic misdeal and redeal.`,
        rules: [
          {
            label: 'What Qualifies',
            text: 'No Aces, no face cards (K, Q, J), and no trump (all Q, J, and ♦). Any single Ace, King, Queen, Jack, or Diamond keeps the hand live.',
          },
          {
            label: 'Zero Score Change',
            text: 'No tricks are played and every player scores 0 for the misdealt hand.',
          },
          {
            label: 'Carried Stakes',
            text:
              carriedMult > 1
                ? `The existing ${carriedMult}× Doubler multiplier carries straight onto the redeal without doubling again.`
                : 'Any active Doubler multiplier carries straight onto the redeal without doubling again.',
          },
        ],
        tip: 'Tip: This optional Wisconsin house rule prevents players from sitting through a completely dead hand with zero trick-taking power.',
        ctaLabel: 'Got It — View Misdeal',
      };
    }

    case 'going-alone': {
      const isSecretJDSolo =
        state.rules.partnerRule === 'jack-of-diamonds' && !state.partnerRevealed;
      return {
        id: 'going-alone',
        kicker: isSecretJDSolo
          ? 'SECRET SOLO · 1 VS. 4 (J♦ MODE)'
          : 'GOING IT ALONE · 1 VS. 4',
        title: isSecretJDSolo ? 'Secretly Going Alone' : 'Going Alone Rules',
        intro: isSecretJDSolo
          ? 'In Jack of Diamonds mode, holding or burying J♦ puts you alone against all 4 Defenders—nobody else knows until J♦ is played or the hand ends.'
          : `${formatSubjectVerb(pickerName, 'are', 'is')} playing alone against all 4 Defenders—there is no secret partner.`,
        rules: [
          {
            label: '1 vs. 4 Goal',
            text: `${formatSubjectVerb(pickerName, 'need', 'needs')} 61+ points (tricks + 2 buried cards) alone to win.`,
          },
          {
            label: 'Base Payout (±4)',
            text: 'Picker collects 1 from each Defender (+4 total) on a win, or pays 1 to each (−4 total) on a loss.',
          },
          {
            label: 'Stacks With Bonuses',
            text: 'Schneider, Schwarz, Cracking, Recracking, Bump, and Doublers multiply that payout.',
          },
          {
            label: isSecretJDSolo ? 'Hidden Solo' : 'Open Teams',
            text: isSecretJDSolo
              ? 'Other players think a J♦ partner may exist until you play J♦ (or until the final trick ends if you buried it).'
              : 'Every other seat is a Defender—allies can schmear points freely to each other.',
          },
        ],
        tip: isSecretJDSolo
          ? 'Tip: Keep defenders guessing—only you know you are playing 1 vs. 4!'
          : `Tip: Defenders win by holding ${objectName(pickerName)} under 61 points—schmear carefully only when a Defender holds the trick.`,
        ctaLabel: 'Got It — Play Hand',
      };
    }

    case 'call-ten': {
      const calledLabel = state.calledCard ? formatCardShort(state.calledCard.cardId) : 'a 10';
      const holdPhrase = pickerIsYou
        ? 'you hold all 3 fail Aces (A♣, A♠, A♥)'
        : 'they hold all 3 fail Aces (A♣, A♠, A♥)';
      return {
        id: 'call-ten',
        kicker: `RARE CALL · CALLED ${calledLabel}`,
        title: 'Called 10 Partner',
        intro: `${formatSubjectVerb(pickerName, 'call', 'calls')} ${calledLabel} because ${holdPhrase}.`,
        rules: [
          {
            label: 'Why a 10?',
            text: 'When a Picker holds all 3 fail Aces (with Call-10 enabled), they may call a 10 instead of going alone.',
          },
          {
            label: 'Secret Partner',
            text: `The holder of ${calledLabel} is ${possessiveName(pickerName, false)} hidden partner until it is played or the hand ends.`,
          },
          {
            label: 'Called Suit Rules',
            text: `The partner must play ${calledLabel} when that suit is led and cannot slough it off-suit; the Picker keeps a hold card until led.`,
          },
        ],
        tip: `Tip: Watch the called suit closely—remember ${pickerIsYou ? 'you already hold' : `${pickerName} already holds`} that suit's Ace!`,
        ctaLabel: 'Got It — Play Hand',
      };
    }

    case 'call-unknown': {
      const calledLabel = state.calledCard ? formatCardShort(state.calledCard.cardId) : 'an Ace';
      const pickerUnder =
        pickerIsYou && state.calledCard?.underCardId
          ? formatCardShort(state.calledCard.underCardId)
          : null;
      return {
        id: 'call-unknown',
        kicker: `HOUSE RULE · UNKNOWN (${calledLabel})`,
        title: 'Unknown / Card Under',
        intro: `${formatSubjectVerb(pickerName, 'call', 'calls')} ${calledLabel} as an Unknown because ${pickerIsYou ? 'you are' : 'they are'} void in that fail suit.`,
        rules: [
          {
            label: 'Card Under',
            text: pickerUnder
              ? `Your reserved Card Under is ${pickerUnder}. You may lead it as the called suit or hold it until that suit is led.`
              : `${formatSubjectVerb(pickerName, 'hold', 'holds')} 1 secret card face-down. The Picker may lead it as the called suit or must play it when that suit is led.`,
          },
          {
            label: 'Cannot Win That Trick',
            text: 'Whether led, played on the first lead of the called suit, or played on the final trick, the Card Under goes "under" and loses the trick (even if trump), though its points still count.',
          },
          {
            label: 'Partner Rule',
            text: `The holder of ${calledLabel} must still play it when that suit is led and cannot slough it off-suit.`,
          },
        ],
        tip: 'Tip: Defenders can lead the called suit early to force out both the called Ace and the Picker’s Card Under.',
        ctaLabel: 'Got It — Play Hand',
      };
    }
  }
}
