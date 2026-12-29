import type { Page } from '@playwright/test';
import { createDefaultPlayers, chooseBury, chooseCallOption, choosePlayCard, decideCrack, decidePick } from '../src/engine/ai';
import { createSeededRng, getCard } from '../src/engine/cards';
import { evaluateHumanDecision } from '../src/engine/coachReview';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  isValidActiveMatchSnapshot,
  type ActiveMatchSnapshot,
} from '../src/engine/matchSession';
import {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  startNewHand,
} from '../src/engine/rules';
import type { GameState, MoveReviewEntry, PlayerConfig } from '../src/engine/types';

export type HandResultScenario = 'worst-case' | 'leaster' | 'review-suspicion';

function buildFivePlayerRoster(): PlayerConfig[] {
  const players = createDefaultPlayers(5);
  return players.map((p, i) => {
    if (i === 0) return { ...p, name: 'You', isHuman: true, rating: 1642 };
    if (i === 1) return { ...p, name: 'Karl', botId: 'karl', rating: 2200, avatarId: 'bot-karl' };
    if (i === 2) return { ...p, name: 'Liesl', botId: 'liesl', rating: 1875, avatarId: 'bot-liesl' };
    if (i === 3) return { ...p, name: 'Otto', botId: 'otto', rating: 1917, avatarId: 'bot-otto' };
    return { ...p, name: 'Greta', botId: 'greta', rating: 1983, avatarId: 'bot-greta' };
  });
}

function playDeterministicHand(scenario: HandResultScenario): ActiveMatchSnapshot {
  const players = buildFivePlayerRoster();
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5 as const,
    partnerRule: 'called-ace' as const,
    allPassRule: 'leasters' as const,
    allowCracking: true,
    doubleOnTheBump: true,
    schneiderBonus: true,
    noTrickerBonus: true,
  };
  const rng = createSeededRng(scenario === 'leaster' ? 4242 : 1337);
  let state: GameState = startNewHand({
    handNumber: 1,
    dealerSeat: 4,
    players,
    rules,
    rng,
  });

  const reviewEntries: MoveReviewEntry[] = [];

  const dispatch = (action: Parameters<typeof evaluateHumanDecision>[1], actorSeat: number) => {
    if (actorSeat === 0) {
      const entry = evaluateHumanDecision(state, action);
      if (entry) reviewEntries.push(entry);
    }
    if (action.type === 'pick') {
      state = applyPickDecision(state, action.seat, action.pick);
    } else if (action.type === 'bury') {
      state = applyBury(state, action.seat, action.cardIds);
    } else if (action.type === 'call') {
      state = applyCallDecision(state, action.seat, action.option);
    } else if (action.type === 'crack') {
      state = applyCrackDecision(state, action.seat, action.crack);
    } else if (action.type === 'play-card') {
      state = applyPlayCard(state, action.seat, action.cardId);
    } else if (action.type === 'advance-trick') {
      state = advanceAfterTrick(state);
    }
  };

  let guard = 0;
  while (state.phase !== 'hand-over' && guard < 200) {
    guard += 1;
    const seat = state.turnSeat;
    const player = state.players[seat];

    if (state.phase === 'picking') {
      const pick =
        scenario === 'leaster'
          ? false
          : scenario === 'worst-case' && seat === 2
            ? true
            : decidePick(state, seat, player.personality);
      dispatch({ type: 'pick', seat, pick }, seat);
    } else if (state.phase === 'burying') {
      const [c1, c2] = chooseBury(state, seat, player.personality);
      dispatch({ type: 'bury', seat, cardIds: [c1, c2] }, seat);
    } else if (state.phase === 'calling') {
      const option = chooseCallOption(state, seat, player.personality);
      dispatch({ type: 'call', seat, option }, seat);
    } else if (state.phase === 'cracking') {
      const isPartner = !state.goingAlone && seat === state.partnerSeat;
      const crack =
        scenario === 'worst-case' && !isPartner
          ? true
          : decideCrack(state, seat, player.personality);
      dispatch({ type: 'crack', seat, crack }, seat);
    } else if (state.phase === 'playing') {
      const cardId = choosePlayCard(state, seat, player.personality);
      dispatch({ type: 'play-card', seat, cardId }, seat);
    } else if (state.phase === 'trick-over') {
      dispatch({ type: 'advance-trick' }, -1);
    }
  }

  // Ensure the worst-case scenario always carries 4 real-game scoring reasons and buried cards
  if (scenario === 'worst-case' && state.lastHandResult) {
    const reasons = [
      'Picker side wins with Schneider (2x)! 116–4',
      'Cracked by Karl (2x)',
      'Recracked by Liesl (2x)',
      'Double on the Bump — Doubler stakes (2x)',
    ];
    state = {
      ...state,
      doublerMultiplier: 2,
      crackedBySeat: 1,
      recracked: true,
      lastHandResult: {
        ...state.lastHandResult,
        isLeaster: false,
        isDoublerRedeal: false,
        reasons,
      },
    };
  }

  // Guarantee at least 6 review entries so Coach Review tab has genuinely scrollable content
  while (reviewEntries.length < 6) {
    const idx = reviewEntries.length + 1;
    reviewEntries.push({
      id: `synthetic-review-${idx}`,
      seat: 0,
      phase: 'playing',
      trickNumber: Math.min(6, idx),
      playerActionLabel: `Played 10♦ on Trick ${Math.min(6, idx)}`,
      bestActionLabel: `Play A♦ on Trick ${Math.min(6, idx)}`,
      classification: idx % 2 === 0 ? 'good' : 'best',
      accuracyScore: idx % 2 === 0 ? 85 : 100,
      coachComment:
        'Strong trump timing that protects points while keeping pressure on the picker side throughout the trick.',
    });
  }

  const snapshot: ActiveMatchSnapshot = {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: `e2e-hand-result-${scenario}`,
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: 0,
    confirmedSeat: 0,
    state,
    handReviewEntries: reviewEntries,
    lastMoveReview: reviewEntries[reviewEntries.length - 1] ?? null,
    suspectsState: { handNumber: state.handNumber, byViewer: {} },
    ratingChange: null,
    savedAt: Date.now(),
  };

  if (!isValidActiveMatchSnapshot(snapshot)) {
    throw new Error(`Generated invalid ActiveMatchSnapshot for scenario "${scenario}"`);
  }

  return snapshot;
}

