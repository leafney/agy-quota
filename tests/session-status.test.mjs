import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSessionStatus } from '../lib/session-status.mjs';

test('evaluateSessionStatus covers ready, running, waiting, and error transitions accurately', () => {
  // Idle / ready
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 1, effRunStatus: 1 }
  }).state, 'ready');

  // Running via executor loop or active stop button
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 2, effRunStatus: 2 }
  }).state, 'running');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: false, stopBtnActive: true }
  }).state, 'running');

  // Waiting: confirmation (including while aspStatus stays RUNNING=2 or DOM fallback), retry, >= 60s wait, or 3s-11s disconnect
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 4, hasWaitingSteps: true }
  }).state, 'waiting');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 2, effRunStatus: 2, stopBtnActive: true, hasWaitingSteps: true }
  }).state, 'waiting');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: false, stopBtnActive: true, waitingConfirm: true }
  }).state, 'waiting');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 2, effRunStatus: 2, stopBtnActive: true, loadingText: '正在等待用户输入.' }
  }).state, 'waiting');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 2, effRunStatus: 2, execCase: 'waitingForPermission' }
  }).state, 'waiting');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, effRunStatus: 2, loadingText: 'Model unavailable, retrying attempt 2/5' }
  }).state, 'waiting');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, effRunStatus: 2 },
    waitSec: 65
  }).state, 'waiting');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: false, aspStatus: 0 },
    unconnSec: 5
  }).state, 'waiting');

  // Error: offline, >= 12s disconnect, or non-cancel step error
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 1, effRunStatus: 1 },
    navigatorOnline: false
  }).state, 'error');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: false, aspStatus: 0 },
    unconnSec: 12
  }).state, 'error');
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 1, effRunStatus: 1, lastStepErrorMsg: 'API error 503' }
  }).state, 'error');

  // User cancel error must recover cleanly to ready instead of red error
  assert.equal(evaluateSessionStatus({
    live: { hasProvider: true, hasTrajectory: true, aspStatus: 1, effRunStatus: 1, lastStepErrorMsg: 'context canceled' }
  }).state, 'ready');
});

test('evaluateSessionStatus serializes cleanly via toString for renderer embedding', () => {
  const fn = new Function(`return (${evaluateSessionStatus.toString()});`)();
  assert.equal(fn({ live: { hasProvider: true, hasTrajectory: true, effRunStatus: 2 }, waitSec: 10 }).state, 'running');
  assert.equal(fn({ live: { hasProvider: true, hasTrajectory: true, effRunStatus: 2 }, waitSec: 61 }).state, 'waiting');
});
