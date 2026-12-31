import { MESSAGES } from './i18n.mjs';
import { resolveDailyWeeklyQuota } from './daily-weekly-quota.mjs';
import { evaluateSessionStatus } from './session-status.mjs';
import {
  createOverlayHealthTracker,
  DEFAULT_GRACE_MS,
  DEFAULT_ROUTE_PROBE_WINDOW_MS,
  DEFAULT_SELF_HEAL_INTERVAL_MS
} from './overlay-health.mjs';

export function buildRendererInjectionScript({
  version = '1.1.0',
  initialSettings = {},
  initialUpdate = null,
  initialDailyState = null
} = {}) {
  const payload = JSON.stringify({ version, initialSettings, initialUpdate, initialDailyState, messages: MESSAGES });
  const healthTrackerFactory = createOverlayHealthTracker.toString();
  const dailyWeeklyQuotaResolver = resolveDailyWeeklyQuota.toString();
  const sessionStatusEvaluator = evaluateSessionStatus.toString();
  return `(() => {
  const BOOT = ${payload};
  const NAMESPACE = '__agyQuotaRuntime';
  const STYLE_ID = 'agy-quota-injected-style';
  const GRACE_MS = ${DEFAULT_GRACE_MS};
  const SELF_HEAL_INTERVAL_MS = ${DEFAULT_SELF_HEAL_INTERVAL_MS};
  const ROUTE_PROBE_WINDOW_MS = ${DEFAULT_ROUTE_PROBE_WINDOW_MS};
  const createOverlayHealthTracker = (${healthTrackerFactory});
  const resolveDailyWeeklyQuota = (${dailyWeeklyQuotaResolver});
  const evaluateSessionStatus = (${sessionStatusEvaluator});
  const POLL_MS = 1500;
  const AUTO_QUOTA_REFRESH_MS = 60000;
  const EVENT_REFRESH_DEBOUNCE_MS = 2000;
  const EVENT_REFRESH_COOLDOWN_MS = 12000;
  const POPOVER_OPEN_STALE_MS = 8000;
  const FOCUS_REFRESH_STALE_MS = 15000;
  const REFRESH_COOLDOWN_MS = 1000;
  const MIN_SPIN_MS = 600;

  if (globalThis[NAMESPACE]?.version === BOOT.version && globalThis[NAMESPACE]?.active) {
    globalThis[NAMESPACE].applySettings(BOOT.initialSettings);
    if (BOOT.initialUpdate) globalThis[NAMESPACE].applyUpdateState?.(BOOT.initialUpdate);
    if (BOOT.initialDailyState) globalThis[NAMESPACE].applyDailyState?.(BOOT.initialDailyState);
    return globalThis[NAMESPACE].getHealth();
  }
  try { globalThis[NAMESPACE]?.dispose?.(); } catch {}

  let disposed = false;
  let settings = Object.assign({
    enabled: true,
    language: 'en',
    decimalPlaces: 0,
    contextRingEnabled: false,
    indicatorEnabled: true,
    indicatorPeriod: 'both',
    indicatorPalette: 'semantic',
    indicatorShowLabels: false,
    indicatorStatusPulseEnabled: false,
    popoverDailyWeeklyQuotaMode: 'off',
    popoverDailyWeeklyQuotaBoundary: 'calendar',
    haloEnabled: false,
    haloPeriod: '5h',
    haloTone: 'semantic',
    sidebarRunningEnabled: true,
    sidebarRunningTone: 'teal',
    sidebarQuotaCardEnabled: false,
    turnMetricsEnabled: false,
    composerGitBarEnabled: true,
    autoUpdateCheckEnabled: true,
    composerUpdateBadgeEnabled: false
  }, BOOT.initialSettings || {});

  let updateState = BOOT.initialUpdate || null;
  let dailyQuotaEntries = Object.assign(
    {},
    (BOOT.initialDailyState && typeof BOOT.initialDailyState.entries === 'object') ? BOOT.initialDailyState.entries : {}
  );
  const lastPersistedDailySig = new Map();

  const healthTracker = createOverlayHealthTracker({
    graceMs: GRACE_MS,
    selfHealIntervalMs: SELF_HEAL_INTERVAL_MS,
    routeProbeWindowMs: ROUTE_PROBE_WINDOW_MS
  });
  let routeSyncRaf = 0;
  let lastQuotaGroups = [];
  let lastSyncedAt = 0;
  let lastAutoFetchAttemptAt = 0;
  let lastEventRefreshAt = 0;
  let eventRefreshTimer = null;
  let liveFetchInflight = false;
  let liveFetchPromise = null;
  let liveFetchLastError = '';
  let internalFetchDepth = 0;
  let tappedService = null;
  let tappedOriginal = null;
  let tappedWrapper = null;
  let tappedHadOwnProp = false;
  let prevRunningCids = new Set();
  const prevContextTokensByCid = new Map();
  const contextCache = new Map();
  const turnMetricsCache = new Map();
  const gitCache = new Map();
  const gitActionPending = new Map();
  let gitActionSeq = 1;
  let lastRequestedPathname = '';
  let lastRequestedTurnPath = '';
  let lastRequestedGitKey = '';
  let activeTurnBadgeEl = null;
  let turnTooltipEl = null;
  let turnShowTimer = null;
  let turnHideTimer = null;
  let lastRefreshClickAt = 0;
  let isRefreshing = false;
  let manualRefreshSpinUntil = 0;
  let spinEndTimer = null;
  let popoverKind = '';
  let popoverAnchor = null;
  let popoverContext = null;
  let popoverGit = null;
  let popoverGitFolders = null;
  let popoverGitBranches = null;
  let popoverGitQuery = '';
  let popoverGitLoading = false;
  let popoverGitError = '';
  let popoverEl = null;
  let popoverUpdateSlot = null;
  let popoverLastUpdateSig = '';
  let popoverSyncedEl = null;
  let popoverRefreshBtn = null;
  let popoverBodyEl = null;
  let popoverLastBodySig = '';
  let popoverLastContextSig = '';
  let sidebarQuotaCardEl = null;
  let lastSidebarQuotaSig = '';
  let health = { state: 'connecting', detail: '', activeModel: '', groupCount: 0, lastSyncedAt: 0 };
  let observer = null;
  let pollTimer = null;
  let resizeObservers = new Map();
  let mountedFooters = new Map();
  let mountedGitBars = new Map();
  let mountedHalos = new Map();
  const sessionClockByCard = new WeakMap();

  function msg() {
    return BOOT.messages[settings.language === 'zh-CN' ? 'zh-CN' : 'en'] || BOOT.messages.en;
  }

  function fmt(tpl, vars) {
    return String(tpl || '').replace(/\\{(\\w+)\\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : ''));
  }

  function clamp(v) {
    return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null;
  }

  function protoNum(v, fallback) {
    const n = typeof v === 'bigint' ? Number(v) : Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function formatPct(fraction, allowTinyFloor) {
    const f = clamp(fraction);
    if (f == null) return '--';
    const places = settings.decimalPlaces === 1 || settings.decimalPlaces === 2 ? settings.decimalPlaces : 0;
    const pct = f * 100;
    if (allowTinyFloor && pct > 0) {
      if (places === 0 && pct < 1) return '<1%';
      if (places === 1 && pct < 0.1) return '<0.1%';
      if (places === 2 && pct < 0.01) return '<0.01%';
    }
    if (places === 0) return Math.round(pct) + '%';
    return pct.toFixed(places) + '%';
  }

  function formatSyncAge(syncedAt, now) {
    if (!Number.isFinite(syncedAt) || syncedAt <= 0 || !Number.isFinite(now)) return '';
    const m = msg();
    const diffSec = Math.max(0, Math.floor((now - syncedAt) / 1000));
    if (diffSec < 5) return m.syncedJustNow;
    if (diffSec < 60) return fmt(m.syncedSecondsAgo, { n: diffSec });
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return fmt(m.syncedMinutesAgo, { n: diffMin });
    return fmt(m.syncedHoursAgo, { n: Math.floor(diffMin / 60) });
  }

  function formatTokens(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '0';
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'm';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'k';
    return String(Math.round(num));
  }

  function parseTs(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
    if (raw && typeof raw === 'object' && Number.isFinite(Number(raw.seconds))) {
      const ms = Number(raw.seconds) * 1000 + Math.floor(Number(raw.nanos || 0) / 1e6);
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
    return null;
  }

  function groupMeta(g, idx) {
    const name = String(g?.displayName || '').trim();
    const ids = (Array.isArray(g?.buckets) ? g.buckets : []).map(b => String(b?.bucketId || '')).join(' ');
    const combined = name + ' ' + ids;
    if (/argon/i.test(combined)) return { key: 'argon', shortName: 'Argon' };
    if (/claude|gpt|openai|\\b3p\\b/i.test(combined)) return { key: 'claude', shortName: 'Claude/GPT' };
    if (/gemini/i.test(combined)) return { key: 'gemini', shortName: 'Gemini' };
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return { key: slug || ('group-' + idx), shortName: name || ('Group ' + (idx + 1)) };
  }

  function extractGroupModels(description) {
    const m = String(description || '').match(/models\\s+within\\s+this\\s+group\\s*:\\s*([^\\n]+)/i);
    if (!m || !m[1]) return [];
    return m[1].replace(/\\.\\s*$/, '').split(',').map(s => s.trim()).filter(Boolean);
  }

  function cleanModelLabel(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    s = s
      .replace(/^(?:Select model|Model(?:\\s+selector)?)(?:,\\s*current)?:\\s*/i, '')
      .replace(/^Change\\s+.+?\\s+model,\\s*currently:?\\s*/i, '')
      .replace(/^(?:选择模型|模型(?:选择器)?|更改.+?模型)(?:[，,]\\s*当前)?[：:]\\s*/, '')
      .trim();
    s = s
      .replace(/\\.\\s+(?:Applies\\s+to|Model\\s+cannot|Cannot\\s+be|Disabled|Locked|Your\\s+quota)[\\s\\S]*$/i, '')
      .replace(/[。.]\\s*(?:适用于|智能体运行期间|代理运行期间|运行期间无法|会话中途无法|该模型的)[\\s\\S]*$/, '')
      .replace(/,\\s*(?:Model\\s+cannot\\s+be\\s+changed|Cannot\\s+be\\s+changed|Disabled|Locked)[\\s\\S]*$/i, '')
      .replace(/\\s*[（(]\\s*(?:Model\\s+cannot\\s+be\\s+changed|Cannot\\s+be\\s+changed|智能体运行期间无法切换模型|代理运行期间无法更改模型|运行期间无法(?:切换|更改)模型|会话中途无法更改|该模型的[^）)]*)[^）)]*[）)]\\s*$/i, '')
      .trim();
    if (/^(?:Select model(?:\\s+to\\s+send\\s+message)?|选择模型(?:以发送消息)?)$/i.test(s)) return '';
    return s;
  }

  function stripEffortSuffix(label) {
    return String(label || '')
      .replace(/(?:(?:\\s+[（(]?\\s*|\\s*[（(]\\s*)(?:extra[\\s_-]*high|x[\\s_-]*high|extra|minimal|low|medium|high|max|thinking|极高|超高|最大|极低|最低|最小|中等|思考|高|中|低)\\s*[）)]?\\s*)+$/i, '')
      .trim();
  }

  function normalizeModelKey(label) {
    return cleanModelLabel(label)
      .toLowerCase()
      .replace(/(?:\\s+[（(]?\\s*|\\s*[（(]\\s*)(极高|超高|最大|极低|最低|最小|中等|思考|高|中|低)\\s*[）)]?\\s*$/, (_, tag) => {
        if (tag === '极高' || tag === '超高') return ' extrahigh';
        if (tag === '最大') return ' max';
        if (tag === '极低' || tag === '最低' || tag === '最小') return ' minimal';
        if (tag === '高') return ' high';
        if (tag === '中' || tag === '中等') return ' medium';
        if (tag === '低') return ' low';
        if (tag === '思考') return ' thinking';
        return ' ' + tag;
      })
      .replace(/\\(\\s*extra[\\s_-]*high\\s*\\)|\\bextra[\\s_-]*high\\b/g, 'extrahigh')
      .replace(/\\(\\s*x[\\s_-]*high\\s*\\)|\\bx[\\s_-]*high\\b/g, 'extrahigh')
      .replace(/\\(\\s*extra\\s*\\)|\\bextra\\b/g, 'extrahigh')
      .replace(/[^a-z0-9]+/g, '');
  }

  function scoreModelItem(modelKey, modelBaseKey, rawTokens, itemName) {
    const itemKey = normalizeModelKey(itemName);
    if (!modelKey || !itemKey) return 0;
    if (modelKey === itemKey || (modelBaseKey && modelBaseKey === itemKey)) return 1000 + itemKey.length;
    if (modelKey.startsWith(itemKey) || itemKey.startsWith(modelKey) || (modelBaseKey && (modelBaseKey.startsWith(itemKey) || itemKey.startsWith(modelBaseKey)))) {
      return 700 + Math.min((modelBaseKey || modelKey).length, itemKey.length);
    }
    if (modelKey.includes(itemKey) || itemKey.includes(modelKey) || (modelBaseKey && (modelBaseKey.includes(itemKey) || itemKey.includes(modelBaseKey)))) {
      return 400 + Math.min((modelBaseKey || modelKey).length, itemKey.length);
    }
    const itemTokens = String(itemName || '').toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 2);
    if (rawTokens.length && itemTokens.length) {
      let overlap = 0;
      for (const tok of rawTokens) if (itemTokens.includes(tok)) overlap++;
      if (overlap >= 2) return 150 * overlap;
    }
    return 0;
  }

  function readTriggerModelLabel(trigger) {
    if (!trigger) return '';
    const dataLbl = typeof trigger.getAttribute === 'function' ? trigger.getAttribute('data-model-label') : '';
    if (dataLbl) {
      const cleaned = cleanModelLabel(dataLbl);
      if (cleaned) return cleaned;
    }
    const ariaLbl = typeof trigger.getAttribute === 'function' ? trigger.getAttribute('aria-label') : '';
    if (ariaLbl) {
      const cleaned = cleanModelLabel(ariaLbl);
      if (cleaned) return cleaned;
    }
    return cleanModelLabel(trigger.textContent || '');
  }

  function resolveModelGroup(label, groups) {
    let raw = cleanModelLabel(label);
    if (!raw) return '';
    const isOrch = /^orchestrator\\b/i.test(raw);
    if (isOrch) {
      const inner = raw.match(/\\(([^)]+)\\)/);
      if (inner && inner[1]) raw = inner[1].trim();
    }
    const list = Array.isArray(groups) ? groups : [];
    if (list.length) {
      const modelKey = normalizeModelKey(raw);
      const modelBaseKey = normalizeModelKey(stripEffortSuffix(raw));
      const rawTokens = stripEffortSuffix(raw).toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 2);
      let bestKey = '';
      let bestScore = 0;
      for (const g of list) {
        const models = Array.isArray(g?.models) ? g.models : extractGroupModels(g?.description);
        for (const itemName of models) {
          const sc = scoreModelItem(modelKey, modelBaseKey, rawTokens, itemName);
          if (sc > bestScore) {
            bestScore = sc;
            bestKey = g.key;
          }
        }
      }
      if (bestKey) return bestKey;
    }
    const keys = list.map(g => g.key);
    if ((!keys.length || keys.includes('argon')) && /argon/i.test(raw)) return 'argon';
    if (/claude|gpt|openai|\\b3p\\b/i.test(raw)) return 'claude';
    if (isOrch || /gemini|argon/i.test(raw)) return 'gemini';
    return '';
  }

  function weeklyPace(bucket, now) {
    if (!bucket || bucket.window !== 'weekly') return null;
    const f = clamp(bucket.fraction);
    const resetMs = parseTs(bucket.resetTimeMs);
    if (f == null || resetMs == null || resetMs <= now) return null;
    const DAY = 86400000;
    const WEEK = 7 * DAY;
    const EARLY = 6 * 3600000;
    const startMs = resetMs - WEEK;
    const elapsedMs = Math.max(0, Math.min(WEEK, now - startMs));
    const remainingMs = Math.max(0, resetMs - now);
    const elapsedDays = elapsedMs / DAY;
    const remainingDays = remainingMs / DAY;
    const dayIndex = Math.min(7, Math.max(1, Math.floor(elapsedDays) + 1));
    const expectedRem = Math.max(0, Math.min(1, remainingMs / WEEK));
    const delta = f - expectedRem;
    const used = Math.max(0, Math.min(1, 1 - f));
    const isFinalDay = remainingDays > 0 && remainingDays < 1;
    const dailyBudgetPct = Math.round((remainingDays >= 1 ? f / remainingDays : f) * 100);
    let projectedDaysLeft = null;
    let willLast = true;
    if (elapsedMs >= EARLY && used >= 0.02 && elapsedDays > 0) {
      const rate = used / elapsedDays;
      if (rate > 1e-9) {
        projectedDaysLeft = f / rate;
        willLast = projectedDaysLeft >= remainingDays - 0.1;
      }
    }
    return {
      dayIndex,
      totalDays: 7,
      expectedRem,
      deltaPct: Math.round(delta * 100),
      dailyBudgetPct,
      isFinalDay,
      untouched: f >= 0.999,
      projectedDaysLeft,
      willLast
    };
  }

  function persistDailyEntry(groupKey, entry) {
    if (!groupKey || !entry || typeof entry !== 'object') return;
    dailyQuotaEntries[groupKey] = entry;
    const lastFracPart = typeof entry.lastFraction === 'number' && Number.isFinite(entry.lastFraction)
      ? String(Math.round(entry.lastFraction * 2000))
      : '-';
    const sig = String(entry.cycleKey || '') + ':' + String(entry.dayKey || entry.dayIndex || '') + ':' + String(Math.round(Number(entry.dayStartFraction || 0) * 1e6)) + ':' + lastFracPart;
    if (lastPersistedDailySig.get(groupKey) === sig) return;
    lastPersistedDailySig.set(groupKey, sig);
    try {
      globalThis.__agyQuotaSaveDailyState?.(JSON.stringify({ groupKey, entry }));
    } catch {}
  }

  function computeDailyEstimate(group, now) {
    const mode = settings.popoverDailyWeeklyQuotaMode || 'off';
    if (mode !== 'live' && mode !== 'budget') return null;
    if (!group || !group.weekly) return null;
    const res = resolveDailyWeeklyQuota({
      mode,
      boundary: settings.popoverDailyWeeklyQuotaBoundary || 'calendar',
      groupKey: group.key,
      bucket: group.weekly,
      now,
      persistedEntry: dailyQuotaEntries[group.key] || null,
      decimalPlaces: settings.decimalPlaces
    });
    if (res.dirty && res.nextEntry) {
      persistDailyEntry(group.key, res.nextEntry);
    }
    return res.estimate;
  }

  function syncDailyBaselines(now) {
    if ((settings.popoverDailyWeeklyQuotaMode || 'off') !== 'budget') return;
    for (const group of lastQuotaGroups) {
      if (group && group.key === 'gemini' && group.weekly) {
        computeDailyEstimate(group, now);
      }
    }
  }

  function summarizeGroups(rawGroups, now) {
    if (!Array.isArray(rawGroups)) return [];
    const seen = new Set();
    return rawGroups.filter(g => g && typeof g === 'object').map((g, idx) => {
      const meta = groupMeta(g, idx);
      let key = meta.key;
      if (seen.has(key)) key = key + '-' + idx;
      seen.add(key);
      const buckets = (Array.isArray(g.buckets) ? g.buckets : [])
        .filter(b => b && typeof b === 'object')
        .map(b => {
          const rf = b.remaining?.case === 'remainingFraction' ? clamp(b.remaining.value) : clamp(b.remainingFraction ?? b.effectiveFraction ?? b.fraction);
          const rr = parseTs(b.resetTimeMs ?? b.resetTime ?? b.resetMs);
          const resetTimeMs = (rf != null && rf >= 1 && b.description === '') ? null : rr;
          const win = (b.isWeekly === true || b.window === 'weekly' || /weekly/i.test(String(b.bucketId || ''))) ? 'weekly' : '5h';
          const isReset = Boolean(resetTimeMs != null && now >= resetTimeMs && rf != null && rf < 1);
          const disabled = b.disabled === true;
          const desc = typeof b.description === 'string' ? b.description.trim() : '';
          return {
            bucketId: String(b.bucketId || ''),
            window: win,
            fraction: isReset ? 1 : rf,
            resetTimeMs: isReset ? null : resetTimeMs,
            disabled,
            disabledReason: disabled ? desc : ''
          };
        })
        .filter(b => b.fraction != null);
      const fiveH = buckets.find(b => b.window === '5h' && !b.disabled) || buckets.find(b => b.window === '5h') || null;
      const weekly = buckets.find(b => b.window === 'weekly' && !b.disabled) || buckets.find(b => b.window === 'weekly') || null;
      const description = typeof g.description === 'string' ? g.description : '';
      return {
        key,
        shortName: meta.shortName,
        description,
        models: extractGroupModels(description),
        fiveH,
        weekly,
        pace: weekly && !weekly.disabled ? weeklyPace(weekly, now) : null
      };
    });
  }

  function formatCountdown(resetMs, now) {
    if (!Number.isFinite(resetMs) || resetMs <= now) return '';
    const m = msg();
    const diffMin = Math.max(0, Math.floor((resetMs - now) / 60000));
    if (diffMin < 1) return m.resetSoon;
    const d = Math.floor(diffMin / 1440);
    const h = Math.floor((diffMin % 1440) / 60);
    const mins = diffMin % 60;
    if (settings.language === 'zh-CN') {
      if (d > 0) return h > 0 ? d + '天' + h + '小时后' : d + '天后';
      if (h > 0) return mins > 0 ? h + '小时' + mins + '分后' : h + '小时后';
      return mins + '分钟后';
    }
    if (d > 0) return h > 0 ? 'in ' + d + 'd ' + h + 'h' : 'in ' + d + 'd';
    if (h > 0) return mins > 0 ? 'in ' + h + 'h ' + mins + 'm' : 'in ' + h + 'h';
    return 'in ' + mins + 'm';
  }

  const PAIR_PALETTES = {
    ocean: { dark: ['#10B981', '#38BDF8'], light: ['#059669', '#0284C7'] },
    aurora: { dark: ['#10B981', '#A78BFA'], light: ['#059669', '#7C3AED'] },
    coral: { dark: ['#22D3EE', '#FB7185'], light: ['#0891B2', '#E11D48'] },
    sunset: { dark: ['#38BDF8', '#F59E0B'], light: ['#0284C7', '#D97706'] },
    slate: { dark: ['#10B981', '#94A3B8'], light: ['#059669', '#64748B'] }
  };

  function isLightHostTheme() {
    const html = document.documentElement;
    if (html.classList.contains('dark') || html.dataset.theme === 'dark') return false;
    if (html.classList.contains('light') || html.dataset.theme === 'light') return true;
    return false;
  }

  function indicatorColorFor(item) {
    const pair = PAIR_PALETTES[settings.indicatorPalette];
    if (pair) {
      const colors = isLightHostTheme() ? pair.light : pair.dark;
      return item?.window === 'weekly' ? colors[1] : colors[0];
    }
    return toneFor(item?.fraction).color;
  }

  function toneFor(fraction) {
    const f = clamp(fraction);
    if (f == null) return { level: 'unknown', color: '#94A3B8', stops: ['#64748B', '#94A3B8', '#CBD5E1'] };
    if (f < 0.2) return { level: 'critical', color: '#EF4444', stops: ['#DC2626', '#EF4444', '#F87171'] };
    if (f < 0.5) return { level: 'warning', color: '#F59E0B', stops: ['#D97706', '#F59E0B', '#FBBF24'] };
    return { level: 'ok', color: '#10B981', stops: ['#0D9488', '#10B981', '#34D399'] };
  }

  function contextToneFor(usedFraction) {
    const f = clamp(usedFraction);
    if (f == null) return 'currentColor';
    if (f >= 0.85) return '#EF4444';
    if (f >= 0.65) return '#F59E0B';
    return 'color-mix(in srgb, currentColor 72%, transparent)';
  }

  function pickWindow(group, period) {
    if (!group) return null;
    const f5 = group.fiveH && group.fiveH.fraction != null ? group.fiveH : null;
    const fw = group.weekly && group.weekly.fraction != null ? group.weekly : null;
    if (!f5 && !fw) return null;
    if (period === '5h') return f5 || fw;
    if (period === 'weekly') return fw || f5;
    if (f5 && fw) {
      if (f5.disabled && !fw.disabled) return fw;
      if (fw.disabled && !f5.disabled) return f5;
      return fw.fraction < f5.fraction ? fw : f5;
    }
    return f5 || fw;
  }

  function getFiber(el) {
    if (!el || typeof el !== 'object') return null;
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$'));
    return key ? el[key] : null;
  }

  function findProviders(sourceEl) {
    const el = sourceEl
      || document.querySelector('[data-testid="model-selector-trigger"]')
      || document.querySelector('[aria-label="Message input"]')
      || document.querySelector('#root')?.firstElementChild
      || document.body?.firstElementChild;
    let f = getFiber(el);
    const list = [];
    let guard = 0;
    while (f && guard++ < 400) {
      if (f.tag === 10 && f.memoizedProps && 'value' in f.memoizedProps) {
        list.push(f.memoizedProps.value);
      }
      f = f.return;
    }
    return list;
  }

  function currentConversationId() {
    const match = String(globalThis.location?.pathname || '').match(/^\\/c\\/([^/?#]+)/);
    if (!match) return '';
    try { return decodeURIComponent(match[1].split('+')[0]); } catch { return ''; }
  }

  function extractFileUri(candidate) {
    if (typeof candidate === 'string') {
      const s = candidate.trim();
      if (s.startsWith('file://') || s.startsWith('/')) return s;
      return '';
    }
    if (candidate && typeof candidate === 'object') {
      for (const k of ['workspaceFolderAbsoluteUri', 'folderUri', 'uri', 'path', 'rootPath']) {
        const hit = extractFileUri(candidate[k]);
        if (hit) return hit;
      }
    }
    return '';
  }

  function resolveWorkspaceUris(cid) {
    const convId = cid || currentConversationId();
    if (!convId) return [];
    const seen = new Set();
    const out = [];
    const pushUri = candidate => {
      const uri = extractFileUri(candidate);
      if (!uri) return;
      const key = uri.replace(/\\/+$/, '');
      if (seen.has(key)) return;
      seen.add(key);
      out.push(uri);
    };
    try {
      const providers = findProviders();
      const store = providers.map(v => v?.store).find(s => s && typeof s.getState === 'function');
      const state = store?.getState?.();
      const summary = state?.trajectorySummaries?.summaries?.[convId];
      if (summary) {
        const directList = [
          summary.workspaceFolderAbsoluteUri,
          summary.workspaceUri,
          ...(Array.isArray(summary.workspaces) ? summary.workspaces : []),
          ...(Array.isArray(summary.trajectoryMetadata?.workspaces) ? summary.trajectoryMetadata.workspaces : [])
        ];
        for (const item of directList) pushUri(item);
        const projId = String(summary.trajectoryMetadata?.projectId || summary.projectId || '').trim();
        if (projId) {
          const storeProjects = state?.projects?.projects || state?.workspaces?.workspaces || {};
          pushUri(storeProjects[projId]);
          const pms = providers.find(v => v?.core?.projectManagementService)?.core?.projectManagementService
            || providers.find(v => v?.projectManagementService)?.projectManagementService;
          const projList = pms?.projectsStateProvider?.getState?.();
          if (Array.isArray(projList)) {
            const entry = projList.find(p => String(p?.project?.id || '').trim() === projId);
            const resources = entry?.project?.projectResources?.resources;
            if (Array.isArray(resources)) {
              for (const res of resources) {
                const raw = res?.type?.case === 'gitFolder'
                  ? res?.type?.value?.folderUri
                  : (res?.type?.case === 'folderUri' ? res?.type?.value : '');
                pushUri(raw);
              }
            }
          }
        }
      }
    } catch {}
    return out;
  }

  function resolveWorkspaceUri(cid) {
    return resolveWorkspaceUris(cid)[0] || '';
  }

  function requestGitFromHost(force) {
    if (!settings.composerGitBarEnabled) return;
    const cid = currentConversationId();
    if (!cid) return;
    const workspaceUri = resolveWorkspaceUri(cid);
    const key = cid + '|' + workspaceUri;
    if (!force && key === lastRequestedGitKey && gitCache.has(cid)) return;
    lastRequestedGitKey = key;
    try {
      if (typeof globalThis.__agyQuotaRequestGit === 'function') {
        globalThis.__agyQuotaRequestGit(JSON.stringify({ cid, workspaceUri, force: Boolean(force) }));
      }
    } catch {}
  }

  function sendGitAction(action, workspacePath, extra) {
    return new Promise((resolve) => {
      if (typeof globalThis.__agyQuotaGitAction !== 'function') {
        resolve({ ok: false, error: 'Git action bridge unavailable' });
        return;
      }
      const reqId = 'git-' + (gitActionSeq++);
      const timer = setTimeout(() => {
        gitActionPending.delete(reqId);
        resolve({ ok: false, error: 'Timeout' });
      }, 8000);
      gitActionPending.set(reqId, res => {
        clearTimeout(timer);
        resolve(res);
      });
      try {
        globalThis.__agyQuotaGitAction(JSON.stringify(Object.assign({ reqId, action, workspacePath }, extra || {})));
      } catch (err) {
        clearTimeout(timer);
        gitActionPending.delete(reqId);
        resolve({ ok: false, error: String(err?.message || err) });
      }
    });
  }

  function requestContextFromHost(force) {
    const pathname = String(globalThis.location?.pathname || '');
    const cid = currentConversationId();
    if (!cid) return;
    if (!force && pathname === lastRequestedPathname && contextCache.has(cid)) return;
    lastRequestedPathname = pathname;
    try {
      if (typeof globalThis.__agyQuotaRequestContext === 'function') {
        globalThis.__agyQuotaRequestContext(pathname);
      }
    } catch {}
  }

  function readContextUsageForComposer(card) {
    const cid = currentConversationId();
    if (cid && contextCache.has(cid)) {
      return { status: 'ready', data: contextCache.get(cid) };
    }
    try {
      const source = card?.querySelector?.('[aria-label="Message input"],[data-testid="agent-input-box"]') || card;
      const providers = findProviders(source);
      const agentProvider = providers.find(v => v?.cascadeContext?.state?.agentStateProvider)?.cascadeContext?.state?.agentStateProvider;
      const st = typeof agentProvider?.getState === 'function' ? agentProvider.getState() : null;
      const slice = st?.trajectorySlice || st?.trajectory || null;
      const gens = Array.isArray(slice?.generatorMetadatasInSlice) ? slice.generatorMetadatasInSlice : [];
      for (let i = gens.length - 1; i >= 0; i--) {
        const gm = gens[i];
        const cm = gm?.metadata?.case === 'chatModel' ? gm.metadata.value : (gm?.chatModel || null);
        if (!cm) continue;
        const cw = cm?.chatStartMetadata?.contextWindowMetadata || null;
        const mu = cm?.usage || null;
        const maxTokens = protoNum(cw?.maxContextTokens, 0);
        const inputTokens = protoNum(mu?.inputTokens, 0);
        const cacheReadTokens = protoNum(mu?.cacheReadTokens, 0);
        const estimatedUsed = protoNum(cw?.estimatedTokensUsed, 0);
        const usedTokens = estimatedUsed > 0 ? estimatedUsed : (inputTokens + cacheReadTokens);
        if (maxTokens > 0 && usedTokens >= 0) {
          const stepTotal = inputTokens + cacheReadTokens;
          const data = {
            conversationId: cid,
            usedTokens,
            maxTokens,
            freeTokens: Math.max(0, maxTokens - usedTokens),
            usedFraction: clamp(usedTokens / maxTokens) ?? 0,
            freeFraction: clamp(Math.max(0, maxTokens - usedTokens) / maxTokens) ?? 0,
            inputTokens,
            cacheReadTokens,
            cacheHitFraction: stepTotal > 0 ? cacheReadTokens / stepTotal : 0,
            newInputFraction: stepTotal > 0 ? inputTokens / stepTotal : 0,
            compactions: 0
          };
          return { status: 'ready', data };
        }
      }
    } catch {}
    return { status: cid ? 'pending' : 'empty', data: null };
  }

  function untapCloudCodeService() {
    if (tappedService && tappedOriginal && tappedWrapper) {
      try {
        if (tappedService.retrieveUserQuotaSummary === tappedWrapper) {
          if (tappedHadOwnProp) tappedService.retrieveUserQuotaSummary = tappedOriginal;
          else delete tappedService.retrieveUserQuotaSummary;
        }
      } catch {}
    }
    tappedService = null;
    tappedOriginal = null;
    tappedWrapper = null;
    tappedHadOwnProp = false;
  }

  function tapCloudCodeService(svc) {
    if (!svc || typeof svc.retrieveUserQuotaSummary !== 'function') return;
    if (svc === tappedService && svc.retrieveUserQuotaSummary === tappedWrapper) return;
    untapCloudCodeService();
    const hadOwnProp = Object.prototype.hasOwnProperty.call(svc, 'retrieveUserQuotaSummary');
    const desc = hadOwnProp ? Object.getOwnPropertyDescriptor(svc, 'retrieveUserQuotaSummary') : null;
    if (desc && (!desc.writable || !desc.configurable)) return;
    if (!hadOwnProp && !Object.isExtensible(svc)) return;
    const orig = svc.retrieveUserQuotaSummary;
    const wrapper = function agyQuotaTappedRetrieve() {
      const p = orig.apply(this, arguments);
      if (!disposed && internalFetchDepth === 0 && p && typeof p.then === 'function') {
        p.then(res => {
          if (disposed) return;
          const groups = res?.response?.groups || res?.groups;
          if (Array.isArray(groups) && groups.length) {
            const now = Date.now();
            lastQuotaGroups = summarizeGroups(groups, now);
            lastSyncedAt = now;
            liveFetchLastError = '';
            if (healthTracker.shouldRunExternalSync()) syncAll();
          }
        }, () => {});
      }
      return p;
    };
    try {
      svc.retrieveUserQuotaSummary = wrapper;
      tappedService = svc;
      tappedOriginal = orig;
      tappedWrapper = wrapper;
      tappedHadOwnProp = hadOwnProp;
    } catch {}
  }

  function findQuotaService() {
    const providers = findProviders();
    const ccs = providers.find(v => typeof v?.core?.cloudCodeService?.retrieveUserQuotaSummary === 'function')?.core?.cloudCodeService
      || providers.find(v => typeof v?.cloudCodeService?.retrieveUserQuotaSummary === 'function')?.cloudCodeService
      || null;
    const convSvc = providers.find(v => typeof v?.retrieveUserQuotaSummary === 'function') || null;
    if (ccs) tapCloudCodeService(ccs);
    else if (convSvc) tapCloudCodeService(convSvc);
    return { ccs, convSvc };
  }

  function readReduxQuota() {
    const providers = findProviders();
    const store = providers.map(v => v?.store).find(s => s && typeof s.getState === 'function');
    if (!store) return { ok: false, hasStore: false, reason: 'Redux store not found via React Fiber' };
    const state = store.getState();
    const entry = state?.modelQuotaApi?.queries?.all;
    const data = entry?.data;
    if (!Array.isArray(data?.groups) || !data.groups.length) {
      return { ok: false, hasStore: true, reason: 'modelQuotaApi.queries.all.data.groups unavailable' };
    }
    return {
      ok: true,
      hasStore: true,
      groups: data.groups,
      fetchedAt: Number.isFinite(entry?.fulfilledTimeStamp) && entry.fulfilledTimeStamp > 0 ? entry.fulfilledTimeStamp : 0
    };
  }

  function hasExpiredWindow(groups, now) {
    if (!Array.isArray(groups)) return false;
    for (const g of groups) {
      for (const b of [g?.fiveH, g?.weekly]) {
        if (b && !b.disabled && Number.isFinite(b.resetTimeMs) && b.resetTimeMs > 0 && now >= b.resetTimeMs && b.fraction != null && b.fraction < 0.999) {
          return true;
        }
      }
    }
    return false;
  }

  function updateRefreshButtonVisual() {
    if (!popoverRefreshBtn || !popoverRefreshBtn.isConnected) return;
    const spinning = Boolean(isRefreshing || liveFetchInflight);
    popoverRefreshBtn.setAttribute('data-spinning', String(spinning));
    popoverRefreshBtn.setAttribute('aria-busy', String(spinning));
  }

  function finishManualSpin() {
    const remaining = manualRefreshSpinUntil - Date.now();
    if (remaining > 0) {
      if (spinEndTimer) clearTimeout(spinEndTimer);
      spinEndTimer = setTimeout(() => {
        spinEndTimer = null;
        if (!liveFetchInflight) {
          isRefreshing = false;
          updateRefreshButtonVisual();
        }
      }, remaining);
    } else {
      isRefreshing = false;
      updateRefreshButtonVisual();
    }
  }

  async function fetchLiveQuota(forceRefresh, opts) {
    const manual = Boolean(opts && opts.manual);
    if (liveFetchInflight) {
      if (manual) {
        isRefreshing = true;
        manualRefreshSpinUntil = Math.max(manualRefreshSpinUntil, Date.now() + MIN_SPIN_MS);
        updateRefreshButtonVisual();
        try { await liveFetchPromise; } catch {}
        finishManualSpin();
      }
      return;
    }
    const { ccs, convSvc } = findQuotaService();
    if (!ccs && !convSvc) {
      liveFetchLastError = 'Antigravity cloudCodeService.retrieveUserQuotaSummary unavailable';
      if (manual) {
        isRefreshing = true;
        manualRefreshSpinUntil = Date.now() + MIN_SPIN_MS;
        updateRefreshButtonVisual();
        finishManualSpin();
      }
      return;
    }
    liveFetchInflight = true;
    lastAutoFetchAttemptAt = Date.now();
    if (manual) {
      isRefreshing = true;
      manualRefreshSpinUntil = Date.now() + MIN_SPIN_MS;
    }
    updateRefreshButtonVisual();

    const run = (async () => {
      try {
        let res = null;
        internalFetchDepth++;
        try {
          if (ccs) res = await ccs.retrieveUserQuotaSummary(Boolean(forceRefresh));
          else if (convSvc) res = await convSvc.retrieveUserQuotaSummary(forceRefresh ? { forceRefresh: true } : {});
        } finally {
          internalFetchDepth--;
        }
        const groups = res?.response?.groups || res?.groups;
        if (Array.isArray(groups) && groups.length) {
          const now = Date.now();
          lastQuotaGroups = summarizeGroups(groups, now);
          lastSyncedAt = now;
          liveFetchLastError = '';
        } else {
          liveFetchLastError = 'retrieveUserQuotaSummary returned empty groups';
        }
      } catch (err) {
        liveFetchLastError = String(err?.message || err);
      } finally {
        liveFetchInflight = false;
        liveFetchPromise = null;
        if (manual) {
          finishManualSpin();
        } else {
          updateRefreshButtonVisual();
        }
        if (!disposed && healthTracker.shouldRunExternalSync()) syncAll();
      }
    })();
    liveFetchPromise = run;
    await run;
  }

  function scheduleEventQuotaRefresh(delayMs) {
    if (disposed || document.hidden) return;
    const now = Date.now();
    if (now - lastEventRefreshAt < EVENT_REFRESH_COOLDOWN_MS) return;
    if (eventRefreshTimer) clearTimeout(eventRefreshTimer);
    const wait = typeof delayMs === 'number' && delayMs >= 0 ? delayMs : EVENT_REFRESH_DEBOUNCE_MS;
    eventRefreshTimer = setTimeout(() => {
      eventRefreshTimer = null;
      if (disposed || document.hidden || settings.enabled === false) return;
      const t = Date.now();
      if (t - lastEventRefreshAt < EVENT_REFRESH_COOLDOWN_MS) return;
      lastEventRefreshAt = t;
      void fetchLiveQuota(true, { manual: false });
    }, wait);
  }

  async function triggerLiveQuotaRefresh() {
    const now = Date.now();
    if (isRefreshing || now - lastRefreshClickAt < REFRESH_COOLDOWN_MS) return;
    lastRefreshClickAt = now;
    lastEventRefreshAt = now;
    await fetchLiveQuota(true, { manual: true });
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.agy-quota-footer-group{display:inline-flex;align-items:center;gap:2px;flex-shrink:0}',
      '.agy-quota-ctx-slot{display:inline-flex;align-items:center;flex:0 0 auto;width:62px}',
      '.agy-quota-ctx-slot[data-places="1"]{width:72px}',
      '.agy-quota-ctx-slot[data-places="2"]{width:80px}',
      '.agy-quota-ctx-slot[data-hidden=true]{display:none;width:0}',
      '.agy-quota-ctx-slot .agy-quota-ctx-trigger{width:100%;justify-content:flex-start}',
      '.agy-quota-ctx-pending{opacity:.42;pointer-events:none}',
      '.agy-quota-trigger{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 7px;border-radius:999px;border:none;background:transparent;color:inherit;font-size:12px;font-weight:500;cursor:pointer;line-height:1;transition:background-color 140ms ease;font-variant-numeric:tabular-nums}',
      '.agy-quota-trigger *{pointer-events:none}',
      '.agy-quota-trigger:hover{background:color-mix(in srgb,currentColor 10%,transparent)}',
      '.agy-quota-values{display:inline-flex;align-items:center;gap:2px}',
      '.agy-quota-ring-box{position:relative;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:999px;flex:none}',
      '.agy-quota-ring-box[data-pulse-state=running]::before,.agy-quota-ring-box[data-pulse-state=waiting]::before,.agy-quota-ring-box[data-pulse-state=error]::before{content:"";position:absolute;inset:-2px;border-radius:999px;pointer-events:none}',
      '.agy-quota-ring-box[data-pulse-state=running]::before{border:1.5px solid #3B82F6;animation:agy-quota-ring-pulse-blue 1.4s ease-in-out infinite}',
      '.agy-quota-ring-box[data-pulse-state=running] svg{animation:agy-quota-ring-breathe 1.4s ease-in-out infinite}',
      '.agy-quota-ring-box[data-pulse-state=waiting]::before{border:1.5px solid #F59E0B;animation:agy-quota-ring-pulse-amber 1.15s ease-in-out infinite}',
      '.agy-quota-ring-box[data-pulse-state=error]::before{border:1.5px solid #EF4444;animation:agy-quota-ring-pulse-red .95s ease-in-out infinite}',
      '@keyframes agy-quota-ring-breathe{0%,100%{opacity:1}50%{opacity:.52}}',
      '@keyframes agy-quota-ring-pulse-blue{0%{transform:scale(.9);opacity:.85;box-shadow:0 0 0 0 rgba(59,130,246,.55)}70%{transform:scale(1.18);opacity:.15;box-shadow:0 0 0 4px rgba(59,130,246,0)}100%{transform:scale(1.22);opacity:0}}',
      '@keyframes agy-quota-ring-pulse-amber{0%{transform:scale(.9);opacity:.9;box-shadow:0 0 0 0 rgba(245,158,11,.6)}70%{transform:scale(1.2);opacity:.15;box-shadow:0 0 0 4px rgba(245,158,11,0)}100%{transform:scale(1.24);opacity:0}}',
      '@keyframes agy-quota-ring-pulse-red{0%{transform:scale(.9);opacity:.95;box-shadow:0 0 0 0 rgba(239,68,68,.68)}70%{transform:scale(1.22);opacity:.18;box-shadow:0 0 0 5px rgba(239,68,68,0)}100%{transform:scale(1.26);opacity:0}}',
      '.agy-quota-item-pair{display:inline-flex;align-items:baseline}',
      '.agy-quota-wtag{font-size:10.5px;font-weight:500;opacity:.66;margin-right:2px}',
      '.agy-quota-ctx-trigger{opacity:.82}',
      '.agy-quota-ctx-trigger:hover{opacity:1}',
      '.agy-quota-sep{opacity:.45}',
      '.agy-quota-halo-root{position:absolute;inset:0;pointer-events:none;z-index:2;border-radius:inherit}',
      '.agy-quota-halo-svg{position:absolute;inset:-5px;width:calc(100% + 10px);height:calc(100% + 10px);pointer-events:none;overflow:visible;transition:opacity 280ms ease}',
      '.agy-quota-halo-track{stroke:color-mix(in srgb,var(--foreground,#888) 12%,transparent)}',
      '.agy-quota-halo-glow{opacity:.24;filter:blur(2.8px);transition:stroke-dasharray 420ms cubic-bezier(.22,1,.36,1),stroke-dashoffset 420ms cubic-bezier(.22,1,.36,1)}',
      '.agy-quota-halo-stroke{opacity:.88;transition:stroke-dasharray 420ms cubic-bezier(.22,1,.36,1),stroke-dashoffset 420ms cubic-bezier(.22,1,.36,1)}',
      '.agy-quota-popover{position:fixed;z-index:2147483000;width:276px;max-height:80vh;overflow-y:auto;border-radius:14px;border:1px solid color-mix(in srgb,var(--foreground,#fff) 12%,transparent);background:var(--popover,#16181d);color:var(--popover-foreground,#f3f4f6);box-shadow:0 12px 32px rgba(0,0,0,.38);font-family:inherit;font-size:12px;line-height:1.4;user-select:none}',
      '.agy-quota-update-slot{display:none;border-bottom:1px solid color-mix(in srgb,currentColor 10%,transparent)}',
      '.agy-quota-update-slot[data-visible=true]{display:block}',
      '.agy-quota-update-banner{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:8px 12px;border:none;background:color-mix(in srgb,#3B82F6 16%,transparent);color:#60A5FA;font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;text-align:center;transition:background-color 140ms ease}',
      '.agy-quota-update-banner:hover:not(:disabled){background:color-mix(in srgb,#3B82F6 24%,transparent)}',
      '.agy-quota-update-banner:disabled{cursor:default}',
      '.agy-quota-update-banner[data-state=done]{background:color-mix(in srgb,#10B981 16%,transparent);color:#34D399}',
      '.agy-quota-update-banner[data-state=error]{background:color-mix(in srgb,#EF4444 16%,transparent);color:#F87171}',
      '.agy-quota-update-dot{width:6px;height:6px;border-radius:50%;background:#EF4444;flex:none}',
      '.agy-quota-update-spin{display:inline-flex;animation:agy-quota-spin 650ms linear infinite}',
      '.agy-quota-pop-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid color-mix(in srgb,currentColor 9%,transparent);font-size:13px;font-weight:500;opacity:.88}',
      '.agy-quota-pop-actions{display:inline-flex;align-items:center;gap:6px;flex:none}',
      '.agy-quota-pop-synced{font-size:11px;font-weight:400;opacity:.55;font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.agy-quota-refresh-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:6px;border:none;background:transparent;color:inherit;cursor:pointer;opacity:.75;transition:background-color 140ms ease,color 140ms ease,opacity 140ms ease,transform 120ms ease}',
      '.agy-quota-refresh-btn:hover{opacity:1;background:color-mix(in srgb,currentColor 10%,transparent)}',
      '.agy-quota-refresh-btn:active{transform:scale(.9)}',
      '.agy-quota-refresh-btn svg{transform-origin:center;display:block}',
      '.agy-quota-refresh-btn[data-spinning=true]{opacity:1;color:#3B82F6}',
      '.agy-quota-refresh-btn[data-spinning=true] svg{animation:agy-quota-spin 650ms linear infinite}',
      '.agy-quota-group{padding:12px 14px;border-bottom:1px solid color-mix(in srgb,currentColor 8%,transparent)}',
      '.agy-quota-group:last-child{border-bottom:none}',
      '.agy-quota-group-head{display:flex;align-items:center;gap:7px;font-size:14px;font-weight:600;margin-bottom:8px}',
      '.agy-quota-dot{width:7px;height:7px;border-radius:999px;background:color-mix(in srgb,currentColor 32%,transparent);flex:none}',
      '.agy-quota-dot[data-active=true]{background:#3B82F6}',
      '.agy-quota-row-meta{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:4px;font-size:12px}',
      '.agy-quota-row-label{opacity:.72}',
      '.agy-quota-row-right{display:flex;align-items:baseline;gap:8px;font-variant-numeric:tabular-nums}',
      '.agy-quota-countdown{opacity:.65;font-size:11.5px}',
      '.agy-quota-pct{font-weight:600;font-size:13px}',
      '.agy-quota-bar-track{position:relative;height:6px;border-radius:999px;background:color-mix(in srgb,currentColor 14%,transparent);margin-bottom:10px;overflow:visible}',
      '.agy-quota-bar-fill{height:100%;border-radius:999px;background:#3B82F6;transition:width 240ms ease}',
      '.agy-quota-bar-fill[data-inactive=true]{background:#6078A8}',
      '.agy-quota-row-disabled{opacity:.46}',
      '.agy-quota-row-disabled .agy-quota-bar-fill{background:#64748B}',
      '.agy-quota-bar-marker{position:absolute;top:-2px;bottom:-2px;width:2px;border-radius:2px;background:rgba(255,255,255,.78);transform:translateX(-1px)}',
      '.agy-quota-pace{display:flex;flex-direction:column;gap:3px;font-size:11.5px;margin-top:2px}',
      '.agy-quota-pace-line{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.agy-quota-pace-muted{opacity:.62}',
      '.agy-quota-pace-pos{color:#4ADE80;font-weight:500}',
      '.agy-quota-pace-neg{color:#F87171;font-weight:500}',
      '.agy-quota-daily-band{margin-top:6px;display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:11.5px;font-variant-numeric:tabular-nums}',
      '.agy-quota-daily-main{display:inline-flex;align-items:baseline;gap:4px;font-weight:500}',
      '.agy-quota-daily-main[data-tone=ok]{color:#4ADE80}',
      '.agy-quota-daily-main[data-tone=over]{color:#F87171}',
      '.agy-quota-daily-sub{display:inline-flex;align-items:baseline;gap:4px;white-space:nowrap}',
      '.agy-quota-daily-label{opacity:.62}',
      '.agy-quota-daily-val{font-weight:600;font-size:13px;font-variant-numeric:tabular-nums}',
      '.agy-quota-side-card{margin:4px 8px 6px;padding:8px 10px;border-radius:10px;border:1px solid color-mix(in srgb,currentColor 10%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);cursor:pointer;font-size:11px;line-height:1.35;font-variant-numeric:tabular-nums;transition:background-color 140ms ease,border-color 140ms ease;user-select:none}',
      '.agy-quota-side-card:hover{background:color-mix(in srgb,currentColor 7%,transparent);border-color:color-mix(in srgb,currentColor 16%,transparent)}',
      '.agy-quota-side-group{display:flex;flex-direction:column;gap:4px}',
      '.agy-quota-side-group + .agy-quota-side-group{margin-top:6px;padding-top:6px;border-top:1px solid color-mix(in srgb,currentColor 8%,transparent)}',
      '.agy-quota-side-hd{display:flex;align-items:center;justify-content:space-between;gap:6px;font-weight:600;font-size:11.5px}',
      '.agy-quota-side-hd-left{display:flex;align-items:center;gap:5px;min-width:0}',
      '.agy-quota-side-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.agy-quota-side-upd{width:6px;height:6px;border-radius:999px;background:#EF4444;flex:none}',
      '.agy-quota-side-metrics{display:grid;grid-template-columns:1fr 1fr;gap:6px}',
      '.agy-quota-side-cell{display:flex;flex-direction:column;gap:3px;min-width:0}',
      '.agy-quota-side-cell[data-disabled=true]{opacity:.45}',
      '.agy-quota-side-cell-top{display:flex;align-items:baseline;justify-content:space-between;gap:4px}',
      '.agy-quota-side-lbl{opacity:.62;font-size:10.5px}',
      '.agy-quota-side-pct{font-weight:600;font-size:11.5px}',
      '.agy-quota-side-track{height:3.5px;border-radius:999px;background:color-mix(in srgb,currentColor 14%,transparent);overflow:hidden}',
      '.agy-quota-side-fill{height:100%;border-radius:999px;transition:width 240ms ease}',
      '.agy-quota-side-other-row{display:flex;align-items:center;justify-content:space-between;gap:6px;opacity:.78}',
      '.agy-quota-side-other-vals{display:inline-flex;align-items:center;gap:6px;font-weight:500}',
      '[data-testid="cascade-system-message-toolbar"] > div[data-agy-turn-row="1"]{justify-content:flex-end !important}',
      '.agy-quota-turn-badge{display:inline-flex;align-items:center;flex:0 1 auto;min-width:0;max-width:100%;margin-right:auto;padding-left:2px;font-size:11.5px;line-height:1.35;color:color-mix(in srgb,currentColor 60%,transparent);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;user-select:none;cursor:default;font-variant-numeric:tabular-nums;transition:color 120ms ease}',
      '.agy-quota-turn-badge:hover{color:currentColor}',
      '.agy-quota-turn-model{font-weight:500;overflow:hidden;text-overflow:ellipsis}',
      '.agy-quota-turn-sep{margin:0 4px;opacity:.45;flex:none}',
      '#agy-quota-turn-tooltip{position:fixed;z-index:2147483001;width:396px;max-width:calc(100vw - 16px);padding:12px 14px;border-radius:12px;border:1px solid color-mix(in srgb,var(--foreground,#fff) 13%,transparent);background:var(--popover,#16181d);color:var(--popover-foreground,#f3f4f6);box-shadow:0 14px 36px rgba(0,0,0,.42);font-family:inherit;font-size:12px;line-height:1.45;font-variant-numeric:tabular-nums;user-select:none;opacity:0;visibility:hidden;pointer-events:none;transform:translateY(3px);transition:opacity 110ms ease,transform 110ms ease,visibility 110ms}',
      '#agy-quota-turn-tooltip[data-visible="1"]{opacity:1;visibility:visible;pointer-events:auto;transform:translateY(0)}',
      '.agy-tmt-hdr{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:9px;margin-bottom:9px;border-bottom:1px solid color-mix(in srgb,currentColor 9%,transparent)}',
      '.agy-tmt-model{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.agy-tmt-chip{flex:none;font-size:11px;font-weight:500;padding:1.5px 8px;border-radius:999px;background:color-mix(in srgb,currentColor 9%,transparent);opacity:.85}',
      '.agy-tmt-grid{display:flex;flex-direction:column;gap:6px}',
      '.agy-tmt-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;font-size:12px}',
      '.agy-tmt-lbl{opacity:.62;white-space:nowrap;flex:none}',
      '.agy-tmt-val{text-align:right;font-weight:500;word-break:break-word}',
      '.agy-tmt-sub{opacity:.65;font-weight:400}',
      '.agy-tmt-warn{color:#F59E0B}',
      '.agy-tmt-crit{color:#EF4444}',
      '.agy-tmt-models{margin-top:9px;padding-top:9px;border-top:1px solid color-mix(in srgb,currentColor 9%,transparent);display:flex;flex-direction:column;gap:5px}',
      '.agy-tmt-sec-lbl{font-size:11px;opacity:.6;margin-bottom:2px}',
      '.agy-tmt-m-item{display:flex;flex-direction:column;gap:1px;font-size:11.5px}',
      '.agy-tmt-m-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:500}',
      '.agy-tmt-m-stats{opacity:.7;font-size:11px}',
      '.agy-quota-kv{display:flex;align-items:center;justify-content:space-between;padding:4px 0;font-variant-numeric:tabular-nums}',
      '.agy-quota-kv-k{opacity:.68}',
      '.agy-quota-kv-v{font-weight:500}',
      '.agy-quota-ctx-pop{width:304px;padding:13px 15px 14px}',
      '.agy-quota-ctx-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}',
      '.agy-quota-ctx-title{font-size:12.5px;opacity:.68}',
      '.agy-quota-ctx-badge{font-size:11.5px;padding:2px 9px;border-radius:999px;background:color-mix(in srgb,currentColor 10%,transparent);color:inherit;opacity:.82;white-space:nowrap}',
      '.agy-quota-ctx-hero{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:9px;font-variant-numeric:tabular-nums}',
      '.agy-quota-ctx-hero-pct{font-size:15px;font-weight:700;letter-spacing:-0.01em}',
      '.agy-quota-ctx-hero-ratio{font-size:13px;opacity:.68}',
      '.agy-quota-ctx-list{display:flex;flex-direction:column;gap:8px;margin-top:10px}',
      '.agy-quota-ctx-row{display:grid;grid-template-columns:10px 1fr auto 52px;align-items:center;gap:9px;font-size:13px;font-variant-numeric:tabular-nums}',
      '.agy-quota-ctx-sq{width:9px;height:9px;border-radius:2.5px;display:inline-block}',
      '.agy-quota-ctx-sq-free{background:transparent;border:1.5px solid color-mix(in srgb,currentColor 32%,transparent)}',
      '.agy-quota-ctx-dot{width:8px;height:8px;border-radius:999px;display:inline-block}',
      '.agy-quota-ctx-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.agy-quota-ctx-name-muted{opacity:.72}',
      '.agy-quota-ctx-tok{opacity:.65;text-align:right}',
      '.agy-quota-ctx-pct{text-align:right;font-weight:500}',
      '.agy-quota-ctx-divider{height:1px;background:color-mix(in srgb,currentColor 10%,transparent);margin:12px 0 11px}',
      '.agy-quota-dual-bar{display:flex;align-items:center;gap:2px;height:5px;border-radius:999px;overflow:hidden;margin-bottom:10px;background:color-mix(in srgb,currentColor 12%,transparent)}',
      '.agy-quota-dual-seg{height:100%;border-radius:999px;min-width:3px;transition:width 240ms ease}',
      '.agy-quota-git-bar{display:flex;align-items:center;width:100%;box-sizing:border-box;padding:2px 6px 5px;min-width:0;overflow:hidden;user-select:none}',
      '.surface-composer-card > .agy-quota-git-bar{padding:5px 12px 4px;border-bottom:1px solid color-mix(in srgb,var(--border,#fff) 50%,transparent)}',
      '.agy-quota-git-strip{display:flex;flex-wrap:wrap;align-items:center;gap:2px 14px;width:100%;box-sizing:border-box;min-width:0;min-height:26px;padding:0 7px;font-size:13px;line-height:1.35;color:var(--muted-foreground,color-mix(in srgb,var(--foreground,#fff) 62%,transparent))}',
      '.agy-quota-git-item{display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:100%;height:26px;padding:0 6px;margin:0 -6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:13px;line-height:1.35;text-align:left;transition:background-color 120ms ease,color 120ms ease}',
      '.agy-quota-git-env{cursor:default;flex:0 0 auto}',
      '.agy-quota-git-ws{flex:0 1 auto;overflow:hidden}',
      '.agy-quota-git-btn{cursor:pointer}',
      '.agy-quota-git-btn:hover,.agy-quota-git-btn[aria-expanded="true"]{color:var(--foreground,#fff);background:color-mix(in srgb,var(--foreground,#fff) 6%,transparent)}',
      '.agy-quota-git-btn *{pointer-events:none}',
      '.agy-quota-git-icon{display:inline-flex;align-items:center;flex-shrink:0;color:currentColor;opacity:.82}',
      '.agy-quota-git-btn:hover .agy-quota-git-icon,.agy-quota-git-btn[aria-expanded="true"] .agy-quota-git-icon{opacity:.96}',
      '.agy-quota-git-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.agy-quota-git-tag{display:inline-flex;align-items:center;padding:1px 6px;border-radius:9999px;font-size:11px;line-height:15px;font-weight:500;flex-shrink:0;background:color-mix(in srgb,var(--foreground,#fff) 8%,transparent);color:var(--muted-foreground,inherit)}',
      '.agy-quota-git-chev{display:inline-flex;align-items:center;flex-shrink:0;opacity:.68;margin-inline-start:-2px}',
      '.agy-quota-git-btn:hover .agy-quota-git-chev,.agy-quota-git-btn[aria-expanded="true"] .agy-quota-git-chev{opacity:.96}',
      '.agy-quota-git-dirty{width:6px;height:6px;border-radius:50%;background:#F59E0B;flex:none}',
      '.agy-quota-git-pop{width:316px;max-width:min(360px,calc(100vw - 24px))}',
      '.agy-quota-git-search-wrap{padding:8px 10px;border-bottom:1px solid color-mix(in srgb,currentColor 10%,transparent)}',
      '.agy-quota-git-search{width:100%;height:30px;padding:0 9px;border-radius:8px;border:1px solid color-mix(in srgb,currentColor 14%,transparent);background:color-mix(in srgb,currentColor 5%,transparent);color:inherit;font-size:12.5px;outline:none;box-sizing:border-box}',
      '.agy-quota-git-search:focus{border-color:#3B82F6}',
      '.agy-quota-branch-list{display:flex;flex-direction:column;gap:2px;padding:6px;max-height:260px;overflow-y:auto}',
      '.agy-quota-branch-item{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:7px 9px;border:none;border-radius:8px;background:transparent;color:inherit;font-size:12.5px;text-align:left;cursor:pointer}',
      '.agy-quota-branch-item:hover{background:color-mix(in srgb,currentColor 9%,transparent)}',
      '.agy-quota-branch-item[data-current=true]{background:color-mix(in srgb,#3B82F6 16%,transparent);font-weight:600}',
      '.agy-quota-branch-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.agy-quota-folder-path{font-size:11px;opacity:.6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.agy-quota-branch-err{padding:8px 12px;color:#F87171;font-size:11.5px;border-top:1px solid color-mix(in srgb,currentColor 10%,transparent)}',
      '[data-agy-quota-sb-state]{position:relative!important;border-radius:8px;transition:background-color 180ms ease}',
      '[data-agy-quota-sb-state="running"]{background-color:rgba(16,185,129,.10)!important}',
      '[data-agy-quota-sb-state="running"][data-agy-quota-sb-tone="accent"]{background-color:rgba(59,130,246,.11)!important}',
      '[data-agy-quota-sb-state="waiting"]{background-color:rgba(245,158,11,.12)!important}',
      '[data-agy-quota-sb-state]::before{content:"";position:absolute;left:2px;top:6px;bottom:6px;width:3px;border-radius:999px;pointer-events:none;z-index:3}',
      '[data-agy-quota-sb-state="running"]::before{background:#10B981;animation:agy-quota-bar-breathe 2.2s ease-in-out infinite}',
      '[data-agy-quota-sb-state="running"][data-agy-quota-sb-tone="accent"]::before{background:#3B82F6}',
      '[data-agy-quota-sb-state="waiting"]::before{background:#F59E0B;animation:agy-quota-bar-breathe 1.6s ease-in-out infinite}',
      '[data-agy-quota-sb-state] a[href^="/c/"]{font-weight:500}',
      '@keyframes agy-quota-bar-breathe{0%,100%{opacity:1}50%{opacity:.4}}',
      '@keyframes agy-quota-spin{to{transform:rotate(360deg)}}',
      '@media(prefers-reduced-motion:reduce){.agy-quota-halo-svg,.agy-quota-halo-glow,.agy-quota-halo-stroke,.agy-quota-bar-fill{transition:none}[data-agy-quota-sb-state]::before{animation:none}}'
    ].join('');
    document.head.appendChild(style);
  }

  function inferClientContextLimit(modelLabel) {
    const lower = String(modelLabel || '').toLowerCase();
    if (/neon|carbon|hydrogen|helium|argon/.test(lower)) return 512000;
    if (/claude/.test(lower)) return 200000;
    if (/gpt-5|o1|o3|o4/.test(lower)) return 200000;
    if (/gpt-4/.test(lower)) return 128000;
    if (/gemini/.test(lower)) return 1000000;
    return 512000;
  }

  function makeZeroContext(modelLabel) {
    const maxTokens = inferClientContextLimit(modelLabel);
    return {
      conversationId: currentConversationId(),
      model: modelLabel || '',
      usedTokens: 0,
      maxTokens,
      freeTokens: maxTokens,
      usedFraction: 0,
      freeFraction: 1,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheHitFraction: 0,
      newInputFraction: 0,
      compactions: 0
    };
  }

  function svgContextIcon(usedFraction) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('viewBox', '0 0 18 18');
    svg.setAttribute('fill', 'none');
    const r = 6.5;
    const c = 2 * Math.PI * r;
    const bg = document.createElementNS(ns, 'circle');
    bg.setAttribute('cx', '9'); bg.setAttribute('cy', '9'); bg.setAttribute('r', String(r));
    bg.setAttribute('stroke', 'currentColor'); bg.setAttribute('stroke-opacity', '0.22'); bg.setAttribute('stroke-width', '2');
    svg.appendChild(bg);
    if ((usedFraction || 0) > 0) {
      const fg = document.createElementNS(ns, 'circle');
      fg.setAttribute('cx', '9'); fg.setAttribute('cy', '9'); fg.setAttribute('r', String(r));
      fg.setAttribute('stroke', contextToneFor(usedFraction)); fg.setAttribute('stroke-width', '2'); fg.setAttribute('stroke-linecap', 'round');
      fg.setAttribute('stroke-dasharray', (c * Math.max(0.02, usedFraction)).toFixed(2) + ' ' + c.toFixed(2));
      fg.setAttribute('transform', 'rotate(-90 9 9)');
      svg.appendChild(fg);
    }
    return svg;
  }

  function shouldShowComposerUpdate() {
    if (!settings.composerUpdateBadgeEnabled || !updateState) return false;
    if (updateState.hasUndismissedBanner) return true;
    if (updateState.phase === 'error' && updateState.latestVersion && updateState.dismissedVersion !== updateState.latestVersion) return true;
    return false;
  }

  function svgRingIcon(items, showUpdateDot) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('viewBox', '0 0 18 18');
    svg.setAttribute('fill', 'none');

    const outer = items[0];
    const inner = items[1];
    const outerTone = indicatorColorFor(outer);
    const outerR = 7;
    const outerC = 2 * Math.PI * outerR;

    const bg1 = document.createElementNS(ns, 'circle');
    bg1.setAttribute('cx', '9'); bg1.setAttribute('cy', '9'); bg1.setAttribute('r', String(outerR));
    bg1.setAttribute('stroke', 'currentColor'); bg1.setAttribute('stroke-opacity', '0.18'); bg1.setAttribute('stroke-width', '2');
    svg.appendChild(bg1);

    const fg1 = document.createElementNS(ns, 'circle');
    fg1.setAttribute('cx', '9'); fg1.setAttribute('cy', '9'); fg1.setAttribute('r', String(outerR));
    fg1.setAttribute('stroke', outerTone); fg1.setAttribute('stroke-width', '2'); fg1.setAttribute('stroke-linecap', 'round');
    fg1.setAttribute('stroke-dasharray', (outerC * (outer?.fraction ?? 0)).toFixed(2) + ' ' + outerC.toFixed(2));
    fg1.setAttribute('transform', 'rotate(-90 9 9)');
    svg.appendChild(fg1);

    if (inner) {
      const innerTone = indicatorColorFor(inner);
      const innerR = 3.8;
      const innerC = 2 * Math.PI * innerR;
      const bg2 = document.createElementNS(ns, 'circle');
      bg2.setAttribute('cx', '9'); bg2.setAttribute('cy', '9'); bg2.setAttribute('r', String(innerR));
      bg2.setAttribute('stroke', 'currentColor'); bg2.setAttribute('stroke-opacity', '0.16'); bg2.setAttribute('stroke-width', '1.8');
      svg.appendChild(bg2);

      const fg2 = document.createElementNS(ns, 'circle');
      fg2.setAttribute('cx', '9'); fg2.setAttribute('cy', '9'); fg2.setAttribute('r', String(innerR));
      fg2.setAttribute('stroke', innerTone); fg2.setAttribute('stroke-width', '1.8'); fg2.setAttribute('stroke-linecap', 'round');
      fg2.setAttribute('stroke-dasharray', (innerC * inner.fraction).toFixed(2) + ' ' + innerC.toFixed(2));
      fg2.setAttribute('transform', 'rotate(-90 9 9)');
      svg.appendChild(fg2);
    }

    if (showUpdateDot) {
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('cx', '9');
      dot.setAttribute('cy', '9');
      dot.setAttribute('r', '1.75');
      dot.setAttribute('fill', '#EF4444');
      svg.appendChild(dot);
    }
    return svg;
  }

  function closePopover() {
    if (popoverAnchor && popoverAnchor.getAttribute?.('aria-expanded') === 'true') {
      popoverAnchor.setAttribute('aria-expanded', 'false');
    }
    popoverKind = '';
    popoverAnchor = null;
    popoverContext = null;
    popoverGit = null;
    popoverGitFolders = null;
    popoverGitBranches = null;
    popoverGitQuery = '';
    popoverGitLoading = false;
    popoverGitError = '';
    popoverUpdateSlot = null;
    popoverLastUpdateSig = '';
    popoverSyncedEl = null;
    popoverRefreshBtn = null;
    popoverBodyEl = null;
    popoverLastBodySig = '';
    popoverLastContextSig = '';
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
  }

  function positionPopover() {
    if (!popoverEl || !popoverAnchor || !popoverAnchor.isConnected) return;
    const rect = popoverAnchor.getBoundingClientRect();
    const popW = popoverEl.offsetWidth || (popoverKind === 'context' ? 304 : 276);
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left + rect.width / 2 - popW / 2));
    const bottom = Math.max(12, window.innerHeight - rect.top + 8);
    popoverEl.style.left = left + 'px';
    popoverEl.style.bottom = bottom + 'px';
  }

  function formatContextDetailPct(fraction) {
    const f = clamp(fraction);
    if (f == null) return '--';
    const places = settings.decimalPlaces === 2 ? 2 : 1;
    return (f * 100).toFixed(places) + '%';
  }

  function renderContextPopoverContent() {
    if (popoverKind !== 'context' || !popoverEl || !popoverContext) return;
    const m = msg();
    const ctx = popoverContext;
    const ctxSig = [
      settings.language || 'en',
      settings.decimalPlaces,
      ctx.usedTokens,
      ctx.maxTokens,
      ctx.compactions || 0,
      ctx.cacheReadTokens || 0,
      ctx.inputTokens || 0
    ].join('|');
    if (popoverLastContextSig === ctxSig && popoverEl.childElementCount > 0) {
      positionPopover();
      return;
    }
    popoverLastContextSig = ctxSig;
    const freeTokens = Number.isFinite(ctx.freeTokens) ? ctx.freeTokens : Math.max(0, ctx.maxTokens - ctx.usedTokens);
    const freeFraction = Number.isFinite(ctx.freeFraction) ? ctx.freeFraction : (ctx.maxTokens > 0 ? clamp(freeTokens / ctx.maxTokens) : 0);
    const stepTotal = (ctx.cacheReadTokens || 0) + (ctx.inputTokens || 0);
    const cacheFrac = Number.isFinite(ctx.cacheHitFraction) ? ctx.cacheHitFraction : (stepTotal > 0 ? (ctx.cacheReadTokens || 0) / stepTotal : 0);
    const newFrac = Number.isFinite(ctx.newInputFraction) ? ctx.newInputFraction : (stepTotal > 0 ? (ctx.inputTokens || 0) / stepTotal : 0);

    popoverEl.className = 'agy-quota-popover agy-quota-ctx-pop';
    popoverEl.replaceChildren();

    const top = document.createElement('div');
    top.className = 'agy-quota-ctx-top';
    const title = document.createElement('span');
    title.className = 'agy-quota-ctx-title';
    title.textContent = m.contextTitle;
    top.appendChild(title);
    if ((ctx.compactions || 0) > 0) {
      const badge = document.createElement('span');
      badge.className = 'agy-quota-ctx-badge';
      badge.textContent = fmt(m.contextCompactedBadge, { n: ctx.compactions });
      top.appendChild(badge);
    }
    popoverEl.appendChild(top);

    const hero = document.createElement('div');
    hero.className = 'agy-quota-ctx-hero';
    const heroPct = document.createElement('span');
    heroPct.className = 'agy-quota-ctx-hero-pct';
    heroPct.textContent = m.contextUsedPrefix + ' ' + formatContextDetailPct(ctx.usedFraction);
    const heroRatio = document.createElement('span');
    heroRatio.className = 'agy-quota-ctx-hero-ratio';
    heroRatio.textContent = formatTokens(ctx.usedTokens) + ' / ' + formatTokens(ctx.maxTokens);
    hero.append(heroPct, heroRatio);
    popoverEl.appendChild(hero);

    const track = document.createElement('div');
    track.className = 'agy-quota-bar-track';
    track.style.marginBottom = '0';
    const fill = document.createElement('div');
    fill.className = 'agy-quota-bar-fill';
    fill.style.width = Math.max(0, Math.min(100, ctx.usedFraction * 100)).toFixed(2) + '%';
    fill.style.background = ctx.usedFraction >= 0.85 ? '#EF4444' : (ctx.usedFraction >= 0.65 ? '#F59E0B' : '#3B82F6');
    track.appendChild(fill);
    popoverEl.appendChild(track);

    const makeRow = (iconClass, iconColor, name, tok, pct, mutedName) => {
      const row = document.createElement('div');
      row.className = 'agy-quota-ctx-row';
      const icon = document.createElement('span');
      icon.className = iconClass;
      if (iconColor) icon.style.background = iconColor;
      const nameEl = document.createElement('span');
      nameEl.className = 'agy-quota-ctx-name' + (mutedName ? ' agy-quota-ctx-name-muted' : '');
      nameEl.textContent = name;
      const tokEl = document.createElement('span');
      tokEl.className = 'agy-quota-ctx-tok';
      tokEl.textContent = tok;
      const pctEl = document.createElement('span');
      pctEl.className = 'agy-quota-ctx-pct';
      pctEl.textContent = pct;
      row.append(icon, nameEl, tokEl, pctEl);
      return row;
    };

    const list = document.createElement('div');
    list.className = 'agy-quota-ctx-list';
    list.appendChild(makeRow('agy-quota-ctx-sq', '#3B82F6', m.contextUsedRow, formatTokens(ctx.usedTokens), formatContextDetailPct(ctx.usedFraction), false));
    list.appendChild(makeRow('agy-quota-ctx-sq agy-quota-ctx-sq-free', '', m.contextFreeRow, formatTokens(freeTokens), formatContextDetailPct(freeFraction), true));
    popoverEl.appendChild(list);

    if (stepTotal > 0) {
      const divider = document.createElement('div');
      divider.className = 'agy-quota-ctx-divider';
      popoverEl.appendChild(divider);

      const dual = document.createElement('div');
      dual.className = 'agy-quota-dual-bar';
      if ((ctx.cacheReadTokens || 0) > 0) {
        const segCache = document.createElement('div');
        segCache.className = 'agy-quota-dual-seg';
        segCache.style.width = (cacheFrac * 100).toFixed(2) + '%';
        segCache.style.background = '#3B82F6';
        dual.appendChild(segCache);
      }
      if ((ctx.inputTokens || 0) > 0) {
        const segNew = document.createElement('div');
        segNew.className = 'agy-quota-dual-seg';
        segNew.style.width = (newFrac * 100).toFixed(2) + '%';
        segNew.style.background = '#F59E0B';
        dual.appendChild(segNew);
      }
      popoverEl.appendChild(dual);

      const cacheList = document.createElement('div');
      cacheList.className = 'agy-quota-ctx-list';
      cacheList.style.marginTop = '0';
      cacheList.appendChild(makeRow('agy-quota-ctx-dot', '#3B82F6', m.contextCachedRow, formatTokens(ctx.cacheReadTokens || 0), formatContextDetailPct(cacheFrac), true));
      cacheList.appendChild(makeRow('agy-quota-ctx-dot', '#F59E0B', m.contextNewInputRow, formatTokens(ctx.inputTokens || 0), formatContextDetailPct(newFrac), true));
      popoverEl.appendChild(cacheList);
    }
    positionPopover();
  }

  function renderGitFoldersPopoverContent() {
    if (popoverKind !== 'git-folders' || !popoverEl || !Array.isArray(popoverGitFolders)) return;
    const m = msg();
    popoverEl.className = 'agy-quota-popover agy-quota-git-pop';
    popoverEl.replaceChildren();

    const header = document.createElement('div');
    header.className = 'agy-quota-pop-header';
    const title = document.createElement('span');
    title.textContent = m.gitFoldersTitle;
    header.appendChild(title);
    popoverEl.appendChild(header);

    const list = document.createElement('div');
    list.className = 'agy-quota-branch-list';
    for (const uri of popoverGitFolders) {
      const cleanPath = String(uri || '').replace(/^file:\\/\\//, '');
      let decodedPath = cleanPath;
      try { decodedPath = decodeURIComponent(cleanPath); } catch {}
      const name = decodedPath.replace(/\\/+$/, '').split('/').filter(Boolean).pop() || decodedPath;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'agy-quota-branch-item';
      item.style.flexDirection = 'column';
      item.style.alignItems = 'flex-start';
      item.style.gap = '2px';
      item.title = decodedPath;
      const nEl = document.createElement('span');
      nEl.className = 'agy-quota-branch-name';
      nEl.style.fontWeight = '500';
      nEl.textContent = name;
      const pEl = document.createElement('span');
      pEl.className = 'agy-quota-folder-path';
      pEl.textContent = decodedPath;
      item.append(nEl, pEl);
      item.addEventListener('click', e => {
        e.stopPropagation();
        try { navigator.clipboard?.writeText?.(decodedPath); } catch {}
        closePopover();
      });
      list.appendChild(item);
    }
    popoverEl.appendChild(list);
    positionPopover();
  }

  function renderGitBranchList(listContainer) {
    const m = msg();
    listContainer.replaceChildren();
    if (popoverGitLoading) {
      const loading = document.createElement('div');
      loading.className = 'agy-quota-group agy-quota-pace-muted';
      loading.textContent = m.gitBranchLoading;
      listContainer.appendChild(loading);
      return;
    }
    const q = popoverGitQuery.trim().toLowerCase();
    const all = Array.isArray(popoverGitBranches) ? popoverGitBranches : [];
    const branches = q ? all.filter(b => String(b.name || '').toLowerCase().includes(q)) : all;
    if (!branches.length) {
      const empty = document.createElement('div');
      empty.className = 'agy-quota-group agy-quota-pace-muted';
      empty.textContent = m.gitBranchEmpty;
      listContainer.appendChild(empty);
      return;
    }
    for (const b of branches) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'agy-quota-branch-item';
      item.setAttribute('data-current', String(Boolean(b.current)));
      const name = document.createElement('span');
      name.className = 'agy-quota-branch-name';
      name.textContent = b.name;
      item.appendChild(name);
      if (b.current) {
        const check = document.createElement('span');
        check.textContent = '✓';
        check.style.color = '#3B82F6';
        item.appendChild(check);
      }
      item.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (b.current) { closePopover(); return; }
        popoverGitLoading = true;
        popoverGitError = '';
        renderGitPopoverContent();
        const res = await sendGitAction('switch', popoverGit.workspacePath, {
          branch: b.name,
          cid: currentConversationId()
        });
        popoverGitLoading = false;
        if (res?.ok) {
          closePopover();
          requestGitFromHost(true);
        } else {
          popoverGitError = (m.gitBranchSwitchFailed || 'Switch failed') + (res?.error ? ': ' + res.error : '');
          renderGitPopoverContent();
        }
      });
      listContainer.appendChild(item);
    }
  }

  function renderGitPopoverContent() {
    if (popoverKind !== 'git' || !popoverEl || !popoverGit) return;
    const m = msg();
    popoverEl.className = 'agy-quota-popover agy-quota-git-pop';
    popoverEl.replaceChildren();

    const searchWrap = document.createElement('div');
    searchWrap.className = 'agy-quota-git-search-wrap';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'agy-quota-git-search';
    input.placeholder = m.gitBranchSearchPlaceholder;
    input.value = popoverGitQuery;
    searchWrap.appendChild(input);
    popoverEl.appendChild(searchWrap);

    const list = document.createElement('div');
    list.className = 'agy-quota-branch-list';
    popoverEl.appendChild(list);

    input.addEventListener('input', () => {
      popoverGitQuery = input.value;
      renderGitBranchList(list);
    });
    input.addEventListener('click', e => e.stopPropagation());

    renderGitBranchList(list);

    if (popoverGitError) {
      const errEl = document.createElement('div');
      errEl.className = 'agy-quota-branch-err';
      errEl.textContent = popoverGitError;
      popoverEl.appendChild(errEl);
    }
    positionPopover();
    setTimeout(() => { try { input.focus(); } catch {} }, 0);
  }

  function triggerComposerUpdateApply() {
    try {
      if (typeof globalThis.__agyQuotaUpdateAction === 'function') {
        globalThis.__agyQuotaUpdateAction(JSON.stringify({ action: 'apply' }));
      }
    } catch {}
  }

  function renderPopoverUpdateBanner() {
    if (!popoverUpdateSlot || !popoverUpdateSlot.isConnected) return;
    const visible = shouldShowComposerUpdate();
    const m = msg();
    const u = updateState || {};
    const sig = visible
      ? [settings.language || 'en', u.phase || '', u.latestVersion || '', u.updatedToVersion || '', u.error || ''].join('|')
      : 'hidden';
    if (popoverLastUpdateSig === sig) return;
    popoverLastUpdateSig = sig;
    popoverUpdateSlot.setAttribute('data-visible', String(visible));
    popoverUpdateSlot.replaceChildren();
    if (!visible) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'agy-quota-update-banner';
    const uPhase = u.phase || 'available';
    const ver = u.updatedToVersion || u.latestVersion || '';
    if (uPhase === 'downloading' || uPhase === 'verifying' || uPhase === 'installing') {
      btn.disabled = true;
      btn.setAttribute('data-state', 'busy');
      const spin = document.createElement('span');
      spin.className = 'agy-quota-update-spin';
      spin.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.22-8.56"/></svg>';
      const txt = document.createElement('span');
      txt.textContent = uPhase === 'downloading'
        ? fmt(m.popoverUpdateDownloading, { version: ver })
        : (uPhase === 'verifying' ? m.popoverUpdateVerifying : fmt(m.popoverUpdateInstalling, { version: ver }));
      btn.append(spin, txt);
    } else if (uPhase === 'updated_pending_reload') {
      btn.disabled = true;
      btn.setAttribute('data-state', 'done');
      btn.textContent = fmt(m.popoverUpdateDone, { version: ver });
    } else if (uPhase === 'error') {
      btn.setAttribute('data-state', 'error');
      btn.title = u.error || '';
      btn.textContent = m.popoverUpdateFailed;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        triggerComposerUpdateApply();
      });
    } else {
      btn.setAttribute('data-state', 'available');
      const dot = document.createElement('span');
      dot.className = 'agy-quota-update-dot';
      const txt = document.createElement('span');
      txt.textContent = fmt(m.popoverUpdateAvailable, { version: ver });
      btn.append(dot, txt);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        triggerComposerUpdateApply();
      });
    }
    popoverUpdateSlot.appendChild(btn);
  }

  function renderPopoverContent(onlyReactive) {
    if (!popoverEl) return;
    if (popoverKind === 'context') {
      renderContextPopoverContent();
      return;
    }
    if (popoverKind === 'git') {
      if (!onlyReactive) renderGitPopoverContent();
      return;
    }
    if (popoverKind === 'git-folders') {
      if (!onlyReactive) renderGitFoldersPopoverContent();
      return;
    }
    if (popoverKind !== 'quota') return;
    const m = msg();
    const now = Date.now();
    const activeLabel = popoverAnchor?.dataset?.agyQuotaModel || '';
    const activeKey = resolveModelGroup(activeLabel, lastQuotaGroups);

    if (!popoverRefreshBtn || !popoverRefreshBtn.isConnected || !popoverBodyEl || !popoverBodyEl.isConnected) {
      popoverEl.replaceChildren();
      const updateSlot = document.createElement('div');
      updateSlot.className = 'agy-quota-update-slot';
      const header = document.createElement('div');
      header.className = 'agy-quota-pop-header';
      const title = document.createElement('span');
      title.className = 'agy-quota-pop-title';
      title.textContent = m.popoverTitle;
      const actions = document.createElement('div');
      actions.className = 'agy-quota-pop-actions';
      const syncedEl = document.createElement('span');
      syncedEl.className = 'agy-quota-pop-synced';
      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'agy-quota-refresh-btn';
      refreshBtn.title = m.popoverRefresh;
      refreshBtn.setAttribute('aria-label', m.popoverRefresh);
      refreshBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void triggerLiveQuotaRefresh();
      });
      actions.append(syncedEl, refreshBtn);
      header.append(title, actions);
      const bodyEl = document.createElement('div');
      bodyEl.className = 'agy-quota-pop-body';
      popoverEl.append(updateSlot, header, bodyEl);
      popoverUpdateSlot = updateSlot;
      popoverLastUpdateSig = '';
      popoverSyncedEl = syncedEl;
      popoverRefreshBtn = refreshBtn;
      popoverBodyEl = bodyEl;
      popoverLastBodySig = '';
    } else {
      const titleEl = popoverEl.querySelector('.agy-quota-pop-title');
      if (titleEl && titleEl.textContent !== m.popoverTitle) titleEl.textContent = m.popoverTitle;
      if (popoverRefreshBtn.title !== m.popoverRefresh) {
        popoverRefreshBtn.title = m.popoverRefresh;
        popoverRefreshBtn.setAttribute('aria-label', m.popoverRefresh);
      }
    }
    if (popoverSyncedEl && popoverSyncedEl.isConnected) {
      const syncText = formatSyncAge(lastSyncedAt, now);
      if (popoverSyncedEl.textContent !== syncText) popoverSyncedEl.textContent = syncText;
    }
    renderPopoverUpdateBanner();
    updateRefreshButtonVisual();

    const dailyEstimates = new Map();
    for (const g of lastQuotaGroups) {
      const est = computeDailyEstimate(g, now);
      if (est) dailyEstimates.set(g.key, est);
    }

    const bodySig = [
      settings.language || 'en',
      settings.decimalPlaces,
      settings.popoverDailyWeeklyQuotaMode || 'off',
      settings.popoverDailyWeeklyQuotaBoundary || 'calendar',
      activeKey,
      ...lastQuotaGroups.map(g => {
        const dEst = dailyEstimates.get(g.key);
        const dSig = !dEst
          ? '-'
          : dEst.mode === 'live'
            ? ('L:' + dEst.dayKey + ':' + dEst.remainingDaysLabel + ':' + formatPct(dEst.todayShareFraction, false))
            : ('B:' + dEst.dayKey + ':' + (dEst.isOverBudget ? 'O:' + formatPct(dEst.overBudgetFraction, false) : 'R:' + formatPct(dEst.displayRemainingFraction, false)) + ':' + formatPct(dEst.todayBudgetFraction, false));
        return [
          g.key,
          g.shortName,
          g.fiveH ? (formatPct(g.fiveH.fraction, false) + (g.fiveH.disabled ? ':D' : '') + '@' + formatCountdown(g.fiveH.resetTimeMs, now)) : '-',
          g.weekly ? (formatPct(g.weekly.fraction, false) + (g.weekly.disabled ? ':D' : '') + '@' + formatCountdown(g.weekly.resetTimeMs, now)) : '-',
          g.pace ? (g.pace.dayIndex + ':' + g.pace.deltaPct + ':' + g.pace.dailyBudgetPct) : '-',
          dSig
        ].join(',');
      })
    ].join('|');

    if (popoverLastBodySig === bodySig) {
      positionPopover();
      return;
    }
    popoverLastBodySig = bodySig;
    popoverBodyEl.replaceChildren();

    if (!lastQuotaGroups.length) {
      const empty = document.createElement('div');
      empty.className = 'agy-quota-group agy-quota-pace-muted';
      empty.textContent = m.popoverEmpty;
      popoverBodyEl.appendChild(empty);
      positionPopover();
      return;
    }

    for (const group of lastQuotaGroups) {
      const isActive = Boolean(activeKey && group.key === activeKey);
      const sec = document.createElement('div');
      sec.className = 'agy-quota-group';

      const head = document.createElement('div');
      head.className = 'agy-quota-group-head';
      const dot = document.createElement('span');
      dot.className = 'agy-quota-dot';
      dot.setAttribute('data-active', String(isActive));
      const name = document.createElement('span');
      name.textContent = group.shortName;
      head.append(dot, name);
      sec.appendChild(head);

      const rows = [
        { label: m.window5h, bucket: group.fiveH, isWeekly: false },
        { label: m.windowWeekly, bucket: group.weekly, isWeekly: true }
      ];

      for (const row of rows) {
        if (!row.bucket || row.bucket.fraction == null) continue;
        const pctNum = row.bucket.fraction * 100;
        const rowWrap = document.createElement('div');
        if (row.bucket.disabled) {
          rowWrap.className = 'agy-quota-row-disabled';
          rowWrap.title = row.bucket.disabledReason || m.windowPausedTip;
        }
        const meta = document.createElement('div');
        meta.className = 'agy-quota-row-meta';
        const lbl = document.createElement('span');
        lbl.className = 'agy-quota-row-label';
        lbl.textContent = row.label;
        const right = document.createElement('span');
        right.className = 'agy-quota-row-right';
        const cdText = formatCountdown(row.bucket.resetTimeMs, now);
        if (cdText) {
          const cd = document.createElement('span');
          cd.className = 'agy-quota-countdown';
          cd.textContent = cdText;
          right.appendChild(cd);
        }
        const pctEl = document.createElement('span');
        pctEl.className = 'agy-quota-pct';
        pctEl.textContent = formatPct(row.bucket.fraction, false);
        right.appendChild(pctEl);
        meta.append(lbl, right);
        rowWrap.appendChild(meta);

        const track = document.createElement('div');
        track.className = 'agy-quota-bar-track';
        const fill = document.createElement('div');
        fill.className = 'agy-quota-bar-fill';
        fill.setAttribute('data-inactive', String(!isActive));
        fill.style.width = Math.max(0, Math.min(100, pctNum)).toFixed(2) + '%';
        track.appendChild(fill);

        if (row.isWeekly && group.pace && !group.pace.untouched) {
          const marker = document.createElement('div');
          marker.className = 'agy-quota-bar-marker';
          marker.style.left = Math.max(0, Math.min(100, group.pace.expectedRem * 100)).toFixed(1) + '%';
          track.appendChild(marker);
        }
        rowWrap.appendChild(track);
        sec.appendChild(rowWrap);

        if (row.isWeekly && group.pace && !group.pace.untouched) {
          const p = group.pace;
          const paceBox = document.createElement('div');
          paceBox.className = 'agy-quota-pace';

          const l1 = document.createElement('div');
          l1.className = 'agy-quota-pace-line';
          const l1Left = document.createElement('span');
          l1Left.className = 'agy-quota-pace-muted';
          l1Left.textContent = fmt(m.dayProgress, { day: p.dayIndex, total: p.totalDays });
          const l1Right = document.createElement('span');
          if (p.deltaPct >= 5) {
            l1Right.className = 'agy-quota-pace-pos';
            l1Right.textContent = fmt(m.paceSurplus, { pct: Math.abs(p.deltaPct) });
          } else if (p.deltaPct <= -5) {
            l1Right.className = 'agy-quota-pace-neg';
            l1Right.textContent = fmt(m.paceDeficit, { pct: Math.abs(p.deltaPct) });
          } else {
            l1Right.className = 'agy-quota-pace-muted';
            l1Right.textContent = m.paceSteady;
          }
          l1.append(l1Left, l1Right);

          const l2 = document.createElement('div');
          l2.className = 'agy-quota-pace-line agy-quota-pace-muted';
          const l2Left = document.createElement('span');
          l2Left.textContent = p.isFinalDay
            ? fmt(m.paceLastDayBudget, { pct: p.dailyBudgetPct })
            : fmt(m.paceDailyBudget, { pct: p.dailyBudgetPct });
          const l2Right = document.createElement('span');
          l2Right.textContent = (p.willLast || p.projectedDaysLeft == null)
            ? m.paceWillLast
            : fmt(m.paceMayRunOut, { days: Math.max(0.1, p.projectedDaysLeft).toFixed(1) });
          l2.append(l2Left, l2Right);

          paceBox.append(l1, l2);
          sec.appendChild(paceBox);

          const dailyEst = dailyEstimates.get(group.key);
          if (dailyEst) {
            const band = document.createElement('div');
            band.className = 'agy-quota-daily-band';
            const leftEl = document.createElement('span');
            leftEl.className = 'agy-quota-daily-main';
            const rightEl = document.createElement('span');
            rightEl.className = 'agy-quota-daily-sub';

            const appendMetric = (container, template, pctText, labelClass) => {
              const parts = String(template || '').split('{pct}');
              if (parts.length !== 2) {
                const span = document.createElement('span');
                if (labelClass) span.className = labelClass;
                span.textContent = fmt(template, { pct: pctText });
                container.appendChild(span);
                return;
              }
              const before = parts[0].trimEnd();
              const after = parts[1].trimStart();
              if (before) {
                const lbl = document.createElement('span');
                if (labelClass) lbl.className = labelClass;
                lbl.textContent = before;
                container.appendChild(lbl);
              }
              const val = document.createElement('span');
              val.className = 'agy-quota-daily-val';
              val.textContent = pctText;
              container.appendChild(val);
              if (after) {
                const tail = document.createElement('span');
                if (labelClass) tail.className = labelClass;
                tail.textContent = after;
                container.appendChild(tail);
              }
            };

            if (dailyEst.mode === 'live') {
              leftEl.setAttribute('data-tone', 'ok');
              appendMetric(leftEl, m.dailyQuotaLiveLeft, formatPct(dailyEst.todayShareFraction, false), '');
              const subLbl = document.createElement('span');
              subLbl.className = 'agy-quota-daily-label';
              subLbl.textContent = dailyEst.isFinalDay
                ? m.dailyQuotaFinalDay
                : fmt(m.dailyQuotaLiveRight, { days: dailyEst.remainingDaysLabel || dailyEst.remainingWholeDays });
              rightEl.appendChild(subLbl);
            } else {
              if (dailyEst.isOverBudget) {
                leftEl.setAttribute('data-tone', 'over');
                appendMetric(leftEl, m.dailyQuotaBudgetOver, formatPct(dailyEst.overBudgetFraction, false), '');
              } else {
                leftEl.setAttribute('data-tone', 'ok');
                appendMetric(leftEl, m.dailyQuotaBudgetLeft, formatPct(dailyEst.displayRemainingFraction, false), '');
              }
              if (dailyEst.isFinalDay) {
                const subLbl = document.createElement('span');
                subLbl.className = 'agy-quota-daily-label';
                subLbl.textContent = m.dailyQuotaFinalDay;
                rightEl.appendChild(subLbl);
              } else {
                appendMetric(rightEl, m.dailyQuotaBudgetRight, formatPct(dailyEst.todayBudgetFraction, false), 'agy-quota-daily-label');
              }
            }

            band.append(leftEl, rightEl);
            sec.appendChild(band);
          }
        }
      }
      popoverBodyEl.appendChild(sec);
    }
    positionPopover();
  }

  function findFlexAnchor(modelBtn) {
    let anchor = modelBtn;
    while (anchor.parentElement && getComputedStyle(anchor.parentElement).display !== 'flex') {
      anchor = anchor.parentElement;
    }
    return anchor;
  }

  function ensureFooterGroup(modelBtn) {
    let entry = mountedFooters.get(modelBtn);
    if (entry && entry.groupEl.isConnected) return entry;
    const anchor = findFlexAnchor(modelBtn);
    if (!anchor.parentElement) return null;
    const groupEl = document.createElement('span');
    groupEl.className = 'agy-quota-footer-group';
    groupEl.setAttribute('data-agy-quota-root', 'footer-group');

    const ctxSlot = document.createElement('span');
    ctxSlot.className = 'agy-quota-ctx-slot';
    ctxSlot.setAttribute('data-hidden', 'true');

    const indSlot = document.createElement('span');
    indSlot.className = 'agy-quota-ind-slot';

    groupEl.append(ctxSlot, indSlot);
    anchor.parentElement.insertBefore(groupEl, anchor.nextSibling);
    entry = { groupEl, ctxSlot, indSlot, ctxBtn: null, indBtn: null };
    mountedFooters.set(modelBtn, entry);
    return entry;
  }

  function readLiveCardSessionStatus(card, modelBtn) {
    if (!settings.indicatorStatusPulseEnabled) return null;
    try {
      const now = Date.now();
      const providers = findProviders(modelBtn || card);
      let aspState = null;
      for (const val of providers) {
        const asp = val?.cascadeContext?.state?.agentStateProvider || val?.agentStateProvider;
        if (asp && typeof asp.getState === 'function') {
          aspState = asp.getState();
          break;
        }
      }
      const rootScope = card?.closest?.('[data-cascade-id]') || card?.parentElement || document;
      const loadingEls = Array.from(rootScope.querySelectorAll?.('[data-testid="agent-loading"]') || []);
      const loadingTexts = loadingEls.map(el => (el.innerText || el.textContent || '').trim()).filter(Boolean);
      const loadingText = loadingTexts.find(t => /(?:retrying|Model unavailable|attempt\\s*\\d+\\/\\d+|重试|暂不可用|不可用)/i.test(t)) || loadingTexts[0] || '';
      const stopBtnActive = Boolean(
        (card || document).querySelector?.('[data-testid="input-cancel-button"],[data-tooltip-id="input-send-button-cancel-tooltip"],[aria-label^="Cancel ("],[aria-label^="取消生成"],[aria-label^="取消 ("]')
      );
      let live = { hasProvider: false, loadingText, stopBtnActive };
      if (aspState && typeof aspState === 'object') {
        const execStatus = aspState.executionStatus?.status;
        const execCase = execStatus?.case ? String(execStatus.case) : '';
        const traj = aspState.trajectorySlice;
        const rawErr = traj?.lastStepError;
        const lastStepType = Number(traj?.lastStepType || 0);
        const stepsTail = Array.isArray(traj?.stepsInSlice) ? traj.stepsInSlice.slice(-4) : [];
        const tailLast = stepsTail.length ? stepsTail[stepsTail.length - 1] : null;
        const errIdMatch = rawErr?.errorId ? String(rawErr.errorId).match(/-(\\d+)$/) : null;
        const errStepIdx = errIdMatch ? Number(errIdMatch[1]) : -1;
        const totalStepsLen = Number(traj?.totalStepsLength || 0);
        const isTailErr = lastStepType === 17 || Boolean(tailLast && (Number(tailLast.type) === 17 || Number(tailLast.status) === 7));
        const errSuperseded = !isTailErr && (
          (errStepIdx >= 0 && totalStepsLen > 0 && totalStepsLen - 1 - errStepIdx >= 2)
          || Boolean(tailLast && Number(tailLast.status) === 3 && Number(tailLast.type) !== 17)
        );
        const lastStepErrorMsg = (rawErr && !rawErr.isBenign && !errSuperseded)
          ? String(rawErr.shortError || rawErr.userErrorMessage || rawErr.modelErrorMessage || rawErr.fullError || '').trim()
          : '';
        const aspStatus = Number(aspState.status || 0);
        const execLoopStatus = Number(aspState.executorLoopStatus || 0);
        const effRunStatus = aspState.executorLoopStatus !== undefined && execLoopStatus !== 0 ? execLoopStatus : aspStatus;
        live = {
          hasProvider: true,
          aspStatus,
          effRunStatus,
          hasTrajectory: Boolean(traj),
          execCase,
          hasWaitingSteps: Array.isArray(aspState.waitingSteps) && aspState.waitingSteps.length > 0,
          lastStepErrorMsg,
          loadingText,
          stopBtnActive
        };
      }

      const keyEl = card || modelBtn || document.body;
      let clk = sessionClockByCard.get(keyEl);
      if (!clk) {
        clk = { execSince: 0, unconnSince: 0, lastStepsLen: -1 };
        sessionClockByCard.set(keyEl, clk);
      }
      const curStepsLen = Number(aspState?.trajectorySlice?.totalStepsLength || 0);
      const roughBusy = Boolean(live.effRunStatus === 2 || live.effRunStatus === 3 || live.execCase === 'modelRequest' || live.stopBtnActive);
      if (roughBusy) {
        if (!clk.execSince || (curStepsLen > 0 && curStepsLen !== clk.lastStepsLen)) {
          clk.execSince = now;
          clk.lastStepsLen = curStepsLen;
        }
      } else {
        clk.execSince = 0;
        clk.lastStepsLen = curStepsLen;
      }
      const hasConv = Boolean(extractConversationId(globalThis.location?.pathname || ''));
      const isUnconn = Boolean(hasConv && live.hasProvider && live.aspStatus === 0 && !live.hasTrajectory);
      if (isUnconn) {
        if (!clk.unconnSince) clk.unconnSince = now;
      } else {
        clk.unconnSince = 0;
      }
      const waitSec = clk.execSince ? Math.floor((now - clk.execSince) / 1000) : 0;
      const unconnSec = clk.unconnSince ? Math.floor((now - clk.unconnSince) / 1000) : 0;
      return evaluateSessionStatus({
        live,
        waitSec,
        unconnSec,
        navigatorOnline: globalThis.navigator ? globalThis.navigator.onLine !== false : true,
        hasConversation: hasConv
      });
    } catch {
      return null;
    }
  }

  function openQuotaPopover(anchor) {
    closePopover();
    popoverKind = 'quota';
    popoverAnchor = anchor;
    popoverEl = document.createElement('div');
    popoverEl.className = 'agy-quota-popover';
    popoverEl.setAttribute('data-agy-quota-root', 'popover');
    popoverEl.setAttribute('role', 'dialog');
    document.body.appendChild(popoverEl);
    renderPopoverContent();
    const clickNow = Date.now();
    if (!liveFetchInflight && (clickNow - lastSyncedAt >= POPOVER_OPEN_STALE_MS) && (clickNow - lastAutoFetchAttemptAt >= POPOVER_OPEN_STALE_MS)) {
      void fetchLiveQuota(true, { manual: false });
    }
  }

  function renderFooterGroup(modelBtn, card, group, modelLabel) {
    const wantsCtx = Boolean(settings.contextRingEnabled);
    const wantsInd = Boolean(settings.indicatorEnabled && group);
    if (!wantsCtx && !wantsInd) {
      const stale = mountedFooters.get(modelBtn);
      if (stale) { stale.groupEl.remove(); mountedFooters.delete(modelBtn); }
      return;
    }

    const entry = ensureFooterGroup(modelBtn);
    if (!entry) return;

    // Context slot (fixed width per decimal precision prevents shifting the quota indicator)
    const places = settings.decimalPlaces === 1 || settings.decimalPlaces === 2 ? settings.decimalPlaces : 0;
    entry.ctxSlot.setAttribute('data-places', String(places));
    const ctxResult = wantsCtx ? readContextUsageForComposer(card) : { status: 'empty', data: null };
    if (!wantsCtx) {
      entry.ctxSlot.setAttribute('data-hidden', 'true');
      if (entry.ctxBtn) { entry.ctxBtn.remove(); entry.ctxBtn = null; }
    } else {
      entry.ctxSlot.setAttribute('data-hidden', 'false');
      if (!entry.ctxBtn || !entry.ctxBtn.isConnected) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'agy-quota-trigger agy-quota-ctx-trigger';
        btn.setAttribute('data-agy-quota-root', 'context-ring');
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const latest = readContextUsageForComposer(card);
          const ctxData = latest.data || makeZeroContext(btn.dataset.agyQuotaModel || modelLabel);
          if (popoverKind === 'context' && popoverAnchor === btn) {
            closePopover();
            return;
          }
          closePopover();
          popoverKind = 'context';
          popoverAnchor = btn;
          popoverContext = ctxData;
          popoverEl = document.createElement('div');
          popoverEl.className = 'agy-quota-popover';
          popoverEl.setAttribute('data-agy-quota-root', 'popover');
          popoverEl.setAttribute('role', 'dialog');
          document.body.appendChild(popoverEl);
          renderContextPopoverContent();
        });
        entry.ctxSlot.replaceChildren(btn);
        entry.ctxBtn = btn;
      }

      entry.ctxBtn.dataset.agyQuotaModel = modelLabel;
      if (ctxResult.status === 'pending') {
        const sig = 'pending';
        if (entry.ctxBtn.dataset.agyQuotaSig !== sig) {
          entry.ctxBtn.dataset.agyQuotaSig = sig;
          entry.ctxBtn.classList.add('agy-quota-ctx-pending');
          entry.ctxBtn.replaceChildren(svgContextIcon(0));
          const placeholder = document.createElement('span');
          placeholder.textContent = '--';
          entry.ctxBtn.appendChild(placeholder);
        }
      } else {
        const ctx = ctxResult.data || makeZeroContext(modelLabel);
        if (popoverKind === 'context' && popoverAnchor === entry.ctxBtn) {
          popoverContext = ctx;
        }
        const pctText = formatPct(ctx.usedFraction, true);
        const sig = 'ready|' + pctText + '|' + contextToneFor(ctx.usedFraction) + '|' + ctx.usedFraction.toFixed(3);
        if (entry.ctxBtn.dataset.agyQuotaSig !== sig) {
          entry.ctxBtn.dataset.agyQuotaSig = sig;
          entry.ctxBtn.classList.remove('agy-quota-ctx-pending');
          entry.ctxBtn.replaceChildren(svgContextIcon(ctx.usedFraction));
          const label = document.createElement('span');
          label.textContent = pctText;
          entry.ctxBtn.appendChild(label);
        }
      }
    }

    // Quota indicator slot (right slot, never shifts)
    const items = [];
    if (wantsInd) {
      if (settings.indicatorPeriod === 'both') {
        if (group.fiveH?.fraction != null) items.push(group.fiveH);
        if (group.weekly?.fraction != null) items.push(group.weekly);
      } else {
        const picked = pickWindow(group, settings.indicatorPeriod);
        if (picked) items.push(picked);
      }
    }
    if (!items.length) {
      if (entry.indBtn) { entry.indBtn.remove(); entry.indBtn = null; }
      return;
    }

    if (!entry.indBtn || !entry.indBtn.isConnected) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-quota-trigger';
      btn.setAttribute('data-agy-quota-root', 'indicator');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (popoverKind === 'quota' && popoverAnchor === btn) {
          closePopover();
          return;
        }
        openQuotaPopover(btn);
      });
      entry.indSlot.replaceChildren(btn);
      entry.indBtn = btn;
    }

    entry.indBtn.dataset.agyQuotaModel = modelLabel;
    const showLabels = Boolean(settings.indicatorShowLabels);
    const showUpdateDot = shouldShowComposerUpdate();
    const pulseInfo = readLiveCardSessionStatus(card, modelBtn);
    const pulseState = pulseInfo ? pulseInfo.state : 'off';
    const m = msg();
    if (pulseInfo) {
      entry.indBtn.title = pulseState === 'running'
        ? m.sessionStateRunning
        : pulseState === 'waiting'
          ? m.sessionStateWaiting
          : pulseState === 'error'
            ? m.sessionStateError
            : m.sessionStateReady;
    } else if (entry.indBtn.title) {
      entry.indBtn.removeAttribute('title');
    }
    const indSig = [
      settings.indicatorPalette || 'semantic',
      showLabels ? '1' : '0',
      showUpdateDot ? 'U1' : 'U0',
      'P:' + pulseState,
      settings.language || 'en',
      isLightHostTheme() ? 'L' : 'D',
      ...items.map(it => it.window + ':' + formatPct(it.fraction, false) + ':' + indicatorColorFor(it) + ':' + it.fraction.toFixed(3))
    ].join('|');
    if (entry.indBtn.dataset.agyQuotaSig !== indSig) {
      entry.indBtn.dataset.agyQuotaSig = indSig;
      const ringEl = svgRingIcon(items, showUpdateDot);
      if (pulseState !== 'off') {
        const ringBox = document.createElement('span');
        ringBox.className = 'agy-quota-ring-box';
        ringBox.setAttribute('data-pulse-state', pulseState);
        ringBox.appendChild(ringEl);
        entry.indBtn.replaceChildren(ringBox);
      } else {
        entry.indBtn.replaceChildren(ringEl);
      }
      const valuesEl = document.createElement('span');
      valuesEl.className = 'agy-quota-values';
      items.forEach((item, idx) => {
        if (idx > 0) {
          const sep = document.createElement('span');
          sep.className = 'agy-quota-sep';
          sep.textContent = '/';
          valuesEl.appendChild(sep);
        }
        const pairEl = document.createElement('span');
        pairEl.className = 'agy-quota-item-pair';
        if (showLabels) {
          const tag = document.createElement('span');
          tag.className = 'agy-quota-wtag';
          tag.textContent = item.window === 'weekly' ? m.shortWindowWeekly : m.shortWindow5h;
          pairEl.appendChild(tag);
        }
        const span = document.createElement('span');
        span.style.color = indicatorColorFor(item);
        span.textContent = formatPct(item.fraction, false);
        pairEl.appendChild(span);
        valuesEl.appendChild(pairEl);
      });
      entry.indBtn.appendChild(valuesEl);
    }
  }

  function drawHalo(card, rootEl, group) {
    const picked = pickWindow(group, settings.haloPeriod);
    if (!picked || picked.fraction == null) {
      rootEl.replaceChildren();
      return;
    }
    const rect = card.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const pad = 5;
    const inset = 0.5;
    const w = rect.width;
    const hPx = rect.height;
    const radius = parseFloat(getComputedStyle(card).borderRadius) || 20;
    const r = Math.max(4, Math.min(radius, (w - inset * 2) / 2, (hPx - inset * 2) / 2));
    const left = pad + inset;
    const top = pad + inset;
    const right = pad + w - inset;
    const bottom = pad + hPx - inset;
    const openPath = 'M ' + (left + r) + ' ' + top + ' H ' + (right - r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + right + ' ' + (top + r) + ' V ' + (bottom - r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + (right - r) + ' ' + bottom + ' H ' + (left + r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + left + ' ' + (bottom - r) + ' V ' + (top + r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + (left + r) + ' ' + top;
    const closedPath = openPath + ' Z';

    const pct = Math.max(0, Math.min(100, picked.fraction * 100));
    const isMono = settings.haloTone === 'monochrome';
    const t = toneFor(picked.fraction);
    const haloSig = [
      Math.round(w),
      Math.round(hPx),
      Math.round(r),
      picked.window,
      pct.toFixed(2),
      isMono ? 'mono' : 'sem',
      t.level
    ].join('|');
    if (rootEl.dataset.agyQuotaSig === haloSig && rootEl.childElementCount > 0) return;
    rootEl.dataset.agyQuotaSig = haloSig;

    const full = pct >= 99.8;
    const empty = pct <= 0.4;
    const d = (full || empty) ? closedPath : openPath;
    const gradId = 'agy-quota-halo-grad-' + Math.round(w) + '-' + Math.round(hPx);
    const strokeRef = isMono ? 'color-mix(in srgb, var(--foreground, #fff) 38%, transparent)' : ('url(#' + gradId + ')');
    const glowRef = isMono ? 'color-mix(in srgb, var(--foreground, #fff) 20%, transparent)' : ('url(#' + gradId + ')');
    const dash = full ? '' : (empty ? '0.01 100' : (pct.toFixed(2) + ' 100'));
    const dashOffset = (full || empty) ? '' : String(-(100 - pct));

    const defs = isMono ? '' : (
      '<defs><linearGradient id="' + gradId + '" x1="0%" y1="0%" x2="100%" y2="100%">'
      + '<stop offset="0%" stop-color="' + t.stops[0] + '"/>'
      + '<stop offset="55%" stop-color="' + t.stops[1] + '"/>'
      + '<stop offset="100%" stop-color="' + t.stops[2] + '"/>'
      + '</linearGradient></defs>'
    );
    const trackPath = full ? '' : '<path class="agy-quota-halo-track" d="' + closedPath + '" fill="none" stroke-width="1.65"/>';
    const glowPath = empty ? '' : '<path class="agy-quota-halo-glow" d="' + d + '" pathLength="100" stroke="' + glowRef + '" stroke-width="4.2" stroke-linecap="round"' + (dash ? ' stroke-dasharray="' + dash + '"' : '') + (dashOffset ? ' stroke-dashoffset="' + dashOffset + '"' : '') + '/>';
    const arcPath = '<path class="agy-quota-halo-stroke" d="' + d + '" pathLength="100" stroke="' + strokeRef + '" stroke-width="1.65" stroke-linecap="round"' + (empty ? ' stroke-dasharray="4 4"' : (dash ? ' stroke-dasharray="' + dash + '"' : '')) + (dashOffset ? ' stroke-dashoffset="' + dashOffset + '"' : '') + '/>';

    rootEl.innerHTML = '<svg class="agy-quota-halo-svg" data-agy-quota-halo="true" viewBox="0 0 ' + (w + pad * 2).toFixed(1) + ' ' + (hPx + pad * 2).toFixed(1) + '" preserveAspectRatio="none" fill="none" aria-hidden="true">' + defs + trackPath + glowPath + arcPath + '</svg>';
  }

  function renderHalo(card, group) {
    let rootEl = mountedHalos.get(card);
    if (!settings.haloEnabled || !group) {
      if (rootEl) { rootEl.remove(); mountedHalos.delete(card); }
      const ro = resizeObservers.get(card);
      if (ro) { ro.disconnect(); resizeObservers.delete(card); }
      return;
    }
    if (!rootEl || !rootEl.isConnected) {
      if (getComputedStyle(card).position === 'static') {
        card.style.position = 'relative';
      }
      rootEl = document.createElement('div');
      rootEl.className = 'agy-quota-halo-root';
      rootEl.setAttribute('data-agy-quota-root', 'halo');
      card.insertBefore(rootEl, card.firstChild);
      mountedHalos.set(card, rootEl);
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => {
          try { drawHalo(card, rootEl, group); } catch {}
        });
        ro.observe(card);
        resizeObservers.set(card, ro);
      }
    }
    drawHalo(card, rootEl, group);
  }

  function classifySidebarState(summary) {
    if (!summary || typeof summary !== 'object') return 'idle';
    if (summary.killed === true || summary.annotations?.archived === true) return 'idle';
    const st = Number(summary.status || 0);
    const waiting = Array.isArray(summary.waitingSteps) && summary.waitingSteps.length > 0;
    if (waiting || st === 4) return 'waiting';
    const hasChildren = Boolean(summary.hasRunningSubagents || summary.hasActiveChildren);
    if (st === 2 || st === 3 || hasChildren || Boolean(summary.notFullyIdle)) return 'running';
    return 'idle';
  }

  function extractCidFromHref(href) {
    const match = String(href || '').match(/^\\/c\\/([^/?#]+)/);
    if (!match) return '';
    try { return decodeURIComponent(match[1].split('+')[0]); } catch { return ''; }
  }

  function clearSidebarRunning() {
    for (const el of document.querySelectorAll('[data-agy-quota-sb-state]')) {
      el.removeAttribute('data-agy-quota-sb-state');
      el.removeAttribute('data-agy-quota-sb-tone');
    }
  }

  function trackConversationActivity() {
    try {
      const providers = findProviders();
      const store = providers.map(v => v?.store).find(s => s && typeof s.getState === 'function');
      const summaries = store?.getState?.()?.trajectorySummaries?.summaries;
      if (!summaries || typeof summaries !== 'object') return;
      const nextRunning = new Set();
      for (const [cid, summary] of Object.entries(summaries)) {
        if (classifySidebarState(summary) === 'running') {
          nextRunning.add(cid);
        }
      }
      let finishedAny = false;
      for (const oldCid of prevRunningCids) {
        if (!nextRunning.has(oldCid)) {
          finishedAny = true;
          break;
        }
      }
      prevRunningCids = nextRunning;
      if (finishedAny) {
        scheduleEventQuotaRefresh(EVENT_REFRESH_DEBOUNCE_MS);
      }
    } catch {}
  }

  function syncSidebarRunning() {
    if (!settings.sidebarRunningEnabled || settings.enabled === false) {
      clearSidebarRunning();
      return;
    }
    try {
      const providers = findProviders();
      const store = providers.map(v => v?.store).find(s => s && typeof s.getState === 'function');
      const summaries = store?.getState?.()?.trajectorySummaries?.summaries;
      if (!summaries || typeof summaries !== 'object') return;

      let rows = Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]'));
      if (!rows.length) {
        const nav = document.querySelector('[role="navigation"][aria-label="Sidebar"],[data-testid="sidebar"],aside');
        if (nav) {
          rows = Array.from(nav.querySelectorAll('a[href^="/c/"]')).map(a => a.parentElement || a);
        }
      }

      const tone = settings.sidebarRunningTone === 'accent' ? 'accent' : 'teal';
      const activeRows = new Set();
      for (const row of rows) {
        const link = row.matches?.('a[href^="/c/"]') ? row : row.querySelector?.('a[href^="/c/"]');
        const cid = extractCidFromHref(link?.getAttribute?.('href'));
        if (!cid) continue;
        const st = classifySidebarState(summaries[cid]);
        if (st === 'running' || st === 'waiting') {
          activeRows.add(row);
          if (row.getAttribute('data-agy-quota-sb-state') !== st) {
            row.setAttribute('data-agy-quota-sb-state', st);
          }
          if (row.getAttribute('data-agy-quota-sb-tone') !== tone) {
            row.setAttribute('data-agy-quota-sb-tone', tone);
          }
        }
      }

      for (const el of document.querySelectorAll('[data-agy-quota-sb-state]')) {
        if (!activeRows.has(el)) {
          el.removeAttribute('data-agy-quota-sb-state');
          el.removeAttribute('data-agy-quota-sb-tone');
        }
      }
    } catch {}
  }

  const NATIVE_NEW_CHAT_HEADER_RE_SEL = '[data-testid="new-chat-header"],[data-testid="new-conversation-header"],[data-testid="composer-context-bar"],[data-testid="composer-environment-bar"],[data-testid="workspace-selector-trigger"],[data-testid="worktree-selector-trigger"],[data-testid="branch-selector-trigger"]';

  function hasVisibleNativeNewChatHeader(card) {
    const scope = card?.parentElement || document;
    const hit = scope.querySelector?.(NATIVE_NEW_CHAT_HEADER_RE_SEL);
    if (!hit || hit.hidden) return false;
    const rect = hit.getBoundingClientRect?.();
    return Boolean(rect && rect.width > 0 && rect.height > 0);
  }

  function renderGitBar(card) {
    let mount = mountedGitBars.get(card);
    const cid = currentConversationId();
    const git = cid ? gitCache.get(cid) : null;
    const wants = Boolean(
      settings.composerGitBarEnabled &&
      cid &&
      git &&
      git.folderName &&
      !hasVisibleNativeNewChatHeader(card)
    );
    if (!wants) {
      if (mount) { mount.remove(); mountedGitBars.delete(card); }
      return;
    }

    const parent = card.parentElement;
    const parentStyle = parent ? getComputedStyle(parent) : null;
    const isRowFlex = Boolean(parentStyle?.display?.includes('flex') && (!parentStyle.flexDirection || parentStyle.flexDirection === 'row' || parentStyle.flexDirection === 'row-reverse'));
    const hostParent = (parent && !isRowFlex) ? parent : card;
    const insertBeforeNode = hostParent === card
      ? (Array.from(card.childNodes).find(n => n?.dataset?.agyQuotaRoot !== 'halo' && n?.dataset?.agyQuotaRoot !== 'git-bar') || null)
      : card;

    if (!mount || !mount.isConnected) {
      mount = document.createElement('div');
      mount.className = 'agy-quota-git-bar';
      mount.setAttribute('data-agy-quota-root', 'git-bar');
      hostParent.insertBefore(mount, insertBeforeNode);
      mountedGitBars.set(card, mount);
    }

    const m = msg();
    const allFolders = resolveWorkspaceUris(cid);
    const extraCount = Math.max(0, allFolders.length - 1);
    const sig = [
      git.workspacePath,
      git.folderName,
      extraCount,
      git.isGitRepo ? '1' : '0',
      git.branch || '',
      git.dirty ? '1' : '0',
      settings.language || 'en'
    ].join('|');
    if (mount.dataset.agyQuotaSig === sig) return;
    mount.dataset.agyQuotaSig = sig;
    mount.replaceChildren();

    const strip = document.createElement('div');
    strip.className = 'agy-quota-git-strip';

    // 1. Local environment label (matches Antigravity native header style)
    const envItem = document.createElement('span');
    envItem.className = 'agy-quota-git-item agy-quota-git-env';
    envItem.innerHTML = '<span class="agy-quota-git-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg></span>';
    const envText = document.createElement('span');
    envText.className = 'agy-quota-git-text';
    envText.textContent = m.gitEnvLocal;
    envItem.appendChild(envText);
    strip.appendChild(envItem);

    // 2. Workspace folder (clickable when multiple folders exist)
    const folderEl = extraCount > 0 ? document.createElement('button') : document.createElement('span');
    if (extraCount > 0) folderEl.type = 'button';
    folderEl.className = 'agy-quota-git-item agy-quota-git-ws' + (extraCount > 0 ? ' agy-quota-git-btn' : '');
    folderEl.title = git.workspacePath || git.folderName;
    folderEl.innerHTML = '<span class="agy-quota-git-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></span>';
    const folderLabel = document.createElement('span');
    folderLabel.className = 'agy-quota-git-text';
    folderLabel.textContent = git.folderName;
    folderEl.appendChild(folderLabel);
    if (extraCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'agy-quota-git-tag';
      badge.textContent = '+' + extraCount;
      folderEl.appendChild(badge);
      folderEl.addEventListener('click', e => {
        e.stopPropagation();
        if (popoverKind === 'git-folders' && popoverAnchor === folderEl) {
          closePopover();
          return;
        }
        closePopover();
        popoverKind = 'git-folders';
        popoverAnchor = folderEl;
        popoverGitFolders = allFolders;
        folderEl.setAttribute('aria-expanded', 'true');
        popoverEl = document.createElement('div');
        popoverEl.className = 'agy-quota-popover agy-quota-git-pop';
        popoverEl.setAttribute('data-agy-quota-root', 'popover');
        popoverEl.setAttribute('role', 'dialog');
        document.body.appendChild(popoverEl);
        renderGitFoldersPopoverContent();
      });
    }
    strip.appendChild(folderEl);

    // 3. Git branch trigger
    if (git.isGitRepo && git.branch) {
      const branchBtn = document.createElement('button');
      branchBtn.type = 'button';
      branchBtn.className = 'agy-quota-git-item agy-quota-git-btn';
      branchBtn.title = git.dirty ? (git.branch + ' (' + m.gitBranchDirtyTip + ')') : git.branch;
      branchBtn.innerHTML = '<span class="agy-quota-git-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg></span>';
      const brLabel = document.createElement('span');
      brLabel.className = 'agy-quota-git-text';
      brLabel.textContent = git.branch;
      branchBtn.appendChild(brLabel);
      if (git.dirty) {
        const dot = document.createElement('span');
        dot.className = 'agy-quota-git-dirty';
        branchBtn.appendChild(dot);
      }
      const chev = document.createElement('span');
      chev.className = 'agy-quota-git-chev';
      chev.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
      branchBtn.appendChild(chev);

      branchBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (popoverKind === 'git' && popoverAnchor === branchBtn) {
          closePopover();
          return;
        }
        closePopover();
        popoverKind = 'git';
        popoverAnchor = branchBtn;
        popoverGit = git;
        popoverGitBranches = null;
        popoverGitQuery = '';
        popoverGitLoading = true;
        popoverGitError = '';
        branchBtn.setAttribute('aria-expanded', 'true');
        popoverEl = document.createElement('div');
        popoverEl.className = 'agy-quota-popover agy-quota-git-pop';
        popoverEl.setAttribute('data-agy-quota-root', 'popover');
        popoverEl.setAttribute('role', 'dialog');
        document.body.appendChild(popoverEl);
        renderGitPopoverContent();
        const res = await sendGitAction('list', git.workspacePath, { cid });
        if (popoverKind !== 'git' || popoverAnchor !== branchBtn) return;
        popoverGitLoading = false;
        if (res?.ok) {
          popoverGitBranches = res.branches || [];
        } else {
          popoverGitError = res?.error || 'Failed to load branches';
        }
        renderGitPopoverContent();
      });
      strip.appendChild(branchBtn);
    }

    mount.appendChild(strip);
  }

  function clearSidebarQuotaCard() {
    if (sidebarQuotaCardEl) {
      try { sidebarQuotaCardEl.remove(); } catch {}
      sidebarQuotaCardEl = null;
    }
    lastSidebarQuotaSig = '';
    const stale = document.getElementById('agy-quota-sidebar-card');
    if (stale) { try { stale.remove(); } catch {} }
  }

  function isHorizontalFlexContainer(el) {
    if (!el || el.nodeType !== 1) return false;
    try {
      const cs = getComputedStyle(el);
      if (cs.display === 'flex' || cs.display === 'inline-flex') {
        return cs.flexDirection !== 'column' && cs.flexDirection !== 'column-reverse';
      }
    } catch {}
    return false;
  }

  function resolveSidebarQuotaMount() {
    const settingsBtn = document.querySelector('[data-testid="settings-button"]');
    const directParent = settingsBtn?.parentElement;
    if (!settingsBtn || !directParent) return null;
    let anchor = settingsBtn;
    let parent = directParent;
    for (let depth = 0; depth < 3 && parent && parent.parentElement && parent.parentElement !== document.body && parent.parentElement !== document.documentElement && isHorizontalFlexContainer(parent); depth++) {
      anchor = parent;
      parent = parent.parentElement;
    }
    if (parent !== directParent && !isHorizontalFlexContainer(parent)) {
      return { parent, anchor };
    }
    return { parent: directParent, anchor: settingsBtn };
  }

  function syncSidebarQuotaCard(activeModelLabel) {
    if (!settings.sidebarQuotaCardEnabled || settings.enabled === false || !lastQuotaGroups.length) {
      clearSidebarQuotaCard();
      return;
    }
    const target = resolveSidebarQuotaMount();
    if (!target) {
      clearSidebarQuotaCard();
      return;
    }
    const m = msg();
    const activeKey = resolveModelGroup(activeModelLabel || health.activeModel || '', lastQuotaGroups) || lastQuotaGroups[0]?.key || '';
    const showUpd = shouldShowComposerUpdate();
    const sig = [
      settings.language || 'en',
      settings.decimalPlaces,
      activeKey,
      showUpd ? 1 : 0,
      ...lastQuotaGroups.map(g => [
        g.key,
        g.fiveH ? (formatPct(g.fiveH.fraction, false) + (g.fiveH.disabled ? ':D' : '')) : '-',
        g.weekly ? (formatPct(g.weekly.fraction, false) + (g.weekly.disabled ? ':D' : '')) : '-'
      ].join(','))
    ].join('|');

    let card = sidebarQuotaCardEl && sidebarQuotaCardEl.isConnected
      ? sidebarQuotaCardEl
      : document.getElementById('agy-quota-sidebar-card');
    if (!card) {
      card = document.createElement('div');
      card.id = 'agy-quota-sidebar-card';
      card.className = 'agy-quota-side-card';
      card.setAttribute('data-agy-quota-root', 'sidebar-quota');
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      const openHandler = (e) => {
        e.stopPropagation();
        if (popoverKind === 'quota' && popoverAnchor === card) {
          closePopover();
        } else {
          card.dataset.agyQuotaModel = health.activeModel || '';
          openQuotaPopover(card);
        }
      };
      card.addEventListener('click', openHandler);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openHandler(e);
        }
      });
    }
    sidebarQuotaCardEl = card;
    if (card.parentElement !== target.parent || card.nextElementSibling !== target.anchor) {
      try { target.parent.insertBefore(card, target.anchor); } catch { return; }
    }
    card.title = m.sidebarQuotaCardClickTip;
    card.dataset.agyQuotaModel = activeModelLabel || health.activeModel || '';
    if (lastSidebarQuotaSig === sig) return;
    lastSidebarQuotaSig = sig;
    card.replaceChildren();

    const ordered = [...lastQuotaGroups].sort((a, b) => (a.key === activeKey ? -1 : b.key === activeKey ? 1 : 0));
    ordered.forEach((group, idx) => {
      const isActive = group.key === activeKey;
      const box = document.createElement('div');
      box.className = 'agy-quota-side-group';
      if (isActive || idx === 0) {
        const hd = document.createElement('div');
        hd.className = 'agy-quota-side-hd';
        const hdLeft = document.createElement('span');
        hdLeft.className = 'agy-quota-side-hd-left';
        const dot = document.createElement('span');
        dot.className = 'agy-quota-dot';
        dot.setAttribute('data-active', String(isActive));
        const nm = document.createElement('span');
        nm.className = 'agy-quota-side-name';
        nm.textContent = group.shortName;
        hdLeft.append(dot, nm);
        hd.appendChild(hdLeft);
        if (showUpd) {
          const upd = document.createElement('span');
          upd.className = 'agy-quota-side-upd';
          hd.appendChild(upd);
        }
        box.appendChild(hd);

        const metrics = document.createElement('div');
        metrics.className = 'agy-quota-side-metrics';
        for (const item of [
          { lbl: m.shortWindow5h, bucket: group.fiveH, win: '5h' },
          { lbl: m.shortWindowWeekly, bucket: group.weekly, win: 'weekly' }
        ]) {
          if (!item.bucket || item.bucket.fraction == null) continue;
          const cell = document.createElement('div');
          cell.className = 'agy-quota-side-cell';
          if (item.bucket.disabled) cell.setAttribute('data-disabled', 'true');
          const top = document.createElement('div');
          top.className = 'agy-quota-side-cell-top';
          const lbl = document.createElement('span');
          lbl.className = 'agy-quota-side-lbl';
          lbl.textContent = item.lbl;
          const pct = document.createElement('span');
          pct.className = 'agy-quota-side-pct';
          pct.textContent = formatPct(item.bucket.fraction, false);
          top.append(lbl, pct);
          const track = document.createElement('div');
          track.className = 'agy-quota-side-track';
          const fill = document.createElement('div');
          fill.className = 'agy-quota-side-fill';
          fill.style.width = Math.max(0, Math.min(100, item.bucket.fraction * 100)).toFixed(1) + '%';
          fill.style.background = item.bucket.disabled ? '#64748B' : indicatorColorFor({ window: item.win, fraction: item.bucket.fraction });
          track.appendChild(fill);
          cell.append(top, track);
          metrics.appendChild(cell);
        }
        box.appendChild(metrics);
      } else {
        const row = document.createElement('div');
        row.className = 'agy-quota-side-other-row';
        const nm = document.createElement('span');
        nm.className = 'agy-quota-side-name';
        nm.textContent = group.shortName;
        const vals = document.createElement('span');
        vals.className = 'agy-quota-side-other-vals';
        if (group.fiveH && group.fiveH.fraction != null) {
          const s5 = document.createElement('span');
          s5.textContent = m.shortWindow5h + ' ' + formatPct(group.fiveH.fraction, false);
          if (group.fiveH.disabled) s5.style.opacity = '.5';
          vals.appendChild(s5);
        }
        if (group.weekly && group.weekly.fraction != null) {
          const sw = document.createElement('span');
          sw.textContent = m.shortWindowWeekly + ' ' + formatPct(group.weekly.fraction, false);
          vals.appendChild(sw);
        }
        row.append(nm, vals);
        box.appendChild(row);
      }
      card.appendChild(box);
    });
  }

  function requestTurnMetricsFromHost(force) {
    if (!settings.turnMetricsEnabled || settings.enabled === false) return;
    const pathname = String(globalThis.location?.pathname || '');
    const cid = extractConversationId(pathname);
    if (!cid) return;
    if (!force && pathname === lastRequestedTurnPath && turnMetricsCache.has(cid)) return;
    lastRequestedTurnPath = pathname;
    try {
      globalThis.__agyQuotaRequestTurnMetrics?.(pathname);
    } catch {}
  }

  function clearTurnTooltipTimers() {
    if (turnShowTimer) { clearTimeout(turnShowTimer); turnShowTimer = null; }
    if (turnHideTimer) { clearTimeout(turnHideTimer); turnHideTimer = null; }
  }

  function hideTurnTooltip(immediate) {
    if (turnShowTimer) { clearTimeout(turnShowTimer); turnShowTimer = null; }
    const doHide = () => {
      turnHideTimer = null;
      activeTurnBadgeEl = null;
      if (turnTooltipEl) turnTooltipEl.removeAttribute('data-visible');
    };
    if (immediate) {
      if (turnHideTimer) { clearTimeout(turnHideTimer); turnHideTimer = null; }
      doHide();
      return;
    }
    if (turnHideTimer) clearTimeout(turnHideTimer);
    turnHideTimer = setTimeout(doHide, 120);
  }

  function ensureTurnTooltipEl() {
    if (turnTooltipEl && turnTooltipEl.isConnected) return turnTooltipEl;
    let el = document.getElementById('agy-quota-turn-tooltip');
    if (!el && document.body) {
      el = document.createElement('div');
      el.id = 'agy-quota-turn-tooltip';
      el.setAttribute('data-agy-quota-root', 'turn-tooltip');
      el.addEventListener('mouseenter', () => {
        if (turnHideTimer) { clearTimeout(turnHideTimer); turnHideTimer = null; }
      });
      el.addEventListener('mouseleave', () => { hideTurnTooltip(false); });
      document.body.appendChild(el);
    }
    turnTooltipEl = el || null;
    return turnTooltipEl;
  }

  function positionTurnTooltip(badge, tt) {
    if (!badge || !tt) return;
    const rect = badge.getBoundingClientRect();
    const ttRect = tt.getBoundingClientRect();
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const w = ttRect.width || 396;
    const h = ttRect.height || 180;
    let left = Math.max(8, Math.min(rect.left, vw - w - 8));
    let top = rect.top - h - 8;
    if (top < 8) {
      top = Math.min(vh - h - 8, rect.bottom + 8);
    }
    tt.style.left = Math.round(left) + 'px';
    tt.style.top = Math.round(Math.max(8, top)) + 'px';
  }

  function populateTurnTooltip(tt, turn) {
    const m = msg();
    tt.replaceChildren();
    if (turn.model) {
      const hdr = document.createElement('div');
      hdr.className = 'agy-tmt-hdr';
      const mdl = document.createElement('span');
      mdl.className = 'agy-tmt-model';
      mdl.textContent = turn.model;
      const chip = document.createElement('span');
      chip.className = 'agy-tmt-chip';
      chip.textContent = turn.steps === 1 ? m.turnStepSingle : fmt(m.turnStepsLabel, { n: turn.steps || 1 });
      hdr.append(mdl, chip);
      tt.appendChild(hdr);
    }

    const grid = document.createElement('div');
    grid.className = 'agy-tmt-grid';
    const addRow = (labelText, buildVal) => {
      const row = document.createElement('div');
      row.className = 'agy-tmt-row';
      const lbl = document.createElement('span');
      lbl.className = 'agy-tmt-lbl';
      lbl.textContent = labelText;
      const val = document.createElement('span');
      val.className = 'agy-tmt-val';
      buildVal(val);
      row.append(lbl, val);
      grid.appendChild(row);
    };

    if (turn.lastCtx > 0) {
      addRow(m.turnCtxLabel, (val) => {
        val.append(document.createTextNode(Number(turn.lastCtx).toLocaleString('en-US') + ' / ' + String(turn.limitStr || '512k') + ' '));
        const pctSpan = document.createElement('span');
        if (turn.ctxPct >= 90) pctSpan.className = 'agy-tmt-crit';
        else if (turn.ctxPct >= 75) pctSpan.className = 'agy-tmt-warn';
        pctSpan.textContent = '(' + String(turn.ctxPct) + '%)';
        val.appendChild(pctSpan);
      });
    }
    if (turn.outTok > 0) {
      addRow(m.turnOutputLabel, (val) => {
        val.append(document.createTextNode(Number(turn.outTok).toLocaleString('en-US') + ' '));
        const sub = document.createElement('span');
        sub.className = 'agy-tmt-sub';
        sub.textContent = '(' + m.turnThinkLabel + ' ' + Number(turn.thinkTok || 0).toLocaleString('en-US') + ' + ' + m.turnRespLabel + ' ' + Number(turn.respTok || 0).toLocaleString('en-US') + ')';
        val.appendChild(sub);
      });
    }
    if (turn.promptTok > 0) {
      addRow(m.turnInputLabel, (val) => {
        let base = m.turnNewInLabel + ' ' + Number(turn.inTok || 0).toLocaleString('en-US');
        if (turn.cacheWrite > 0) base += ' + ' + m.turnCacheWriteLabel + ' ' + Number(turn.cacheWrite).toLocaleString('en-US');
        base += ' + ' + m.turnCacheReadLabel + ' ' + Number(turn.cacheRead || 0).toLocaleString('en-US') + ' ';
        val.append(document.createTextNode(base));
        const sub = document.createElement('span');
        sub.className = 'agy-tmt-sub';
        sub.textContent = '(' + m.turnCacheHitLabel + ' ' + String(turn.cacheRate || '0.0%') + ')';
        val.appendChild(sub);
      });
    }
    if (turn.tps > 0 || turn.totDur > 0) {
      addRow(m.turnSpeedLabel, (val) => {
        if (turn.tps > 0) {
          val.append(document.createTextNode(String(turn.tps) + ' tok/s '));
          const e2e = document.createElement('span');
          e2e.className = 'agy-tmt-sub';
          e2e.textContent = '(' + m.turnE2eLabel + ' ' + String(turn.e2eTps) + ' tok/s)';
          val.appendChild(e2e);
          val.append(document.createTextNode(' · '));
        }
        val.append(document.createTextNode(m.turnStreamLabel + ' ' + String(turn.streamDur) + 's / ' + m.turnTotalLabel + ' ' + String(turn.totDur) + 's'));
      });
    }
    tt.appendChild(grid);

    if (Array.isArray(turn.byModel) && turn.byModel.length >= 2) {
      const mWrap = document.createElement('div');
      mWrap.className = 'agy-tmt-models';
      const secLbl = document.createElement('div');
      secLbl.className = 'agy-tmt-sec-lbl';
      secLbl.textContent = m.turnModelsLabel;
      mWrap.appendChild(secLbl);
      for (const item of turn.byModel) {
        const it = document.createElement('div');
        it.className = 'agy-tmt-m-item';
        const hd = document.createElement('div');
        hd.className = 'agy-tmt-m-head';
        const nm = document.createElement('span');
        nm.textContent = item.model || 'Unknown';
        const st = document.createElement('span');
        st.className = 'agy-tmt-sub';
        st.textContent = item.steps === 1 ? m.turnStepSingle : fmt(m.turnStepsLabel, { n: item.steps || 1 });
        hd.append(nm, st);
        const statLine = document.createElement('div');
        statLine.className = 'agy-tmt-m-stats';
        const bits = [];
        if (item.promptTok > 0) bits.push('In ' + item.promptStr + ' (' + item.cacheRate + ')');
        if (item.outTok > 0) bits.push('Out ' + item.outStr);
        if (item.tps > 0) bits.push(item.tps + ' tok/s');
        if (item.totDur > 0) bits.push(item.totDur + 's');
        statLine.textContent = bits.join(' · ');
        it.append(hd, statLine);
        mWrap.appendChild(it);
      }
      tt.appendChild(mWrap);
    }
  }

  function showTurnTooltip(badge) {
    if (!badge || !badge.isConnected || !badge.__agyTurnData) return;
    if (turnHideTimer) { clearTimeout(turnHideTimer); turnHideTimer = null; }
    if (turnShowTimer) clearTimeout(turnShowTimer);
    turnShowTimer = setTimeout(() => {
      turnShowTimer = null;
      if (!badge.isConnected || !badge.__agyTurnData) return;
      const tt = ensureTurnTooltipEl();
      if (!tt) return;
      activeTurnBadgeEl = badge;
      populateTurnTooltip(tt, badge.__agyTurnData);
      positionTurnTooltip(badge, tt);
      tt.setAttribute('data-visible', '1');
    }, 80);
  }

  function extractToolbarStepMeta(tb) {
    try {
      const domCidEl = tb.closest ? tb.closest('[data-cascade-id]') : null;
      const domCid = domCidEl ? String(domCidEl.getAttribute('data-cascade-id') || '').trim() : '';
      let f = getFiber(tb);
      if (!f) return null;
      let nrcProps = null;
      let iEcProps = null;
      let sliceProps = null;
      for (let i = 0; i < 20 && f; i++, f = f.return) {
        const p = f.memoizedProps;
        if (!p) continue;
        if (!nrcProps && Array.isArray(p.steps) && 'showThumbsUpDown' in p) nrcProps = p;
        if (!iEcProps && p.cascadeId && Array.isArray(p.trajectorySteps) && typeof p.trajectoryLength === 'number') iEcProps = p;
        if (!sliceProps && p.trajectorySlice && Array.isArray(p.trajectorySlice.stepsInSlice)) sliceProps = p;
        if (nrcProps && (iEcProps || sliceProps)) break;
      }
      if (!nrcProps) return null;
      const tSteps = iEcProps ? iEcProps.trajectorySteps : (sliceProps?.trajectorySlice?.stepsInSlice || []);
      const base = iEcProps
        ? iEcProps.trajectoryLength - tSteps.length
        : (typeof sliceProps?.trajectorySlice?.totalStepsLength === 'number' ? sliceProps.trajectorySlice.totalStepsLength - tSteps.length : 0);
      let maxStep = -1;
      let maxMeta = -1;
      for (const s of nrcProps.steps) {
        if (!s) continue;
        const srcInfo = s.metadata?.sourceTrajectoryStepInfo;
        let si = srcInfo && typeof srcInfo.stepIndex === 'number' ? srcInfo.stepIndex : -1;
        if (si < 0 && tSteps.length) {
          const pos = tSteps.indexOf(s);
          if (pos >= 0) si = base + pos;
        }
        if (si > maxStep) maxStep = si;
        if (srcInfo && typeof srcInfo.metadataIndex === 'number' && srcInfo.metadataIndex > maxMeta) maxMeta = srcInfo.metadataIndex;
      }
      const routeCid = extractConversationId(globalThis.location?.pathname || '');
      const resolvedCid = domCid || (iEcProps?.cascadeId ? String(iEcProps.cascadeId).trim() : '') || routeCid;
      if (!resolvedCid && maxStep < 0 && maxMeta < 0) return null;
      return { cascadeId: resolvedCid, maxStep, maxMeta };
    } catch {
      return null;
    }
  }

  function matchTurnForToolbar(turns, meta) {
    if (!Array.isArray(turns) || !turns.length || !meta) return null;
    if (meta.maxStep >= 0) {
      for (const t of turns) {
        if (meta.maxStep >= t.startStepIdx && (t.endStepIdx < 0 || meta.maxStep <= t.endStepIdx)) return t;
      }
    }
    if (meta.maxMeta >= 0) {
      for (const t of turns) {
        if (meta.maxMeta >= t.minGenIdx && meta.maxMeta <= t.maxGenIdx) return t;
      }
    }
    return null;
  }

  function clearTurnMetrics() {
    clearTurnTooltipTimers();
    activeTurnBadgeEl = null;
    if (turnTooltipEl) {
      try { turnTooltipEl.remove(); } catch {}
      turnTooltipEl = null;
    }
    document.querySelectorAll('.agy-quota-turn-badge').forEach(el => { try { el.remove(); } catch {} });
    document.querySelectorAll('[data-agy-turn-row="1"]').forEach(el => { try { el.removeAttribute('data-agy-turn-row'); } catch {} });
  }

  function syncTurnMetrics() {
    if (!settings.turnMetricsEnabled || settings.enabled === false) {
      clearTurnMetrics();
      return;
    }
    const toolbars = document.querySelectorAll('[data-testid="cascade-system-message-toolbar"]');
    if (!toolbars || !toolbars.length) return;
    for (const tb of toolbars) {
      const directDivs = tb.querySelectorAll(':scope > div');
      const row = (directDivs.length ? directDivs[directDivs.length - 1] : null) || tb.lastElementChild;
      if (!row) continue;
      if (row.getAttribute('data-agy-turn-row') !== '1') row.setAttribute('data-agy-turn-row', '1');
      let badge = row.querySelector(':scope > .agy-quota-turn-badge');
      const meta = extractToolbarStepMeta(tb);
      const data = meta?.cascadeId ? turnMetricsCache.get(meta.cascadeId) : null;
      const turn = data?.turns ? matchTurnForToolbar(data.turns, meta) : null;
      if (!turn) {
        if (badge) badge.remove();
        continue;
      }
      const sig = [settings.language || 'en', turn.model, turn.promptStr, turn.outStr, turn.cacheRate, turn.tps, turn.steps, turn.lastCtx].join('|');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'agy-quota-turn-badge';
        badge.setAttribute('data-agy-quota-root', 'turn-metrics');
        badge.addEventListener('mouseenter', () => { showTurnTooltip(badge); });
        badge.addEventListener('mouseleave', () => { hideTurnTooltip(false); });
        row.prepend(badge);
      } else if (row.firstElementChild !== badge) {
        row.prepend(badge);
      }
      badge.__agyTurnData = turn;
      if (badge.dataset.agyTurnSig !== sig) {
        badge.dataset.agyTurnSig = sig;
        badge.replaceChildren();
        const addSep = () => {
          const sep = document.createElement('span');
          sep.className = 'agy-quota-turn-sep';
          sep.textContent = '·';
          badge.appendChild(sep);
        };
        let hasPrev = false;
        if (turn.model) {
          const mdl = document.createElement('span');
          mdl.className = 'agy-quota-turn-model';
          mdl.textContent = turn.model;
          badge.appendChild(mdl);
          hasPrev = true;
        }
        const parts = [];
        if (turn.promptTok > 0 && turn.promptStr) parts.push('In ' + turn.promptStr);
        if (turn.outTok > 0 && turn.outStr) parts.push('Out ' + turn.outStr);
        if (turn.promptTok > 0 && turn.cacheRate) parts.push('Cache ' + turn.cacheRate);
        if (turn.tps > 0) parts.push(turn.tps + ' tok/s');
        for (const text of parts) {
          if (hasPrev) addSep();
          const sp = document.createElement('span');
          sp.textContent = text;
          badge.appendChild(sp);
          hasPrev = true;
        }
        if (activeTurnBadgeEl === badge && turnTooltipEl && turnTooltipEl.getAttribute('data-visible') === '1') {
          populateTurnTooltip(turnTooltipEl, turn);
          positionTurnTooltip(badge, turnTooltipEl);
        }
      }
    }
  }

  function cleanupMounts() {
    closePopover();
    clearSidebarRunning();
    clearSidebarQuotaCard();
    clearTurnMetrics();
    for (const entry of mountedFooters.values()) { try { entry.groupEl.remove(); } catch {} }
    mountedFooters.clear();
    for (const el of mountedGitBars.values()) { try { el.remove(); } catch {} }
    mountedGitBars.clear();
    for (const el of mountedHalos.values()) { try { el.remove(); } catch {} }
    mountedHalos.clear();
    for (const ro of resizeObservers.values()) { try { ro.disconnect(); } catch {} }
    resizeObservers.clear();
  }

  function pruneDetachedMounts() {
    if (popoverKind && popoverAnchor && !popoverAnchor.isConnected) {
      closePopover();
    }
    for (const [modelBtn, entry] of mountedFooters.entries()) {
      if (!modelBtn?.isConnected || !entry?.groupEl?.isConnected) {
        try { entry?.groupEl?.remove(); } catch {}
        mountedFooters.delete(modelBtn);
      }
    }
    for (const [card, el] of mountedGitBars.entries()) {
      if (!card?.isConnected || !el?.isConnected) {
        try { el?.remove(); } catch {}
        mountedGitBars.delete(card);
      }
    }
    for (const [card, el] of mountedHalos.entries()) {
      if (!card?.isConnected || !el?.isConnected) {
        try { el?.remove(); } catch {}
        mountedHalos.delete(card);
        const ro = resizeObservers.get(card);
        if (ro) { try { ro.disconnect(); } catch {} resizeObservers.delete(card); }
      }
    }
    for (const [card, ro] of resizeObservers.entries()) {
      if (!card?.isConnected) {
        try { ro.disconnect(); } catch {}
        resizeObservers.delete(card);
      }
    }
  }

  function syncAll() {
    if (disposed) return;
    if (settings.enabled === false) {
      const disabledRes = healthTracker.recordDisabled();
      if (disabledRes.shouldCleanupMounts) cleanupMounts();
      health = { state: disabledRes.state, detail: disabledRes.detail, activeModel: '', groupCount: lastQuotaGroups.length, lastSyncedAt };
      return;
    }
    if (!healthTracker.shouldRunExternalSync()) return;
    try {
      ensureStyle();
      pruneDetachedMounts();
      const quotaRes = readReduxQuota();
      const now = Date.now();

      if (quotaRes.ok) {
        const shouldAdopt = lastQuotaGroups.length === 0 || (quotaRes.fetchedAt > 0 && quotaRes.fetchedAt > lastSyncedAt);
        if (shouldAdopt) {
          lastQuotaGroups = summarizeGroups(quotaRes.groups, now);
          if (quotaRes.fetchedAt > 0) lastSyncedAt = quotaRes.fetchedAt;
        }
      }
      if (!tappedService) findQuotaService();
      syncDailyBaselines(now);

      if (!liveFetchInflight && !document.hidden) {
        const bootstrapCooldown = health.state === 'incompatible_store' ? 15000 : 4000;
        const dueForBootstrap = lastQuotaGroups.length === 0 && (now - lastAutoFetchAttemptAt >= bootstrapCooldown);
        const dueForPeriodic = lastQuotaGroups.length > 0 && (now - lastSyncedAt >= AUTO_QUOTA_REFRESH_MS) && (now - lastAutoFetchAttemptAt >= 15000);
        const dueForExpired = lastQuotaGroups.length > 0 && hasExpiredWindow(lastQuotaGroups, now) && (now - lastAutoFetchAttemptAt >= 15000);
        if (dueForBootstrap) {
          void fetchLiveQuota(false, { manual: false });
        } else if (dueForPeriodic || dueForExpired) {
          void fetchLiveQuota(true, { manual: false });
        }
      }

      trackConversationActivity();

      if (lastQuotaGroups.length === 0) {
        const { ccs, convSvc } = findQuotaService();
        const hasAnyProvider = quotaRes.hasStore || Boolean(ccs || convSvc);
        const storeRes = healthTracker.evaluateStoreMissing({
          now,
          hasAnyProvider,
          liveFetchInflight,
          lastAutoFetchAttemptAt,
          reason: liveFetchLastError || quotaRes.reason
        });
        if (storeRes.shouldCleanupMounts) cleanupMounts();
        health = { state: storeRes.state, detail: storeRes.detail, activeModel: '', groupCount: 0, lastSyncedAt };
        return;
      }

      const triggers = Array.from(document.querySelectorAll('[data-testid="model-selector-trigger"]'));
      if (!triggers.length) {
        const domRes = healthTracker.evaluateDomMissing({
          now,
          reason: 'Composer [data-testid="model-selector-trigger"] not found'
        });
        if (domRes.shouldCleanupMounts) cleanupMounts();
        else { syncSidebarRunning(); syncSidebarQuotaCard(health.activeModel); }
        health = { state: domRes.state, detail: domRes.detail, activeModel: '', groupCount: lastQuotaGroups.length, lastSyncedAt };
        return;
      }

      requestContextFromHost(false);
      requestTurnMetricsFromHost(false);
      requestGitFromHost(false);
      let activeModel = '';
      let matchedAnyCard = false;
      for (const trigger of triggers) {
        const card = trigger.closest('.surface-composer-card') || trigger.closest('form') || trigger.parentElement?.parentElement;
        if (!card) continue;
        matchedAnyCard = true;
        const label = readTriggerModelLabel(trigger);
        if (!activeModel && label) activeModel = label;
        const gKey = resolveModelGroup(label, lastQuotaGroups);
        const group = lastQuotaGroups.find(g => g.key === gKey) || lastQuotaGroups[0] || null;
        renderFooterGroup(trigger, card, group, label);
        renderGitBar(card);
        renderHalo(card, group);
      }

      if (!matchedAnyCard) {
        const domRes = healthTracker.evaluateDomMissing({
          now,
          reason: 'Composer card container not found'
        });
        if (domRes.shouldCleanupMounts) cleanupMounts();
        else { syncSidebarRunning(); syncSidebarQuotaCard(health.activeModel); }
        health = { state: domRes.state, detail: domRes.detail, activeModel: '', groupCount: lastQuotaGroups.length, lastSyncedAt };
        return;
      }

      if (popoverKind) renderPopoverContent(true);
      syncSidebarRunning();
      syncSidebarQuotaCard(activeModel);
      syncTurnMetrics();

      const okRes = healthTracker.recordMounted();
      health = {
        state: okRes.state,
        detail: okRes.detail,
        activeModel,
        groupCount: lastQuotaGroups.length,
        lastSyncedAt
      };
    } catch (error) {
      const errRes = healthTracker.recordRuntimeError(String(error?.message || error));
      if (errRes.shouldCleanupMounts) cleanupMounts();
      health = { state: errRes.state, detail: errRes.detail, activeModel: '', groupCount: 0, lastSyncedAt };
    }
  }

  function onDocClick(e) {
    if (!popoverKind || !popoverEl) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (path.includes(popoverEl) || (popoverAnchor && path.includes(popoverAnchor))) return;
    if (popoverEl.contains(e.target) || popoverAnchor?.contains(e.target)) return;
    closePopover();
  }

  function onKeyDown(e) {
    if (popoverKind && e.key === 'Escape') closePopover();
  }

  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;
  function onRouteChange() {
    if (disposed || !healthTracker.noteRouteChange(Date.now())) return;
    requestContextFromHost(true);
    requestGitFromHost(true);
    syncAll();
    if (routeSyncRaf) cancelAnimationFrame(routeSyncRaf);
    routeSyncRaf = requestAnimationFrame(() => {
      routeSyncRaf = 0;
      if (!disposed && healthTracker.shouldRunExternalSync()) syncAll();
    });
  }
  history.pushState = function (...args) {
    const ret = origPushState.apply(this, args);
    onRouteChange();
    return ret;
  };
  history.replaceState = function (...args) {
    const ret = origReplaceState.apply(this, args);
    onRouteChange();
    return ret;
  };
  window.addEventListener('popstate', onRouteChange);

  function onFocusOrVisible() {
    if (disposed || document.hidden || settings.enabled === false || !healthTracker.shouldRunExternalSync()) return;
    if (!liveFetchInflight && (Date.now() - lastSyncedAt >= FOCUS_REFRESH_STALE_MS)) {
      scheduleEventQuotaRefresh(500);
    }
  }
  document.addEventListener('visibilitychange', onFocusOrVisible);
  window.addEventListener('focus', onFocusOrVisible);

  document.addEventListener('click', onDocClick, true);
  document.addEventListener('keydown', onKeyDown, true);

  function isOwnMutation(records) {
    if (!Array.isArray(records) || !records.length) return false;
    return records.every(rec => {
      const t = rec.target;
      if (t && typeof t.closest === 'function' && t.closest('[data-agy-quota-root]')) return true;
      const nodes = [...(rec.addedNodes || []), ...(rec.removedNodes || [])];
      if (!nodes.length) return false;
      return nodes.every(n => n && n.nodeType === 1 && (n.hasAttribute?.('data-agy-quota-root') || n.closest?.('[data-agy-quota-root]')));
    });
  }

  let rafPending = false;
  observer = new MutationObserver((records) => {
    if (disposed || rafPending || !healthTracker.shouldRunObserver(Date.now())) return;
    if (isOwnMutation(records)) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (!disposed && healthTracker.shouldRunObserver(Date.now())) syncAll();
    });
  });
  observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

  pollTimer = setInterval(() => {
    if (disposed || !healthTracker.shouldRunPoll(Date.now())) return;
    syncAll();
  }, POLL_MS);

  syncAll();

  globalThis[NAMESPACE] = {
    version: BOOT.version,
    active: true,
    applySettings(next) {
      settings = Object.assign({}, settings, next || {});
      if (healthTracker.shouldRunExternalSync()) syncAll();
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    applyUpdateState(next) {
      updateState = next && typeof next === 'object' ? next : null;
      if (healthTracker.shouldRunExternalSync()) syncAll();
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    applyDailyState(next) {
      if (next && typeof next === 'object' && next.entries && typeof next.entries === 'object') {
        dailyQuotaEntries = Object.assign({}, next.entries, dailyQuotaEntries);
        if (healthTracker.shouldRunExternalSync()) syncAll();
      }
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    applyContextUsage(cid, ctx) {
      if (cid) {
        if (contextCache.size >= 64 && !contextCache.has(cid)) {
          const oldest = contextCache.keys().next().value;
          if (oldest !== undefined) contextCache.delete(oldest);
        }
        const normalizedCtx = ctx && typeof ctx === 'object' ? ctx : null;
        contextCache.set(cid, normalizedCtx);
        const nextTokens = Number(normalizedCtx?.usedTokens || 0);
        const prevTokens = prevContextTokensByCid.get(cid);
        if (prevContextTokensByCid.size >= 64 && !prevContextTokensByCid.has(cid)) {
          const oldestTokKey = prevContextTokensByCid.keys().next().value;
          if (oldestTokKey !== undefined) prevContextTokensByCid.delete(oldestTokKey);
        }
        prevContextTokensByCid.set(cid, nextTokens);
        if (prevTokens !== undefined && nextTokens > 0 && nextTokens !== prevTokens) {
          scheduleEventQuotaRefresh(EVENT_REFRESH_DEBOUNCE_MS);
        }
      }
      if (healthTracker.shouldRunExternalSync()) syncAll();
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    applyTurnMetrics(cid, data) {
      if (cid) {
        if (turnMetricsCache.size >= 32 && !turnMetricsCache.has(cid)) {
          const oldest = turnMetricsCache.keys().next().value;
          if (oldest !== undefined) turnMetricsCache.delete(oldest);
        }
        turnMetricsCache.set(cid, data && typeof data === 'object' ? data : null);
      }
      if (healthTracker.shouldRunExternalSync()) syncAll();
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    applyGitContext(cid, gitCtx) {
      if (cid) {
        if (gitCache.size >= 64 && !gitCache.has(cid)) {
          const oldest = gitCache.keys().next().value;
          if (oldest !== undefined) gitCache.delete(oldest);
        }
        gitCache.set(cid, gitCtx && typeof gitCtx === 'object' ? gitCtx : null);
      }
      if (healthTracker.shouldRunExternalSync()) syncAll();
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    resolveGitAction(reqId, result) {
      const fn = gitActionPending.get(reqId);
      if (fn) {
        gitActionPending.delete(reqId);
        try { fn(result); } catch {}
      }
    },
    recheck() {
      const resetRes = healthTracker.resetForRecheck();
      health = { state: resetRes.state, detail: resetRes.detail, activeModel: '', groupCount: lastQuotaGroups.length, lastSyncedAt };
      syncAll();
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    getHealth() {
      return Object.assign({}, health, { pathname: String(globalThis.location?.pathname || ''), workspaceUri: resolveWorkspaceUri() });
    },
    dispose() {
      disposed = true;
      untapCloudCodeService();
      if (observer) { observer.disconnect(); observer = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (routeSyncRaf) { cancelAnimationFrame(routeSyncRaf); routeSyncRaf = 0; }
      if (eventRefreshTimer) { clearTimeout(eventRefreshTimer); eventRefreshTimer = null; }
      if (spinEndTimer) { clearTimeout(spinEndTimer); spinEndTimer = null; }
      clearTurnTooltipTimers();
      history.pushState = origPushState;
      history.replaceState = origReplaceState;
      window.removeEventListener('popstate', onRouteChange);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      cleanupMounts();
      document.getElementById(STYLE_ID)?.remove();
      if (globalThis[NAMESPACE]) globalThis[NAMESPACE].active = false;
    }
  };

  return health;
})();`;
}
