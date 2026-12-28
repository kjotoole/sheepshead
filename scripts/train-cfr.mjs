/**
 * Offline Counterfactual Regret Minimization Plus (CFR+) trainer for Sheepshead.
 *
 * Trains compact equilibrium strategy & counterfactual EV tables for:
 *  1. Pick / Pass (position-aware across 5P Called Ace, 5P J♦, 5P J♦-holder, and 3P)
 *  2. Go-Alone vs. Partner calling (5P Called Ace, Unknown-only, and J♦)
 *  3. Crack / Recrack (5P Called Ace, 5P J♦, and 3P)
 *
 * Outputs `src/engine/cfrTables.ts` (compact, zero-dependency, < 10 KB raw).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_PATH = path.join(ROOT_DIR, 'src', 'engine', 'cfrTables.ts');

const require = createRequire(import.meta.url);
const {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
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
  evaluateHandStrength,
  makePersonality,
} = require('../.test-dist/engine/ai.js');
const { createSeededRng } = require('../.test-dist/engine/cards.js');

const SEED = 20261228;
const PICK_DEALS_5P_CA = 10000;
const PICK_DEALS_5P_JD = 8000;
const PICK_DEALS_3P = 6000;
const CRACK_DEALS_5P_CA = 8000;
const CRACK_DEALS_5P_JD = 6000;
const CRACK_DEALS_3P = 5000;

const ROLLOUT_PERSONA = makePersonality('balanced', 'hard');

function createCfrTracker() {
  /** @type {Map<string, { r0: number; r1: number; s0: number; s1: number; v0: number; v1: number; n: number }>} */
  const map = new Map();

  function ensure(key) {
    let e = map.get(key);
    if (!e) {
      e = { r0: 0, r1: 0, s0: 0, s1: 0, v0: 0, v1: 0, n: 0 };
      map.set(key, e);
    }
    return e;
  }

  /**
   * Action 0 = passive (pass / partner / no-crack)
   * Action 1 = active (pick / alone / crack)
   */
  function update(key, val0, val1) {
    const e = ensure(key);
    const posR0 = e.r0 > 0 ? e.r0 : 0;
    const posR1 = e.r1 > 0 ? e.r1 : 0;
    const sum = posR0 + posR1;
    const sigma0 = sum > 0 ? posR0 / sum : 0.5;
    const sigma1 = sum > 0 ? posR1 / sum : 0.5;
    const u = sigma0 * val0 + sigma1 * val1;

    // CFR+ regret floor at 0
    e.r0 = Math.max(0, e.r0 + (val0 - u));
    e.r1 = Math.max(0, e.r1 + (val1 - u));

    // Linear CFR+ strategy averaging
    const w = e.n + 1;
    e.s0 += w * sigma0;
    e.s1 += w * sigma1;
    e.v0 += val0;
    e.v1 += val1;
    e.n += 1;
  }

  function exportCompact(minSamples = 12) {
    const out = {};
    const keys = Array.from(map.keys()).sort();
    for (const k of keys) {
      const e = map.get(k);
      if (!e || e.n < minSamples) continue;
      const sSum = e.s0 + e.s1;
      const prob = sSum > 0 ? e.s1 / sSum : 0.5;
      const evDiff = (e.v1 - e.v0) / e.n;
      out[k] = [
        Number(prob.toFixed(3)),
        Number(evDiff.toFixed(3)),
        e.n,
      ];
    }
    return out;
  }

  return { update, exportCompact, size: () => map.size };
}

