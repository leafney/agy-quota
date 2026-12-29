import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySidebarConversationState,
  createQuotaFloorTracker,
  formatCompactTokens,
  formatPercent,
  formatQuotaPercent,
  formatResetCountdown,
  formatSyncAge,
  formatWeeklyPaceLines,
  hasExpiredQuotaWindow,
  resolveHaloTone,
  resolveIndicatorItemColor,
  resolveIndicatorItems,
  resolveModelQuotaGroup,
  resolveSingleWindow,
  shouldAdoptReduxQuota,
  summarizeQuotaGroups,
  weeklyPaceSummary
} from '../lib/quota-model.mjs';
import { buildRendererInjectionScript } from '../lib/renderer-ui.mjs';
import { renderPanelHtml } from '../lib/sidecar-panel.mjs';

test('formatPercent supports 0, 1, and 2 decimal places', () => {
  assert.equal(formatPercent(0.8326, 0), '83%');
  assert.equal(formatPercent(0.8326, 1), '83.3%');
  assert.equal(formatPercent(0.8326, 2), '83.26%');
  assert.equal(formatPercent(1, 2), '100.00%');
  assert.equal(formatPercent(null, 1), '--');
});

test('formatQuotaPercent truncates downward safely without IEEE-754 underflow', () => {
  assert.equal(formatQuotaPercent(0.9396, 0), '93%');
  assert.equal(formatQuotaPercent(0.9396, 1), '93.9%');
  assert.equal(formatQuotaPercent(0.9396, 2), '93.96%');
  assert.equal(formatQuotaPercent(0.9999, 0), '99%');
  assert.equal(formatQuotaPercent(0.9999, 1), '99.9%');
  assert.equal(formatQuotaPercent(0.9999, 2), '99.99%');
  assert.equal(formatQuotaPercent(1, 0), '100%');
  assert.equal(formatQuotaPercent(1, 1), '100.0%');
  assert.equal(formatQuotaPercent(0, 1), '0.0%');
  assert.equal(formatQuotaPercent(0.58, 0), '58%');
  assert.equal(formatQuotaPercent(0.58, 1), '58.0%');
  assert.equal(formatQuotaPercent(0.29, 0), '29%');
  assert.equal(formatQuotaPercent(0.29, 1), '29.0%');
  assert.equal(formatQuotaPercent(0.57, 0), '57%');
  assert.equal(formatQuotaPercent(null, 1), '--');
});

test('formatSyncAge formats relative sync age in English and Simplified Chinese', () => {
  const now = Date.UTC(2026, 11, 29, 10, 0, 0);
  assert.equal(formatSyncAge(0, now, 'en'), '');
  assert.equal(formatSyncAge(now - 2_000, now, 'en'), 'Just now');
  assert.equal(formatSyncAge(now - 2_000, now, 'zh-CN'), '刚刚');
  assert.equal(formatSyncAge(now - 12_000, now, 'en'), '12s ago');
  assert.equal(formatSyncAge(now - 12_000, now, 'zh-CN'), '12秒前');
  assert.equal(formatSyncAge(now - 180_000, now, 'en'), '3m ago');
  assert.equal(formatSyncAge(now - 180_000, now, 'zh-CN'), '3分钟前');
  assert.equal(formatSyncAge(now - 7_200_000, now, 'en'), '2h ago');
  assert.equal(formatSyncAge(now - 7_200_000, now, 'zh-CN'), '2小时前');
});

