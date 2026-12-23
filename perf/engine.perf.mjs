import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bench } from 'tinybench';
import {
  evaluateBudgets,
  formatMs,
  formatNumber,
  loadBudgets,
  renderMarkdownTable,
  writeJsonReport,
} from './perf-lib.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BUDGETS_PATH = path.join(__dirname, 'budgets.json');
const REPORT_PATH = path.join(ROOT_DIR, 'reports', 'perf', 'engine.json');
const IS_QUICK = process.env.PERF_QUICK === '1' || process.argv.includes('--quick');

const require = createRequire(import.meta.url);
const {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getLegalPlays,
  startNewHand,
} = require('../.test-dist/engine/rules.js');
const {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  createDefaultPlayers,
  decideCrack,
  decidePick,
  makePersonality,
} = require('../.test-dist/engine/ai.js');
const { getStrategicAdvice } = require('../.test-dist/engine/advisor.js');
const { evaluateHumanDecision } = require('../.test-dist/engine/coachReview.js');
const { analyzeSuspicionThroughTrick } = require('../.test-dist/engine/suspicion.js');
const {
  buildOnlineReplayFrames,
  sanitizeOnlineGameState,
} = require('../.test-dist/engine/online.js');
const {
  ACTIVE_MATCH_SCHEMA_VERSION,
  isValidActiveMatchSnapshot,
} = require('../.test-dist/engine/matchSession.js');
const {
  createSyncBaseline,
  reconcileProfileConflict,
} = require('../.test-dist/engine/profileSync.js');
const { createSeededRng } = require('../.test-dist/engine/cards.js');

function buildFixtures() {
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5,
    partnerRule: 'called-ace',
    allPassRule: 'leasters',
    allowCracking: true,
    allowCallTen: true,
    allowUnknown: true,
  };
  const players = createDefaultPlayers(5, 'hard');
  const hardPersonality = makePersonality('balanced', 'hard');

  // Find a deterministic hand where someone picks so we get realistic bury/playing/late states
  let buryState = null;
  let midTrickState = null;
  let lateHandState = null;

  for (let seed = 1001; seed < 1200; seed++) {
    const rng = createSeededRng(seed);
    let state = startNewHand({
      players,
      rules,
      dealerSeat: 0,
      handNumber: 1,
      scores: [0, 0, 0, 0, 0],
      doublerMultiplier: 1,
      rng,
    });

    while (state.phase !== 'hand-over') {
      const s = state.turnSeat;
      if (state.phase === 'picking') {
        // Force seat 1 to pick to guarantee a partner hand
        state = applyPickDecision(state, s, s === 1);
      } else if (state.phase === 'burying') {
        if (!buryState) buryState = state;
        state = applyBury(state, s, chooseBury(state, s, hardPersonality, rng));
      } else if (state.phase === 'calling') {
        state = applyCallDecision(state, s, chooseCallOption(state, s, hardPersonality));
      } else if (state.phase === 'cracking') {
        state = applyCrackDecision(state, s, decideCrack(state, s, hardPersonality));
      } else if (state.phase === 'playing') {
        if (
          !midTrickState &&
          state.completedTricks.length === 1 &&
          state.currentTrick.plays.length === 2
        ) {
          midTrickState = state;
        }
        state = applyPlayCard(state, s, choosePlayCard(state, s, hardPersonality, rng));
      } else if (state.phase === 'trick-over') {
        state = advanceAfterTrick(state);
        if (!lateHandState && state.completedTricks.length >= 4) {
          lateHandState = state;
        }
      }
    }

    if (buryState && midTrickState && lateHandState) break;
  }

  assert.ok(buryState, 'Failed to build buryState fixture');
  assert.ok(midTrickState, 'Failed to build midTrickState fixture');
  assert.ok(lateHandState, 'Failed to build lateHandState fixture');

  const midLegal = getLegalPlays(midTrickState, midTrickState.turnSeat);
  const midPlayCardId = midLegal[0].id;
  const midPlayAction = {
    type: 'play-card',
    seat: midTrickState.turnSeat,
    cardId: midPlayCardId,
  };

  const replayEvents = [
    {
      id: 'ev-1',
      type: 'play-card',
      seat: 1,
      trickNumber: 2,
      phase: 'playing',
      card: midTrickState.currentTrick.plays[0].card,
      delayMs: 640,
      logText: 'Seat 1 plays',
    },
    {
      id: 'ev-2',
      type: 'play-card',
      seat: 2,
      trickNumber: 2,
      phase: 'playing',
      card: midTrickState.currentTrick.plays[1].card,
      delayMs: 640,
      logText: 'Seat 2 plays',
    },
    {
      id: 'ev-3',
      type: 'play-card',
      seat: 3,
      trickNumber: 2,
      phase: 'trick-over',
      card: midLegal[0],
      delayMs: 640,
      winnerSeat: 3,
      logText: 'Seat 3 wins trick',
    },
    {
      id: 'ev-4',
      type: 'advance-trick',
      seat: 3,
      trickNumber: 2,
      phase: 'playing',
      delayMs: 1600,
    },
  ];

  const snapshot = {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: 'perf-match-1',
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: 0,
    confirmedSeat: 0,
    state: midTrickState,
    handReviewEntries: [],
    lastMoveReview: null,
    suspectsState: { handNumber: 1, byViewer: { 0: [] } },
    ratingChange: null,
    savedAt: Date.parse('2026-12-23T18:00:00Z'),
  };
  assert.equal(isValidActiveMatchSnapshot(snapshot), true, 'Snapshot fixture must be valid');

  const now = Date.parse('2026-12-23T18:00:00Z');
  const baseStats = {
    handsPlayed: 40,
    handsWon: 22,
    picks: 14,
    pickWins: 9,
    solos: 2,
    soloWins: 1,
    leastersWon: 2,
    totalPoints: 2450,
    netScore: 12,
    bestHandScore: 6,
    currentStreak: 1,
    bestStreak: 4,
    lastPlayedAt: now - 60_000,
  };
  const baseProfile = {
    id: 'google_perf_sync',
    kind: 'registered',
    displayName: 'PerfUser',
    email: 'perf@example.com',
    createdAt: now - 86_400_000,
    lastActiveAt: now - 60_000,
    linkedAccounts: [],
    stats: baseStats,
    syncVersion: 3,
  };
  const localProfile = {
    ...baseProfile,
    stats: {
      ...baseStats,
      handsPlayed: 45,
      handsWon: 25,
      picks: 16,
      pickWins: 10,
      totalPoints: 2790,
      netScore: 18,
      currentStreak: 3,
      lastPlayedAt: now,
    },
  };
  const serverProfile = {
    ...baseProfile,
    syncVersion: 4,
    stats: {
      ...baseStats,
      handsPlayed: 43,
      handsWon: 24,
      picks: 15,
      pickWins: 10,
      totalPoints: 2630,
      netScore: 15,
      currentStreak: 2,
      lastPlayedAt: now - 5_000,
    },
  };
  const baseline = createSyncBaseline({
    profile: baseProfile,
    settings: null,
    activeMatch: null,
  });

  return {
    rules,
    players,
    hardPersonality,
    buryState,
    midTrickState,
    lateHandState,
    midPlayCardId,
    midPlayAction,
    replayEvents,
    snapshot,
    syncInput: {
      baseline,
      localProfile,
      localSettings: null,
      localActiveMatch: snapshot,
      serverProfile,
      serverSettings: null,
      serverActiveMatch: null,
    },
  };
}

