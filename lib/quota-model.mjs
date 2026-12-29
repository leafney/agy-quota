import { formatTemplate, getMessages, normalizeLanguage } from './i18n.mjs';

const DAY_MS = 86_400_000;
const SEVEN_DAYS_MS = 7 * DAY_MS;
const EARLY_MS = 6 * 3_600_000;
const EPS = 1e-9;

export const QUOTA_RESET_SHIFT_MS = 2 * 60_000;
export const QUOTA_REBOUND_RESET_THRESHOLD = 0.05;

export function clampFraction(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : null;
}

export function formatPercent(fraction, decimalPlaces = 0, { mode = 'round' } = {}) {
  const f = clampFraction(fraction);
  if (f == null) return '--';
  const places = decimalPlaces === 1 || decimalPlaces === 2 ? decimalPlaces : 0;
  const pct = f * 100;
  if (mode === 'floor') {
    const factor = 10 ** places;
    const truncated = Math.floor(pct * factor + EPS) / factor;
    return places === 0 ? `${truncated}%` : `${truncated.toFixed(places)}%`;
  }
  if (places === 0) return `${Math.round(pct)}%`;
  return `${pct.toFixed(places)}%`;
}

export function formatQuotaPercent(fraction, decimalPlaces = 0) {
  return formatPercent(fraction, decimalPlaces, { mode: 'floor' });
}

export function formatCompactTokens(tokens) {
  const n = Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  return String(Math.round(n));
}

export function classifySidebarConversationState(summary) {
  if (!summary || typeof summary !== 'object') return 'idle';
  if (summary.killed === true || summary.annotations?.archived === true) return 'idle';
  const status = Number(summary.status || 0);
  const waiting = Array.isArray(summary.waitingSteps) && summary.waitingSteps.length > 0;
  if (waiting || status === 4) return 'waiting';
  const hasChildren = Boolean(summary.hasRunningSubagents || summary.hasActiveChildren);
  if (status === 2 || status === 3 || hasChildren || Boolean(summary.notFullyIdle)) {
    return 'running';
  }
  return 'idle';
}

export function quotaGroupMeta(group = {}, index = 0) {
  const displayName = String(group?.displayName || '').trim();
  const bucketIds = (Array.isArray(group?.buckets) ? group.buckets : [])
    .map(b => String(b?.bucketId || ''))
    .join(' ');
  const combined = `${displayName} ${bucketIds}`;
  if (/argon/i.test(combined)) {
    return { key: 'argon', shortName: 'Argon', compactName: 'Argon' };
  }
  if (/claude|gpt|openai|\b3p\b/i.test(combined)) {
    return { key: 'claude', shortName: 'Claude/GPT', compactName: 'Claude/GPT' };
  }
  if (/gemini/i.test(combined)) {
    return { key: 'gemini', shortName: 'Gemini', compactName: 'Gemini' };
  }
  const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const label = displayName || `Group ${index + 1}`;
  return { key: slug || `group-${index}`, shortName: label, compactName: label };
}

export function resolveModelQuotaGroup(modelLabel = '', groups = []) {
  let raw = String(modelLabel || '').trim();
  if (!raw) return '';
  const isOrchestrator = /^orchestrator\b/i.test(raw);
  if (isOrchestrator) {
    const inner = raw.match(/\(([^)]+)\)/);
    if (inner?.[1]) raw = inner[1].trim();
  }
  const list = Array.isArray(groups) ? groups : [];
  const groupKeys = list.map((g, i) => (typeof g?.key === 'string' && g.key) ? g.key : quotaGroupMeta(g, i).key);
  const hasArgon = !list.length || groupKeys.includes('argon');
  if (hasArgon && /argon/i.test(raw)) return 'argon';
  if (/claude|gpt|openai|\b3p\b/i.test(raw)) return 'claude';
  if (isOrchestrator || /gemini|argon/i.test(raw)) return 'gemini';
  return '';
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (raw && typeof raw === 'object' && Number.isFinite(Number(raw.seconds))) {
    const sec = Number(raw.seconds);
    const nanos = Number(raw.nanos || 0);
    const ms = sec * 1000 + Math.floor(nanos / 1e6);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return null;
}