function playout(state, seat, rng) {
  let sim = state;
  let guard = 0;
  while (sim.phase !== 'hand-over' && guard < 180) {
    guard++;
    const s = sim.turnSeat;
    if (sim.phase === 'picking') {
      sim = applyPickDecision(sim, s, decidePick(sim, s, ROLLOUT_PERSONA, rng));
    } else if (sim.phase === 'burying') {
      sim = applyBury(sim, s, chooseBury(sim, s, ROLLOUT_PERSONA, rng));
    } else if (sim.phase === 'calling') {
      sim = applyCallDecision(sim, s, chooseCallOption(sim, s, ROLLOUT_PERSONA));
    } else if (sim.phase === 'cracking') {
      sim = applyCrackDecision(sim, s, decideCrack(sim, s, ROLLOUT_PERSONA));
    } else if (sim.phase === 'playing') {
      const legal = getLegalPlays(sim, s);
      if (legal.length === 0) break;
      const cardId = legal.length === 1 ? legal[0].id : choosePlayCard(sim, s, ROLLOUT_PERSONA, rng);
      sim = applyPlayCard(sim, s, cardId);
    } else if (sim.phase === 'trick-over') {
      sim = advanceAfterTrick(sim);
    }
  }
  return sim.lastHandResult?.seatDeltas[seat] ?? 0;
}

function clampScoreBucket(score) {
  return Math.round(score / 5) * 5;
}

function trainPickAndSolo(mode, deals, rules, players, rng, pickTracker, soloTracker) {
  const isJD = rules.partnerRule === 'jack-of-diamonds';
  for (let d = 0; d < deals; d++) {
    let state = startNewHand({
      players,
      rules,
      dealerSeat: d % rules.playerCount,
      handNumber: d + 1,
      scores: Array(rules.playerCount).fill(0),
      doublerMultiplier: 1,
      rng,
    });

    let steps = 0;
    while (state.phase === 'picking' && steps < rules.playerCount) {
      const seat = state.turnSeat;
      const hand = state.hands[seat];
      const ev = evaluateHandStrength(hand, rules.playerCount);
      const pos = state.passedSeats.length;
      const hasJD = isJD && hand.some((c) => c.id === 'J-diamonds');
      const modeKey = hasJD ? '5p-jd-hasJD' : mode;
      const scoreB = clampScoreBucket(ev.score);

      // Only branch hands in the informative decision band to keep training crisp & fast
      if (ev.score >= 30 && ev.score <= 100) {
        const pickBranch = applyPickDecision(state, seat, true);
        const passBranch = applyPickDecision(state, seat, false);
        const vPick = playout(pickBranch, seat, rng);
        const vPass = playout(passBranch, seat, rng);
        pickTracker.update(`${modeKey}|${pos}|${scoreB}`, vPass, vPick);

        // Also train Go-Alone vs Partner CFR+ on 5P hands where both are legal
        if (rules.playerCount === 5 && ev.queenCount >= 1 && ev.trumpCount >= 3) {
          const buried = chooseBury(pickBranch, seat, ROLLOUT_PERSONA, rng);
          const afterBury = applyBury(pickBranch, seat, buried);
          if (afterBury.phase === 'calling') {
            const opts = getCallableOptions(afterBury.hands[seat], afterBury.rules, afterBury.buried);
            const aloneOpt = opts.find((o) => o.type === 'alone');
            const partnerOpts = opts.filter((o) => o.type !== 'alone');
            if (aloneOpt && partnerOpts.length > 0) {
              const bestPartner = chooseCallOption(afterBury, seat, {
                ...ROLLOUT_PERSONA,
                goAloneTendency: 0,
              });
              if (bestPartner.type !== 'alone') {
                const isUnknownOnly = partnerOpts.every((o) => o.type === 'call' && o.isUnknown);
                const sMode = isUnknownOnly ? '5p-ca-unknown' : '5p-ca';
                const qB = Math.min(3, Math.max(0, ev.queenCount));
                const tB = Math.min(6, Math.max(3, ev.trumpCount));
                const hasQC = afterBury.hands[seat].some((c) => c.id === 'Q-clubs') ? 1 : 0;
                const vAlone = playout(applyCallDecision(afterBury, seat, aloneOpt), seat, rng);
                const vPartner = playout(applyCallDecision(afterBury, seat, bestPartner), seat, rng);
                soloTracker.update(`${sMode}|${qB}|${hasQC}|${tB}`, vPartner, vAlone);
              }
            }
          }
        }
      }

      // Advance real deal along baseline policy
      state = applyPickDecision(state, seat, decidePick(state, seat, ROLLOUT_PERSONA, rng));
      steps++;
    }
  }
}

