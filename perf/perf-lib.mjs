import fs from 'node:fs';
import path from 'node:path';

/**
 * Computes descriptive statistics over a numeric sample array without mutating input.
 * Returns zeros for an empty array. Uses linear interpolation for percentiles.
 */
export function computeStats(samples) {
  const valid = Array.isArray(samples)
    ? samples.filter((v) => typeof v === 'number' && Number.isFinite(v))
    : [];
  const count = valid.length;
  if (count === 0) {
    return {
      count: 0,
      min: 0,
      max: 0,
      mean: 0,
      p50: 0,
      p75: 0,
      p95: 0,
      p99: 0,
      sd: 0,
    };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    sum += sorted[i];
  }
  const mean = sum / count;

  let sqDiffSum = 0;
  for (let i = 0; i < count; i++) {
    const d = sorted[i] - mean;
    sqDiffSum += d * d;
  }
  const sd = count > 1 ? Math.sqrt(sqDiffSum / (count - 1)) : 0;

  const percentile = (p) => {
    if (count === 1) return sorted[0];
    const rank = (p / 100) * (count - 1);
    const lo = Math.floor(rank);
    const hi = Math.ceil(rank);
    if (lo === hi) return sorted[lo];
    const weight = rank - lo;
    return sorted[lo] * (1 - weight) + sorted[hi] * weight;
  };

  return {
    count,
    min: sorted[0],
    max: sorted[count - 1],
    mean,
    p50: percentile(50),
    p75: percentile(75),
    p95: percentile(95),
    p99: percentile(99),
    sd,
  };
}

/**
 * Evaluates measured key/value metrics against an array of budget specs.
 * Each spec: { metric, max?, min?, unit?, label? }.
 * Non-finite or missing measured values fail the check.
 */
export function evaluateBudgets(measured, budgetSpecs) {
  const checks = [];
  const failures = [];

  for (const spec of budgetSpecs) {
    const { metric, max, min, unit = '', label = metric } = spec;
    const actual = measured && typeof measured === 'object' ? measured[metric] : undefined;
    const hasMax = typeof max === 'number' && Number.isFinite(max);
    const hasMin = typeof min === 'number' && Number.isFinite(min);

    let passed = true;
    let reason = null;
    let marginPct = null;

    if (typeof actual !== 'number' || !Number.isFinite(actual)) {
      passed = false;
      reason = 'missing or non-finite value';
    } else {
      if (hasMax && actual > max) {
        passed = false;
        reason = `${actual} > max ${max}${unit ? ` ${unit}` : ''}`;
      }
      if (hasMin && actual < min) {
        passed = false;
        reason = reason
          ? `${reason}; ${actual} < min ${min}${unit ? ` ${unit}` : ''}`
          : `${actual} < min ${min}${unit ? ` ${unit}` : ''}`;
      }
      if (hasMax && max > 0) {
        marginPct = ((max - actual) / max) * 100;
      } else if (hasMin && min > 0) {
        marginPct = ((actual - min) / min) * 100;
      }
    }

    const entry = {
      metric,
      label,
      actual: typeof actual === 'number' && Number.isFinite(actual) ? actual : null,
      max: hasMax ? max : null,
      min: hasMin ? min : null,
      unit,
      passed,
      marginPct: marginPct !== null ? Number(marginPct.toFixed(1)) : null,
      reason,
    };
    checks.push(entry);
    if (!passed) {
      failures.push(entry);
    }
  }

  return {
    passed: failures.length === 0,
    checks,
    failures,
  };
}

/**
 * Compares current numeric metrics against a baseline object.
 * Supports explicit direction per metric via `directions: Record<string, 'lower'|'higher'>`,
 * defaulting to `'lower'` (lower is better, e.g., ms, bytes, CLS).
 */