export function normalizeBucket(bucket = {}, now = Date.now()) {
  const rawFraction = bucket?.remaining?.case === 'remainingFraction'
    ? clampFraction(bucket.remaining.value)
    : clampFraction(bucket?.remainingFraction ?? bucket?.effectiveFraction ?? bucket?.fraction);
  const rawResetMs = parseTimestampMs(bucket?.resetTimeMs ?? bucket?.resetTime ?? bucket?.resetMs);
  const resetTimeMs = (rawFraction != null && rawFraction >= 1 && bucket?.description === '') ? null : rawResetMs;
  const window = bucket?.isWeekly === true || bucket?.window === 'weekly' || /weekly/i.test(String(bucket?.bucketId || ''))
    ? 'weekly'
    : '5h';
  const isReset = Boolean(resetTimeMs != null && now >= resetTimeMs && rawFraction != null && rawFraction < 1);
  const fraction = isReset ? 1 : rawFraction;
  return {
    bucketId: String(bucket?.bucketId || ''),
    window,
    fraction,
    resetTimeMs: isReset ? null : resetTimeMs,
    description: typeof bucket?.description === 'string' ? bucket.description : ''
  };
}

export function summarizeQuotaGroups(rawGroups = [], now = Date.now()) {
  if (!Array.isArray(rawGroups)) return [];
  const seenKeys = new Set();
  return rawGroups
    .filter(g => g && typeof g === 'object')
    .map((group, index) => {
      const meta = quotaGroupMeta(group, index);
      let key = meta.key;
      if (seenKeys.has(key)) key = `${key}-${index}`;
      seenKeys.add(key);

      const rawBuckets = Array.isArray(group.buckets) ? group.buckets.filter(b => b && b.disabled !== true) : [];
      const normalized = rawBuckets.map(b => normalizeBucket(b, now));
      const fiveH = normalized.find(b => b.window === '5h') || null;
      const weekly = normalized.find(b => b.window === 'weekly') || null;
      const pace = weekly ? weeklyPaceSummary(weekly, now) : null;

      return {
        key,
        displayName: String(group.displayName || meta.shortName),
        shortName: meta.shortName,
        fiveH,
        weekly,
        pace
      };
    });
}

export const INDICATOR_PAIR_COLORS = Object.freeze({
  ocean: { dark: ['#10B981', '#38BDF8'], light: ['#059669', '#0284C7'] },
  aurora: { dark: ['#10B981', '#A78BFA'], light: ['#059669', '#7C3AED'] },
  coral: { dark: ['#22D3EE', '#FB7185'], light: ['#0891B2', '#E11D48'] },
  sunset: { dark: ['#38BDF8', '#F59E0B'], light: ['#0284C7', '#D97706'] },
  slate: { dark: ['#10B981', '#94A3B8'], light: ['#059669', '#64748B'] }
});

export function resolveIndicatorItemColor(item, palette = 'semantic', isLight = false) {
  const pair = INDICATOR_PAIR_COLORS[palette];
  if (pair) {
    const colors = isLight ? pair.light : pair.dark;
    return item?.window === 'weekly' ? colors[1] : colors[0];
  }
  return resolveHaloTone(item?.fraction, 'semantic').color;
}

