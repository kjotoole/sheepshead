# Performance Testing Suite

The Sheepshead Fold uses a **4-pillar performance testing suite** covering bundle sizes, pure engine/AI throughput, backend HTTP/multiplayer concurrency & memory, and real-browser Core Web Vitals, FPS, and heap leaks. Every pillar enforces deterministic pass/fail budgets defined in [`perf/budgets.json`](../perf/budgets.json) and writes machine-readable JSON reports to `reports/perf/`.

---

## Tool Investigation & Selection Rationale

Every tool was evaluated against this repository's constraints: pure TypeScript engine with zero RN deps, zero-dependency Node.js 22+ API on Cloud Run (`1 vCPU / 256 MiB RAM`), Expo Web SPA with `@playwright/test` already installed, and strict minimal-dependency / zero-CVE supply-chain policy (`docs/security.md`).

| Layer | Chosen Tool | Alternatives Evaluated | Why Chosen |
| --- | --- | --- | --- |
| **1. Engine & AI Microbenchmarks** | **`tinybench` v6.2.6** (MIT, **0 transitive deps**, 0 install scripts) | `Benchmark.js` (archived 2024), `Vitest bench` (pulls heavy runner/Vite tree duplicating `node:test`), `mitata` (strong diagnostics but heavier standalone focus) | Zero transitive dependencies, passes `lockfile-lint` and supply-chain checks cleanly, provides warmup, RME, p50/p75/p99, and ops/sec natively in Node 22+. |
| **2. Backend API Load, Long-Poll & Soak** | **Zero-dependency Node.js 22+ harness** (`perf/api-load.perf.mjs`) | `Autocannon` (stateless HTTP/1.1 only — cannot drive stateful room/auth flows), `Artillery` (large npm dependency tree), `k6` (requires external Go binary not installed in repo), `Clinic.js` (diagnostic profiler, not a CI gate) | Drives real stateful 5-player rooms with HMAC bearer auth, optimistic `syncVersion` profile sync, and true `POST /action` → `GET ?sinceVersion=N&waitMs=4000` long-poll wakeup timing alongside `monitorEventLoopDelay()`, `eventLoopUtilization()`, and RSS against Cloud Run's 256 MiB ceiling. |
| **3. Web Runtime, CWV, FPS & Heap** | **Existing `@playwright/test` + Chromium CDP** (`perf/web-vitals.perf.spec.ts` + `perf/web-reporter.mjs`) | `Lighthouse CI` (noisy synthetic cold-load scores, cannot drive multi-step card gameplay or measure mid-trick CLS/FPS/heap leaks) | Zero new dependencies, measures real user flows (cold load → `/play` launch → `⋯` menu → Auto-Sim trick play) under both Desktop `1280×800` and Mobile `384×735` **4× CPU throttle**, plus multi-route GC'd heap/DOM leak checks. |
| **4. Web Bundle & Asset Budgets** | **Zero-dependency Node.js `zlib` (gzip-6)** (`perf/bundle.perf.mjs`) | `source-map-explorer` / webpack analyzers (extra deps, not needed for budget gating) | Matches `deploy/nginx.conf.template` gzip compression directly; tracks initial `/` route JS, `/play` incremental chunk, largest chunk, WAV audio, images, and total `dist/` (raw & gzip). |

### Companion Native Mobile Profiling (Manual / Future)

For iOS/Android native builds (outside headless web CI):
- **Expo Atlas**: Inspect Metro bundle composition before adding heavy native packages.
- **Reassure**: Component-level React/RN render-count regression testing if UI render hot spots emerge.
- **Flashlight + Maestro**: Real-device Android FPS/CPU/RAM benchmarking during card animations.

---

## Commands

On Windows PowerShell with restricted script execution, invoke `npm.cmd` instead of `npm`.

```bash
npm run perf           # Run all 4 pillars (full mode) -> reports/perf/summary.{json,md}
npm run perf:quick     # Fast CI mode (shorter warmup/soak) -> ~24s total
npm run perf:bundle    # Pillar 4: dist/ raw & gzip-6 bundle budget audit
npm run perf:engine    # Pillar 1: Compile engine & run 13 tinybench microbenchmarks
npm run perf:api       # Pillar 2: Build server & run HTTP burst + 8x5P room/long-poll soak
npm run perf:web       # Pillar 3: Playwright CDP Web Vitals, FPS & heap leak check
npm run perf:live      # Polite read-only live Cloud Run check (requires PERF_BASE_URL)
npm run test:perf      # Unit tests for perf/perf-lib.mjs
```

### Baseline Comparison Workflow

```bash
# Save a baseline snapshot
node scripts/run-perf.mjs --save-baseline=reports/perf/baseline.json

# Compare a later run against that baseline (flags >=15% regressions, >=10% improvements)
node scripts/run-perf.mjs --compare=reports/perf/baseline.json
```

---