function trainCracking(mode, deals, rules, players, rng, crackTracker) {
  for (let d = 0; d < deals; d++) {
    let state = startNewHand({
      players,
      rules,
      dealerSeat: d % rules.playerCount,
      handNumber: d + 1,
      scores: Array(rules.playerCount).fill(0),
      doublerMultiplier: 1,
      rng,
    });

    while (state.phase !== 'cracking' && state.phase !== 'playing' && state.phase !== 'hand-over') {
      const s = state.turnSeat;
      if (state.phase === 'picking') {
        state = applyPickDecision(state, s, decidePick(state, s, ROLLOUT_PERSONA, rng));
      } else if (state.phase === 'burying') {
        state = applyBury(state, s, chooseBury(state, s, ROLLOUT_PERSONA, rng));
      } else if (state.phase === 'calling') {
        state = applyCallDecision(state, s, chooseCallOption(state, s, ROLLOUT_PERSONA));
      } else {
        break;
      }
    }

    while (state.phase === 'cracking') {
      const s = state.turnSeat;
      const isRecrack = s === state.pickerSeat;
      const isSecretPartner = !isRecrack && !state.goingAlone && s === state.partnerSeat;
      if (!isSecretPartner) {
        const hand = state.hands[s];
        const ev = evaluateHandStrength(hand, rules.playerCount);
        if (ev.queenCount >= 2 && ev.trumpCount >= 3) {
          const qB = Math.min(3, ev.queenCount);
          const tB = Math.min(6, ev.trumpCount);
          const hasQC = hand.some((c) => c.id === 'Q-clubs') ? 1 : 0;
          const vNo = playout(applyCrackDecision(state, s, false), s, rng);
          const vYes = playout(applyCrackDecision(state, s, true), s, rng);
          crackTracker.update(`${mode}|${isRecrack ? 1 : 0}|${qB}|${hasQC}|${tB}`, vNo, vYes);
        }
      }
      state = applyCrackDecision(state, s, decideCrack(state, s, ROLLOUT_PERSONA));
    }
  }
}