export function resolveHaloTone(fraction, toneMode = 'semantic') {
  const f = clampFraction(fraction);
  if (f == null) return { level: 'unknown', color: '#64748B', stops: ['#64748B', '#94A3B8', '#CBD5E1'] };
  if (toneMode === 'monochrome') {
    return {
      level: f < 0.2 ? 'critical' : f < 0.5 ? 'warning' : 'ok',
      color: 'currentColor',
      stops: ['#94A3B8', '#CBD5E1', '#E2E8F0']
    };
  }
  if (f < 0.2) {
    return { level: 'critical', color: '#EF4444', stops: ['#DC2626', '#EF4444', '#F87171'] };
  }
  if (f < 0.5) {
    return { level: 'warning', color: '#F59E0B', stops: ['#D97706', '#F59E0B', '#FBBF24'] };
  }
  return { level: 'ok', color: '#10B981', stops: ['#0D9488', '#10B981', '#34D399'] };
}

export function resolveIndicatorItems(group, period = 'both') {
  if (!group) return [];
  const fiveH = group.fiveH && group.fiveH.fraction != null ? group.fiveH : null;
  const weekly = group.weekly && group.weekly.fraction != null ? group.weekly : null;
  if (!fiveH && !weekly) return [];

  if (period === 'both') {
    const items = [];
    if (fiveH) items.push({ window: '5h', fraction: fiveH.fraction, pct: Math.floor(fiveH.fraction * 100 + EPS), resetTimeMs: fiveH.resetTimeMs });
    if (weekly) items.push({ window: 'weekly', fraction: weekly.fraction, pct: Math.floor(weekly.fraction * 100 + EPS), resetTimeMs: weekly.resetTimeMs });
    return items;
  }

  const chosen = resolveSingleWindow(group, period);
  return chosen ? [chosen] : [];
}

export function resolveSingleWindow(group, period = 'auto') {
  if (!group) return null;
  const fiveH = group.fiveH && group.fiveH.fraction != null ? group.fiveH : null;
  const weekly = group.weekly && group.weekly.fraction != null ? group.weekly : null;
  if (!fiveH && !weekly) return null;

  let picked = null;
  if (period === '5h') picked = fiveH || weekly;
  else if (period === 'weekly') picked = weekly || fiveH;
  else {
    // auto: pick the lower remaining fraction
    if (fiveH && weekly) picked = weekly.fraction < fiveH.fraction ? weekly : fiveH;
    else picked = fiveH || weekly;
  }

  return {
    window: picked.window,
    fraction: picked.fraction,
    pct: Math.floor(picked.fraction * 100 + EPS),
    resetTimeMs: picked.resetTimeMs
  };
}

export function weeklyPaceSummary(bucket, now = Date.now()) {
  if (!bucket || typeof bucket !== 'object' || !Number.isFinite(now)) return null;
  const isWeekly = bucket.window === 'weekly' || /weekly/i.test(String(bucket.bucketId || ''));
  if (!isWeekly) return null;

  const fraction = clampFraction(bucket.fraction ?? bucket.remainingFraction);
  if (fraction == null) return null;

  const resetTimeMs = parseTimestampMs(bucket.resetTimeMs);
  if (resetTimeMs == null || resetTimeMs <= now) return null;

  const cycleStartMs = resetTimeMs - SEVEN_DAYS_MS;
  const elapsedMs = Math.max(0, Math.min(SEVEN_DAYS_MS, now - cycleStartMs));
  const remainingMs = Math.max(0, resetTimeMs - now);
  const elapsedDays = elapsedMs / DAY_MS;
  const remainingDays = remainingMs / DAY_MS;
  const totalDays = 7;
  const dayIndex = Math.min(totalDays, Math.max(1, Math.floor(elapsedDays) + 1));
  const expectedRemainingFraction = Math.max(0, Math.min(1, remainingMs / SEVEN_DAYS_MS));
  const deltaFraction = fraction - expectedRemainingFraction;
  const usedFraction = Math.max(0, Math.min(1, 1 - fraction));

  let status = 'steady';
  if (fraction >= 0.999) status = 'untouched';
  else if (elapsedMs < EARLY_MS) status = 'early';
  else if (deltaFraction <= -0.10 + EPS) status = 'fast';
  else if (deltaFraction >= 0.05 - EPS) status = 'surplus';

  const isFinalDay = remainingDays > 0 && remainingDays < 1;
  const dailyBudgetFraction = remainingDays >= 1 ? fraction / remainingDays : fraction;

  let projectedDaysLeft = null;
  let willLastUntilReset = true;
  if (elapsedMs >= EARLY_MS && usedFraction >= 0.02 - EPS && elapsedDays > 0) {
    const burnRatePerDay = usedFraction / elapsedDays;
    if (burnRatePerDay > EPS) {
      projectedDaysLeft = fraction / burnRatePerDay;
      willLastUntilReset = projectedDaysLeft >= remainingDays - 0.1;
    }
  }

  return {
    dayIndex,
    totalDays,
    expectedRemainingFraction,
    deltaPct: Math.round(deltaFraction * 100),
    dailyBudgetPct: Math.round(dailyBudgetFraction * 100),
    isFinalDay,
    status,
    projectedDaysLeft,
    willLastUntilReset
  };
}

