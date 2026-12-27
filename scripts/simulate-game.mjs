import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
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
const { createSeededRng } = require('../.test-dist/engine/cards.js');

function simulateCohort({ label, numHands, rules, players, seedOffset = 0, seat0Advisor = false }) {
  const t0 = performance.now();
  let scores = Array(rules.playerCount).fill(0);
  let picks = 0;
  let pickerWins = 0;
  let leasters = 0;
  let doublerRedeals = 0;
  let explicitAlones = 0;
  let explicitAloneWins = 0;
  let partnerCalls = 0;
  let partnerCallWins = 0;
  let blindPartnerAlones = 0;
  let buriedSelfCalls = 0;
  let cracks = 0;
  let crackPickerWins = 0;
  let schneiders = 0;
  let schwarz = 0;
  let doublerMultiplier = 1;

  for (let h = 0; h < numHands; h++) {
    const rng = createSeededRng(100000 + seedOffset + h * 7919);
    let state = startNewHand({
      players,
      rules,
      dealerSeat: h % rules.playerCount,
      handNumber: h + 1,
      scores,
      doublerMultiplier,
      rng,
    });

    let guard = 0;
    while (state.phase !== 'hand-over') {
      guard++;
      assert.ok(guard < 250, `${label}: infinite loop on hand ${h}`);
      const s = state.turnSeat;
      const p = players[s].personality;

      if (seat0Advisor && s === 0 && state.phase !== 'trick-over') {
        const advice = getStrategicAdvice(state, 0);
        assert.ok(advice?.recommendedAction, `Missing advisor recommendation in ${state.phase}`);
        const act = advice.recommendedAction;
        if (act.type === 'pick') state = applyPickDecision(state, 0, true);
        else if (act.type === 'pass') state = applyPickDecision(state, 0, false);
        else if (act.type === 'bury') state = applyBury(state, 0, act.cardIds);
        else if (act.type === 'call') state = applyCallDecision(state, 0, act.option);
        else if (act.type === 'crack') state = applyCrackDecision(state, 0, true);
        else if (act.type === 'no-crack') state = applyCrackDecision(state, 0, false);
        else if (act.type === 'play') state = applyPlayCard(state, 0, act.cardId);
        continue;
      }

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

    scores = state.scores;
    const res = state.lastHandResult;
    assert.ok(res, `${label}: missing lastHandResult`);
    assert.equal(
      res.seatDeltas.reduce((a, b) => a + b, 0),
      0,
      `${label}: non-zero-sum hand ${h}`,
    );

    doublerMultiplier = res.isDoublerRedeal ? state.doublerMultiplier : 1;

    if (res.isDoublerRedeal) {
      doublerRedeals++;
    } else if (res.isLeaster) {
      leasters++;
    } else {
      picks++;
      if (res.pickerWon) pickerWins++;
      assert.equal(res.pickerPoints + res.defenderPoints, 120, `${label}: points != 120`);

      if (state.calledPartnerCardId) {
        const buriedHasCalled = state.buried.some((c) => c.id === state.calledPartnerCardId);
        if (buriedHasCalled) buriedSelfCalls++;
      }

      if (rules.playerCount === 5) {
        if (state.goingAlone && state.calledPartnerCardId === null) {
          explicitAlones++;
          if (res.pickerWon) explicitAloneWins++;
        } else if (state.goingAlone && state.calledPartnerCardId !== null) {
          blindPartnerAlones++;
        } else {
          partnerCalls++;
          if (res.pickerWon) partnerCallWins++;
        }
      }

      if (state.crackedBySeat !== null) {
        cracks++;
        if (res.pickerWon) crackPickerWins++;
      }
      if (res.pickerPoints < 31 || res.defenderPoints < 31) schneiders++;
      if (res.pickerTricks === 0 || res.defenderTricks === 0) schwarz++;
    }
  }

  const elapsedMs = performance.now() - t0;
  return {
    label,
    numHands,
    elapsedMs: +elapsedMs.toFixed(1),
    handsPerSec: Math.round(numHands / (elapsedMs / 1000)),
    usPerHand: +((elapsedMs * 1000) / numHands).toFixed(1),
    picks,
    pickPct: +((100 * picks) / numHands).toFixed(1),
    pickerWinPct: +((100 * pickerWins) / Math.max(1, picks)).toFixed(1),
    leasters,
    doublerRedeals,
    explicitAlones,
    alonePct: +((100 * explicitAlones) / Math.max(1, picks)).toFixed(1),
    aloneWinPct: +((100 * explicitAloneWins) / Math.max(1, explicitAlones)).toFixed(1),
    partnerCalls,
    partnerWinPct: +((100 * partnerCallWins) / Math.max(1, partnerCalls)).toFixed(1),
    blindPartnerAlones,
    buriedSelfCalls,
    cracks,
    crackPickerWinPct: +((100 * crackPickerWins) / Math.max(1, cracks)).toFixed(1),
    schneiders,
    schwarz,
    scores,
  };
}

console.log('\n=== The Sheepshead Fold 20,000-Hand Monte-Carlo Simulation ===\n');

// 1. 5-Player Called Ace + Cracking (3,000 hands)
const sim5CalledAce = simulateCohort({
  label: '5P Called Ace + Crack (Club)',
  numHands: 3000,
  rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
  players: createDefaultPlayers(5, 'medium'),
  seedOffset: 1000,
});
assert.equal(sim5CalledAce.buriedSelfCalls, 0, 'Buried Ace self-calls must be 0');
assert.ok(sim5CalledAce.alonePct <= 20, `Go-alone rate (${sim5CalledAce.alonePct}%) should be realistic`);

// 2. 5-Player Jack of Diamonds + Cracking (2,000 hands)
const sim5JD = simulateCohort({
  label: '5P Jack of Diamonds + Crack',
  numHands: 2000,
  rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: true },
  players: createDefaultPlayers(5, 'medium'),
  seedOffset: 200000,
});
assert.equal(sim5JD.buriedSelfCalls, 0, 'Buried J-hearts self-calls must be 0');

