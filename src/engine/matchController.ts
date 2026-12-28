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
import { GameModeId, GameState, HouseRules, PlayerConfig } from './types';

export interface LocalMatchRestoreState {
  state: GameState;
  viewerSeat: number;
}

/**
 * Local in-memory MatchTransport supporting Solo vs. Bots.
 */
export class LocalMatchTransport implements MatchTransport {
  readonly mode: GameModeId = 'solo-bots';
  readonly capabilities: MatchCapabilities = {
    supportsCoachLive: true,
    supportsAutoSim: true,
    supportsBotBanter: true,
    supportsManualTrickAdvance: true,
    isAuthoritativeRemote: false,
  };

  private state: GameState;
  private players: PlayerConfig[];
  private rules: HouseRules;
  private viewerSeat: number;
  private listeners = new Set<(state: GameState) => void>();

  constructor(
    config: MatchSessionConfig,
    dealerSeat?: number,
    restore?: LocalMatchRestoreState,
  ) {
    if (restore) {
      this.state = restore.state;
      this.players = restore.state.players;
      this.rules = restore.state.rules;
      const count = this.rules.playerCount;
      this.viewerSeat =
        Number.isInteger(restore.viewerSeat) && restore.viewerSeat >= 0 && restore.viewerSeat < count
          ? restore.viewerSeat
          : config.localSeats[0] ?? 0;
      this.state = this.skipOfflinePartnerCrackIfNeeded(this.state);
      return;
    }

    this.players = config.players;
    this.rules = config.rules;
    const validLocal = config.localSeats.filter((s) => s >= 0 && s < config.rules.playerCount);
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
  }

  getState(): GameState {
    return this.state;
  }

  getViewerSeat(): number {
    return this.viewerSeat;
  }

  getPlayerView() {
    return createPlayerView(this.state, this.viewerSeat);
  }

  dispatch(action: GameAction): GameState {
    this.state = this.skipOfflinePartnerCrackIfNeeded(
      dispatchGameAction(this.state, action, {
        players: this.players,
        rules: this.rules,
      }),
    );
    this.emit();
    return this.state;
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
    // Refuse to mutate structural playerCount/players length mid-hand (would desync hands/scores arrays)
    if (
      players.length !== this.state.hands.length ||
      rules.playerCount !== this.state.rules.playerCount
    ) {
      return;
    }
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

  private skipOfflinePartnerCrackIfNeeded(state: GameState): GameState {
    if (
      state.phase === 'cracking' &&
      state.turnSeat === this.viewerSeat &&
      state.turnSeat !== state.pickerSeat &&
      !state.goingAlone &&
      state.partnerSeat === this.viewerSeat &&
      state.players[this.viewerSeat]?.isHuman
    ) {
      return dispatchGameAction(
        state,
        { type: 'crack', seat: this.viewerSeat, crack: false },
        { players: this.players, rules: this.rules },
      );
    }
    return state;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
