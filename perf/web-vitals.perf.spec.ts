import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { createDefaultPlayers } from '../src/engine/ai';
import { createSeededRng } from '../src/engine/cards';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  isValidActiveMatchSnapshot,
  type ActiveMatchSnapshot,
} from '../src/engine/matchSession';
import {
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
  getLegalPlays,
  startNewHand,
} from '../src/engine/rules';

async function seedTrickOneAndResume(page: Page) {
  const players = createDefaultPlayers(5);
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5 as const,
    allowCracking: false,
    allowUnknown: false,
  };
  let state = startNewHand({
    handNumber: 6,
    dealerSeat: 4,
    players,
    rules,
    rng: createSeededRng(20261231),
  });
  if (state.phase === 'picking') {
    state = applyPickDecision(state, state.turnSeat, false);
  }
  if (state.phase === 'picking') {
    state = applyPickDecision(state, state.turnSeat, true);
  }
  if (state.phase === 'burying' && state.pickerSeat !== null) {
    const hand = state.hands[state.pickerSeat];
    state = applyBury(state, state.pickerSeat, [hand[hand.length - 1].id, hand[hand.length - 2].id]);
  }
  if (state.phase === 'calling' && state.pickerSeat !== null) {
    const opts = getCallableOptions(state.hands[state.pickerSeat], state.rules, state.buried);
    state = applyCallDecision(state, state.pickerSeat, opts[0]);
  }
  while (state.phase === 'cracking') {
    state = applyCrackDecision(state, state.turnSeat, false);
  }
  if (state.phase === 'playing' && state.turnSeat === 0) {
    const legal = getLegalPlays(state, 0);
    if (legal[0]) state = applyPlayCard(state, 0, legal[0].id);
  }

  const snapshot: ActiveMatchSnapshot = {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: 'perf_trick1_5p_h6',
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: 0,
    state,
    handReviewEntries: [],
    lastMoveReview: null,
    suspectsState: { handNumber: 6, byViewer: {} },
    ratingChange: null,
    savedAt: Date.now(),
  };
  if (!isValidActiveMatchSnapshot(snapshot)) {
    throw new Error('Failed to build valid ActiveMatchSnapshot for perf test');
  }

  await page.evaluate(
    ({ matchKey, matchValue, settingsValue }) => {
      localStorage.setItem(matchKey, matchValue);
      localStorage.setItem('sheepshead_club_settings_v1', settingsValue);
    },
    {
      matchKey: 'sheepshead_club_active_match_v1',
      matchValue: JSON.stringify(snapshot),
      settingsValue: JSON.stringify({
        settingsVersion: 2,
        rules,
        players,
        autoAdvanceTricks: true,
        animationSpeed: 'fast',
        disabledRuleReminders: ['leaster', 'doubler', 'crack', 'recrack', 'going-alone', 'call-ten', 'unknown'],
        showLeasterRules: false,
        showBotBanter: false,
      }),
    },
  );
  await page.goto('/play?mode=solo-bots&resume=1', { waitUntil: 'load' });
}

interface PerfShiftEntry {
  startTime: number;
  value: number;
  sources: string[];
}

interface PerfWindowMetrics {
  fcp: number | null;
  lcp: number | null;
  cls: number;
  longTaskCount: number;
  tbtMs: number;
  maxInteractionMs: number;
  shifts: PerfShiftEntry[];
}

interface CdpSummary {
  jsHeapUsedBytes: number;
  nodes: number;
  layoutCount: number;
  recalcStyleCount: number;
  scriptDurationSec: number;
  taskDurationSec: number;
}

interface RafFpsSummary {
  avgFps: number;
  p95FrameMs: number;
  droppedFramesPct: number;
  frameCount: number;
}

declare global {
  interface Window {
    __perfMetrics?: PerfWindowMetrics;
  }
}

const IS_QUICK = process.env.PERF_QUICK === '1';
const IS_LIVE = process.env.PERF_LIVE === '1' || Boolean(process.env.PERF_BASE_URL?.trim());