// 3. 3-Player Sheepshead + Cracking & Doublers (2,000 hands)
const sim3P = simulateCohort({
  label: '3P Sheepshead (Doublers+Crack)',
  numHands: 2000,
  rules: {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 3,
    allPassRule: 'doublers',
    allowCracking: true,
  },
  players: createDefaultPlayers(3, 'medium'),
  seedOffset: 400000,
});
assert.ok(sim3P.pickerWinPct >= 55, `3P Picker win rate (${sim3P.pickerWinPct}%) too low`);

// 4. Skill Ladder Tournament: 2 Master (hard) vs 2 Club (medium) vs 1 Beginner (easy) (5,000 hands)
const ladderPlayers = [
  { seat: 0, name: 'Master-0', isHuman: false, avatar: 'M', personality: makePersonality('balanced', 'hard') },
  { seat: 1, name: 'Master-1', isHuman: false, avatar: 'M', personality: makePersonality('balanced', 'hard') },
  { seat: 2, name: 'Club-2', isHuman: false, avatar: 'C', personality: makePersonality('balanced', 'medium') },
  { seat: 3, name: 'Club-3', isHuman: false, avatar: 'C', personality: makePersonality('balanced', 'medium') },
  { seat: 4, name: 'Easy-4', isHuman: false, avatar: 'E', personality: makePersonality('balanced', 'easy') },
];
const simLadder = simulateCohort({
  label: '5P Skill Ladder (2H/2M/1E)',
  numHands: 5000,
  rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
  players: ladderPlayers,
  seedOffset: 600000,
});
const hardAvg = (simLadder.scores[0] + simLadder.scores[1]) / 2;
const medAvg = (simLadder.scores[2] + simLadder.scores[3]) / 2;
const easyAvg = simLadder.scores[4];
assert.ok(
  hardAvg > medAvg && medAvg > easyAvg,
  `Skill ladder inverted: Hard=${hardAvg}, Med=${medAvg}, Easy=${easyAvg}`,
);

// 5. Coach Advisor Live Simulation (8,000 hands)
const simAdvisor = simulateCohort({
  label: '5P Coach Advisor vs Club CPUs',
  numHands: 8000,
  rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
  players: createDefaultPlayers(5, 'medium').map((p) => ({
    ...p,
    personality: { ...p.personality, difficulty: 'medium' },
  })),
  seedOffset: 900000,
  seat0Advisor: true,
});
assert.ok(
  simAdvisor.scores[0] > 0,
  `Expected Coach Advisor Seat 0 to be profitable, got ${simAdvisor.scores[0]}`,
);

const cohorts = [sim5CalledAce, sim5JD, sim3P, simLadder, simAdvisor];
for (const c of cohorts) {
  console.log(
    `${c.label.padEnd(32)} | ${String(c.handsPerSec).padStart(6)} h/s (${c.usPerHand} us/h) | ` +
      `Pick ${c.pickPct}% (Win ${c.pickerWinPct}%) | Alone ${c.alonePct}% (Win ${c.aloneWinPct}%) | ` +
      `SelfCalls ${c.buriedSelfCalls} | Scores [${c.scores.join(', ')}]`,
  );
}
console.log(
  `\nSkill Ladder Avg Score -> Master (Hard): ${hardAvg.toFixed(1)} | Club (Med): ${medAvg.toFixed(1)} | Beginner (Easy): ${easyAvg.toFixed(1)}`,
);
console.log(`Coach Advisor Seat 0 Net Score (${simAdvisor.numHands.toLocaleString()} hands): +${simAdvisor.scores[0]}\n`);
console.log('ALL 20,000 SIMULATED HANDS PASSED ZERO-SUM, RULE & SKILL-LADDER ASSERTIONS.');