## Measured Local Baselines (2026-12-23, Node `v26.15.0`)

### Pillar 4 — Web Bundle & Asset Sizes (`dist/`, gzip level 6)

| Metric | Actual | Budget | Margin |
| --- | --- | --- | --- |
| Initial `/` route JS (gzip, 5 files) | **423.5 KiB** | `<= 488.3 KiB` | +13.3% |
| Initial `/` route JS (raw) | **1.51 MiB** | `<= 1.76 MiB` | +14.5% |
| `/play` route chunk (gzip) | **75.1 KiB** | `<= 89.8 KiB` | +16.4% |
| Largest single JS chunk (`entry-*.js`, gzip) | **295.1 KiB** | `<= 346.7 KiB` | +14.9% |
| Audio WAV assets (raw, 10 files) | **275.6 KiB** | `<= 341.8 KiB` | +19.4% |
| Image assets (raw) | **479.8 KiB** | `<= 566.4 KiB` | +15.3% |
| Total `dist/` (gzip, 48 files) | **1.21 MiB** | `<= 1.43 MiB` | +15.7% |
| Total `dist/` (raw) | **2.65 MiB** | `<= 3.15 MiB` | +15.7% |

### Pillar 1 — Pure Engine & AI Microbenchmarks (`tinybench`, full)

| Benchmark | ops/sec | p50 | p99 | RME | Budget (min) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `startNewHand_5p` | 538,481 | 1.8 us | 3.3 us | ±0.72% | 100,000 |
| `getLegalPlays_5p` | 11,034,486 | 0.1 us | 0.2 us | ±2.03% | 1,500,000 |
| `applyPlayCard_5p` | 7,219,746 | 0.2 us | 0.5 us | ±0.39% | 1,000,000 |
| `choosePlayCard_hard_5p` | 10,578,818 | 0.1 us | 0.2 us | ±0.37% | 1,000,000 |
| `chooseBury_hard_5p` | 1,611,741 | 0.6 us | 1.2 us | ±0.29% | 250,000 |
| `getStrategicAdvice_5p` | 7,169,728 | 0.2 us | 0.3 us | ±0.33% | 1,000,000 |
| `evaluateHumanDecision_5p` | 1,110,644 | 0.9 us | 1.6 us | ±0.32% | 200,000 |
| `analyzeSuspicionThroughTrick_5p` | 523,169 | 1.9 us | 3.6 us | ±0.31% | 100,000 |
| `sanitizeOnlineGameState_5p` | 1,436,442 | 0.7 us | 2.3 us | ±0.39% | 250,000 |
| `buildOnlineReplayFrames_5p` | 7,029,750 | 0.2 us | 0.3 us | ±0.44% | 1,000,000 |
| `isValidActiveMatchSnapshot` | 952,724 | 1.0 us | 2.4 us | ±0.24% | 180,000 |
| `reconcileProfileConflict` | 8,333,742 | 0.1 us | 0.2 us | ±0.35% | 1,000,000 |
| `fullHandSim_5p_club` | 23,786 | 39 us | 122 us | ±1.20% | 5,000 |

### Pillar 2 — Backend API Load, Long-Poll & Soak (full, 8×5P rooms)

| Workload | Throughput / Count | p50 | p95 | p99 | Errors |
| --- | --- | ---: | ---: | ---: | ---: |
| `GET /api/health` | 7,101 req/s | 2.61 ms | 5.85 ms | 6.48 ms | 0 |
| `GET /api/auth/session` | 9,725 req/s | 1.84 ms | 2.95 ms | 3.25 ms | 0 |
| `PUT /api/profile` | 8,323 req/s | 2.24 ms | 3.87 ms | 4.13 ms | 0 |
| `POST /action` (8×5P rooms, 3 hands) | 536 actions | 5.93 ms | 7.82 ms | 8.86 ms | 0 |
| Long-poll wakeup (`?sinceVersion=N&waitMs=4000`) | 1,072 wakeups | 6.06 ms | 7.97 ms | 9.19 ms | 0 |

- **Event loop delay**: p50 = `13.1 ms`, p95 = `21.5 ms`, p99 = `22.3 ms`, max = `22.7 ms`, ELU = `50.4%`
- **Memory**: RSS = **`131.07 MiB`** (budget `<= 220 MiB`, Cloud Run limit `256 MiB`), `heapUsed` = `37.13 MiB`

### Pillar 3 — Playwright CDP Web Vitals, FPS & Heap Leak Check

