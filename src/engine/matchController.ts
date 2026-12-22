import { BOT_CATALOG, createPlayerFromBot, getBotById } from './bots';
import { secureRandomInt } from './cards';
import {
  createPlayerView,
  dispatchGameAction,
  GameAction,
  MatchCapabilities,
  MatchSessionConfig,
  MatchTransport,
} from './protocol';
import { startNewHand } from './rules';
import { sanitizePlayerName } from './settingsValidation';
import { AvatarId, GameModeId, GameState, HouseRules, PlayerConfig } from './types';

const PASS_AND_PLAY_AVATARS: readonly AvatarId[] = [
  'human-classic',
  'human-cap',
  'human-glasses',
  'human-crown',
  'human-classic',
];

/**
 * Marks selected seats as local humans (with distinct human avatars & fallback names)
 * and keeps remaining seats as configured bots for Pass & Play tables.
 */
export function createPassAndPlayPlayers(
  basePlayers: readonly PlayerConfig[],
  humanSeats: readonly number[],
  humanNames?: Readonly<Record<number, string>>,
  humanAvatarIds?: Readonly<Record<number, AvatarId>>,
): PlayerConfig[] {
  const humanSet = new Set(humanSeats.length > 0 ? humanSeats : [0]);
  let humanOrder = 0;

  return basePlayers.map((p, idx) => {
    const seat = idx;
    if (humanSet.has(seat)) {
      humanOrder++;
      const fallbackName =
        humanSet.size === 1 ? 'You' : p.isHuman && p.name !== 'You' ? p.name : `Player ${humanOrder}`;
      const chosenName = sanitizePlayerName(humanNames?.[seat], fallbackName);
      const chosenAvatarId =
        humanAvatarIds?.[seat] ??
        (seat === 0 && p.avatarId ? p.avatarId : PASS_AND_PLAY_AVATARS[(humanOrder - 1) % PASS_AND_PLAY_AVATARS.length]);

      return {
        ...p,
        seat,
        id: `local-human-${seat}`,
        name: chosenName,
        isHuman: true,
        seatType: 'local-human',
        botId: undefined,
        avatar: '★',
        avatarId: chosenAvatarId,
        rating: p.isHuman ? (p.rating ?? 1200) : 1200,
        connectionStatus: 'connected',
      };
    }

    if (!p.isHuman) {
      return {
        ...p,
        seat,
        seatType: 'bot',
        connectionStatus: 'connected',
      };
    }

    const fallbackBot = getBotById(p.botId) ?? BOT_CATALOG[seat % BOT_CATALOG.length];
    return createPlayerFromBot(seat, fallbackBot);
  });
}

export interface LocalMatchRestoreState {
  state: GameState;
  viewerSeat: number;
  confirmedSeat: number | null;
  requireHandoffOnRestore?: boolean;
}

/**
 * Local in-memory MatchTransport supporting both Solo vs. Bots and Local Pass & Play.
 * Structured identically to a future WebSocketMatchTransport so UI screens stay transport-agnostic.
 */
export class LocalMatchTransport implements MatchTransport {
  readonly mode: GameModeId;
  readonly capabilities: MatchCapabilities;

  private state: GameState;
  private players: PlayerConfig[];
  private rules: HouseRules;
  private localSeats: Set<number>;
  private viewerSeat: number;
  private confirmedSeat: number | null;
  private listeners = new Set<(state: GameState) => void>();

  constructor(
    config: MatchSessionConfig,
    dealerSeat?: number,
    restore?: LocalMatchRestoreState,
  ) {
    this.mode = config.mode === 'pass-and-play' ? 'pass-and-play' : 'solo-bots';
    this.capabilities = {
      supportsCoachLive: this.mode === 'solo-bots',
      supportsAutoSim: this.mode === 'solo-bots',
      supportsBotBanter: true,
      supportsManualTrickAdvance: true,
      isAuthoritativeRemote: false,
    };

    if (restore) {
      this.state = restore.state;
      this.players = restore.state.players;
      this.rules = restore.state.rules;
      const count = this.rules.playerCount;
      const validLocal = config.localSeats.filter((s) => s >= 0 && s < count);
      this.localSeats = new Set(validLocal.length > 0 ? validLocal : [0]);
      const safeViewer =
        Number.isInteger(restore.viewerSeat) && restore.viewerSeat >= 0 && restore.viewerSeat < count
          ? restore.viewerSeat
          : validLocal[0] ?? 0;
      this.viewerSeat = safeViewer;

      if (
        this.mode === 'pass-and-play' &&
        restore.requireHandoffOnRestore !== false &&
        this.localSeats.size > 1 &&
        this.state.phase !== 'trick-over' &&
        this.state.phase !== 'hand-over' &&
        this.localSeats.has(this.state.turnSeat)
      ) {
        this.viewerSeat = this.state.turnSeat;
        this.confirmedSeat = null;
      } else {
        this.confirmedSeat = restore.confirmedSeat;
      }
      return;
    }

    this.players = config.players;
    this.rules = config.rules;
    const validLocal = config.localSeats.filter((s) => s >= 0 && s < config.rules.playerCount);
    this.localSeats = new Set(validLocal.length > 0 ? validLocal : [0]);
    this.viewerSeat = validLocal[0] ?? 0;

    const initialDealer =
      typeof dealerSeat === 'number'
        ? dealerSeat
        : secureRandomInt(config.rules.playerCount);

    this.state = startNewHand({
      players: this.players,
      rules: this.rules,
      dealerSeat: initialDealer,
    });

    // If Pass & Play starts directly on a local human seat, require device handoff confirmation
    if (this.mode === 'pass-and-play' && this.localSeats.has(this.state.turnSeat)) {
      this.viewerSeat = this.state.turnSeat;
      this.confirmedSeat = null;
    } else {
      this.confirmedSeat = this.viewerSeat;
    }
  }