export function formatResetCountdown(resetTimeMs, now = Date.now(), lang = 'en') {
  if (!Number.isFinite(resetTimeMs) || resetTimeMs <= now) return '';
  const locale = normalizeLanguage(lang);
  const diffMin = Math.max(0, Math.floor((resetTimeMs - now) / 60_000));
  if (diffMin < 1) return getMessages(locale).resetSoon;

  const days = Math.floor(diffMin / (24 * 60));
  const hours = Math.floor((diffMin % (24 * 60)) / 60);
  const mins = diffMin % 60;

  if (locale === 'zh-CN') {
    if (days > 0) return hours > 0 ? `${days}天${hours}小时后` : `${days}天后`;
    if (hours > 0) return mins > 0 ? `${hours}小时${mins}分后` : `${hours}小时后`;
    return `${mins}分钟后`;
  }

  if (days > 0) return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
  if (hours > 0) return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  return `in ${mins}m`;
}

export function shouldAdoptReduxQuota({ hasExistingGroups = false, reduxFetchedAt = 0, lastSyncedAt = 0 } = {}) {
  if (!hasExistingGroups) return true;
  const reduxTs = Number.isFinite(reduxFetchedAt) && reduxFetchedAt > 0 ? reduxFetchedAt : 0;
  const syncedTs = Number.isFinite(lastSyncedAt) && lastSyncedAt > 0 ? lastSyncedAt : 0;
  return reduxTs > 0 && reduxTs > syncedTs;
}

export function hasExpiredQuotaWindow(groups = [], now = Date.now()) {
  if (!Array.isArray(groups) || !Number.isFinite(now)) return false;
  for (const g of groups) {
    for (const bucket of [g?.fiveH, g?.weekly]) {
      if (!bucket) continue;
      if (Number.isFinite(bucket.resetTimeMs) && bucket.resetTimeMs > 0 && now >= bucket.resetTimeMs) {
        if (bucket.fraction != null && bucket.fraction < 0.999) return true;
      }
    }
  }
  return false;
}

