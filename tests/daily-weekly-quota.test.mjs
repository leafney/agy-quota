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

test('resolveDailyWeeklyQuota cycle boundary live mode divides current remaining fraction by remaining whole days', () => {
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;

  // Day 1 (remaining 7 whole days): 99% / 7
  const d1 = resolveDailyWeeklyQuota({
    mode: 'live',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.99, resetTimeMs },
    now: cycleStart + 2 * HOUR_MS
  });
  assert.equal(d1.dirty, false);
  assert.equal(d1.estimate.dayIndex, 1);
  assert.equal(d1.estimate.remainingWholeDays, 7);
  assert.equal(d1.estimate.remainingDaysLabel, '7');
  assert.equal(d1.estimate.isFinalDay, false);
  assert.ok(Math.abs(d1.estimate.todayShareFraction - (0.99 / 7)) < 1e-9);

  // Day 2 (remaining 6 whole days): 99% / 6 = 16.5%
  const d2 = resolveDailyWeeklyQuota({
    mode: 'live',
    boundary: 'cycle',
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
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.18, resetTimeMs },
    now: cycleStart + 6 * DAY_MS + 12 * HOUR_MS
  });
  assert.equal(d7.estimate.dayIndex, 7);
  assert.equal(d7.estimate.remainingWholeDays, 1);
  assert.equal(d7.estimate.isFinalDay, true);
  assert.ok(Math.abs(d7.estimate.todayShareFraction - 0.18) < 1e-9);
});

test('resolveDailyWeeklyQuota calendar boundary weights final day by remaining hours and resets at local midnight', () => {
  // Local timeline: reset at 2027-01-04 17:05 (weight = 17.0833 / 24 = 0.7118)
  const resetEvening = new Date(2027, 0, 4, 17, 5, 0).getTime();
  const morning1231 = new Date(2026, 11, 31, 10, 5, 0).getTime();
  const night1231 = new Date(2026, 11, 31, 22, 30, 0).getTime();

  const resMorning = resolveDailyWeeklyQuota({
    mode: 'live',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.676, resetTimeMs: resetEvening },
    now: morning1231
  });
  const resNight = resolveDailyWeeklyQuota({
    mode: 'live',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.676, resetTimeMs: resetEvening },
    now: night1231
  });
  // Denominator stays constant throughout the entire local calendar day (4 + 17.0833/24 ~= 4.7118)
  assert.equal(resMorning.estimate.dayKey, 'cal:2026-12-31');
  assert.equal(resMorning.estimate.remainingDays, resNight.estimate.remainingDays);
  assert.ok(Math.abs(resMorning.estimate.remainingDays - (4 + (17 * 60 + 5) / 1440)) < 1e-4);
  assert.equal(resMorning.estimate.remainingDaysLabel, '4.7');
  assert.equal(resMorning.estimate.isFinalDay, false);

  // Early-morning reset at 01:30 -> weight ~= 0.0625, so 4.0625 days instead of wasting a full 5th day
  const resetEarly = new Date(2027, 0, 4, 1, 30, 0).getTime();
  const resEarly = resolveDailyWeeklyQuota({
    mode: 'live',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.676, resetTimeMs: resetEarly },
    now: morning1231
  });
  assert.ok(Math.abs(resEarly.estimate.remainingDays - (4 + 1.5 / 24)) < 1e-4);
  assert.ok(resEarly.estimate.todayShareFraction > 0.16 && resEarly.estimate.todayShareFraction < 0.17);

  // On final reset day itself (2027-01-04 09:00 before 17:05 reset), remainingDays = 1 and isFinalDay = true
  const finalDayMorning = new Date(2027, 0, 4, 9, 0, 0).getTime();
  const resFinal = resolveDailyWeeklyQuota({
    mode: 'live',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.11, resetTimeMs: resetEvening },
    now: finalDayMorning
  });
  assert.equal(resFinal.estimate.isFinalDay, true);
  assert.equal(resFinal.estimate.remainingDays, 1);
  assert.ok(Math.abs(resFinal.estimate.todayShareFraction - 0.11) < 1e-9);

  // First calendar day of cycle (starts at 2026-12-28 17:05 -> calendarDayDiff=7) must cap remainingDays at 7 (never 7.71)
  const firstDayEvening = new Date(2026, 11, 28, 19, 0, 0).getTime();
  const resFirstDay = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.95, resetTimeMs: resetEvening },
    now: firstDayEvening
  });
  assert.equal(resFirstDay.estimate.remainingDays, 7);
  assert.equal(resFirstDay.estimate.dayStartFraction, 1);
  assert.ok(Math.abs(resFirstDay.estimate.todayBudgetFraction - (1 / 7)) < 1e-9);
});