function buildReviewSuspicionHand(): ActiveMatchSnapshot {
  const players: PlayerConfig[] = [
    { ...createDefaultPlayers(5)[0], name: 'You', isHuman: true, rating: 1642 },
    { ...createDefaultPlayers(5)[1], name: 'Otto', botId: 'otto', rating: 1917, avatarId: 'bot-otto' },
    { ...createDefaultPlayers(5)[2], name: 'Karl', botId: 'karl', rating: 2200, avatarId: 'bot-karl' },
    { ...createDefaultPlayers(5)[3], name: 'Heidi', botId: 'heidi', rating: 1983, avatarId: 'bot-heidi' },
    { ...createDefaultPlayers(5)[4], name: 'Loren', botId: 'loren', rating: 1875, avatarId: 'bot-loren' },
  ];
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5 as const,
    partnerRule: 'called-ace' as const,
    allPassRule: 'leasters' as const,
    allowCracking: true,
    allowCallTen: false,
    allowUnknown: false,
    doubleOnTheBump: true,
    schneiderBonus: true,
    noTrickerBonus: true,
  };

  // Dealer = seat 3 (Heidi) -> seat 4 (Loren) leads picking & Trick 1.
  // Loren picks and calls A♣ (held by Heidi, seat 3).
  // Trick 1: Heidi drops A♦ (+11p) onto Loren's winning Q♣ before reveal -> High suspicion tell.
  // Trick 2: You overtake Loren's J♠ with Q♠ -> Unlikely partner tell.
  // Trick 3: Otto leads, 4 players act before You -> long "Before you:" context line.
  const baseState = startNewHand({
    handNumber: 3,
    dealerSeat: 3,
    players,
    rules,
    rng: createSeededRng(31415),
  });

  let state: GameState = {
    ...baseState,
    hands: [
      (['J-clubs', 'Q-hearts', '8-clubs', '10-diamonds', 'K-diamonds', '8-spades'] as const).map((id) => getCard(id)),
      (['Q-spades', '10-clubs', '9-diamonds', '8-diamonds', '7-diamonds', 'A-hearts'] as const).map((id) => getCard(id)),
      (['Q-diamonds', 'J-diamonds', 'K-clubs', '7-clubs', 'A-spades', '10-spades'] as const).map((id) => getCard(id)),
      (['A-diamonds', 'A-clubs', 'J-hearts', '10-hearts', 'K-spades', '9-spades'] as const).map((id) => getCard(id)),
      (['Q-clubs', 'J-spades', '9-clubs', 'K-hearts', '9-hearts', '8-hearts'] as const).map((id) => getCard(id)),
    ],
    blind: (['7-spades', '7-hearts'] as const).map((id) => getCard(id)),
    buried: [],
    phase: 'picking',
    turnSeat: 4,
  };

  const reviewEntries: MoveReviewEntry[] = [];
  const dispatch = (action: Parameters<typeof evaluateHumanDecision>[1], actorSeat: number) => {
    if (actorSeat === 0) {
      const entry = evaluateHumanDecision(state, action);
      if (entry) reviewEntries.push(entry);
    }
    if (action.type === 'pick') {
      state = applyPickDecision(state, action.seat, action.pick);
    } else if (action.type === 'bury') {
      state = applyBury(state, action.seat, action.cardIds);
    } else if (action.type === 'call') {
      state = applyCallDecision(state, action.seat, action.option);
    } else if (action.type === 'crack') {
      state = applyCrackDecision(state, action.seat, action.crack);
    } else if (action.type === 'play-card') {
      state = applyPlayCard(state, action.seat, action.cardId);
    } else if (action.type === 'advance-trick') {
      state = advanceAfterTrick(state);
    }
  };

  // Picking -> Burying -> Calling -> Cracking
  dispatch({ type: 'pick', seat: 4, pick: true }, 4);
  dispatch({ type: 'bury', seat: 4, cardIds: ['7-spades', '7-hearts'] }, 4);
  dispatch(
    {
      type: 'call',
      seat: 4,
      option: {
        type: 'call',
        suit: 'clubs',
        rank: 'A',
        cardId: 'A-clubs',
        label: 'Call A♣',
        description: 'Call the Ace of Clubs.',
      },
    },
    4,
  );
  // Cracking order starts left of picker (0, 1, 2, 3)
  while (state.phase === 'cracking') {
    const crackSeat = state.turnSeat;
    dispatch({ type: 'crack', seat: crackSeat, crack: false }, crackSeat);
  }

  const tricks: [number, Parameters<typeof getCard>[0]][][] = [
    // Trick 1: Loren leads Q♣, Heidi drops A♦ (+11p) -> High suspicion
    [
      [4, 'Q-clubs'],
      [0, 'J-clubs'],
      [1, '7-diamonds'],
      [2, 'J-diamonds'],
      [3, 'A-diamonds'],
    ],
    // Trick 2: Loren leads J♠, You overtake w/ Q♥ -> Unlikely partner, Otto wins w/ Q♠
    [
      [4, 'J-spades'],
      [0, 'Q-hearts'],
      [1, 'Q-spades'],
      [2, 'Q-diamonds'],
      [3, 'J-hearts'],
    ],
    // Trick 3: Otto leads A♥, 4 players play before You -> long "Before you:" line
    [
      [1, 'A-hearts'],
      [2, 'A-spades'],
      [3, '10-hearts'],
      [4, 'K-hearts'],
      [0, '10-diamonds'],
    ],
    // Trick 4: You lead 8♣, Heidi reveals A♣
    [
      [0, '8-clubs'],
      [1, '10-clubs'],
      [2, 'K-clubs'],
      [3, 'A-clubs'],
      [4, '9-clubs'],
    ],
    // Trick 5: Heidi leads K♠
    [
      [3, 'K-spades'],
      [4, '9-hearts'],
      [0, '8-spades'],
      [1, '8-diamonds'],
      [2, '10-spades'],
    ],
    // Trick 6: Otto leads 9♦
    [
      [1, '9-diamonds'],
      [2, '7-clubs'],
      [3, '9-spades'],
      [4, '8-hearts'],
      [0, 'K-diamonds'],
    ],
  ];

  for (const trickPlays of tricks) {
    for (const [seat, cardId] of trickPlays) {
      dispatch({ type: 'play-card', seat, cardId }, seat);
    }
    if (state.phase === 'trick-over') {
      dispatch({ type: 'advance-trick' }, -1);
    }
  }

  const snapshot: ActiveMatchSnapshot = {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: 'e2e-hand-result-review-suspicion',
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: 0,
    confirmedSeat: 0,
    state,
    handReviewEntries: reviewEntries,
    lastMoveReview: reviewEntries[reviewEntries.length - 1] ?? null,
    suspectsState: { handNumber: state.handNumber, byViewer: {} },
    ratingChange: null,
    savedAt: Date.now(),
  };

  if (!isValidActiveMatchSnapshot(snapshot)) {
    throw new Error('Generated invalid ActiveMatchSnapshot for scenario "review-suspicion"');
  }

  return snapshot;
}