async function installPerfObservers(page: Page) {
  await page.addInitScript(() => {
    const state: PerfWindowMetrics = {
      fcp: null,
      lcp: null,
      cls: 0,
      longTaskCount: 0,
      tbtMs: 0,
      maxInteractionMs: 0,
      shifts: [],
    };
    window.__perfMetrics = state;

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === 'first-contentful-paint') {
            state.fcp = entry.startTime;
          }
        }
      }).observe({ type: 'paint', buffered: true });
    } catch {
      // Unsupported observer type
    }

    try {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        if (entries.length > 0) {
          state.lcp = entries[entries.length - 1].startTime;
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {
      // Unsupported observer type
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & {
            hadRecentInput?: boolean;
            value?: number;
            sources?: { node?: Element | null }[];
          };
          if (!shift.hadRecentInput && typeof shift.value === 'number') {
            state.cls += shift.value;
            const sources = (shift.sources || [])
              .map((s) => {
                const el = s.node;
                if (!el) return 'null';
                const tid = el.getAttribute('data-testid');
                return tid ? `[data-testid=${tid}]` : el.tagName.toLowerCase();
              })
              .slice(0, 4);
            state.shifts.push({
              startTime: Math.round(entry.startTime),
              value: Number(shift.value.toFixed(4)),
              sources,
            });
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      // Unsupported observer type
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.longTaskCount += 1;
          state.tbtMs += Math.max(0, entry.duration - 50);
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch {
      // Unsupported observer type
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > state.maxInteractionMs) {
            state.maxInteractionMs = entry.duration;
          }
        }
      }).observe({ type: 'event', buffered: true });
    } catch {
      // Unsupported observer type
    }
  });
}

async function readWindowPerf(page: Page): Promise<PerfWindowMetrics> {
  return page.evaluate(() => {
    const m = window.__perfMetrics;
    return {
      fcp: m?.fcp ?? null,
      lcp: m?.lcp ?? null,
      cls: m?.cls ?? 0,
      longTaskCount: m?.longTaskCount ?? 0,
      tbtMs: m?.tbtMs ?? 0,
      maxInteractionMs: m?.maxInteractionMs ?? 0,
      shifts: m?.shifts ? [...m.shifts] : [],
    };
  });
}

async function readNavigationTiming(page: Page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (!nav) {
      return { ttfbMs: 0, domContentLoadedMs: 0, loadMs: 0, transferBytes: 0 };
    }
    return {
      ttfbMs: Math.max(0, nav.responseStart - nav.requestStart),
      domContentLoadedMs: Math.max(0, nav.domContentLoadedEventEnd - nav.startTime),
      loadMs: Math.max(0, nav.loadEventEnd - nav.startTime),
      transferBytes: nav.transferSize || 0,
    };
  });
}

async function readCdpMetrics(cdp: CDPSession): Promise<CdpSummary> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = new Map<string, number>();
  for (const m of metrics) map.set(m.name, m.value);
  return {
    jsHeapUsedBytes: map.get('JSHeapUsedSize') ?? 0,
    nodes: map.get('Nodes') ?? 0,
    layoutCount: map.get('LayoutCount') ?? 0,
    recalcStyleCount: map.get('RecalcStyleCount') ?? 0,
    scriptDurationSec: map.get('ScriptDuration') ?? 0,
    taskDurationSec: map.get('TaskDuration') ?? 0,
  };
}

async function measureRafFps(page: Page, durationMs: number): Promise<RafFpsSummary> {
  return page.evaluate(async (ms: number) => {
    const deltas: number[] = [];
    const start = performance.now();
    let prev = start;

    await new Promise<void>((resolve) => {
      function tick(now: number) {
        const dt = now - prev;
        if (dt > 0 && dt < 2000) {
          deltas.push(dt);
        }
        prev = now;
        if (now - start >= ms) {
          resolve();
          return;
        }
        window.requestAnimationFrame(tick);
      }
      window.requestAnimationFrame(tick);
    });

    if (deltas.length === 0) {
      return { avgFps: 0, p95FrameMs: 0, droppedFramesPct: 100, frameCount: 0 };
    }
    const elapsed = deltas.reduce((s, d) => s + d, 0);
    const avgFps = elapsed > 0 ? (deltas.length / elapsed) * 1000 : 0;
    const sorted = [...deltas].sort((a, b) => a - b);
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    const dropped = deltas.filter((d) => d > 33.4).length;

    return {
      avgFps: Number(avgFps.toFixed(1)),
      p95FrameMs: Number(sorted[p95Idx].toFixed(1)),
      droppedFramesPct: Number(((dropped / deltas.length) * 100).toFixed(1)),
      frameCount: deltas.length,
    };
  }, durationMs);
}