test('resolveDailyWeeklyQuota calendar budget mode carries over previous night closing fraction at local midnight', () => {
  const resetEvening = new Date(2027, 0, 4, 17, 5, 0).getTime();
  const eve1230 = new Date(2026, 11, 30, 19, 36, 0).getTime();
  const morn1231 = new Date(2026, 11, 31, 10, 5, 0).getTime();

  // Yesterday evening observation records closing fraction 0.676
  const day1 = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.676, resetTimeMs: resetEvening },
    now: eve1230,
    persistedEntry: null,
    decimalPlaces: 1
  });
  assert.equal(day1.dirty, true);
  assert.equal(day1.nextEntry.dayKey, 'cal:2026-12-30');
  assert.equal(day1.nextEntry.lastFraction, 0.676);

  // Next morning at 10:05 with unchanged fraction 0.676 -> resets at midnight cleanly using yesterday's close (0% used today)
  const day2 = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.676, resetTimeMs: resetEvening },
    now: morn1231,
    persistedEntry: day1.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(day2.dirty, true);
  assert.equal(day2.estimate.dayKey, 'cal:2026-12-31');
  assert.equal(day2.estimate.dayStartFraction, 0.676);
  assert.equal(day2.estimate.todayUsedFraction, 0);
  assert.ok(Math.abs(day2.estimate.todayBudgetFraction - (0.676 / day2.estimate.remainingDays)) < 1e-9);
  assert.ok(Math.abs(day2.estimate.displayRemainingFraction - day2.estimate.todayBudgetFraction) < 1e-9);

  // If another device already spent 5% this morning before this device opened, yesterday's close (0.676) is still respected!
  const day2Spent = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.626, resetTimeMs: resetEvening },
    now: morn1231,
    persistedEntry: day1.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(day2Spent.estimate.dayStartFraction, 0.676);
  assert.ok(Math.abs(day2Spent.estimate.todayUsedFraction - 0.05) < 1e-9);
  assert.equal(day2Spent.nextEntry.prevDayCloseFraction, 0.676);

  // Switching from cycle mode to calendar mode mid-morning still preserves yesterday's closing snapshot via prevDayCloseFraction
  const cycleMorning = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.65, resetTimeMs: resetEvening },
    now: morn1231,
    persistedEntry: day1.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(cycleMorning.nextEntry.prevDayCloseFraction, 0.676);
  const switchedToCalendar = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.64, resetTimeMs: resetEvening },
    now: morn1231 + 10 * 60_000,
    persistedEntry: cycleMorning.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(switchedToCalendar.estimate.dayKey, 'cal:2026-12-31');
  assert.equal(switchedToCalendar.estimate.dayStartFraction, 0.676);
  assert.ok(Math.abs(switchedToCalendar.estimate.todayUsedFraction - 0.036) < 1e-9);
});

test('resolveDailyWeeklyQuota cycle budget mode locks Day 1 at 100% and tracks 1:1 deduction', () => {
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;

  const first = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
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

  // Same fraction refresh does not re-dirty
  const unchanged = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.95, resetTimeMs },
    now: cycleStart + 7 * HOUR_MS,
    persistedEntry: first.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(unchanged.dirty, false);

  // Usage drop updates lastFraction while keeping dayStartFraction locked at 1
  const second = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.90, resetTimeMs },
    now: cycleStart + 8 * HOUR_MS,
    persistedEntry: first.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(second.dirty, true);
  assert.equal(second.estimate.dayStartFraction, 1);
  assert.equal(second.nextEntry.lastFraction, 0.90);
  assert.ok(Math.abs(second.estimate.todayUsedFraction - 0.10) < 1e-9);
});

