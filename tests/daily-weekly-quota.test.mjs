import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDailyWeeklyQuota } from '../lib/daily-weekly-quota.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

test('resolveDailyWeeklyQuota gates off mode, non-gemini groups, untouched buckets, and expired windows', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const resetTimeMs = now + 5 * DAY_MS + 2 * HOUR_MS;
  const bucket = { window: 'weekly', fraction: 0.8, resetTimeMs };

  assert.equal(resolveDailyWeeklyQuota({ mode: 'off', groupKey: 'gemini', bucket, now }).estimate, null);
  assert.equal(resolveDailyWeeklyQuota({ mode: 'live', groupKey: 'claude', bucket, now }).estimate, null);
  assert.equal(resolveDailyWeeklyQuota({ mode: 'budget', groupKey: 'argon', bucket, now }).estimate, null);
  assert.equal(resolveDailyWeeklyQuota({ mode: 'budget', groupKey: 'gemini', bucket: { window: '5h', fraction: 0.8, resetTimeMs }, now }).estimate, null);
  assert.equal(resolveDailyWeeklyQuota({ mode: 'budget', groupKey: 'gemini', bucket: { window: 'weekly', fraction: 1, resetTimeMs }, now }).estimate, null);
  assert.equal(resolveDailyWeeklyQuota({ mode: 'budget', groupKey: 'gemini', bucket: { window: 'weekly', fraction: 0.8, resetTimeMs: now - 1000 }, now }).estimate, null);
  assert.equal(resolveDailyWeeklyQuota({ mode: 'budget', groupKey: 'gemini', bucket: { window: 'weekly', fraction: 0.8, resetTimeMs: null }, now }).estimate, null);
});

test('resolveDailyWeeklyQuota live mode divides current remaining fraction by remaining whole days', () => {
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;

  // Day 1 (remaining 7 whole days): 99% / 7
  const d1 = resolveDailyWeeklyQuota({
    mode: 'live',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.99, resetTimeMs },
    now: cycleStart + 2 * HOUR_MS
  });
  assert.equal(d1.dirty, false);
  assert.equal(d1.estimate.dayIndex, 1);
  assert.equal(d1.estimate.remainingWholeDays, 7);
  assert.equal(d1.estimate.isFinalDay, false);
  assert.ok(Math.abs(d1.estimate.todayShareFraction - (0.99 / 7)) < 1e-9);

  // Day 2 (remaining 6 whole days): 99% / 6 = 16.5%
  const d2 = resolveDailyWeeklyQuota({
    mode: 'live',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.99, resetTimeMs },
    now: cycleStart + DAY_MS + 10 * HOUR_MS
  });
  assert.equal(d2.estimate.dayIndex, 2);
  assert.equal(d2.estimate.remainingWholeDays, 6);
  assert.ok(Math.abs(d2.estimate.todayShareFraction - 0.165) < 1e-9);

  // Day 7 (final day, remaining 1 whole day)
  const d7 = resolveDailyWeeklyQuota({
    mode: 'live',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.18, resetTimeMs },
    now: cycleStart + 6 * DAY_MS + 12 * HOUR_MS
  });
  assert.equal(d7.estimate.dayIndex, 7);
  assert.equal(d7.estimate.remainingWholeDays, 1);
  assert.equal(d7.estimate.isFinalDay, true);
  assert.ok(Math.abs(d7.estimate.todayShareFraction - 0.18) < 1e-9);
});

test('resolveDailyWeeklyQuota budget mode locks Day 1 at 100% and tracks 1:1 deduction', () => {
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;

  // First observation on Day 1 after already spending 5%
  const first = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.95, resetTimeMs },
    now: cycleStart + 6 * HOUR_MS,
    persistedEntry: null,
    decimalPlaces: 1
  });
  assert.equal(first.dirty, true);
  assert.equal(first.estimate.dayIndex, 1);
  assert.equal(first.estimate.dayStartFraction, 1);
  assert.ok(Math.abs(first.estimate.todayBudgetFraction - (1 / 7)) < 1e-9);
  assert.ok(Math.abs(first.estimate.todayUsedFraction - 0.05) < 1e-9);
  assert.ok(Math.abs(first.estimate.todayRemainingFraction - (1 / 7 - 0.05)) < 1e-9);
  assert.equal(first.estimate.isOverBudget, false);

  // Subsequent refresh on Day 1 should not re-dirty
  const second = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.90, resetTimeMs },
    now: cycleStart + 8 * HOUR_MS,
    persistedEntry: first.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(second.dirty, false);
  assert.equal(second.estimate.dayStartFraction, 1);
  assert.ok(Math.abs(second.estimate.todayUsedFraction - 0.10) < 1e-9);
});

