import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCreateWindowsShortcutScript,
  buildMacRelaunchScript,
  buildManualLaunchCommand,
  buildPatchNativeWindowsShortcutsScript,
  buildRemoveWindowsShortcutScript,
  buildRestoreNativeWindowsShortcutsScript,
  buildWindowsRelaunchScript,
  cleanGuiEnv,
  createRelaunchController,
  DEFAULT_DEBUG_PORT,
  DEFAULT_WINDOWS_SHORTCUT_ICON,
  detectAntigravityVersion,
  detectWindowsAntigravityPath,
  encodePowerShellCommand,
  hasRecentActiveConversationWal,
  supportsOneClickRelaunch,
  syncWindowsDesktopShortcut
} from '../lib/launcher-control.mjs';
import { devToolsPortFileCandidates } from '../lib/paths.mjs';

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

test('relaunch controller enforces circuit breaker on macOS and disables auto-relaunch on Windows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-relaunch-'));
  try {
    let clock = 1_000_000;
    let spawnCount = 0;
    const stateFile = join(dir, 'relaunch-state.json');
    const ctrl = createRelaunchController({
      stateFile,
      platform: 'darwin',
      cooldownMs: 60_000,
      now: () => clock,
      hasActiveWal: () => false,
      spawnRelaunch: () => { spawnCount += 1; }
    });

    // Active conversation WAL blocks auto-relaunch safely
    const walDir = join(dir, 'conversations');
    const walCtrl = createRelaunchController({
      stateFile: join(dir, 'relaunch-wal.json'),
      platform: 'darwin',
      cooldownMs: 60_000,
      now: () => Date.now(),
      conversationsDir: walDir,
      spawnRelaunch: () => { spawnCount += 1; }
    });
    assert.equal(hasRecentActiveConversationWal({ conversationsDir: walDir }), false);
    const activeWal = join(dir, 'active-conv.db-wal');
    writeFileSync(activeWal, Buffer.alloc(8192, 1));
    assert.equal(hasRecentActiveConversationWal({ conversationsDir: dir, windowSec: 30 }), true);
    const blockedWal = walCtrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(blockedWal.triggered, true); // walDir empty -> allowed
    const walGuardCtrl = createRelaunchController({
      stateFile: join(dir, 'relaunch-wal-guard.json'),
      platform: 'darwin',
      cooldownMs: 60_000,
      now: () => Date.now(),
      conversationsDir: dir,
      spawnRelaunch: () => { spawnCount += 1; }
    });
    const skippedWal = walGuardCtrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(skippedWal.triggered, false);
    assert.equal(skippedWal.reason, 'active-conversation');
    spawnCount = 0;

    assert.equal(supportsOneClickRelaunch('darwin'), true);
    assert.equal(supportsOneClickRelaunch('win32'), false);
    assert.equal(supportsOneClickRelaunch('linux'), false);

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

    // Windows ignores auto-relaunch and never shows a stale circuit-breaker warning
    let winSpawns = 0;
    const winCtrl = createRelaunchController({
      stateFile,
      platform: 'win32',
      cooldownMs: 60_000,
      now: () => clock,
      spawnRelaunch: () => { winSpawns += 1; }
    });
    const winAuto = winCtrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.5.0', autoEnabled: true });
    assert.equal(winAuto.triggered, false);
    assert.equal(winAuto.reason, 'unsupported');
    assert.equal(winSpawns, 0);
    assert.equal(winCtrl.isCircuitBroken({ appVersion: '2.5.0' }), false);

    const newVersion = ctrl.triggerAutoRelaunch({ healthState: 'cdp_missing', appVersion: '2.6.0', autoEnabled: true });
    assert.equal(newVersion.triggered, true);
    assert.equal(spawnCount, 2);

    ctrl.recordCdpConnected();
    assert.equal(ctrl.isCircuitBroken({ appVersion: '2.6.0' }), false);

    // Failed spawn must NOT trip the circuit breaker
    const failingCtrl = createRelaunchController({
      stateFile: join(dir, 'relaunch-fail.json'),
      platform: 'darwin',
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
  const winLowerExe = 'C:\\Users\\Jason\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe';
  let psCalls = 0;
  const foundFromExecPath = detectWindowsAntigravityPath({
    platform: 'win32',
    execPath: winLowerExe,
    exists: p => p === winLowerExe,
    runPs: () => { psCalls += 1; return ''; }
  });
  assert.equal(foundFromExecPath, winLowerExe);
  assert.equal(psCalls, 0);

  const foundFallback = detectWindowsAntigravityPath({
    platform: 'win32',
    execPath: 'C:\\Program Files\\nodejs\\node.exe',
    env: { LOCALAPPDATA: 'C:\\Users\\Jason\\AppData\\Local' },
    exists: p => p === winExe,
    runPs: () => ''
  });
  assert.equal(foundFallback, winExe);

  const winPortCandidates = devToolsPortFileCandidates({
    platform: 'win32',
    home: 'C:\\Users\\Jason',
    env: {
      APPDATA: 'C:\\Users\\Jason\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\Jason\\AppData\\Local'
    }
  });
  assert.deepEqual(winPortCandidates, [
    'C:\\Users\\Jason\\AppData\\Roaming\\Antigravity\\DevToolsActivePort',
    'C:\\Users\\Jason\\AppData\\Local\\Antigravity\\DevToolsActivePort',
    'C:\\Users\\Jason\\.gemini\\antigravity\\DevToolsActivePort'
  ]);
  assert.deepEqual(
    devToolsPortFileCandidates({
      platform: 'win32',
      env: { ANTIGRAVITY_CDP_PORT_FILE: 'D:\\custom\\DevToolsActivePort' }
    }),
    ['D:\\custom\\DevToolsActivePort']
  );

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

  const createScript = buildCreateWindowsShortcutScript();
  assert.match(createScript, /WScript\.Shell/);
  assert.match(createScript, /AGY_WIN_ICON_PATH/);
  assert.match(createScript, /\$sc\.IconLocation = "\$icon,0"/);
  assert.match(createScript, /\$sc\.IconLocation = "\$exe,0"/);
  assert.match(buildRemoveWindowsShortcutScript(), /Remove-Item/);
  assert.match(buildPatchNativeWindowsShortcutsScript(), /User Pinned\\TaskBar/);
  assert.match(buildPatchNativeWindowsShortcutsScript(), /--remote-debugging-port=\$port/);
  assert.match(buildRestoreNativeWindowsShortcutsScript(), /--remote-debugging-port/);

  // Bundled Windows shortcut icon exists and is a valid 6-size PNG-in-ICO file
  assert.equal(existsSync(DEFAULT_WINDOWS_SHORTCUT_ICON), true);
  const icoBuf = readFileSync(DEFAULT_WINDOWS_SHORTCUT_ICON);
  assert.equal(icoBuf.readUInt16LE(0), 0);
  assert.equal(icoBuf.readUInt16LE(2), 1);
  assert.equal(icoBuf.readUInt16LE(4), 6);
  const icoSizes = [];
  for (let i = 0; i < 6; i++) {
    const base = 6 + i * 16;
    const width = icoBuf.readUInt8(base) || 256;
    const height = icoBuf.readUInt8(base + 1) || 256;
    const sizeBytes = icoBuf.readUInt32LE(base + 8);
    const offset = icoBuf.readUInt32LE(base + 12);
    assert.equal(width, height);
    assert.ok(sizeBytes > 0);
    assert.equal(icoBuf.subarray(offset, offset + 8).toString('hex'), '89504e470d0a1a0a');
    icoSizes.push(width);
  }
  assert.deepEqual(icoSizes, [16, 32, 48, 64, 128, 256]);

  // Non-Windows rejects cleanly
  assert.equal(syncWindowsDesktopShortcut({ enabled: true, platform: 'darwin' }).reason, 'unsupported');

  // Default mode (patch_native): patches native shortcuts in place first, then cleans any separate icon
  const patchCalls = [];
  const patched = syncWindowsDesktopShortcut({
    enabled: true,
    platform: 'win32',
    runPs: (script) => {
      if (script.includes('ConvertTo-Json') && script.includes('$patched')) {
        patchCalls.push('patch');
        return JSON.stringify({
          patched: ['C:\\Users\\Jason\\Desktop\\Antigravity.lnk'],
          already: ['C:\\Users\\Jason\\AppData\\Roaming\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\\Antigravity.lnk'],
          skipped: []
        });
      }
      if (script.includes('Remove-Item')) patchCalls.push('remove');
      return '';
    }
  });
  assert.equal(patched.ok, true);
  assert.equal(patched.action, 'patched');
  assert.equal(patched.mode, 'patch_native');
  assert.equal(patched.patchedCount, 1);
  assert.equal(patched.alreadyCount, 1);
  assert.deepEqual(patchCalls, ['patch', 'remove']);

  // Failed patch_native must NOT remove existing separate icon
  const failedPatchCalls = [];
  const noNative = syncWindowsDesktopShortcut({
    enabled: true,
    mode: 'patch_native',
    platform: 'win32',
    runPs: (script) => {
      failedPatchCalls.push(script.includes('Remove-Item') ? 'remove' : 'patch');
      return JSON.stringify({ patched: [], already: [], skipped: [] });
    }
  });
  assert.equal(noNative.ok, false);
  assert.equal(noNative.reason, 'no-native-shortcut');
  assert.deepEqual(failedPatchCalls, ['patch']);

  // Missing exe fails cleanly without restoring existing native shortcuts
  const failedCreateCalls = [];
  const missingRes = syncWindowsDesktopShortcut({
    enabled: true,
    mode: 'create_separate',
    platform: 'win32',
    env: {},
    exists: () => false,
    runPs: (script) => {
      if (script.includes('$restored')) failedCreateCalls.push('restore');
      return '';
    }
  });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.reason, 'exe-not-found');
  assert.deepEqual(failedCreateCalls, []);

  // Create separate icon creates first, then restores native shortcuts
  let capturedCreateEnv = null;
  const createCalls = [];
  const created = syncWindowsDesktopShortcut({
    enabled: true,
    mode: 'create_separate',
    platform: 'win32',
    appPath: winExe,
    runPs: (script, opts) => {
      if (script.includes('AGY_WIN_ICON_PATH')) {
        createCalls.push('create');
        capturedCreateEnv = opts.env;
        return 'C:\\Users\\Jason\\Desktop\\Antigravity (Quota).lnk';
      }
      if (script.includes('$restored')) createCalls.push('restore');
      return JSON.stringify({ restored: [], skipped: [] });
    }
  });
  assert.equal(created.ok, true);
  assert.equal(created.action, 'created');
  assert.equal(created.mode, 'create_separate');
  assert.deepEqual(createCalls, ['create', 'restore']);
  assert.equal(created.iconPath, DEFAULT_WINDOWS_SHORTCUT_ICON);
  assert.equal(capturedCreateEnv.AGY_WIN_EXE_PATH, winExe);
  assert.equal(capturedCreateEnv.AGY_WIN_SHORTCUT_NAME, 'Antigravity (Quota)');
  assert.equal(capturedCreateEnv.AGY_WIN_DEBUG_PORT, '0');
  assert.equal(capturedCreateEnv.AGY_WIN_ICON_PATH, DEFAULT_WINDOWS_SHORTCUT_ICON);

  // Missing custom icon gracefully falls back to empty (script uses $exe,0)
  let capturedFallbackIconEnv = null;
  const createdFallback = syncWindowsDesktopShortcut({
    enabled: true,
    mode: 'create_separate',
    platform: 'win32',
    appPath: winExe,
    iconPath: 'C:\\nonexistent\\missing.ico',
    exists: () => false,
    runPs: (script, opts) => {
      if (script.includes('AGY_WIN_ICON_PATH')) {
        capturedFallbackIconEnv = opts.env;
        return 'C:\\Users\\Jason\\Desktop\\Antigravity (Quota).lnk';
      }
      return JSON.stringify({ restored: [], skipped: [] });
    }
  });
  assert.equal(createdFallback.ok, true);
  assert.equal(createdFallback.iconPath, '');
  assert.equal(capturedFallbackIconEnv.AGY_WIN_ICON_PATH, '');

  let capturedRemoveEnv = null;
  const removed = syncWindowsDesktopShortcut({
    enabled: false,
    platform: 'win32',
    runPs: (script, opts) => {
      if (script.includes('Remove-Item')) {
        capturedRemoveEnv = opts.env;
        return 'C:\\Users\\Jason\\Desktop\\Antigravity (Quota).lnk';
      }
      return JSON.stringify({ restored: ['C:\\Users\\Jason\\Desktop\\Antigravity.lnk'], skipped: [] });
    }
  });
  assert.equal(removed.ok, true);
  assert.equal(removed.action, 'removed');
  assert.equal(removed.restoredCount, 1);
  assert.equal(capturedRemoveEnv.AGY_WIN_SHORTCUT_NAME, 'Antigravity (Quota)');
});