function main() {
  const t0 = Date.now();
  const rng = createSeededRng(SEED);
  const pickTracker = createCfrTracker();
  const soloTracker = createCfrTracker();
  const crackTracker = createCfrTracker();

  const rules5CA = { ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'called-ace', allowCracking: true, allowCallTen: true, allowUnknown: true };
  const rules5JD = { ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'jack-of-diamonds', allowCracking: true };
  const rules3P = { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: true };

  const players5 = createDefaultPlayers(5, 'hard');
  const players3 = createDefaultPlayers(3, 'hard');

  console.log('[train-cfr] Training 5P Called Ace pick/solo CFR+...');
  trainPickAndSolo('5p-ca', PICK_DEALS_5P_CA, rules5CA, players5, rng, pickTracker, soloTracker);
  console.log('[train-cfr] Training 5P Jack of Diamonds pick CFR+...');
  trainPickAndSolo('5p-jd', PICK_DEALS_5P_JD, rules5JD, players5, rng, pickTracker, soloTracker);
  console.log('[train-cfr] Training 3P pick CFR+...');
  trainPickAndSolo('3p', PICK_DEALS_3P, rules3P, players3, rng, pickTracker, soloTracker);

  console.log('[train-cfr] Training 5P Called Ace crack/recrack CFR+...');
  trainCracking('5p-ca', CRACK_DEALS_5P_CA, rules5CA, players5, rng, crackTracker);
  console.log('[train-cfr] Training 5P Jack of Diamonds crack/recrack CFR+...');
  trainCracking('5p-jd', CRACK_DEALS_5P_JD, rules5JD, players5, rng, crackTracker);
  console.log('[train-cfr] Training 3P crack/recrack CFR+...');
  trainCracking('3p', CRACK_DEALS_3P, rules3P, players3, rng, crackTracker);

  const pickTable = pickTracker.exportCompact(15);
  const soloTable = soloTracker.exportCompact(10);
  const crackTable = crackTracker.exportCompact(10);

  const totalDeals =
    PICK_DEALS_5P_CA +
    PICK_DEALS_5P_JD +
    PICK_DEALS_3P +
    CRACK_DEALS_5P_CA +
    CRACK_DEALS_5P_JD +
    CRACK_DEALS_3P;

  const ts = `/**
 * Auto-generated by \`scripts/train-cfr.mjs\` using Counterfactual Regret Minimization Plus (CFR+).
 * Each tuple is \`[equilibriumActionProb, counterfactualEvDiff, samples]\`.
 *  - Pick/Pass: action 1 = Pick, action 0 = Pass
 *  - Solo/Partner: action 1 = Go Alone, action 0 = Call Partner
 *  - Crack/Recrack: action 1 = Crack/Recrack, action 0 = Pass
 *
 * Do not edit by hand; regenerate with \`npm run train:cfr\`.
 */

export type CfrTuple = readonly [prob: number, evDiff: number, samples: number];

export type CfrPickMode = '5p-ca' | '5p-jd' | '5p-jd-hasJD' | '3p';
export type CfrSoloMode = '5p-ca' | '5p-ca-unknown' | '5p-jd';
export type CfrCrackMode = '5p-ca' | '5p-jd' | '3p';

export interface CfrLookupResult {
  prob: number;
  evDiff: number;
  samples: number;
}

export const CFR_META = {
  seed: ${SEED},
  totalDeals: ${totalDeals},
  generatedAt: '${new Date().toISOString().slice(0, 10)}',
  pickEntries: ${Object.keys(pickTable).length},
  soloEntries: ${Object.keys(soloTable).length},
  crackEntries: ${Object.keys(crackTable).length},
} as const;

export const CFR_PICK_EV: Readonly<Record<string, CfrTuple>> = ${JSON.stringify(pickTable)};

export const CFR_SOLO_EV: Readonly<Record<string, CfrTuple>> = ${JSON.stringify(soloTable)};

export const CFR_CRACK_EV: Readonly<Record<string, CfrTuple>> = ${JSON.stringify(crackTable)};

function toResult(t: CfrTuple | undefined): CfrLookupResult | null {
  return t ? { prob: t[0], evDiff: t[1], samples: t[2] } : null;
}

export function lookupCfrPick(
  mode: CfrPickMode,
  passesSoFar: number,
  handScore: number,
): CfrLookupResult | null {
  if (handScore < 28 || handScore > 102) return null;
  const maxPos = mode === '3p' ? 2 : 4;
  const pos = Math.max(0, Math.min(maxPos, passesSoFar));
  const bucket = Math.round(handScore / 5) * 5;
  return toResult(CFR_PICK_EV[\`\${mode}|\${pos}|\${bucket}\`]);
}

export function lookupCfrSolo(
  mode: CfrSoloMode,
  queenCount: number,
  hasQueenClubs: boolean,
  trumpCount: number,
): CfrLookupResult | null {
  const q = Math.max(0, Math.min(3, queenCount));
  const t = Math.max(3, Math.min(6, trumpCount));
  const qc = hasQueenClubs ? 1 : 0;
  return toResult(CFR_SOLO_EV[\`\${mode}|\${q}|\${qc}|\${t}\`]);
}

export function lookupCfrCrack(
  mode: CfrCrackMode,
  isRecrack: boolean,
  queenCount: number,
  hasQueenClubs: boolean,
  trumpCount: number,
): CfrLookupResult | null {
  const q = Math.max(2, Math.min(3, queenCount));
  const t = Math.max(3, Math.min(6, trumpCount));
  const qc = hasQueenClubs ? 1 : 0;
  return toResult(CFR_CRACK_EV[\`\${mode}|\${isRecrack ? 1 : 0}|\${q}|\${qc}|\${t}\`]);
}
`;

  fs.writeFileSync(OUT_PATH, ts, 'utf8');
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `[train-cfr] Wrote ${OUT_PATH} (${(Buffer.byteLength(ts) / 1024).toFixed(1)} KiB) in ${elapsed}s: ` +
      `pick=${Object.keys(pickTable).length}, solo=${Object.keys(soloTable).length}, crack=${Object.keys(crackTable).length}`,
  );
}

main();