test('resolveDailyWeeklyQuota budget mode estimates missing Day 2 start once, locks 1:1 deduction, handles overage and rounding', () => {
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;

  // Day 2 elapsed 1.5 days, current fraction 0.84 -> linear estimate = 1 - 0.16 * (1 / 1.5) = 0.893333...
  const cold = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.84, resetTimeMs },
    now: cycleStart + 1.5 * DAY_MS,
    persistedEntry: null,
    decimalPlaces: 1
  });
  assert.equal(cold.dirty, true);
  assert.equal(cold.estimate.dayIndex, 2);
  assert.equal(cold.estimate.remainingWholeDays, 6);
  const expectedStart = 1 - 0.16 * (1 / 1.5);
  assert.ok(Math.abs(cold.estimate.dayStartFraction - expectedStart) < 1e-9);
  assert.ok(Math.abs(cold.estimate.todayBudgetFraction - (expectedStart / 6)) < 1e-9);

  // Spend 10% more 10 minutes later -> must keep locked dayStartFraction and deduct 1:1 into overage
  const spent = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.74, resetTimeMs },
    now: cycleStart + 1.5 * DAY_MS + 600_000,
    persistedEntry: cold.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(spent.dirty, false);
  assert.equal(spent.estimate.dayStartFraction, cold.estimate.dayStartFraction);
  assert.equal(spent.estimate.isOverBudget, true);
  assert.ok(Math.abs(spent.estimate.overBudgetFraction - (cold.estimate.todayRemainingFraction - 0.10) * -1) < 1e-9);

  // Tiny negative remaining that rounds to 0% at decimalPlaces=0 must not show over-budget 0%
  const lockedEntry = {
    cycleKey: cold.nextEntry.cycleKey,
    dayIndex: 2,
    dayStartFraction: 0.96, // budget = 0.16
    updatedAt: cycleStart + DAY_MS
  };
  const tinyOverInt = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.798, resetTimeMs }, // used = 0.162, over = 0.002 (0.2%)
    now: cycleStart + 1.2 * DAY_MS,
    persistedEntry: lockedEntry,
    decimalPlaces: 0
  });
  assert.equal(tinyOverInt.estimate.isOverBudget, false);
  assert.equal(tinyOverInt.estimate.displayRemainingFraction, 0);

  const tinyOverDec1 = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.798, resetTimeMs },
    now: cycleStart + 1.2 * DAY_MS,
    persistedEntry: lockedEntry,
    decimalPlaces: 1
  });
  assert.equal(tinyOverDec1.estimate.isOverBudget, true);
  assert.ok(Math.abs(tinyOverDec1.estimate.overBudgetFraction - 0.002) < 1e-9);
});

test('resolveDailyWeeklyQuota budget mode lifts locked baseline on official idle recovery, absorbs small resetTime jitter, and rolls across days', () => {
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;

  const init = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.99, resetTimeMs },
    now: cycleStart + DAY_MS + 60_000,
    persistedEntry: null
  });
  assert.equal(init.dirty, true);

  // Jitter of 12 seconds in resetTimeMs still hits same 5-minute cycleKey bucket
  const jittered = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.95, resetTimeMs: resetTimeMs + 12_000 },
    now: cycleStart + DAY_MS + 300_000,
    persistedEntry: init.nextEntry
  });
  assert.equal(jittered.dirty, false);
  assert.equal(jittered.estimate.dayStartFraction, init.estimate.dayStartFraction);

  // Official idle recovery raises fraction above locked dayStartFraction -> lifts baseline cleanly
  const recovered = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.995, resetTimeMs },
    now: cycleStart + DAY_MS + 600_000,
    persistedEntry: init.nextEntry
  });
  assert.equal(recovered.dirty, true);
  assert.equal(recovered.estimate.dayStartFraction, 0.995);
  assert.equal(recovered.estimate.todayUsedFraction, 0);

  // Roll over into Day 3 -> recomputes and replaces persisted entry
  const day3 = resolveDailyWeeklyQuota({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.85, resetTimeMs },
    now: cycleStart + 2 * DAY_MS + 60_000,
    persistedEntry: recovered.nextEntry
  });
  assert.equal(day3.dirty, true);
  assert.equal(day3.estimate.dayIndex, 3);
  assert.equal(day3.estimate.remainingWholeDays, 5);
  assert.equal(day3.nextEntry.dayIndex, 3);
});

test('resolveDailyWeeklyQuota serializes cleanly via toString for renderer embedding', () => {
  const fn = new Function(`return (${resolveDailyWeeklyQuota.toString()});`)();
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;
  const res = fn({
    mode: 'budget',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.99, resetTimeMs },
    now: cycleStart + DAY_MS + 1000,
    persistedEntry: null,
    decimalPlaces: 1
  });
  assert.equal(res.estimate.mode, 'budget');
  assert.equal(res.estimate.dayIndex, 2);
  assert.ok(Math.abs(res.estimate.todayBudgetFraction - 0.165) < 0.001);
});
