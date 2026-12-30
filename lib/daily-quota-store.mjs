import { existsSync, readFileSync } from 'node:fs';
import { atomicWriteJson } from './settings-store.mjs';

const STATE_VERSION = 1;
const EPS = 1e-6;

export function sanitizeDailyEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cycleKey = String(raw.cycleKey || '').trim();
  const dayIndex = Number(raw.dayIndex);
  const dayStartFraction = Number(raw.dayStartFraction);
  const updatedAt = Number(raw.updatedAt);

  if (!cycleKey) return null;
  if (!Number.isInteger(dayIndex) || dayIndex < 1 || dayIndex > 7) return null;
  if (!Number.isFinite(dayStartFraction) || dayStartFraction < 0 || dayStartFraction > 1) return null;

  return {
    cycleKey,
    dayIndex,
    dayStartFraction,
    updatedAt: Number.isFinite(updatedAt) && updatedAt >= 0 ? updatedAt : 0
  };
}

export function sanitizeDailyQuotaState(raw) {
  const entries = {};
  if (raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object') {
    for (const [key, val] of Object.entries(raw.entries)) {
      const normalizedKey = String(key || '').trim();
      if (!normalizedKey) continue;
      const entry = sanitizeDailyEntry(val);
      if (entry) entries[normalizedKey] = entry;
    }
  }
  return { version: STATE_VERSION, entries };
}

function cloneState(state) {
  const entries = {};
  for (const [k, v] of Object.entries(state.entries || {})) {
    entries[k] = { ...v };
  }
  return { version: STATE_VERSION, entries };
}

export function createDailyQuotaStore(filePath) {
  let current = { version: STATE_VERSION, entries: {} };

  function load() {
    if (!filePath || !existsSync(filePath)) {
      current = { version: STATE_VERSION, entries: {} };
      return cloneState(current);
    }
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      current = sanitizeDailyQuotaState(parsed);
    } catch {
      current = { version: STATE_VERSION, entries: {} };
    }
    return cloneState(current);
  }

  function get() {
    return cloneState(current);
  }

  function upsertEntry(groupKey, rawEntry) {
    const key = String(groupKey || '').trim();
    const entry = sanitizeDailyEntry(rawEntry);
    if (!key || !entry) {
      return { changed: false, state: cloneState(current) };
    }
    const prev = current.entries[key];
    if (
      prev
      && prev.cycleKey === entry.cycleKey
      && prev.dayIndex === entry.dayIndex
      && Math.abs(prev.dayStartFraction - entry.dayStartFraction) <= EPS
    ) {
      return { changed: false, state: cloneState(current) };
    }
    current.entries[key] = entry;
    if (filePath) {
      atomicWriteJson(filePath, current);
    }
    return { changed: true, state: cloneState(current) };
  }

  load();
  return { load, get, upsertEntry, filePath };
}