function runSingleHand(rules, players, seed) {
  const rng = createSeededRng(seed);
  let state = startNewHand({
    players,
    rules,
    dealerSeat: seed % rules.playerCount,
    handNumber: 1,
    scores: [0, 0, 0, 0, 0],
    doublerMultiplier: 1,
    rng,
  });
  while (state.phase !== 'hand-over') {
    const s = state.turnSeat;
    const p = players[s].personality;
    if (state.phase === 'picking') {
      state = applyPickDecision(state, s, decidePick(state, s, p, rng));
    } else if (state.phase === 'burying') {
      state = applyBury(state, s, chooseBury(state, s, p, rng));
    } else if (state.phase === 'calling') {
      state = applyCallDecision(state, s, chooseCallOption(state, s, p));
    } else if (state.phase === 'cracking') {
      state = applyCrackDecision(state, s, decideCrack(state, s, p));
    } else if (state.phase === 'playing') {
      state = applyPlayCard(state, s, choosePlayCard(state, s, p, rng));
    } else if (state.phase === 'trick-over') {
      state = advanceAfterTrick(state);
    }
  }
  const sum = state.lastHandResult.seatDeltas.reduce((a, b) => a + b, 0);
  if (sum !== 0) {
    throw new Error(`Non-zero-sum hand detected on seed ${seed}: ${sum}`);
  }
  return sum;
}