export function formatSyncAge(lastSyncedAt, now = Date.now(), lang = 'en') {
  if (!Number.isFinite(lastSyncedAt) || lastSyncedAt <= 0 || !Number.isFinite(now)) return '';
  const msg = getMessages(lang);
  const diffSec = Math.max(0, Math.floor((now - lastSyncedAt) / 1000));
  if (diffSec < 5) return msg.syncedJustNow;
  if (diffSec < 60) return formatTemplate(msg.syncedSecondsAgo, { n: diffSec });
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return formatTemplate(msg.syncedMinutesAgo, { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  return formatTemplate(msg.syncedHoursAgo, { n: diffHr });
}

export function createQuotaFloorTracker({
  resetShiftMs = QUOTA_RESET_SHIFT_MS,
  reboundResetThreshold = QUOTA_REBOUND_RESET_THRESHOLD
} = {}) {
  const floors = new Map();
  let lastAccountId = '';

  function reset() {
    floors.clear();
    lastAccountId = '';
  }

  function clampBucket(key, bucket, now) {
    if (!bucket || bucket.fraction == null) return bucket;
    const nextFrac = clampFraction(bucket.fraction);
    if (nextFrac == null) return bucket;
    const nextResetMs = parseTimestampMs(bucket.resetTimeMs);
    const prev = floors.get(key);

    const shouldReset = !prev
      || (prev.resetTimeMs != null && now >= prev.resetTimeMs)
      || (prev.resetTimeMs != null && nextResetMs != null && (nextResetMs - prev.resetTimeMs) > resetShiftMs)
      || (prev.resetTimeMs != null && nextResetMs == null && nextFrac >= 0.999)
      || (nextFrac - prev.minFraction >= reboundResetThreshold - EPS);

    if (shouldReset) {
      floors.set(key, { minFraction: nextFrac, resetTimeMs: nextResetMs });
      return bucket;
    }

    if (nextFrac <= prev.minFraction + EPS) {
      floors.set(key, { minFraction: nextFrac, resetTimeMs: nextResetMs ?? prev.resetTimeMs });
      return bucket;
    }

    floors.set(key, { minFraction: prev.minFraction, resetTimeMs: nextResetMs ?? prev.resetTimeMs });
    return { ...bucket, fraction: prev.minFraction };
  }

  function apply(groups = [], { now = Date.now(), accountId = '' } = {}) {
    const normalizedAccount = typeof accountId === 'string' ? accountId.trim() : '';
    if (normalizedAccount) {
      if (lastAccountId && lastAccountId !== normalizedAccount) {
        floors.clear();
      }
      lastAccountId = normalizedAccount;
    }
    if (!Array.isArray(groups)) return [];
    return groups.map(group => {
      if (!group || typeof group !== 'object') return group;
      const fiveH = group.fiveH ? clampBucket(`${group.key}:5h`, group.fiveH, now) : null;
      const weekly = group.weekly ? clampBucket(`${group.key}:weekly`, group.weekly, now) : null;
      const weeklyChanged = Boolean(weekly && group.weekly && weekly.fraction !== group.weekly.fraction);
      const pace = weekly
        ? (weeklyChanged ? weeklyPaceSummary(weekly, now) : (group.pace ?? weeklyPaceSummary(weekly, now)))
        : null;
      return { ...group, fiveH, weekly, pace };
    });
  }

  return { apply, reset };
}

export function formatWeeklyPaceLines(pace, lang = 'en') {
  if (!pace || pace.status === 'untouched') return null;
  const msg = getMessages(lang);
  const leftTop = formatTemplate(msg.dayProgress, { day: pace.dayIndex, total: pace.totalDays });
  let rightTop = msg.paceSteady;
  let rightTopTone = 'neutral';
  if (pace.deltaPct >= 5) {
    rightTop = formatTemplate(msg.paceSurplus, { pct: Math.abs(pace.deltaPct) });
    rightTopTone = 'positive';
  } else if (pace.deltaPct <= -5) {
    rightTop = formatTemplate(msg.paceDeficit, { pct: Math.abs(pace.deltaPct) });
    rightTopTone = 'negative';
  }

  const leftBottom = pace.isFinalDay
    ? formatTemplate(msg.paceLastDayBudget, { pct: pace.dailyBudgetPct })
    : formatTemplate(msg.paceDailyBudget, { pct: pace.dailyBudgetPct });

  const rightBottom = pace.willLastUntilReset || pace.projectedDaysLeft == null
    ? msg.paceWillLast
    : formatTemplate(msg.paceMayRunOut, { days: Math.max(0.1, pace.projectedDaysLeft).toFixed(1) });

  return { leftTop, rightTop, rightTopTone, leftBottom, rightBottom };
}
