import { getCard } from './cards';
import type { PlayerHandHighlight } from './playerMemory';
import type { GameAction } from './protocol';
import {
  getCallableOptions,
  getTrickWinningPlay,
  isGoingAlonePublic,
  comparePlayAgainstBest,
} from './rules';
import type { AllPassRule, GameState, PartnerRule, PlayerCount } from './types';

export type BotBanterEvent =
  | 'greeting'
  | 'pick'
  | 'pass'
  | 'alone'
  | 'crack'
  | 'recrack'
  | 'reveal'
  | 'winTrick'
  | 'leasterOuch'
  | 'winHand'
  | 'loseHand'
  | 'schmear'
  | 'mauerCallout';

export type BanterSpeakerRole = 'picker' | 'partner' | 'defender' | 'neutral';

export interface BotBanterContext {
  playerCount?: PlayerCount;
  partnerRule?: PartnerRule;
  allPassRule?: AllPassRule;
  allowCracking?: boolean;
  partnerRevealed?: boolean;
  isGoingAlonePublic?: boolean;
  isLeaster?: boolean;
  speakerRole?: BanterSpeakerRole;
  isForcedAlone?: boolean;
  calledCardRank?: 'A' | '10' | 'J';
  schmearCardPoints?: 10 | 11;
  trickPoints?: number;
  highlight?: PlayerHandHighlight | null;
}

export interface BanterCandidate {
  seat: number;
  event: BotBanterEvent;
  context: BotBanterContext;
}

export function resolvePublicRole(state: GameState, seat: number): BanterSpeakerRole {
  if (state.isLeaster || state.pickerSeat === null) return 'neutral';
  if (seat === state.pickerSeat) return 'picker';
  if (state.rules.playerCount === 3 || isGoingAlonePublic(state)) return 'defender';
  if (state.partnerRevealed) {
    if (!state.goingAlone && seat === state.partnerSeat) return 'partner';
    return 'defender';
  }
  return 'neutral';
}

function isPubliclyConfirmedAlly(
  state: GameState,
  mySeat: number,
  otherSeat: number,
): boolean {
  if (mySeat === otherSeat || state.isLeaster || state.pickerSeat === null) return false;
  if (state.rules.playerCount === 3 || isGoingAlonePublic(state)) {
    return mySeat !== state.pickerSeat && otherSeat !== state.pickerSeat;
  }
  if (state.partnerRevealed && !state.goingAlone) {
    if (
      (mySeat === state.pickerSeat && otherSeat === state.partnerSeat) ||
      (mySeat === state.partnerSeat && otherSeat === state.pickerSeat)
    ) {
      return true;
    }
    return (
      mySeat !== state.pickerSeat &&
      mySeat !== state.partnerSeat &&
      otherSeat !== state.pickerSeat &&
      otherSeat !== state.partnerSeat
    );
  }
  return false;
}

/**
 * Pure detector returning a factually accurate banter candidate for a state transition,
 * or `null` when no notable chat event occurred.
 *
 * Enforces strict Sheepshead context invariants:
 * - Never emits `schmear` in Leasters, on winning plays, or onto enemy/unverified seats.
 * - Separates defender `crack` (2x) from picker `recrack` (4x).
 * - Never cheers `winTrick` during Leasters — emits `leasterOuch` on heavy trick captures.
 * - Tags `winTrick` with exact `speakerRole` (`picker`/`partner` vs `defender`).
 * - Tags `reveal` with `partnerRule` and `calledCardRank` (never mentions Ace in J♦ or Call-10).
 * - Distinguishes forced vs voluntary `alone`.
 */
