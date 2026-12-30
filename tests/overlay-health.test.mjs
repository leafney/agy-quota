import test from 'node:test';
import assert from 'node:assert/strict';
import { createOverlayHealthTracker } from '../lib/overlay-health.mjs';

test('overlay-health stays ok across new chat transitions and non-composer pages once mounted', () => {
  const tracker = createOverlayHealthTracker({ graceMs: 15000, selfHealIntervalMs: 4000 });

  // Cold start connects and mounts within 1s
  let res = tracker.evaluateDomMissing({ now: 1000, reason: 'Waiting for composer DOM' });
  assert.equal(res.state, 'connecting');
  assert.equal(res.shouldCleanupMounts, false);

  res = tracker.recordMounted();
  assert.equal(res.state, 'ok');
  assert.equal(tracker.snapshot().hasMountedDomOnce, true);

  // 10 minutes later, user clicks New Chat or opens Settings (no composer triggers)
  assert.equal(tracker.noteRouteChange(600_000), true);
  res = tracker.evaluateDomMissing({ now: 600_000, reason: 'Composer not found' });
  assert.equal(res.state, 'ok');
  assert.equal(res.shouldCleanupMounts, false);
  assert.equal(res.waitForComposer, true);
  assert.equal(tracker.shouldRunObserver(600_016), true);
  assert.equal(tracker.shouldRunPoll(601_500), true);

  // Even staying on Settings for 5 minutes never triggers incompatible_dom
  res = tracker.evaluateDomMissing({ now: 900_000, reason: 'Composer not found' });
  assert.equal(res.state, 'ok');
  assert.equal(res.shouldCleanupMounts, false);
});

test('overlay-health tracks continuous cold-start missing duration and resets on cold-start navigation', () => {
  const tracker = createOverlayHealthTracker({ graceMs: 15000, selfHealIntervalMs: 4000 });

  // Store unavailable for 10s, then becomes ready before DOM missing timer begins
  let res = tracker.evaluateStoreMissing({
    now: 0,
    hasAnyProvider: true,
    liveFetchInflight: true,
    lastAutoFetchAttemptAt: 0,
    reason: 'Waiting for store'
  });
  assert.equal(res.state, 'connecting');

  // At t=10s store is ready, DOM starts missing now (must get a full 15s from t=10s)
  res = tracker.evaluateDomMissing({ now: 10_000, reason: 'Composer not found' });
  assert.equal(res.state, 'connecting');
  res = tracker.evaluateDomMissing({ now: 20_000, reason: 'Composer not found' });
  assert.equal(res.state, 'connecting');

  // Navigating during cold start resets the continuous DOM missing timer
  tracker.noteRouteChange(20_000);
  res = tracker.evaluateDomMissing({ now: 30_000, reason: 'Composer not found' });
  assert.equal(res.state, 'connecting');

  // Continuous 15s missing (20_000 -> 35_000) degrades to incompatible_dom
  res = tracker.evaluateDomMissing({ now: 35_000, reason: 'Composer selector changed' });
  assert.equal(res.state, 'incompatible_dom');
  assert.equal(res.shouldCleanupMounts, true);
  assert.equal(res.detail, 'Composer selector changed');
});

test('overlay-health self-heals from incompatible_dom via route change or low-frequency probe', () => {
  const tracker = createOverlayHealthTracker({ graceMs: 15000, selfHealIntervalMs: 4000, routeProbeWindowMs: 2000 });

  tracker.evaluateDomMissing({ now: 0, reason: 'No composer' });
  const degraded = tracker.evaluateDomMissing({ now: 15_000, reason: 'No composer' });
  assert.equal(degraded.state, 'incompatible_dom');

  // Throttled between self-heal intervals
  assert.equal(tracker.shouldRunPoll(16_500), false);
  assert.equal(tracker.shouldRunObserver(17_000), false);

  // Allowed once selfHealIntervalMs elapses
  assert.equal(tracker.shouldRunPoll(19_000), true);
  assert.equal(tracker.shouldRunObserver(19_000), true);
  tracker.evaluateDomMissing({ now: 19_000, reason: 'Still no composer' });
  assert.equal(tracker.shouldRunPoll(20_000), false);

  // Route change opens immediate self-heal probe window (even if synchronous check still sees 0 triggers)
  assert.equal(tracker.noteRouteChange(20_000), true);
  tracker.evaluateDomMissing({ now: 20_000, reason: 'Transition frame' });
  assert.equal(tracker.shouldRunObserver(20_050), true);
  assert.equal(tracker.shouldRunPoll(21_500), true);

  // Composer mounts -> recovers cleanly to ok and latches compatibility
  const healed = tracker.recordMounted();
  assert.equal(healed.state, 'ok');
  assert.equal(tracker.snapshot().hasMountedDomOnce, true);
});

test('overlay-health degrades and self-heals cleanly for incompatible_store', () => {
  const tracker = createOverlayHealthTracker({ graceMs: 15000, selfHealIntervalMs: 4000 });

  let res = tracker.evaluateStoreMissing({
    now: 0,
    hasAnyProvider: false,
    liveFetchInflight: false,
    lastAutoFetchAttemptAt: 0,
    reason: 'Redux store missing'
  });
  assert.equal(res.state, 'connecting');

  res = tracker.evaluateStoreMissing({
    now: 15_000,
    hasAnyProvider: false,
    liveFetchInflight: false,
    lastAutoFetchAttemptAt: 0,
    reason: 'Redux store missing'
  });
  assert.equal(res.state, 'incompatible_store');
  assert.equal(res.shouldCleanupMounts, true);
  // High-frequency DOM observer stays off during store degradation, poll probes every 4s
  assert.equal(tracker.shouldRunObserver(20_000), false);
  assert.equal(tracker.shouldRunPoll(17_000), false);
  assert.equal(tracker.shouldRunPoll(19_000), true);

  // Quota arrives and composer mounts -> recovers to ok
  res = tracker.recordMounted();
  assert.equal(res.state, 'ok');
});

test('overlay-health hard-stops all automatic paths on runtime_error until manual recheck', () => {
  const tracker = createOverlayHealthTracker();
  tracker.recordMounted();

  const err = tracker.recordRuntimeError('TypeError: boom');
  assert.equal(err.state, 'runtime_error');
  assert.equal(err.shouldCleanupMounts, true);

  assert.equal(tracker.shouldRunObserver(100_000), false);
  assert.equal(tracker.shouldRunPoll(100_000), false);
  assert.equal(tracker.shouldRunExternalSync(), false);
  assert.equal(tracker.noteRouteChange(100_000), false);

  // Manual recheck clears runtime_error and preserves compatibility latch reset cleanly
  const reset = tracker.resetForRecheck();
  assert.equal(reset.state, 'connecting');
  assert.equal(tracker.shouldRunExternalSync(), true);
  assert.equal(tracker.shouldRunObserver(100_000), true);
  assert.equal(tracker.recordMounted().state, 'ok');
});

test('createOverlayHealthTracker serializes cleanly as a standalone function', () => {
  const factory = new Function(`return (${createOverlayHealthTracker.toString()});`)();
  const tracker = factory({ graceMs: 1000, selfHealIntervalMs: 500 });
  assert.equal(tracker.snapshot().state, 'connecting');
  assert.equal(tracker.recordMounted().state, 'ok');
});