| Metric | Actual | Budget |
| --- | ---: | --- |
| Desktop `1280×800` LCP | **428 ms** | `<= 2.00 s` |
| Desktop CLS / TBT | **0 / 0 ms** | `<= 0.02 / <= 300 ms` |
| Desktop `/play` launch latency | **420 ms** | `<= 1.50 s` |
| Desktop Auto-Sim trick-play FPS | **60.0 fps** | `>= 45 fps` |
| Desktop trick-play CLS (from `TRICK 1/` onward) | **0.0018** | `<= 0.02` |
| Desktop Play DOM nodes | **1,482–2,291** | `<= 2,600` |
| Mobile `384×735` (4× CPU throttle) LCP | **852 ms** | `<= 3.00 s` |
| Mobile 4× CPU CLS / TBT | **0 / 255 ms** | `<= 0.02 / <= 900 ms` |
| Mobile 4× CPU `/play` launch | **497 ms** | `<= 2.50 s` |
| Mobile `⋯` menu open | **99 ms** | `<= 500 ms` |
| Mobile 4× CPU Auto-Sim FPS | **60.0 fps** | `>= 30 fps` |
| Multi-route navigation leak (3×6 routes, post-GC) | **141.8 KiB / +25 nodes** | `<= 4.00 MiB / <= 100 nodes` |

> **Key Finding During Calibration**: An initial measurement that included the pre-trick picking → burying → calling → playing phase transition showed `0.0276–0.0446` CLS (as `feltOval` switches from `nonTrickFeltMinHeight` to `feltOvalFixedHeight`). Isolating measurement strictly from `TRICK 1/` onward confirmed the zero-shift trick-play contract holds at **`0–0.0018` CLS**.

---

## Live Cloud Run Validation (`example-revision-00029`)

Measured against <https://your-service.example.run.app> via `PERF_BASE_URL=... npm run perf:live` (all 15/15 checks passed, 0 errors):

### Live Endpoint Latency

| Endpoint | p50 | p95 | Budget (p95) | Errors |
| --- | ---: | ---: | ---: | ---: |
| `GET /health` | 31.5 ms | 56.5 ms | `<= 1.00 s` | 0 |
| `GET /` | 33.8 ms | 36.8 ms | `<= 1.50 s` | 0 |
| `GET /play` | 34.1 ms | 40.2 ms | `<= 1.50 s` | 0 |
| `GET /api/health` | 37.6 ms | 41.1 ms | `<= 1.00 s` | 0 |
| `GET /api/auth/config` | 37.6 ms | 42.2 ms | `<= 1.00 s` | 0 |
| `GET /api/auth/session` | 33.9 ms | 39.8 ms | `<= 1.00 s` | 0 |

- **Static JS Compression & Cache Check**: `/_expo/static/js/web/__expo-metro-runtime-6e3724ee93cf01d4fc4eda69f1d718fc.js` → `HTTP 200`, `Content-Encoding: gzip`, `Cache-Control: public, max-age=31536000, immutable` (`1.6 KiB` on wire).

### Live Web Vitals & FPS

| Metric | Actual | Budget |
| --- | ---: | ---: |
| Live Desktop `1280×800` LCP | **636 ms** | `<= 6.00 s` |
| Live Desktop CLS | **0** | `<= 0.05` |
| Live Desktop `/play` launch | **395 ms** | `<= 4.00 s` |
| Live Desktop Auto-Sim FPS | **60.5 fps** | `>= 25 fps` |
| Live Mobile `384×735` (4× CPU throttle) LCP | **948 ms** | `<= 8.00 s` |
| Live Mobile 4× CPU CLS | **0** | `<= 0.05` |
| Live Mobile `/play` launch | **1.01 s** | `<= 5.00 s` |
| Live Mobile 4× CPU Auto-Sim FPS | **60.0 fps** | `>= 18 fps` |

---

## CI Gate & Budget Tuning

- **GitHub Actions**: [`.github/workflows/performance.yml`](../.github/workflows/performance.yml) is a reusable `workflow_call` workflow invoked by `.github/workflows/ci-cd.yml` (plus manual `workflow_dispatch`) with `permissions: contents: read` on **Node.js 26 LTS** with pinned **`npm@12.2.3`** (`.npmrc` strict defaults). It installs deps (`--ignore-scripts`), installs Playwright Chromium, runs `test:perf`, builds `web` + `server`, executes `npm run perf:quick`, appends `reports/perf/summary.md` to `$GITHUB_STEP_SUMMARY`, and uploads `reports/perf/` for 30 days.
- **Tuning `perf/budgets.json`**: Keep bundle/DOM budgets tight (~13–20% headroom) because they are deterministic. Give CPU-sensitive engine/API/web throughput budgets generous headroom (e.g., `1,000 req/s` burst floors and `50 ms` `PUT /api/profile` p95 on shared CI runners where client and server share one Node process, with 120-request quick bursts) so CI does not flake while real algorithmic or memory regressions still fail immediately.
- **Architecture Isolation**: `perf/web-vitals.perf.spec.ts` deliberately contains zero `node:*` imports so `tsconfig.json` (`expo/tsconfig.base`) never pulls Node globals into React Native code; `perf/web-reporter.mjs` handles report persistence and budget evaluation via `testInfo.attach('perf-data', ...)`.