async function main() {
  const f = buildFixtures();
  const rngPlay = createSeededRng(4242);
  const rngBury = createSeededRng(9999);
  let simSeed = 10000;
  let sink = null;

  const bench = new Bench({
    warmup: true,
    warmupIterations: IS_QUICK ? 5 : 15,
    warmupTime: IS_QUICK ? 50 : 100,
    time: IS_QUICK ? 180 : 400,
    throws: true,
  });

  bench
    .add('startNewHand_5p', () => {
      sink = startNewHand({
        players: f.players,
        rules: f.rules,
        dealerSeat: 0,
        handNumber: 1,
        scores: [0, 0, 0, 0, 0],
        doublerMultiplier: 1,
        rng: rngPlay,
      });
    })
    .add('getLegalPlays_5p', () => {
      sink = getLegalPlays(f.midTrickState, f.midTrickState.turnSeat);
    })
    .add('applyPlayCard_5p', () => {
      sink = applyPlayCard(f.midTrickState, f.midTrickState.turnSeat, f.midPlayCardId);
    })
    .add('choosePlayCard_hard_5p', () => {
      sink = choosePlayCard(f.midTrickState, f.midTrickState.turnSeat, f.hardPersonality, rngPlay);
    })
    .add('chooseBury_hard_5p', () => {
      sink = chooseBury(f.buryState, f.buryState.turnSeat, f.hardPersonality, rngBury);
    })
    .add('getStrategicAdvice_5p', () => {
      sink = getStrategicAdvice(f.midTrickState, f.midTrickState.turnSeat);
    })
    .add('evaluateHumanDecision_5p', () => {
      sink = evaluateHumanDecision(f.midTrickState, f.midPlayAction);
    })
    .add('analyzeSuspicionThroughTrick_5p', () => {
      sink = analyzeSuspicionThroughTrick(f.lateHandState, 4, 0);
    })
    .add('sanitizeOnlineGameState_5p', () => {
      sink = sanitizeOnlineGameState(f.midTrickState, 0);
    })
    .add('buildOnlineReplayFrames_5p', () => {
      sink = buildOnlineReplayFrames(
        f.replayEvents,
        { trickNumber: 2, plays: [], phase: 'playing', winnerSeat: null },
        0,
      );
    })
    .add('isValidActiveMatchSnapshot', () => {
      sink = isValidActiveMatchSnapshot(f.snapshot);
    })
    .add('reconcileProfileConflict', () => {
      sink = reconcileProfileConflict(f.syncInput);
    })
    .add('fullHandSim_5p_club', () => {
      simSeed += 1;
      sink = runSingleHand(f.rules, f.players, simSeed);
    });

  await bench.run();
  assert.notEqual(sink, undefined);

  const metrics = {};
  const directions = {};
  const taskDetails = [];

  for (const task of bench.tasks) {
    const res = task.result;
    if (res.state !== 'completed') {
      throw new Error(`Benchmark task "${task.name}" did not complete (state=${res.state})`);
    }
    const opsSec = Number(res.throughput.mean.toFixed(1));
    const meanMs = Number(res.latency.mean.toFixed(5));
    const p50Ms = Number(res.latency.p50.toFixed(5));
    const p75Ms = Number(res.latency.p75.toFixed(5));
    const p99Ms = Number(res.latency.p99.toFixed(5));
    const rmePct = Number(res.latency.rme.toFixed(2));

    metrics[`${task.name}_opsSec`] = opsSec;
    metrics[`${task.name}_p50Ms`] = p50Ms;
    metrics[`${task.name}_p99Ms`] = p99Ms;
    directions[`${task.name}_opsSec`] = 'higher';
    directions[`${task.name}_p50Ms`] = 'lower';
    directions[`${task.name}_p99Ms`] = 'lower';

    taskDetails.push({
      name: task.name,
      opsSec,
      meanMs,
      p50Ms,
      p75Ms,
      p99Ms,
      rmePct,
      samplesCount: res.latency.samplesCount,
    });
  }

  const budgets = loadBudgets(BUDGETS_PATH);
  const evaluation = evaluateBudgets(metrics, budgets.engine);

  const report = {
    suite: 'engine',
    timestamp: new Date().toISOString(),
    mode: IS_QUICK ? 'quick' : 'full',
    nodeVersion: process.version,
    library: 'tinybench',
    passed: evaluation.passed,
    metrics,
    directions,
    tasks: taskDetails,
    budgets: evaluation,
  };

  writeJsonReport(REPORT_PATH, report);

  console.log(`\n=== Engine & AI Microbenchmarks (tinybench, ${report.mode}) ===`);
  console.log(
    renderMarkdownTable(
      ['Benchmark', 'ops/sec', 'p50', 'p99', 'RME', 'Samples'],
      taskDetails.map((t) => [
        t.name,
        formatNumber(t.opsSec),
        formatMs(t.p50Ms),
        formatMs(t.p99Ms),
        `±${t.rmePct}%`,
        t.samplesCount,
      ]),
    ),
  );
  console.log(`Report written: ${REPORT_PATH}`);

  if (!evaluation.passed) {
    console.error('\n[perf:engine] FAILED budget checks:');
    for (const f of evaluation.failures) {
      console.error(`  - ${f.label}: ${f.reason}`);
    }
    process.exit(1);
  }
  console.log('\n[perf:engine] PASS');
}

main().catch((err) => {
  console.error('[perf:engine] Error:', err);
  process.exit(1);
});
