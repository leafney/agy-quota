import { existsSync, readFileSync } from 'node:fs';
import { atomicWriteJson } from './settings-store.mjs';

const STATE_VERSION = 1;
const EPS = 1e-6;
const LAST_FRACTION_EPS = 5e-4;

export function sanitizeDailyEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cycleKey = String(raw.cycleKey || '').trim();
  const dayIndex = Number(raw.dayIndex);
  const dayStartFraction = Number(raw.dayStartFraction);
  const updatedAt = Number(raw.updatedAt);

  if (!cycleKey) return null;
  if (!Number.isInteger(dayIndex) || dayIndex < 1 || dayIndex > 7) return null;
  if (!Number.isFinite(dayStartFraction) || dayStartFraction < 0 || dayStartFraction > 1) return null;

  const dayKeyRaw = typeof raw.dayKey === 'string' ? raw.dayKey.trim() : '';
  const dayKey = dayKeyRaw || `cycle:${dayIndex}`;
  const entry = {
    cycleKey,
    dayIndex,
    dayKey,
    dayStartFraction,
    updatedAt: Number.isFinite(updatedAt) && updatedAt >= 0 ? updatedAt : 0
  };

  const lastFraction = Number(raw.lastFraction);
  if (raw.lastFraction != null && Number.isFinite(lastFraction) && lastFraction >= 0 && lastFraction <= 1) {
    entry.lastFraction = lastFraction;
  }
  const lastObservedAt = Number(raw.lastObservedAt);
  if (raw.lastObservedAt != null && Number.isFinite(lastObservedAt) && lastObservedAt >= 0) {
    entry.lastObservedAt = lastObservedAt;
  }
  const prevDayCloseFraction = Number(raw.prevDayCloseFraction);
  if (raw.prevDayCloseFraction != null && Number.isFinite(prevDayCloseFraction) && prevDayCloseFraction >= 0 && prevDayCloseFraction <= 1) {
    entry.prevDayCloseFraction = prevDayCloseFraction;
  }
  const prevDayCloseAt = Number(raw.prevDayCloseAt);
  if (raw.prevDayCloseAt != null && Number.isFinite(prevDayCloseAt) && prevDayCloseAt >= 0) {
    entry.prevDayCloseAt = prevDayCloseAt;
  }

  return entry;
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
    const sameLastFraction = (prev?.lastFraction == null && entry.lastFraction == null)
      || (prev?.lastFraction != null && entry.lastFraction != null && Math.abs(prev.lastFraction - entry.lastFraction) < LAST_FRACTION_EPS);
    const samePrevClose = (prev?.prevDayCloseFraction == null && entry.prevDayCloseFraction == null && prev?.prevDayCloseAt == null && entry.prevDayCloseAt == null)
      || (
        prev?.prevDayCloseFraction != null
        && entry.prevDayCloseFraction != null
        && Math.abs(prev.prevDayCloseFraction - entry.prevDayCloseFraction) < LAST_FRACTION_EPS
        && prev?.prevDayCloseAt === entry.prevDayCloseAt
      );
    if (
      prev
      && prev.cycleKey === entry.cycleKey
      && prev.dayIndex === entry.dayIndex
      && prev.dayKey === entry.dayKey
      && Math.abs(prev.dayStartFraction - entry.dayStartFraction) <= EPS
      && sameLastFraction
      && samePrevClose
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