export function detectBanterCandidate(
  before: GameState,
  next: GameState,
  action: GameAction,
  handHighlight?: PlayerHandHighlight | null,
  pickSpeaker?: () => number | null,
): BanterCandidate | null {
  const baseContext = (seat: number): BotBanterContext => ({
    playerCount: next.rules.playerCount,
    partnerRule: next.rules.partnerRule,
    allPassRule: next.rules.allPassRule,
    allowCracking: next.rules.allowCracking,
    partnerRevealed: next.partnerRevealed,
    isGoingAlonePublic: isGoingAlonePublic(next),
    isLeaster: next.isLeaster,
    speakerRole: resolvePublicRole(next, seat),
  });

  // 1. Highest priority: human Mauerer callout at hand-over
  if (
    handHighlight === 'mauer-partner-win' ||
    handHighlight === 'mauer-defender-win'
  ) {
    const speaker = pickSpeaker?.() ?? null;
    if (speaker !== null && !next.players[speaker]?.isHuman) {
      return {
        seat: speaker,
        event: 'mauerCallout',
        context: {
          ...baseContext(speaker),
          highlight: handHighlight,
        },
      };
    }
  }

  if (action.type === 'advance-trick' || action.type === 'start-next-hand') {
    return null;
  }

  const actor = before.players[action.seat];
  if (!actor || actor.isHuman) return null;

  // 2. Picking up the blind
  if (action.type === 'pick' && action.pick) {
    return {
      seat: action.seat,
      event: 'pick',
      context: {
        ...baseContext(action.seat),
        speakerRole: 'picker',
      },
    };
  }

  // 3. Going alone (voluntary vs forced)
  if (action.type === 'call' && action.option.type === 'alone') {
    const handBefore = before.hands[action.seat] ?? [];
    const options = getCallableOptions(handBefore, before.rules, before.buried);
    const hasCallablePartner = options.some((o) => o.type !== 'alone');
    return {
      seat: action.seat,
      event: 'alone',
      context: {
        ...baseContext(action.seat),
        speakerRole: 'picker',
        isForcedAlone: !hasCallablePartner,
      },
    };
  }

  // 4. Crack (Defender 2x) vs Recrack (Picker 4x)
  if (action.type === 'crack' && action.crack) {
    const isRecrack = action.seat === before.pickerSeat;
    return {
      seat: action.seat,
      event: isRecrack ? 'recrack' : 'crack',
      context: {
        ...baseContext(action.seat),
        speakerRole: isRecrack ? 'picker' : 'defender',
      },
    };
  }

  // 5. Card play events: reveal -> confirmed-ally schmear -> trick-over cheer/ouch
  if (action.type === 'play-card') {
    const card = getCard(action.cardId);

    // 5a. Partner reveal (or secret J♦ solo revealed when Picker plays J♦)
    if (!before.partnerRevealed && next.partnerRevealed) {
      if (next.goingAlone && action.seat === next.pickerSeat) {
        return {
          seat: action.seat,
          event: 'alone',
          context: {
            ...baseContext(action.seat),
            speakerRole: 'picker',
            isForcedAlone: true,
            isGoingAlonePublic: true,
          },
        };
      }
      const calledCardRank: 'A' | '10' | 'J' =
        before.rules.partnerRule === 'jack-of-diamonds'
          ? 'J'
          : before.calledCard?.rank === '10'
            ? '10'
            : 'A';
      return {
        seat: action.seat,
        event: 'reveal',
        context: {
          ...baseContext(action.seat),
          speakerRole: 'partner',
          calledCardRank,
        },
      };
    }

    // 5b. True schmear ONLY: non-Leaster, fail 10 or Ace, NOT winning, onto a CONFIRMED ALLY
    if (
      !before.isLeaster &&
      before.currentTrick.plays.length > 0 &&
      before.currentTrick.leadEffectiveSuit &&
      !card.isTrump &&
      card.points >= 10
    ) {
      const priorBest = getTrickWinningPlay(before.currentTrick);
      if (
        priorBest &&
        !priorBest.isCardUnder &&
        isPubliclyConfirmedAlly(before, action.seat, priorBest.seat)
      ) {
        const playedBeats =
          comparePlayAgainstBest(card, priorBest, before.currentTrick.leadEffectiveSuit) > 0;
        if (!playedBeats) {
          return {
            seat: action.seat,
            event: 'schmear',
            context: {
              ...baseContext(action.seat),
              schmearCardPoints: card.points === 11 ? 11 : 10,
            },
          };
        }
      }
    }

    // 5c. Trick-over reactions
    if (next.phase === 'trick-over' && next.currentTrick.winnerSeat !== null) {
      const winnerSeat = next.currentTrick.winnerSeat;
      const winner = next.players[winnerSeat];
      if (!winner || winner.isHuman) return null;

      if (next.isLeaster) {
        if (next.currentTrick.points >= 12) {
          return {
            seat: winnerSeat,
            event: 'leasterOuch',
            context: {
              ...baseContext(winnerSeat),
              isLeaster: true,
              trickPoints: next.currentTrick.points,
            },
          };
        }
        return null;
      }

      if (next.currentTrick.points >= 15) {
        return {
          seat: winnerSeat,
          event: 'winTrick',
          context: {
            ...baseContext(winnerSeat),
            trickPoints: next.currentTrick.points,
          },
        };
      }
    }
  }

  return null;
}
