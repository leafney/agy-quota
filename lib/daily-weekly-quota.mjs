export const DAILY_WEEKLY_QUOTA_MODES = Object.freeze(['off', 'live', 'budget']);
export const DAILY_QUOTA_TARGET_GROUP = 'gemini';
export const DAILY_QUOTA_CYCLE_BUCKET_MS = 300_000;

/**
 * Self-contained daily weekly-quota estimator.
 * Must NOT reference module-level bindings so it can be embedded verbatim into the renderer script via `.toString()`.
 */
export function resolveDailyWeeklyQuota({
  mode = 'off',
  groupKey = '',
  bucket = null,
  now = Date.now(),
  persistedEntry = null,
  decimalPlaces = 0
} = {}) {
  const DAY_MS = 86_400_000;
  const SEVEN_DAYS_MS = 7 * DAY_MS;
  const CYCLE_BUCKET_MS = 300_000;
  const EPS = 1e-6;

  if (mode !== 'live' && mode !== 'budget') {
    return { estimate: null, nextEntry: persistedEntry || null, dirty: false };
  }
  if (String(groupKey || '') !== 'gemini') {
    return { estimate: null, nextEntry: persistedEntry || null, dirty: false };
  }
  if (!bucket || typeof bucket !== 'object') {
    return { estimate: null, nextEntry: persistedEntry || null, dirty: false };
  }
  const isWeekly = bucket.window === 'weekly' || /weekly/i.test(String(bucket.bucketId || ''));
  if (!isWeekly) {
    return { estimate: null, nextEntry: persistedEntry || null, dirty: false };
  }

  const rawFraction = bucket.fraction ?? bucket.remainingFraction;
  const fraction = typeof rawFraction === 'number' && Number.isFinite(rawFraction)
    ? Math.max(0, Math.min(1, rawFraction))
    : null;
  if (fraction == null || fraction >= 0.999) {
    return { estimate: null, nextEntry: persistedEntry || null, dirty: false };
  }

  const rawReset = bucket.resetTimeMs ?? bucket.resetTime ?? bucket.resetMs;
  let resetTimeMs = null;
  if (typeof rawReset === 'number' && Number.isFinite(rawReset) && rawReset > 0) {
    resetTimeMs = rawReset;
  } else if (typeof rawReset === 'string' && rawReset.trim()) {
    const parsed = Date.parse(rawReset);
    if (Number.isFinite(parsed) && parsed > 0) resetTimeMs = parsed;
  } else if (rawReset && typeof rawReset === 'object' && Number.isFinite(Number(rawReset.seconds))) {
    const parsed = Number(rawReset.seconds) * 1000 + Math.floor(Number(rawReset.nanos || 0) / 1e6);
    if (Number.isFinite(parsed) && parsed > 0) resetTimeMs = parsed;
  }

  if (resetTimeMs == null || !Number.isFinite(now) || resetTimeMs <= now) {
    return { estimate: null, nextEntry: persistedEntry || null, dirty: false };
  }

  const cycleStartMs = resetTimeMs - SEVEN_DAYS_MS;
  const elapsedMs = Math.max(0, Math.min(SEVEN_DAYS_MS, now - cycleStartMs));
  const elapsedDays = elapsedMs / DAY_MS;
  const dayIndex = Math.min(7, Math.max(1, Math.floor(elapsedDays) + 1));
  const remainingWholeDays = 8 - dayIndex;
  const isFinalDay = remainingWholeDays === 1;
  const cycleKey = String(Math.round(resetTimeMs / CYCLE_BUCKET_MS));

  if (mode === 'live') {
    return {
      estimate: {
        mode: 'live',
        cycleKey,
        dayIndex,
        remainingWholeDays,
        isFinalDay,
        todayShareFraction: fraction / remainingWholeDays
      },
      nextEntry: persistedEntry || null,
      dirty: false
    };
  }

  const hasValidEntry = Boolean(
    persistedEntry
    && typeof persistedEntry === 'object'
    && String(persistedEntry.cycleKey || '') === cycleKey
    && Number(persistedEntry.dayIndex) === dayIndex
    && typeof persistedEntry.dayStartFraction === 'number'
    && Number.isFinite(persistedEntry.dayStartFraction)
    && persistedEntry.dayStartFraction >= 0
    && persistedEntry.dayStartFraction <= 1
  );

  let dayStartFraction = 1;
  let nextEntry = persistedEntry || null;
  let dirty = false;

  if (dayIndex === 1) {
    dayStartFraction = 1;
    if (!hasValidEntry || Math.abs(persistedEntry.dayStartFraction - 1) > EPS) {
      nextEntry = {
        cycleKey,
        dayIndex: 1,
        dayStartFraction: 1,
        updatedAt: now
      };
      dirty = true;
    }
  } else if (hasValidEntry) {
    if (fraction > persistedEntry.dayStartFraction + EPS) {
      // Compatible with Antigravity idle auto-recovery: raise day start so usage never goes negative
      dayStartFraction = fraction;
      nextEntry = {
        cycleKey,
        dayIndex,
        dayStartFraction: fraction,
        updatedAt: now
      };
      dirty = true;
    } else {
      dayStartFraction = persistedEntry.dayStartFraction;
    }
  } else {
    const completedDays = dayIndex - 1;
    const denom = Math.max(elapsedDays, completedDays);
    const rawStart = 1 - (1 - fraction) * (completedDays / denom);
    dayStartFraction = Math.max(fraction, Math.min(1, rawStart));
    nextEntry = {
      cycleKey,
      dayIndex,
      dayStartFraction,
      updatedAt: now
    };
    dirty = true;
  }

  const todayBudgetFraction = dayStartFraction / remainingWholeDays;
  const todayUsedFraction = Math.max(0, dayStartFraction - fraction);
  const todayRemainingFraction = todayBudgetFraction - todayUsedFraction;

  const places = decimalPlaces === 1 || decimalPlaces === 2 ? decimalPlaces : 0;
  const scale = places === 2 ? 100 : places === 1 ? 10 : 1;
  const roundedOverUnits = todayRemainingFraction < -EPS
    ? Math.round(Math.abs(todayRemainingFraction) * 100 * scale)
    : 0;
  const isOverBudget = roundedOverUnits > 0;
  const overBudgetFraction = isOverBudget ? Math.abs(todayRemainingFraction) : 0;
  const displayRemainingFraction = isOverBudget ? 0 : Math.max(0, todayRemainingFraction);

  return {
    estimate: {
      mode: 'budget',
      cycleKey,
      dayIndex,
      remainingWholeDays,
      isFinalDay,
      dayStartFraction,
      todayBudgetFraction,
      todayUsedFraction,
      todayRemainingFraction,
      displayRemainingFraction,
      isOverBudget,
      overBudgetFraction
    },
    nextEntry,
    dirty
  };
}
