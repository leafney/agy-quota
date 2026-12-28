import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCreateWindowsShortcutScript,
  buildMacRelaunchScript,
  buildManualLaunchCommand,
  buildRemoveWindowsShortcutScript,
  buildWindowsRelaunchScript,
  cleanGuiEnv,
  createRelaunchController,
  DEFAULT_DEBUG_PORT,
  detectAntigravityVersion,
  detectWindowsAntigravityPath,
  encodePowerShellCommand,
  syncWindowsDesktopShortcut
} from '../lib/launcher-control.mjs';

test('buildManualLaunchCommand formats macOS, Windows, and Linux launch commands', () => {
  assert.equal(DEFAULT_DEBUG_PORT, 0);
  assert.equal(
    buildManualLaunchCommand({ platform: 'darwin' }),
    'open -a "/Applications/Antigravity.app" --args --remote-debugging-port=0'
  );
  assert.equal(
    buildManualLaunchCommand({ port: 9333, platform: 'darwin' }),
    'open -a "/Applications/Antigravity.app" --args --remote-debugging-port=9333'
  );
  assert.equal(
    buildManualLaunchCommand({ platform: 'win32' }),
    'Antigravity.exe --remote-debugging-port=0'
  );
  assert.equal(
    buildManualLaunchCommand({ platform: 'win32', appPath: 'C:\\Users\\Jason\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe' }),
    '"C:\\Users\\Jason\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe" --remote-debugging-port=0'
  );
  assert.equal(
    buildManualLaunchCommand({ platform: 'linux' }),
    'antigravity --remote-debugging-port=0'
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

    // Failed spawn must NOT trip the circuit breaker
    const failingCtrl = createRelaunchController({
      stateFile: join(dir, 'relaunch-fail.json'),
      cooldownMs: 60_000,
      now: () => clock,
      spawnRelaunch: () => { throw new Error('spawn error'); }
    });
    const failed = failingCtrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.6.0', autoEnabled: true });
    assert.equal(failed.triggered, false);
    assert.equal(failed.reason, 'spawn-failed');
    assert.equal(failingCtrl.isCircuitBroken({ appVersion: '2.6.0' }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows path/version detection, relaunch script, and desktop shortcut toggle work safely', () => {
  const b64 = encodePowerShellCommand('Write-Output "测试桌面"');
  assert.equal(Buffer.from(b64, 'base64').toString('utf16le'), 'Write-Output "测试桌面"');

  const winExe = 'C:\\Users\\Jason\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe';
  const foundFallback = detectWindowsAntigravityPath({
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Users\\Jason\\AppData\\Local' },
    exists: p => p === winExe,
    runPs: () => ''
  });
  assert.equal(foundFallback, winExe);

  const winVer = detectAntigravityVersion({
    platform: 'win32',
    appPath: winExe,
    runPs: () => '2.43.1.0'
  });
  assert.equal(winVer, '2.43.1');

  const winRelaunch = buildWindowsRelaunchScript({ port: 0 });
  assert.match(winRelaunch, /CloseMainWindow/);
  assert.match(winRelaunch, /Stop-Process -Force/);
  assert.match(winRelaunch, /--remote-debugging-port=0/);

  assert.match(buildCreateWindowsShortcutScript(), /WScript\.Shell/);
  assert.match(buildRemoveWindowsShortcutScript(), /Remove-Item/);

  // Non-Windows rejects cleanly
  assert.equal(syncWindowsDesktopShortcut({ enabled: true, platform: 'darwin' }).reason, 'unsupported');

  // Missing exe fails cleanly without throwing
  const missingRes = syncWindowsDesktopShortcut({
    enabled: true,
    platform: 'win32',
    env: {},
    exists: () => false,
    runPs: () => ''
  });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.reason, 'exe-not-found');

  // Create and remove pass expected env variables
  let capturedCreateEnv = null;
  const created = syncWindowsDesktopShortcut({
    enabled: true,
    platform: 'win32',
    appPath: winExe,
    runPs: (_script, opts) => {
      capturedCreateEnv = opts.env;
      return 'C:\\Users\\Jason\\Desktop\\Antigravity (Quota).lnk';
    }
  });
  assert.equal(created.ok, true);
  assert.equal(created.action, 'created');
  assert.equal(capturedCreateEnv.AGY_WIN_EXE_PATH, winExe);
  assert.equal(capturedCreateEnv.AGY_WIN_SHORTCUT_NAME, 'Antigravity (Quota)');
  assert.equal(capturedCreateEnv.AGY_WIN_DEBUG_PORT, '0');

  let capturedRemoveEnv = null;
  const removed = syncWindowsDesktopShortcut({
    enabled: false,
    platform: 'win32',
    runPs: (_script, opts) => {
      capturedRemoveEnv = opts.env;
      return 'C:\\Users\\Jason\\Desktop\\Antigravity (Quota).lnk';
    }
  });
  assert.equal(removed.ok, true);
  assert.equal(removed.action, 'removed');
  assert.equal(capturedRemoveEnv.AGY_WIN_SHORTCUT_NAME, 'Antigravity (Quota)');
});
