import { formatTemplate, getMessages, normalizeLanguage } from './i18n.mjs';

const DAY_MS = 86_400_000;
const SEVEN_DAYS_MS = 7 * DAY_MS;
const EARLY_MS = 6 * 3_600_000;
const EPS = 1e-9;

export function clampFraction(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : null;
}

export function formatPercent(fraction, decimalPlaces = 0) {
  const f = clampFraction(fraction);
  if (f == null) return '--';
  const places = decimalPlaces === 1 || decimalPlaces === 2 ? decimalPlaces : 0;
  const pct = f * 100;
  if (places === 0) return `${Math.round(pct)}%`;
  return `${pct.toFixed(places)}%`;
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

/**
 * Self-contained model group matcher & label normalizer.
 * Must NOT reference module-level bindings or template literals so it can be embedded verbatim into the renderer script via `.toString()`.
 */
export function createModelGroupMatcher() {
  function quotaGroupMeta(group = {}, index = 0) {
    const displayName = String(group?.displayName || '').trim();
    const bucketIds = (Array.isArray(group?.buckets) ? group.buckets : [])
      .map(b => String(b?.bucketId || ''))
      .join(' ');
    const combined = displayName + ' ' + bucketIds;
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
    const label = displayName || ('Group ' + String(index + 1));
    return { key: slug || ('group-' + String(index)), shortName: label, compactName: label };
  }

  function extractGroupModelNames(description = '') {
    const m = String(description || '').match(/models\s+within\s+this\s+group\s*:\s*([^\n]+)/i);
    if (!m || !m[1]) return [];
    return m[1]
      .replace(/\.\s*$/, '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
  }

  function cleanModelLabel(raw = '') {
    let s = String(raw || '').trim();
    if (!s) return '';
    s = s
      .replace(/^(?:Select model|Model(?:\s+selector)?)(?:,\s*current)?:\s*/i, '')
      .replace(/^Change\s+.+?\s+model,\s*currently:?\s*/i, '')
      .replace(/^(?:选择模型|模型(?:选择器)?|更改.+?模型)(?:[，,]\s*当前)?[：:]\s*/, '')
      .trim();
    s = s
      .replace(/\.\s+(?:Applies\s+to|Model\s+cannot|Cannot\s+be|Disabled|Locked|Your\s+quota)[\s\S]*$/i, '')
      .replace(/[。.]\s*(?:适用于|智能体运行期间|代理运行期间|运行期间无法|会话中途无法|该模型的)[\s\S]*$/, '')
      .replace(/,\s*(?:Model\s+cannot\s+be\s+changed|Cannot\s+be\s+changed|Disabled|Locked)[\s\S]*$/i, '')
      .replace(
        /\s*[（(]\s*(?:Model\s+cannot\s+be\s+changed|Cannot\s+be\s+changed|智能体运行期间无法切换模型|代理运行期间无法更改模型|运行期间无法(?:切换|更改)模型|会话中途无法更改|该模型的[^）)]*)[^）)]*[）)]\s*$/i,
        ''
      )
      .trim();
    if (/^(?:Select model(?:\s+to\s+send\s+message)?|选择模型(?:以发送消息)?)$/i.test(s)) return '';
    return s;
  }

  function stripEffortSuffix(label = '') {
    return String(label || '')
      .replace(
        /(?:(?:\s+[（(]?\s*|\s*[（(]\s*)(?:extra[\s_-]*high|x[\s_-]*high|extra|minimal|low|medium|high|max|thinking|极高|超高|最大|极低|最低|最小|中等|思考|高|中|低)\s*[）)]?\s*)+$/i,
        ''
      )
      .trim();
  }

  function normalizeModelMatchKey(label = '') {
    return cleanModelLabel(label)
      .toLowerCase()
      .replace(
        /(?:\s+[（(]?\s*|\s*[（(]\s*)(极高|超高|最大|极低|最低|最小|中等|思考|高|中|低)\s*[）)]?\s*$/,
        (_, tag) => {
          if (tag === '极高' || tag === '超高') return ' extrahigh';
          if (tag === '最大') return ' max';
          if (tag === '极低' || tag === '最低' || tag === '最小') return ' minimal';
          if (tag === '高') return ' high';
          if (tag === '中' || tag === '中等') return ' medium';
          if (tag === '低') return ' low';
          if (tag === '思考') return ' thinking';
          return ' ' + tag;
        }
      )
      .replace(/\(\s*extra[\s_-]*high\s*\)|\bextra[\s_-]*high\b/g, 'extrahigh')
      .replace(/\(\s*x[\s_-]*high\s*\)|\bx[\s_-]*high\b/g, 'extrahigh')
      .replace(/\(\s*extra\s*\)|\bextra\b/g, 'extrahigh')
      .replace(/[^a-z0-9]+/g, '');
  }

  function scoreModelAgainstItem(modelKey, modelBaseKey, rawTokens, itemName) {
    const itemKey = normalizeModelMatchKey(itemName);
    if (!modelKey || !itemKey) return 0;
    if (modelKey === itemKey || (modelBaseKey && modelBaseKey === itemKey)) return 1000 + itemKey.length;
    if (
      modelKey.startsWith(itemKey) ||
      itemKey.startsWith(modelKey) ||
      (modelBaseKey && (modelBaseKey.startsWith(itemKey) || itemKey.startsWith(modelBaseKey)))
    ) {
      return 700 + Math.min((modelBaseKey || modelKey).length, itemKey.length);
    }
    if (
      modelKey.includes(itemKey) ||
      itemKey.includes(modelKey) ||
      (modelBaseKey && (modelBaseKey.includes(itemKey) || itemKey.includes(modelBaseKey)))
    ) {
      return 400 + Math.min((modelBaseKey || modelKey).length, itemKey.length);
    }
    const itemTokens = String(itemName || '').toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 2);
    if (rawTokens.length && itemTokens.length) {
      let overlap = 0;
      for (const tok of rawTokens) {
        if (itemTokens.includes(tok)) overlap += 1;
      }
      if (overlap >= 2) return 150 * overlap;
    }
    return 0;
  }

  function resolveModelQuotaGroup(modelLabel = '', groups = []) {
    let raw = cleanModelLabel(modelLabel);
    if (!raw) return '';
    const isOrchestrator = /^orchestrator\b/i.test(raw);
    if (isOrchestrator) {
      const inner = raw.match(/\(([^)]+)\)/);
      if (inner && inner[1]) raw = inner[1].trim();
    }
    const list = Array.isArray(groups) ? groups : [];
    const groupKeys = list.map((g, i) => (typeof g?.key === 'string' && g.key) ? g.key : quotaGroupMeta(g, i).key);

    if (list.length) {
      const modelKey = normalizeModelMatchKey(raw);
      const modelBaseKey = normalizeModelMatchKey(stripEffortSuffix(raw));
      const rawTokens = stripEffortSuffix(raw).toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 2);
      let bestKey = '';
      let bestScore = 0;
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        const models = Array.isArray(g?.models) ? g.models : extractGroupModelNames(g?.description);
        for (const itemName of models) {
          const sc = scoreModelAgainstItem(modelKey, modelBaseKey, rawTokens, itemName);
          if (sc > bestScore) {
            bestScore = sc;
            bestKey = groupKeys[i];
          }
        }
      }
      if (bestKey) return bestKey;
    }

    const hasArgon = !list.length || groupKeys.includes('argon');
    if (hasArgon && /argon/i.test(raw)) return 'argon';
    if (/claude|gpt|openai|\b3p\b/i.test(raw)) return 'claude';
    if (isOrchestrator || /gemini|argon/i.test(raw)) return 'gemini';
    return '';
  }

  return {
    quotaGroupMeta,
    extractGroupModelNames,
    cleanModelLabel,
    normalizeModelMatchKey,
    resolveModelQuotaGroup
  };
}