export function compareReports(currentMetrics, baselineMetrics, opts = {}) {
  const {
    regressionThresholdPct = 15,
    improvementThresholdPct = 10,
    directions = {},
  } = opts;

  const regressions = [];
  const improvements = [];
  const unchanged = [];

  if (!currentMetrics || !baselineMetrics) {
    return { regressions, improvements, unchanged };
  }

  for (const [metric, current] of Object.entries(currentMetrics)) {
    const baseline = baselineMetrics[metric];
    if (
      typeof current !== 'number' ||
      !Number.isFinite(current) ||
      typeof baseline !== 'number' ||
      !Number.isFinite(baseline) ||
      baseline === 0
    ) {
      continue;
    }

    const direction = directions[metric] === 'higher' ? 'higher' : 'lower';
    const rawDeltaPct = ((current - baseline) / Math.abs(baseline)) * 100;
    const isWorse =
      direction === 'lower'
        ? rawDeltaPct >= regressionThresholdPct
        : rawDeltaPct <= -regressionThresholdPct;
    const isBetter =
      direction === 'lower'
        ? rawDeltaPct <= -improvementThresholdPct
        : rawDeltaPct >= improvementThresholdPct;

    const record = {
      metric,
      direction,
      baseline,
      current,
      deltaPct: Number(rawDeltaPct.toFixed(1)),
    };

    if (isWorse) regressions.push(record);
    else if (isBetter) improvements.push(record);
    else unchanged.push(record);
  }

  return { regressions, improvements, unchanged };
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return 'n/a';
  const sign = bytes < 0 ? '-' : '';
  const abs = Math.abs(bytes);
  if (abs < 1024) return `${sign}${Math.round(abs)} B`;
  if (abs < 1024 * 1024) return `${sign}${(abs / 1024).toFixed(1)} KiB`;
  return `${sign}${(abs / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'n/a';
  if (Math.abs(ms) < 0.01 && ms !== 0) return `${(ms * 1000).toFixed(1)} us`;
  if (Math.abs(ms) < 1) return `${(ms * 1000).toFixed(0)} us`;
  if (Math.abs(ms) < 1000) return `${ms.toFixed(ms < 10 ? 2 : 1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatNumber(n, decimals = 0) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function renderMarkdownTable(headers, rows) {
  const esc = (cell) => String(cell ?? '').replaceAll('|', '\\|');
  const headerLine = `| ${headers.map(esc).join(' | ')} |`;
  const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
  const bodyLines = rows.map((row) => `| ${row.map(esc).join(' | ')} |`);
  return [headerLine, sepLine, ...bodyLines].join('\n');
}

export function writeJsonReport(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
}

export function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function loadBudgets(budgetsPath) {
  const cfg = readJsonFile(budgetsPath);
  const check = validateBudgetsConfig(cfg);
  if (!check.valid) {
    throw new Error(`Invalid budgets config at ${budgetsPath}:\n- ${check.errors.join('\n- ')}`);
  }
  return cfg;
}

const VALID_SECTIONS = ['bundle', 'engine', 'api', 'apiLive', 'web', 'webLive'];

export function validateBudgetsConfig(config) {
  const errors = [];
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return { valid: false, errors: ['Config must be a plain object'] };
  }

  for (const section of VALID_SECTIONS) {
    const specs = config[section];
    if (!Array.isArray(specs)) {
      errors.push(`Section "${section}" must be an array`);
      continue;
    }
    const seen = new Set();
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      if (!s || typeof s !== 'object') {
        errors.push(`${section}[${i}] must be an object`);
        continue;
      }
      if (typeof s.metric !== 'string' || !s.metric.trim()) {
        errors.push(`${section}[${i}].metric must be a non-empty string`);
      } else if (seen.has(s.metric)) {
        errors.push(`${section}[${i}].metric "${s.metric}" is duplicated`);
      } else {
        seen.add(s.metric);
      }

      const hasMax = s.max !== undefined;
      const hasMin = s.min !== undefined;
      if (!hasMax && !hasMin) {
        errors.push(`${section}[${i}] ("${s.metric}") must define at least one of min or max`);
      }
      if (hasMax && (typeof s.max !== 'number' || !Number.isFinite(s.max) || s.max < 0)) {
        errors.push(`${section}[${i}].max must be a non-negative finite number`);
      }
      if (hasMin && (typeof s.min !== 'number' || !Number.isFinite(s.min) || s.min < 0)) {
        errors.push(`${section}[${i}].min must be a non-negative finite number`);
      }
      if (hasMax && hasMin && s.min > s.max) {
        errors.push(`${section}[${i}] min (${s.min}) cannot exceed max (${s.max})`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
