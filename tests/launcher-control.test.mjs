import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildMacRelaunchScript,
  buildManualLaunchCommand,
  cleanGuiEnv,
  createRelaunchController,
  DEFAULT_DEBUG_PORT
} from '../lib/launcher-control.mjs';

test('buildManualLaunchCommand defaults to auto-assigned port 0 on macOS', () => {
  assert.equal(DEFAULT_DEBUG_PORT, 0);
  assert.equal(
    buildManualLaunchCommand({ platform: 'darwin' }),
    'open -a "/Applications/Antigravity.app" --args --remote-debugging-port=0'
  );
  assert.equal(
    buildManualLaunchCommand({ port: 9333, platform: 'darwin' }),
    'open -a "/Applications/Antigravity.app" --args --remote-debugging-port=9333'
  );
});

test('cleanGuiEnv strips sidecar and Electron node override variables', () => {
  const cleaned = cleanGuiEnv({
    PATH: '/usr/bin:/bin',
    HOME: '/Users/tester',
    ELECTRON_RUN_AS_NODE: '1',
    NODE_OPTIONS: '--inspect',
    ANTIGRAVITY_SIDECAR_WEB_PORT: '12345',
    AGY_QUOTA_VERSION: '1.1.0'
  });
  assert.deepEqual(cleaned, { PATH: '/usr/bin:/bin', HOME: '/Users/tester' });
});

test('buildMacRelaunchScript double-forks with signal traps, drains bundle tree, and launches with port 0', () => {
  const script = buildMacRelaunchScript();
  assert.match(script, /^trap '' HUP TERM\n\(/);
  assert.match(script, /\) <\/dev\/null >\/dev\/null 2>&1 &$/);
  assert.match(script, /\/Contents\/MacOS\//);
  assert.match(script, /\/Contents\//);
  assert.match(script, /\/usr\/bin\/open -a "\$target" --args --remote-debugging-port=0/);
});

test('relaunch controller enforces circuit breaker and blocks relaunch on incompatibility', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-relaunch-'));
  try {
    let clock = 1_000_000;
    let spawnCount = 0;
    const ctrl = createRelaunchController({
      stateFile: join(dir, 'relaunch-state.json'),
      cooldownMs: 60_000,
      now: () => clock,
      spawnRelaunch: () => { spawnCount += 1; }
    });

    const badCompat = ctrl.triggerAutoRelaunch({ healthState: 'incompatible_dom', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(badCompat.triggered, false);
    assert.equal(spawnCount, 0);

    const first = ctrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(first.triggered, true);
    assert.equal(spawnCount, 1);
    assert.equal(ctrl.isCircuitBroken({ appVersion: '2.5.0' }), true);

    clock += 10_000;
    const second = ctrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(second.triggered, false);
    assert.equal(second.reason, 'circuit-breaker');
    assert.equal(spawnCount, 1);

    const newVersion = ctrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.6.0', autoEnabled: true });
    assert.equal(newVersion.triggered, true);
    assert.equal(spawnCount, 2);

    ctrl.recordCdpConnected();
    assert.equal(ctrl.isCircuitBroken({ appVersion: '2.6.0' }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