  getState(): GameState {
    return this.state;
  }

  getViewerSeat(): number {
    return this.viewerSeat;
  }

  getConfirmedSeat(): number | null {
    return this.confirmedSeat;
  }

  getPlayerView() {
    return createPlayerView(this.state, this.viewerSeat);
  }

  getPendingHandoffSeat(): number | null {
    if (this.mode !== 'pass-and-play') return null;
    if (this.state.phase === 'trick-over' || this.state.phase === 'hand-over') {
      return null;
    }
    const turnSeat = this.state.turnSeat;
    if (!this.localSeats.has(turnSeat)) return null;
    if (this.confirmedSeat === turnSeat) return null;
    return turnSeat;
  }

  confirmHandoff(seat: number): void {
    if (this.localSeats.has(seat)) {
      this.viewerSeat = seat;
      this.confirmedSeat = seat;
      this.emit();
    }
  }

  dispatch(action: GameAction): GameState {
    const prevTurn = this.state.turnSeat;
    const prevPhase = this.state.phase;
    const next = dispatchGameAction(this.state, action, {
      players: this.players,
      rules: this.rules,
    });
    this.state = next;

    if (this.mode === 'pass-and-play') {
      if (action.type === 'start-next-hand') {
        if (this.localSeats.has(next.turnSeat)) {
          this.viewerSeat = next.turnSeat;
          this.confirmedSeat = null;
        }
      } else if (
        next.phase !== 'trick-over' &&
        next.phase !== 'hand-over' &&
        this.localSeats.has(next.turnSeat) &&
        (next.turnSeat !== prevTurn || prevPhase === 'trick-over')
      ) {
        // Turn moved to a (possibly different) local human seat -> require handoff if different viewer
        if (this.viewerSeat !== next.turnSeat) {
          this.viewerSeat = next.turnSeat;
          this.confirmedSeat = null;
        }
      }
    }

    this.emit();
    return next;
  }

  syncConfig(players: PlayerConfig[], rules: HouseRules): void {
    const unchanged =
      this.players.length === players.length &&
      this.players.every((p, i) => {
        const n = players[i];
        return (
          p.seat === n.seat &&
          p.name === n.name &&
          p.isHuman === n.isHuman &&
          p.seatType === n.seatType &&
          p.botId === n.botId &&
          p.avatarId === n.avatarId &&
          p.rating === n.rating &&
          p.personality.difficulty === n.personality.difficulty &&
          p.personality.preset === n.personality.preset &&
          p.personality.riskAppetite === n.personality.riskAppetite &&
          p.personality.goAloneTendency === n.personality.goAloneTendency &&
          p.personality.schmearAggression === n.personality.schmearAggression &&
          p.personality.trumpAggression === n.personality.trumpAggression
        );
      }) &&
      this.rules.playerCount === rules.playerCount &&
      this.rules.partnerRule === rules.partnerRule &&
      this.rules.allPassRule === rules.allPassRule &&
      this.rules.allowCracking === rules.allowCracking &&
      this.rules.allowCallTen === rules.allowCallTen &&
      this.rules.allowUnknown === rules.allowUnknown &&
      this.rules.schneiderBonus === rules.schneiderBonus &&
      this.rules.noTrickerBonus === rules.noTrickerBonus &&
      this.rules.doubleOnTheBump === rules.doubleOnTheBump;
    if (unchanged) return;
    this.players = players;
    this.rules = rules;
    this.state = {
      ...this.state,
      players,
      rules,
    };
    this.emit();
  }

  resetMatch(dealerSeat?: number): GameState {
    const nextDealer =
      typeof dealerSeat === 'number'
        ? dealerSeat
        : secureRandomInt(this.rules.playerCount);
    this.state = startNewHand({
      players: this.players,
      rules: this.rules,
      dealerSeat: nextDealer,
    });
    if (this.mode === 'pass-and-play' && this.localSeats.has(this.state.turnSeat)) {
      this.viewerSeat = this.state.turnSeat;
      this.confirmedSeat = null;
    }
    this.emit();
    return this.state;
  }

  subscribe(listener: (state: GameState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
