import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDailyQuotaStore } from '../lib/daily-quota-store.mjs';

test('daily-quota-store persists valid entries atomically, skips redundant writes, and reloads cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-daily-store-'));
  try {
    const file = join(dir, 'daily-quota-state.json');
    const store = createDailyQuotaStore(file);
    assert.deepEqual(store.get(), { version: 1, entries: {} });

    const first = store.upsertEntry('gemini', {
      cycleKey: '5995408',
      dayIndex: 2,
      dayStartFraction: 0.99,
      updatedAt: 1798622817000
    });
    assert.equal(first.changed, true);
    assert.equal(first.state.entries.gemini.dayStartFraction, 0.99);

    // Same key, cycle, day, and start fraction within EPS should not trigger change
    const dup = store.upsertEntry('gemini', {
      cycleKey: '5995408',
      dayIndex: 2,
      dayStartFraction: 0.99,
      updatedAt: 1798622899000
    });
    assert.equal(dup.changed, false);

    // Rollover to day 3 replaces day 2 entry cleanly
    const day3 = store.upsertEntry('gemini', {
      cycleKey: '5995408',
      dayIndex: 3,
      dayStartFraction: 0.85,
      updatedAt: 1798709217000
    });
    assert.equal(day3.changed, true);

    const reloaded = createDailyQuotaStore(file);
    assert.equal(reloaded.get().entries.gemini.dayIndex, 3);
    assert.equal(reloaded.get().entries.gemini.dayStartFraction, 0.85);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('daily-quota-store recovers from corrupt JSON and rejects invalid entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-daily-store-bad-'));
  try {
    const file = join(dir, 'daily-quota-state.json');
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