test('resolveDailyWeeklyQuota budget mode anchors cold Day 2 start directly to live remaining, locks 1:1 deduction, handles overage and rounding', () => {
  const cycleStart = Date.UTC(2026, 11, 29, 0, 0, 0);
  const resetTimeMs = cycleStart + 7 * DAY_MS;

  const cold = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.84, resetTimeMs },
    now: cycleStart + 1.5 * DAY_MS,
    persistedEntry: null,
    decimalPlaces: 1
  });
  assert.equal(cold.dirty, true);
  assert.equal(cold.estimate.dayIndex, 2);
  assert.equal(cold.estimate.remainingWholeDays, 6);
  assert.equal(cold.estimate.dayStartFraction, 0.84);
  assert.equal(cold.estimate.todayUsedFraction, 0);
  assert.ok(Math.abs(cold.estimate.todayBudgetFraction - (0.84 / 6)) < 1e-9);

  // Spend 15% more 10 minutes later -> must keep locked dayStartFraction and deduct 1:1 into overage
  const spent = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.69, resetTimeMs },
    now: cycleStart + 1.5 * DAY_MS + 600_000,
    persistedEntry: cold.nextEntry,
    decimalPlaces: 1
  });
  assert.equal(spent.estimate.dayStartFraction, cold.estimate.dayStartFraction);
  assert.equal(spent.estimate.isOverBudget, true);
  assert.ok(Math.abs(spent.estimate.overBudgetFraction - (0.15 - cold.estimate.todayBudgetFraction)) < 1e-9);

  // Tiny negative remaining that rounds to 0% at decimalPlaces=0 must not show over-budget 0%
  const lockedEntry = {
    cycleKey: cold.nextEntry.cycleKey,
    dayIndex: 2,
    dayKey: 'cycle:2',
    dayStartFraction: 0.96,
    lastFraction: 0.798,
    lastObservedAt: cycleStart + 1.2 * DAY_MS,
    updatedAt: cycleStart + DAY_MS
  };
  const tinyOverInt = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.798, resetTimeMs },
    now: cycleStart + 1.2 * DAY_MS,
    persistedEntry: lockedEntry,
    decimalPlaces: 0
  });
  assert.equal(tinyOverInt.estimate.isOverBudget, false);
  assert.equal(tinyOverInt.estimate.displayRemainingFraction, 0);

  const tinyOverDec1 = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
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
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.99, resetTimeMs },
    now: cycleStart + DAY_MS + 60_000,
    persistedEntry: null
  });
  assert.equal(init.dirty, true);

  // Jitter of 12 seconds in resetTimeMs still hits same 5-minute cycleKey bucket
  const jittered = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.95, resetTimeMs: resetTimeMs + 12_000 },
    now: cycleStart + DAY_MS + 300_000,
    persistedEntry: init.nextEntry
  });
  assert.equal(jittered.estimate.dayStartFraction, init.estimate.dayStartFraction);

  // Official idle recovery raises fraction above locked dayStartFraction -> lifts baseline cleanly
  const recovered = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.995, resetTimeMs },
    now: cycleStart + DAY_MS + 600_000,
    persistedEntry: init.nextEntry
  });
  assert.equal(recovered.dirty, true);
  assert.equal(recovered.estimate.dayStartFraction, 0.995);
  assert.equal(recovered.estimate.todayUsedFraction, 0);

  // Roll over into Day 3 -> carries previous day's closing fraction (0.995) when higher than current 0.85
  const day3 = resolveDailyWeeklyQuota({
    mode: 'budget',
    boundary: 'cycle',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.85, resetTimeMs },
    now: cycleStart + 2 * DAY_MS + 60_000,
    persistedEntry: recovered.nextEntry
  });
  assert.equal(day3.dirty, true);
  assert.equal(day3.estimate.dayIndex, 3);
  assert.equal(day3.estimate.remainingWholeDays, 5);
  assert.equal(day3.nextEntry.dayIndex, 3);
  assert.equal(day3.estimate.dayStartFraction, 0.995);
});

test('resolveDailyWeeklyQuota serializes cleanly via toString for renderer embedding', () => {
  const fn = new Function(`return (${resolveDailyWeeklyQuota.toString()});`)();
  const resetEvening = new Date(2027, 0, 4, 17, 5, 0).getTime();
  const morn1231 = new Date(2026, 11, 31, 10, 5, 0).getTime();
  const res = fn({
    mode: 'budget',
    boundary: 'calendar',
    groupKey: 'gemini',
    bucket: { window: 'weekly', fraction: 0.676, resetTimeMs: resetEvening },
    now: morn1231,
    persistedEntry: null,
    decimalPlaces: 1
  });
  assert.equal(res.estimate.mode, 'budget');
  assert.equal(res.estimate.boundary, 'calendar');
  assert.equal(res.estimate.dayKey, 'cal:2026-12-31');
  assert.equal(res.estimate.remainingDaysLabel, '4.7');
});
