import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildManualLaunchCommand, createRelaunchController } from '../lib/launcher-control.mjs';

test('buildManualLaunchCommand formats macOS launch args cleanly', () => {
  assert.equal(
    buildManualLaunchCommand({ port: 9222, platform: 'darwin' }),
    'open -a Antigravity --args --remote-debugging-port=9222'
  );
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

    // Never relaunch when incompatible
    const badCompat = ctrl.triggerAutoRelaunch({ healthState: 'incompatible_dom', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(badCompat.triggered, false);
    assert.equal(spawnCount, 0);

    // First auto relaunch allowed when cdp_missing
    const first = ctrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(first.triggered, true);
    assert.equal(spawnCount, 1);
    assert.equal(ctrl.isCircuitBroken({ appVersion: '2.5.0' }), true);

    // Second attempt within cooldown blocked by circuit breaker
    clock += 10_000;
    const second = ctrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(second.triggered, false);
    assert.equal(second.reason, 'circuit-breaker');
    assert.equal(spawnCount, 1);

    // New app version resets circuit breaker eligibility
    const newVersion = ctrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.6.0', autoEnabled: true });
    assert.equal(newVersion.triggered, true);
    assert.equal(spawnCount, 2);

    // Successful CDP connection clears circuit breaker
    ctrl.recordCdpConnected();
    assert.equal(ctrl.isCircuitBroken({ appVersion: '2.6.0' }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