test.describe.serial('Web Core Web Vitals, Interaction Latency, FPS & Heap', () => {
  test('desktop 1280x800: cold load CWV, play launch, and trick-play FPS', async ({
    page,
    context,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installPerfObservers(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');

    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByTestId('home-play-cta')).toBeVisible();
    await page.waitForTimeout(400);

    const nav = await readNavigationTiming(page);
    const loadVitals = await readWindowPerf(page);
    const lobbyCdp = await readCdpMetrics(cdp);

    // Navigate to New Game hub, then measure Play launch interaction latency
    await page.getByTestId('home-play-cta').click();
    await expect(page.getByTestId('new-game-start-btn')).toBeVisible();
    const tLaunch = Date.now();
    await page.getByTestId('new-game-start-btn').click();
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();
    await expect(page.getByTestId('play-hand-fan')).toBeVisible();
    const playLaunchMs = Date.now() - tLaunch;

    // Seed active trick play and wait until Trick 1 renders before measuring trick-play CLS & FPS
    await seedTrickOneAndResume(page);
    const felt = page.getByTestId('play-felt-oval');
    await expect
      .poll(async () => ((await felt.textContent()) || '').toUpperCase(), {
        timeout: 20_000,
        intervals: [100],
      })
      .toMatch(/TRICK\s+1\//);

    const beforeTrickPlay = await readWindowPerf(page);
    const fps = await measureRafFps(page, IS_QUICK ? 1200 : 1800);
    const afterTrickVitals = await readWindowPerf(page);
    const playCdp = await readCdpMetrics(cdp);
    const trickPlayCls = Number(Math.max(0, afterTrickVitals.cls - beforeTrickPlay.cls).toFixed(4));
    const trickPlayShifts = afterTrickVitals.shifts.slice(beforeTrickPlay.shifts.length);
    if (trickPlayCls > 0.01) {
      console.log(
        `[perf:web] desktop trick-play shifts (${trickPlayShifts.length}):`,
        JSON.stringify(trickPlayShifts),
      );
    }

    const metrics: Record<string, number> = {
      desktop_ttfbMs: Number(nav.ttfbMs.toFixed(1)),
      desktop_fcpMs: Number((loadVitals.fcp ?? 0).toFixed(1)),
      desktop_lcpMs: Number((loadVitals.lcp ?? loadVitals.fcp ?? 0).toFixed(1)),
      desktop_cls: Number(loadVitals.cls.toFixed(4)),
      desktop_tbtMs: Number(loadVitals.tbtMs.toFixed(1)),
      desktop_playLaunchMs: playLaunchMs,
      desktop_trickPlayFps: fps.avgFps,
      desktop_trickPlayP95FrameMs: fps.p95FrameMs,
      desktop_trickPlayCls: trickPlayCls,
      desktop_domNodes: playCdp.nodes,
      desktop_jsHeapBytes: playCdp.jsHeapUsedBytes,
    };

    await testInfo.attach('perf-data', {
      contentType: 'application/json',
      body: JSON.stringify({
        section: 'desktop',
        metrics,
        details: { nav, loadVitals, lobbyCdp, playCdp, fps, trickPlayCls, trickPlayShifts },
      }),
    });

    await cdp.detach();
  });

  test('mobile 384x735 (4x CPU throttle): cold load CWV, menu latency, and trick-play FPS', async ({
    page,
    context,
  }, testInfo) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await installPerfObservers(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

    try {
      await page.goto('/', { waitUntil: 'load' });
      await expect(page.getByTestId('home-play-cta')).toBeVisible();
      await page.waitForTimeout(500);

      const nav = await readNavigationTiming(page);
      const loadVitals = await readWindowPerf(page);

      await page.getByTestId('home-play-cta').click();
      await expect(page.getByTestId('new-game-start-btn')).toBeVisible();
      const tLaunch = Date.now();
      await page.getByTestId('new-game-start-btn').click();
      await expect(page.getByTestId('play-felt-oval')).toBeVisible();
      await expect(page.getByTestId('play-hand-fan')).toBeVisible();
      const playLaunchMs = Date.now() - tLaunch;

      const tMenu = Date.now();
      await page.getByRole('button', { name: /Open table menu/i }).click();
      await expect(page.getByText('TABLE OPTIONS')).toBeVisible();
      const menuOpenMs = Date.now() - tMenu;

      await page.getByRole('button', { name: 'Close menu' }).click();
      await expect(page.getByText('TABLE OPTIONS')).toHaveCount(0);

      await seedTrickOneAndResume(page);
      const felt = page.getByTestId('play-felt-oval');
      await expect
        .poll(async () => ((await felt.textContent()) || '').toUpperCase(), {
          timeout: 25_000,
          intervals: [120],
        })
        .toMatch(/TRICK\s+1\//);

      const fps = await measureRafFps(page, IS_QUICK ? 1200 : 1800);
      const playCdp = await readCdpMetrics(cdp);

      const metrics: Record<string, number> = {
        mobile_ttfbMs: Number(nav.ttfbMs.toFixed(1)),
        mobile_fcpMs: Number((loadVitals.fcp ?? 0).toFixed(1)),
        mobile_lcpMs: Number((loadVitals.lcp ?? loadVitals.fcp ?? 0).toFixed(1)),
        mobile_cls: Number(loadVitals.cls.toFixed(4)),
        mobile_tbtMs: Number(loadVitals.tbtMs.toFixed(1)),
        mobile_playLaunchMs: playLaunchMs,
        mobile_menuOpenMs: menuOpenMs,
        mobile_trickPlayFps: fps.avgFps,
        mobile_trickPlayP95FrameMs: fps.p95FrameMs,
        mobile_domNodes: playCdp.nodes,
        mobile_jsHeapBytes: playCdp.jsHeapUsedBytes,
      };

      await testInfo.attach('perf-data', {
        contentType: 'application/json',
        body: JSON.stringify({
          section: 'mobile',
          metrics,
          details: { nav, loadVitals, playCdp, fps },
        }),
      });
    } finally {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
      await cdp.detach().catch(() => {});
    }
  });

  test('multi-route navigation: heap and DOM node leak check', async ({
    page,
    context,
  }, testInfo) => {
    test.skip(IS_LIVE, 'Multi-route leak soak runs locally to avoid hammering live Cloud Run');

    await page.setViewportSize({ width: 1280, height: 800 });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    const routes = [
      '/',
      '/new-game',
      '/play?mode=solo-bots&fresh=1',
      '/settings',
      '/training',
      '/multiplayer',
      '/',
    ];

    async function runCycle() {
      for (const route of routes) {
        await page.goto(route, { waitUntil: 'load' });
        await page.waitForTimeout(150);
      }
    }

    // Warmup cycle to populate caches/lazy chunks before baseline
    await runCycle();
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(150);
    const baseline = await readCdpMetrics(cdp);

    const measuredCycles = IS_QUICK ? 2 : 3;
    for (let i = 0; i < measuredCycles; i++) {
      await runCycle();
    }
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(150);
    const final = await readCdpMetrics(cdp);

    const heapGrowthBytes = Math.max(0, Math.round(final.jsHeapUsedBytes - baseline.jsHeapUsedBytes));
    const nodeGrowth = Math.max(0, Math.round(final.nodes - baseline.nodes));

    await testInfo.attach('perf-data', {
      contentType: 'application/json',
      body: JSON.stringify({
        section: 'navLeak',
        metrics: {
          navLeak_heapGrowthBytes: heapGrowthBytes,
          navLeak_nodeGrowth: nodeGrowth,
        },
        details: { measuredCycles, baseline, final },
      }),
    });

    await cdp.detach();
  });
});
