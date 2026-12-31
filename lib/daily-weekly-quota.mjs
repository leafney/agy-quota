export const DAILY_WEEKLY_QUOTA_MODES = Object.freeze(['off', 'live', 'budget']);
export const DAILY_WEEKLY_QUOTA_BOUNDARIES = Object.freeze(['calendar', 'cycle']);
export const DAILY_QUOTA_TARGET_GROUP = 'gemini';
export const DAILY_QUOTA_CYCLE_BUCKET_MS = 300_000;

/**
 * Self-contained daily weekly-quota estimator.
 * Must NOT reference module-level bindings or template literals so it can be embedded verbatim into the renderer script via `.toString()`.
 */
export function resolveDailyWeeklyQuota({
  mode = 'off',
  boundary = 'calendar',
  groupKey = '',
  bucket = null,
  now = Date.now(),
  persistedEntry = null,
  decimalPlaces = 0
} = {}) {
  const DAY_MS = 86_400_000;
  const SEVEN_DAYS_MS = 7 * DAY_MS;
  const CYCLE_BUCKET_MS = 300_000;
  const PREV_CLOSE_MAX_AGE_MS = 36 * 3_600_000;
  const LAST_FRACTION_WRITE_EPS = 5e-4;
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

  const effectiveBoundary = boundary === 'cycle' ? 'cycle' : 'calendar';
  const cycleStartMs = resetTimeMs - SEVEN_DAYS_MS;
  const elapsedMs = Math.max(0, Math.min(SEVEN_DAYS_MS, now - cycleStartMs));
  const elapsedDays = elapsedMs / DAY_MS;
  const cycleDayIndex = Math.min(7, Math.max(1, Math.floor(elapsedDays) + 1));
  const cycleKey = String(Math.round(resetTimeMs / CYCLE_BUCKET_MS));

  const utcDayNumber = (ts) => {
    const d = new Date(ts);
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
  };
  const localDayStartMs = (ts) => {
    const d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const pad2 = (n) => (n < 10 ? '0' + String(n) : String(n));
  const localDateKey = (ts) => {
    const d = new Date(ts);
    return String(d.getFullYear()) + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  };

  let dayKey = 'cycle:' + String(cycleDayIndex);
  let dayStartMs = cycleStartMs + (cycleDayIndex - 1) * DAY_MS;
  let remainingDays = 8 - cycleDayIndex;
  let isFinalDay = remainingDays === 1;
  let isFirstDayOfCycle = cycleDayIndex === 1;

  if (effectiveBoundary === 'calendar') {
    const todayStart = localDayStartMs(now);
    const resetDayStart = localDayStartMs(resetTimeMs);
    const rd = new Date(resetTimeMs);
    const nextResetDayStart = new Date(rd.getFullYear(), rd.getMonth(), rd.getDate() + 1).getTime();
    const resetDayLengthMs = Math.max(1, nextResetDayStart - resetDayStart);
    const resetDayWeight = Math.max(0, Math.min(1, (resetTimeMs - resetDayStart) / resetDayLengthMs));
    const calendarDayDiff = Math.max(0, utcDayNumber(resetTimeMs) - utcDayNumber(now));

    dayKey = 'cal:' + localDateKey(now);
    dayStartMs = todayStart;
    isFirstDayOfCycle = utcDayNumber(now) <= utcDayNumber(cycleStartMs);

    if (calendarDayDiff === 0) {
      remainingDays = 1;
      isFinalDay = true;
    } else {
      const effectiveUnits = resetDayWeight < 1e-4 ? calendarDayDiff : (calendarDayDiff + resetDayWeight);
      remainingDays = Math.min(7, Math.max(1, effectiveUnits));
      isFinalDay = remainingDays <= 1 + EPS;
    }
  }

  const remainingDaysLabel = Math.abs(remainingDays - Math.round(remainingDays)) <= 0.05
    ? String(Math.round(remainingDays))
    : remainingDays.toFixed(1);

  if (mode === 'live') {
    return {
      estimate: {
        mode: 'live',
        boundary: effectiveBoundary,
        cycleKey,
        dayKey,
        dayIndex: cycleDayIndex,
        remainingDays,
        remainingWholeDays: Math.max(1, Math.round(remainingDays)),
        remainingDaysLabel,
        isFinalDay,
        todayShareFraction: fraction / remainingDays
      },
      nextEntry: persistedEntry || null,
      dirty: false
    };
  }

  const sameCycleEntry = Boolean(
    persistedEntry
    && typeof persistedEntry === 'object'
    && String(persistedEntry.cycleKey || '') === cycleKey
  );
  const persistedDayKey = sameCycleEntry
    ? (typeof persistedEntry.dayKey === 'string' && persistedEntry.dayKey.trim()
      ? persistedEntry.dayKey.trim()
      : (Number.isInteger(Number(persistedEntry.dayIndex)) ? 'cycle:' + String(Number(persistedEntry.dayIndex)) : ''))
    : '';
  const hasMatchingDayEntry = Boolean(
    sameCycleEntry
    && persistedDayKey === dayKey
    && typeof persistedEntry.dayStartFraction === 'number'
    && Number.isFinite(persistedEntry.dayStartFraction)
    && persistedEntry.dayStartFraction >= 0
    && persistedEntry.dayStartFraction <= 1
  );

  let dayStartFraction = 1;
  let nextEntry = persistedEntry || null;
  let dirty = false;

  const todayCalStartMs = localDayStartMs(now);
  const prevLast = sameCycleEntry && typeof persistedEntry.lastFraction === 'number' && Number.isFinite(persistedEntry.lastFraction)
    ? Math.max(0, Math.min(1, persistedEntry.lastFraction))
    : null;
  const prevObservedAt = sameCycleEntry && typeof persistedEntry.lastObservedAt === 'number' && Number.isFinite(persistedEntry.lastObservedAt)
    ? persistedEntry.lastObservedAt
    : null;
  let prevDayCloseFraction = sameCycleEntry && typeof persistedEntry.prevDayCloseFraction === 'number' && Number.isFinite(persistedEntry.prevDayCloseFraction)
    ? Math.max(0, Math.min(1, persistedEntry.prevDayCloseFraction))
    : null;
  let prevDayCloseAt = sameCycleEntry && typeof persistedEntry.prevDayCloseAt === 'number' && Number.isFinite(persistedEntry.prevDayCloseAt)
    ? persistedEntry.prevDayCloseAt
    : null;
  if (prevLast != null && prevObservedAt != null && prevObservedAt < todayCalStartMs) {
    if (prevDayCloseAt == null || prevObservedAt >= prevDayCloseAt) {
      prevDayCloseFraction = prevLast;
      prevDayCloseAt = prevObservedAt;
    }
  }
  const withPrevClose = (entryObj) => {
    if (prevDayCloseFraction != null && prevDayCloseAt != null) {
      entryObj.prevDayCloseFraction = prevDayCloseFraction;
      entryObj.prevDayCloseAt = prevDayCloseAt;
    }
    return entryObj;
  };
  const prevCloseChanged = Boolean(
    sameCycleEntry
    && prevDayCloseFraction != null
    && prevDayCloseAt != null
    && (
      persistedEntry.prevDayCloseAt !== prevDayCloseAt
      || typeof persistedEntry.prevDayCloseFraction !== 'number'
      || Math.abs(persistedEntry.prevDayCloseFraction - prevDayCloseFraction) >= LAST_FRACTION_WRITE_EPS
    )
  );

  if (isFirstDayOfCycle) {
    dayStartFraction = 1;
    const lastChanged = prevLast == null || Math.abs(prevLast - fraction) >= LAST_FRACTION_WRITE_EPS;
    if (!hasMatchingDayEntry || Math.abs(persistedEntry.dayStartFraction - 1) > EPS || lastChanged || prevCloseChanged) {
      nextEntry = withPrevClose({
        cycleKey,
        dayIndex: cycleDayIndex,
        dayKey,
        dayStartFraction: 1,
        lastFraction: fraction,
        lastObservedAt: now,
        updatedAt: now
      });
      dirty = true;
    }
  } else if (hasMatchingDayEntry) {
    if (fraction > persistedEntry.dayStartFraction + EPS) {
      // Compatible with Antigravity idle auto-recovery: raise day start so usage never goes negative
      dayStartFraction = fraction;
      nextEntry = withPrevClose({
        cycleKey,
        dayIndex: cycleDayIndex,
        dayKey,
        dayStartFraction: fraction,
        lastFraction: fraction,
        lastObservedAt: now,
        updatedAt: now
      });
      dirty = true;
    } else {
      dayStartFraction = persistedEntry.dayStartFraction;
      const missingDayKey = !persistedEntry.dayKey;
      const lastChanged = prevLast == null || Math.abs(prevLast - fraction) >= LAST_FRACTION_WRITE_EPS;
      if (missingDayKey || lastChanged || prevCloseChanged) {
        nextEntry = withPrevClose({
          cycleKey,
          dayIndex: cycleDayIndex,
          dayKey,
          dayStartFraction,
          lastFraction: fraction,
          lastObservedAt: now,
          updatedAt: persistedEntry.updatedAt || now
        });
        dirty = true;
      }
    }
  } else {
    const canCarryFromLast = Boolean(
      prevLast != null
      && prevObservedAt != null
      && prevObservedAt < dayStartMs
      && (dayStartMs - prevObservedAt) <= PREV_CLOSE_MAX_AGE_MS
    );
    const canCarryFromPrevClose = Boolean(
      prevDayCloseFraction != null
      && prevDayCloseAt != null
      && prevDayCloseAt < dayStartMs
      && (dayStartMs - prevDayCloseAt) <= PREV_CLOSE_MAX_AGE_MS
    );

    if (canCarryFromLast) {
      dayStartFraction = Math.max(fraction, prevLast);
    } else if (canCarryFromPrevClose) {
      dayStartFraction = Math.max(fraction, prevDayCloseFraction);
    } else {
      // No prior-day closing snapshot: anchor today's baseline directly to live remaining (0% used today)
      dayStartFraction = fraction;
    }

    nextEntry = withPrevClose({
      cycleKey,
      dayIndex: cycleDayIndex,
      dayKey,
      dayStartFraction,
      lastFraction: fraction,
      lastObservedAt: now,
      updatedAt: now
    });
    dirty = true;
  }

  const todayBudgetFraction = dayStartFraction / remainingDays;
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
      boundary: effectiveBoundary,
      cycleKey,
      dayKey,
      dayIndex: cycleDayIndex,
      remainingDays,
      remainingWholeDays: Math.max(1, Math.round(remainingDays)),
      remainingDaysLabel,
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