const defaultModelMatcher = createModelGroupMatcher();
export const quotaGroupMeta = defaultModelMatcher.quotaGroupMeta;
export const extractGroupModelNames = defaultModelMatcher.extractGroupModelNames;
export const cleanModelLabel = defaultModelMatcher.cleanModelLabel;
export const normalizeModelMatchKey = defaultModelMatcher.normalizeModelMatchKey;
export const resolveModelQuotaGroup = defaultModelMatcher.resolveModelQuotaGroup;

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
  const disabled = bucket?.disabled === true;
  const description = typeof bucket?.description === 'string' ? bucket.description : '';
  return {
    bucketId: String(bucket?.bucketId || ''),
    window,
    fraction,
    resetTimeMs: isReset ? null : resetTimeMs,
    description,
    disabled,
    disabledReason: disabled ? description.trim() : ''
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

      const rawBuckets = Array.isArray(group.buckets) ? group.buckets.filter(b => b && typeof b === 'object') : [];
      const normalized = rawBuckets.map(b => normalizeBucket(b, now)).filter(b => b.fraction != null);
      const fiveH = normalized.find(b => b.window === '5h' && !b.disabled) || normalized.find(b => b.window === '5h') || null;
      const weekly = normalized.find(b => b.window === 'weekly' && !b.disabled) || normalized.find(b => b.window === 'weekly') || null;
      const pace = weekly && !weekly.disabled ? weeklyPaceSummary(weekly, now) : null;
      const description = typeof group.description === 'string' ? group.description : '';

      return {
        key,
        displayName: String(group.displayName || meta.shortName),
        shortName: meta.shortName,
        description,
        models: extractGroupModelNames(description),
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
  if (item?.disabled) return '#64748B';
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
    if (fiveH) items.push({ window: '5h', fraction: fiveH.fraction, pct: Math.round(fiveH.fraction * 100), resetTimeMs: fiveH.resetTimeMs, disabled: Boolean(fiveH.disabled) });
    if (weekly) items.push({ window: 'weekly', fraction: weekly.fraction, pct: Math.round(weekly.fraction * 100), resetTimeMs: weekly.resetTimeMs, disabled: Boolean(weekly.disabled) });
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
    // auto: prefer active (non-disabled) window, otherwise pick the lower remaining fraction
    if (fiveH && weekly) {
      if (fiveH.disabled && !weekly.disabled) picked = weekly;
      else if (weekly.disabled && !fiveH.disabled) picked = fiveH;
      else picked = weekly.fraction < fiveH.fraction ? weekly : fiveH;
    } else {
      picked = fiveH || weekly;
    }
  }

  return {
    window: picked.window,
    fraction: picked.fraction,
    pct: Math.round(picked.fraction * 100),
    resetTimeMs: picked.resetTimeMs,
    disabled: Boolean(picked.disabled)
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
      if (!bucket || bucket.disabled) continue;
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
