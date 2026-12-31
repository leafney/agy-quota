import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDailyQuotaStore } from '../lib/daily-quota-store.mjs';

test('daily-quota-store persists valid entries atomically, tracks dayKey/lastFraction, skips redundant writes, and reloads cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-daily-store-'));
  try {
    const file = join(dir, 'daily-quota-state.json');
    const store = createDailyQuotaStore(file);
    assert.deepEqual(store.get(), { version: 1, entries: {} });

    const first = store.upsertEntry('gemini', {
      cycleKey: '5995408',
      dayIndex: 2,
      dayKey: 'cal:2026-12-30',
      dayStartFraction: 0.99,
      lastFraction: 0.95,
      lastObservedAt: 1798622817000,
      updatedAt: 1798622817000
    });
    assert.equal(first.changed, true);
    assert.equal(first.state.entries.gemini.dayKey, 'cal:2026-12-30');
    assert.equal(first.state.entries.gemini.dayStartFraction, 0.99);
    assert.equal(first.state.entries.gemini.lastFraction, 0.95);

    // Same key, cycle, dayKey, start, and negligible lastFraction change should not trigger write
    const dup = store.upsertEntry('gemini', {
      cycleKey: '5995408',
      dayIndex: 2,
      dayKey: 'cal:2026-12-30',
      dayStartFraction: 0.99,
      lastFraction: 0.9501,
      lastObservedAt: 1798622899000,
      updatedAt: 1798622899000
    });
    assert.equal(dup.changed, false);

    // Significant lastFraction drop persists updated closing snapshot
    const closeUpdate = store.upsertEntry('gemini', {
      cycleKey: '5995408',
      dayIndex: 2,
      dayKey: 'cal:2026-12-30',
      dayStartFraction: 0.99,
      lastFraction: 0.91,
      lastObservedAt: 1798629999000,
      updatedAt: 1798622817000
    });
    assert.equal(closeUpdate.changed, true);
    assert.equal(closeUpdate.state.entries.gemini.lastFraction, 0.91);

    // Rollover to next calendar day replaces old entry cleanly and persists prevDayClose snapshot
    const day3 = store.upsertEntry('gemini', {
      cycleKey: '5995408',
      dayIndex: 3,
      dayKey: 'cal:2026-12-31',
      dayStartFraction: 0.91,
      lastFraction: 0.91,
      lastObservedAt: 1798709217000,
      prevDayCloseFraction: 0.91,
      prevDayCloseAt: 1798629999000,
      updatedAt: 1798709217000
    });
    assert.equal(day3.changed, true);

    const reloaded = createDailyQuotaStore(file);
    assert.equal(reloaded.get().entries.gemini.dayIndex, 3);
    assert.equal(reloaded.get().entries.gemini.dayKey, 'cal:2026-12-31');
    assert.equal(reloaded.get().entries.gemini.dayStartFraction, 0.91);
    assert.equal(reloaded.get().entries.gemini.lastFraction, 0.91);
    assert.equal(reloaded.get().entries.gemini.prevDayCloseFraction, 0.91);
    assert.equal(reloaded.get().entries.gemini.prevDayCloseAt, 1798629999000);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('daily-quota-store upgrades legacy entries without dayKey and recovers from corrupt JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-daily-store-bad-'));
  try {
    const file = join(dir, 'daily-quota-state.json');
    // Legacy schema without dayKey/lastFraction still loads cleanly
    writeFileSync(file, JSON.stringify({
      version: 1,
      entries: {
        gemini: { cycleKey: '5995408', dayIndex: 3, dayStartFraction: 0.85, updatedAt: 1798622817000 }
      }
    }), 'utf8');
    const legacy = createDailyQuotaStore(file);
    assert.equal(legacy.get().entries.gemini.dayKey, 'cycle:3');
    assert.equal(legacy.get().entries.gemini.dayStartFraction, 0.85);

    writeFileSync(file, '{ broken json', 'utf8');
    const store = createDailyQuotaStore(file);
    assert.deepEqual(store.get(), { version: 1, entries: {} });

    assert.equal(store.upsertEntry('gemini', { cycleKey: '', dayIndex: 2, dayStartFraction: 0.9 }).changed, false);
    assert.equal(store.upsertEntry('gemini', { cycleKey: '123', dayIndex: 0, dayStartFraction: 0.9 }).changed, false);
    assert.equal(store.upsertEntry('gemini', { cycleKey: '123', dayIndex: 8, dayStartFraction: 0.9 }).changed, false);
    assert.equal(store.upsertEntry('gemini', { cycleKey: '123', dayIndex: 2, dayStartFraction: 1.5 }).changed, false);
    assert.equal(store.upsertEntry('', { cycleKey: '123', dayIndex: 2, dayStartFraction: 0.5 }).changed, false);
    assert.deepEqual(store.get(), { version: 1, entries: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