test('createQuotaFloorTracker clamps same-window minor rebounds and releases on reset, jump, or account switch', () => {
  const tracker = createQuotaFloorTracker();
  const baseNow = Date.UTC(2026, 11, 29, 10, 0, 0);
  const reset5h = baseNow + 4 * 3600_000;
  const resetWeekly = baseNow + 6 * 86400_000;
  const makeGroups = (f5, fw, r5 = reset5h, rw = resetWeekly, now = baseNow) => summarizeQuotaGroups([
    {
      displayName: 'Gemini',
      buckets: [
        { bucketId: 'gemini_5h', remainingFraction: f5, resetTimeMs: r5 },
        { bucketId: 'gemini_weekly', remainingFraction: fw, resetTimeMs: rw }
      ]
    }
  ], now);

  // Initial snapshot and real drop
  let res = tracker.apply(makeGroups(0.94, 0.984), { now: baseNow, accountId: 'a@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.94);
  res = tracker.apply(makeGroups(0.931, 0.981), { now: baseNow + 30_000, accountId: 'a@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.931);
  assert.equal(res[0].weekly.fraction, 0.981);

  // Minor upward server jitter (<5%) within same window is clamped
  res = tracker.apply(makeGroups(0.9396, 0.984, reset5h + 20_000, resetWeekly), { now: baseNow + 60_000, accountId: 'a@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.931);
  assert.equal(res[0].weekly.fraction, 0.981);
  assert.equal(res[0].fiveH.resetTimeMs, reset5h + 20_000);

  // Window reset (resetTimeMs shifted forward > 2m) releases clamp even for small increase
  const nextCycle5h = reset5h + 5 * 3600_000;
  res = tracker.apply(makeGroups(0.96, 0.981, nextCycle5h, resetWeekly), { now: baseNow + 120_000, accountId: 'a@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.96);

  // Large upward jump (>=5%) releases clamp (replenishment / unannounced reset)
  res = tracker.apply(makeGroups(0.80, 0.90, nextCycle5h, resetWeekly), { now: baseNow + 180_000, accountId: 'a@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.80);
  res = tracker.apply(makeGroups(0.86, 0.90, nextCycle5h, resetWeekly), { now: baseNow + 210_000, accountId: 'a@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.86);

  // Past previous resetTimeMs releases clamp
  res = tracker.apply(makeGroups(0.88, 0.90, nextCycle5h + 5 * 3600_000, resetWeekly), { now: nextCycle5h + 1000, accountId: 'a@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.88);

  // Switching account clears floors immediately
  res = tracker.apply(makeGroups(0.89, 0.91, nextCycle5h + 5 * 3600_000, resetWeekly), { now: nextCycle5h + 2000, accountId: 'b@example.com' });
  assert.equal(res[0].fiveH.fraction, 0.89);
  assert.equal(res[0].weekly.fraction, 0.91);
});

test('formatCompactTokens formats token counts cleanly', () => {
  assert.equal(formatCompactTokens(0), '0');
  assert.equal(formatCompactTokens(850), '850');
  assert.equal(formatCompactTokens(83400), '83.4K');
  assert.equal(formatCompactTokens(200000), '200K');
  assert.equal(formatCompactTokens(1048576), '1.05M');
});

test('classifySidebarConversationState distinguishes running, waiting, and idle conversations', () => {
  assert.equal(classifySidebarConversationState(null), 'idle');
  assert.equal(classifySidebarConversationState({ status: 1 }), 'idle');
  assert.equal(classifySidebarConversationState({ status: 2 }), 'running');
  assert.equal(classifySidebarConversationState({ status: 1, hasRunningSubagents: true }), 'running');
  assert.equal(classifySidebarConversationState({ status: 2, waitingSteps: [1] }), 'waiting');
  assert.equal(classifySidebarConversationState({ status: 4 }), 'waiting');
  assert.equal(classifySidebarConversationState({ status: 2, killed: true }), 'idle');
  assert.equal(classifySidebarConversationState({ status: 2, annotations: { archived: true } }), 'idle');
});

test('resolveModelQuotaGroup maps Gemini, Claude/GPT, Orchestrator, and unknown models', () => {
  const groups = [{ key: 'gemini' }, { key: 'claude' }];
  assert.equal(resolveModelQuotaGroup('Gemini Neon Medium', groups), 'gemini');
  assert.equal(resolveModelQuotaGroup('Claude Sonnet 4', groups), 'claude');
  assert.equal(resolveModelQuotaGroup('GPT-5', groups), 'claude');
  assert.equal(resolveModelQuotaGroup('Orchestrator (Neon)', groups), 'gemini');
  assert.equal(resolveModelQuotaGroup('Orchestrator (Claude)', groups), 'claude');
  assert.equal(resolveModelQuotaGroup('Custom Unknown', groups), '');
});

test('resolveHaloTone respects threshold boundaries and monochrome mode', () => {
  assert.equal(resolveHaloTone(0.5, 'semantic').level, 'ok');
  assert.equal(resolveHaloTone(0.5, 'semantic').color, '#10B981');
  assert.equal(resolveHaloTone(0.49, 'semantic').level, 'warning');
  assert.equal(resolveHaloTone(0.2, 'semantic').level, 'warning');
  assert.equal(resolveHaloTone(0.19, 'semantic').level, 'critical');
  assert.equal(resolveHaloTone(0, 'semantic').level, 'critical');
  assert.equal(resolveHaloTone(0.8, 'monochrome').color, 'currentColor');
});

test('resolveIndicatorItemColor handles semantic and fixed dual-color palettes', () => {
  assert.equal(resolveIndicatorItemColor({ window: '5h', fraction: 0.15 }, 'semantic'), '#EF4444');
  assert.equal(resolveIndicatorItemColor({ window: '5h', fraction: 0.15 }, 'ocean', false), '#10B981');
  assert.equal(resolveIndicatorItemColor({ window: 'weekly', fraction: 0.15 }, 'ocean', false), '#38BDF8');
  assert.equal(resolveIndicatorItemColor({ window: 'weekly', fraction: 0.8 }, 'ocean', true), '#0284C7');
  assert.equal(resolveIndicatorItemColor({ window: 'weekly', fraction: 0.8 }, 'aurora', false), '#A78BFA');
  assert.equal(resolveIndicatorItemColor({ window: 'weekly', fraction: 0.8 }, 'sunset', false), '#F59E0B');
});

test('resolveSingleWindow and resolveIndicatorItems handle auto, both, and single-window modes', () => {
  const now = Date.UTC(2026, 11, 24, 12, 0, 0);
  const [group] = summarizeQuotaGroups([
    {
      displayName: 'Gemini',
      buckets: [
        { bucketId: 'gemini_5h', remainingFraction: 0.98, resetTimeMs: now + 4 * 3600_000 },
        { bucketId: 'gemini_weekly', remainingFraction: 0.81, resetTimeMs: now + 4 * 86400_000 }
      ]
    }
  ], now);

  assert.equal(resolveSingleWindow(group, 'auto').window, 'weekly');
  assert.equal(resolveSingleWindow(group, 'auto').pct, 81);
  assert.equal(resolveSingleWindow(group, '5h').pct, 98);
  assert.equal(resolveSingleWindow(group, 'weekly').pct, 81);

  const both = resolveIndicatorItems(group, 'both');
  assert.equal(both.length, 2);
  assert.deepEqual(both.map(x => [x.window, x.pct]), [['5h', 98], ['weekly', 81]]);
});

test('weeklyPaceSummary computes day index, surplus, deficit, and projection', () => {
  const now = Date.UTC(2026, 11, 24, 12, 0, 0);
  // 4 days 2 hours remaining -> ~2.9 days elapsed -> Day 3 / 7
  const resetTimeMs = now + (4 * 24 + 2) * 3600_000;
  const pace = weeklyPaceSummary({ window: 'weekly', fraction: 0.81, resetTimeMs }, now);
  assert.ok(pace);
  assert.equal(pace.dayIndex, 3);
  assert.equal(pace.totalDays, 7);
  assert.ok(pace.deltaPct > 20);
  assert.equal(pace.willLastUntilReset, true);

  const zhLines = formatWeeklyPaceLines(pace, 'zh-CN');
  assert.equal(zhLines.leftTop, '第 3 / 7 天');
  assert.match(zhLines.rightTop, /^结余 \+\d+%$/);
  assert.equal(zhLines.rightBottom, '预计可撑至重置');

  const enLines = formatWeeklyPaceLines(pace, 'en');
  assert.equal(enLines.leftTop, 'Day 3 / 7');
  assert.match(enLines.rightTop, /^Surplus \+\d+%$/);
  assert.equal(enLines.rightBottom, 'Projected to last until reset');

  // Heavy burn: only 20% left on Day 3
  const fastPace = weeklyPaceSummary({ window: 'weekly', fraction: 0.2, resetTimeMs }, now);
  assert.equal(fastPace.willLastUntilReset, false);
  assert.ok(fastPace.deltaPct < -30);
});

test('formatResetCountdown formats English and Simplified Chinese countdowns', () => {
  const now = Date.UTC(2026, 11, 24, 12, 0, 0);
  assert.equal(formatResetCountdown(now + (4 * 60 + 46) * 60_000, now, 'zh-CN'), '4小时46分后');
  assert.equal(formatResetCountdown(now + (4 * 60 + 46) * 60_000, now, 'en'), 'in 4h 46m');
  assert.equal(formatResetCountdown(now + (4 * 24 + 2) * 3600_000, now, 'zh-CN'), '4天2小时后');
  assert.equal(formatResetCountdown(now + (4 * 24 + 2) * 3600_000, now, 'en'), 'in 4d 2h');
  assert.equal(formatResetCountdown(now + 20_000, now, 'en'), '<1m');
  assert.equal(formatResetCountdown(now + 20_000, now, 'zh-CN'), '即将重置');
});

test('shouldAdoptReduxQuota prevents stale Redux cache from overwriting fresher live quota', () => {
  // Cold bootstrap: always adopt when nothing is loaded yet
  assert.equal(shouldAdoptReduxQuota({ hasExistingGroups: false, reduxFetchedAt: 0, lastSyncedAt: 0 }), true);
  // Missing Redux timestamp must not overwrite existing synced quota
  assert.equal(shouldAdoptReduxQuota({ hasExistingGroups: true, reduxFetchedAt: 0, lastSyncedAt: 1000 }), false);
  // Older or equal Redux snapshot must not overwrite newer live fetch
  assert.equal(shouldAdoptReduxQuota({ hasExistingGroups: true, reduxFetchedAt: 900, lastSyncedAt: 1000 }), false);
  assert.equal(shouldAdoptReduxQuota({ hasExistingGroups: true, reduxFetchedAt: 1000, lastSyncedAt: 1000 }), false);
  // Strictly newer Redux snapshot should be adopted
  assert.equal(shouldAdoptReduxQuota({ hasExistingGroups: true, reduxFetchedAt: 1500, lastSyncedAt: 1000 }), true);
});

test('hasExpiredQuotaWindow detects crossed reset boundary for non-full buckets', () => {
  const now = Date.UTC(2026, 11, 25, 16, 0, 0);
  assert.equal(hasExpiredQuotaWindow([
    { fiveH: { fraction: 0.6, resetTimeMs: now - 1000 }, weekly: { fraction: 0.8, resetTimeMs: now + 3600_000 } }
  ], now), true);
  assert.equal(hasExpiredQuotaWindow([
    { fiveH: { fraction: 1, resetTimeMs: now - 1000 }, weekly: { fraction: 0.8, resetTimeMs: now + 3600_000 } }
  ], now), false);
  assert.equal(hasExpiredQuotaWindow([
    { fiveH: { fraction: 0.6, resetTimeMs: now + 60_000 }, weekly: { fraction: 0.8, resetTimeMs: now + 3600_000 } }
  ], now), false);
});

test('buildRendererInjectionScript compiles cleanly and preserves refresh feedback and update badge hooks', () => {
  const script = buildRendererInjectionScript({
    version: '1.1.0',
    initialSettings: { composerUpdateBadgeEnabled: true },
    initialUpdate: { phase: 'available', latestVersion: '1.2.0', hasUndismissedBanner: true }
  });
  assert.doesNotThrow(() => new Function(script));
  assert.match(script, /EVENT_REFRESH_DEBOUNCE_MS/);
  assert.match(script, /POPOVER_OPEN_STALE_MS = 8000/);
  assert.match(script, /FOCUS_REFRESH_STALE_MS = 15000/);
  assert.match(script, /formatQuotaPct/);
  assert.match(script, /applyMonotonicClamp/);
  assert.match(script, /formatSyncAge/);
  assert.match(script, /agy-quota-pop-synced/);
  assert.match(script, /MIN_SPIN_MS/);
  assert.match(script, /isOwnMutation/);
  assert.match(script, /updateRefreshButtonVisual/);
  assert.match(script, /shouldShowComposerUpdate/);
  assert.match(script, /renderPopoverUpdateBanner/);
  assert.match(script, /__agyQuotaUpdateAction/);
  assert.match(script, /applyUpdateState/);

  const html = renderPanelHtml({ version: '1.1.0', platform: 'win32' });
  assert.match(html, /autoUpdateCheckEnabled/);
  assert.match(html, /composerUpdateBadgeEnabled/);
  assert.match(html, /windowsDesktopShortcutEnabled/);
  assert.match(html, /shortcutFeedback/);
  assert.match(html, /startupSection/);
  assert.match(html, /autoRelaunchRow/);
  assert.match(html, /createDesktopShortcutButton/);
  assert.match(html, /statusCdpMissingDescWin/);
  assert.ok(html.indexOf('id="secStartup"') > 0 && html.indexOf('id="secStartup"') < html.indexOf('id="secGeneral"'));
  assert.match(html, /\/api\/update\/check/);
  assert.match(html, /\/api\/update\/apply/);
  assert.match(html, /\/api\/update\/dismiss/);
  // Verify inline <script> inside renderPanelHtml compiles cleanly
  const scriptMatch = html.match(/<script>\s*([\s\S]*?)<\/script>\s*<\/body>/);
  assert.ok(scriptMatch?.[1]);
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
});
