export const DEFAULT_GRACE_MS = 15000;
export const DEFAULT_SELF_HEAL_INTERVAL_MS = 4000;
export const DEFAULT_ROUTE_PROBE_WINDOW_MS = 2000;

/**
 * Self-contained overlay health and self-healing state machine.
 * Intentionally avoids outer module references inside the function body so
 * renderer-ui can serialize and embed the exact same tested implementation.
 */
export function createOverlayHealthTracker(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const graceMs = Number.isFinite(opts.graceMs) && opts.graceMs > 0 ? opts.graceMs : 15000;
  const selfHealIntervalMs = Number.isFinite(opts.selfHealIntervalMs) && opts.selfHealIntervalMs > 0 ? opts.selfHealIntervalMs : 4000;
  const routeProbeWindowMs = Number.isFinite(opts.routeProbeWindowMs) && opts.routeProbeWindowMs > 0 ? opts.routeProbeWindowMs : 2000;

  let state = 'connecting';
  let detail = '';
  let hasMountedDomOnce = false;
  let storeMissingSince = null;
  let domMissingSince = null;
  let lastSelfHealProbeAt = 0;
  let routeProbeUntil = 0;

  function isDegraded() {
    return state === 'incompatible_store' || state === 'incompatible_dom';
  }

  function snapshot() {
    return {
      state,
      detail,
      hasMountedDomOnce,
      storeMissingSince,
      domMissingSince,
      lastSelfHealProbeAt,
      routeProbeUntil
    };
  }

  function recordDisabled() {
    if (state === 'runtime_error') {
      return { state, detail, shouldCleanupMounts: false };
    }
    state = 'disabled';
    detail = '';
    storeMissingSince = null;
    domMissingSince = null;
    return { state, detail, shouldCleanupMounts: true };
  }

  function recordRuntimeError(errDetail) {
    state = 'runtime_error';
    detail = String(errDetail || 'Unexpected runtime error');
    return { state, detail, shouldCleanupMounts: true };
  }

  function noteRouteChange(now) {
    if (state === 'runtime_error') return false;
    const ts = Number.isFinite(now) ? now : Date.now();
    if (!hasMountedDomOnce && domMissingSince !== null) {
      domMissingSince = ts;
    }
    if (isDegraded()) {
      lastSelfHealProbeAt = 0;
      routeProbeUntil = ts + routeProbeWindowMs;
    }
    return true;
  }

  function resetForRecheck() {
    state = 'connecting';
    detail = '';
    storeMissingSince = null;
    domMissingSince = null;
    lastSelfHealProbeAt = 0;
    routeProbeUntil = 0;
    return { state, detail };
  }

  function shouldRunObserver(now) {
    if (state === 'runtime_error' || state === 'disabled') return false;
    if (state === 'incompatible_store') return false;
    if (state === 'incompatible_dom') {
      const ts = Number.isFinite(now) ? now : Date.now();
      if (ts <= routeProbeUntil) return true;
      return (ts - lastSelfHealProbeAt) >= selfHealIntervalMs;
    }
    return true;
  }

  function shouldRunPoll(now) {
    if (state === 'runtime_error') return false;
    if (isDegraded()) {
      const ts = Number.isFinite(now) ? now : Date.now();
      if (ts <= routeProbeUntil) return true;
      return (ts - lastSelfHealProbeAt) >= selfHealIntervalMs;
    }
    return true;
  }

  function shouldRunExternalSync() {
    return state !== 'runtime_error';
  }

  function evaluateStoreMissing(input) {
    if (state === 'runtime_error') {
      return { state, detail, shouldCleanupMounts: false };
    }
    const now = Number.isFinite(input?.now) ? input.now : Date.now();
    const hasAnyProvider = Boolean(input?.hasAnyProvider);
    const liveFetchInflight = Boolean(input?.liveFetchInflight);
    const lastAutoFetchAttemptAt = Number(input?.lastAutoFetchAttemptAt || 0);
    const reason = String(input?.reason || 'Quota data unavailable');

    if (state === 'incompatible_store') {
      lastSelfHealProbeAt = now;
      detail = reason;
      return { state, detail, shouldCleanupMounts: false };
    }

    if (storeMissingSince === null) storeMissingSince = now;
    domMissingSince = null;
    const missingMs = now - storeMissingSince;
    const fetchSettledOrUnavailable = !hasAnyProvider || (!liveFetchInflight && lastAutoFetchAttemptAt > 0);
    if (missingMs >= graceMs && fetchSettledOrUnavailable) {
      state = 'incompatible_store';
      detail = reason;
      lastSelfHealProbeAt = now;
      return { state, detail, shouldCleanupMounts: true };
    }

    state = 'connecting';
    detail = reason;
    return { state, detail, shouldCleanupMounts: false };
  }

  function evaluateDomMissing(input) {
    if (state === 'runtime_error') {
      return { state, detail, shouldCleanupMounts: false, waitForComposer: false };
    }
    const now = Number.isFinite(input?.now) ? input.now : Date.now();
    const reason = String(input?.reason || 'Composer DOM not found');
    storeMissingSince = null;

    if (hasMountedDomOnce) {
      state = 'ok';
      detail = '';
      domMissingSince = null;
      return { state, detail, shouldCleanupMounts: false, waitForComposer: true };
    }

    if (state === 'incompatible_dom') {
      lastSelfHealProbeAt = now;
      detail = reason;
      return { state, detail, shouldCleanupMounts: false, waitForComposer: false };
    }

    if (domMissingSince === null) domMissingSince = now;
    if ((now - domMissingSince) >= graceMs) {
      state = 'incompatible_dom';
      detail = reason;
      lastSelfHealProbeAt = now;
      return { state, detail, shouldCleanupMounts: true, waitForComposer: false };
    }

    state = 'connecting';
    detail = reason;
    return { state, detail, shouldCleanupMounts: false, waitForComposer: true };
  }

  function recordMounted() {
    if (state === 'runtime_error') {
      return { state, detail, shouldCleanupMounts: false };
    }
    hasMountedDomOnce = true;
    storeMissingSince = null;
    domMissingSince = null;
    lastSelfHealProbeAt = 0;
    routeProbeUntil = 0;
    state = 'ok';
    detail = '';
    return { state, detail, shouldCleanupMounts: false };
  }

  return {
    snapshot,
    recordDisabled,
    recordRuntimeError,
    noteRouteChange,
    resetForRecheck,
    shouldRunObserver,
    shouldRunPoll,
    shouldRunExternalSync,
    evaluateStoreMissing,
    evaluateDomMissing,
    recordMounted
  };
}