export async function seedHandResultModal(
  page: Page,
  scenario: HandResultScenario = 'worst-case',
): Promise<ActiveMatchSnapshot> {
  const snapshot =
    scenario === 'review-suspicion'
      ? buildReviewSuspicionHand()
      : playDeterministicHand(scenario);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  // Wait for the lobby route chunk to finish loading so navigating to /play never
  // aborts an in-flight lazy JS chunk request in Firefox (which logs chunk_load_error).
  await page.waitForSelector('[role="banner"]', { timeout: 15_000 });
  await page.evaluate((payload) => {
    window.localStorage.setItem('sheepshead_club_active_match_v1', JSON.stringify(payload));
  }, snapshot);
  await page.goto('/play?mode=solo-bots&resume=1');
  await page.getByTestId('hand-result-modal').waitFor({ state: 'visible', timeout: 15_000 });
  return snapshot;
}

/**
 * Seeds a deterministic 5-player match paused in `phase: 'calling'` where Seat 0 (You)
 * is the Picker with `allowUnknown: true`, holds one low fail card in each fail suit,
 * and has buried 2 trump cards — producing the 4 options:
 * `Call A♣`, `Call A♠`, `Call A♥`, and `Go It Alone`.
 */
export async function seedPartnerCallScreen(page: Page): Promise<ActiveMatchSnapshot> {
  const players = buildFivePlayerRoster();
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5 as const,
    partnerRule: 'called-ace' as const,
    allPassRule: 'leasters' as const,
    allowCracking: false,
    allowCallTen: true,
    allowUnknown: true,
    schneiderBonus: true,
    noTrickerBonus: true,
    doubleOnTheBump: true,
  };
  const allIds = [
    'Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds',
    'J-clubs', 'J-spades', 'J-hearts', 'J-diamonds',
    'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds',
    'A-clubs', '10-clubs', 'K-clubs', '9-clubs', '8-clubs', '7-clubs',
    'A-spades', '10-spades', 'K-spades', '9-spades', '8-spades', '7-spades',
    'A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts',
  ] as const;

  const pickerHandIds = ['Q-clubs', 'Q-spades', 'Q-hearts', '7-clubs', '8-spades', '9-hearts'] as const;
  const buriedIds = ['A-diamonds', '10-diamonds'] as const;
  const used = new Set<string>([...pickerHandIds, ...buriedIds]);
  const remaining = allIds.filter((id) => !used.has(id));

  const baseState = startNewHand({
    handNumber: 11,
    dealerSeat: 3,
    players,
    rules,
    rng: createSeededRng(2026),
  });

  const state: GameState = {
    ...baseState,
    hands: [
      pickerHandIds.map((id) => getCard(id)),
      remaining.slice(0, 6).map((id) => getCard(id)),
      remaining.slice(6, 12).map((id) => getCard(id)),
      remaining.slice(12, 18).map((id) => getCard(id)),
      remaining.slice(18, 24).map((id) => getCard(id)),
    ],
    blind: [],
    buried: buriedIds.map((id) => getCard(id)),
    phase: 'calling',
    turnSeat: 0,
    pickerSeat: 0,
    passedSeats: [4],
  };

  const snapshot: ActiveMatchSnapshot = {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: 'e2e-partner-call-4-options',
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: 0,
    confirmedSeat: 0,
    state,
    handReviewEntries: [],
    lastMoveReview: null,
    suspectsState: { handNumber: state.handNumber, byViewer: {} },
    ratingChange: null,
    savedAt: Date.now(),
  };

  if (!isValidActiveMatchSnapshot(snapshot)) {
    throw new Error('Generated invalid ActiveMatchSnapshot for partner call scenario');
  }

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[role="banner"]', { timeout: 15_000 });
  await page.evaluate(
    ({ payload, rulesOverride }) => {
      const settingsKey = 'sheepshead_club_settings_v1';
      let existingSettings: Record<string, unknown> = {};
      try {
        existingSettings = JSON.parse(window.localStorage.getItem(settingsKey) || '{}') || {};
      } catch {
        existingSettings = {};
      }
      const existingRules =
        existingSettings.rules && typeof existingSettings.rules === 'object'
          ? (existingSettings.rules as Record<string, unknown>)
          : {};
      window.localStorage.setItem(
        settingsKey,
        JSON.stringify({
          ...existingSettings,
          rules: { ...existingRules, ...rulesOverride },
        }),
      );
      window.localStorage.setItem('sheepshead_club_active_match_v1', JSON.stringify(payload));
    },
    { payload: snapshot, rulesOverride: { allowUnknown: true, allowCallTen: true } },
  );
  await page.goto('/play?mode=solo-bots&resume=1');
  await page.getByTestId('table-call-options-grid').waitFor({ state: 'visible', timeout: 15_000 });
  return snapshot;
}
