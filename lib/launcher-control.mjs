import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson } from './settings-store.mjs';

export const DEFAULT_DEBUG_PORT = 0;
export const DEFAULT_MAC_APP_PATH = '/Applications/Antigravity.app';
export const DEFAULT_WINDOWS_SHORTCUT_NAME = 'Antigravity (Quota)';
export const DEFAULT_WINDOWS_SHORTCUT_ICON = fileURLToPath(
  new URL('../assets/antigravity-quota.ico', import.meta.url)
);
export const AUTO_RELAUNCH_COOLDOWN_MS = 10 * 60 * 1000;
const MANUAL_RELAUNCH_THROTTLE_MS = 15 * 1000;

const STRIP_ENV_EXACT = new Set([
  'ELECTRON_RUN_AS_NODE',
  'NODE_OPTIONS',
  'NODE_USE_ENV_PROXY'
]);

const STRIP_ENV_PREFIXES = [
  'ANTIGRAVITY_',
  'AGY_QUOTA_'
];

export function cleanGuiEnv(env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (STRIP_ENV_EXACT.has(upper)) continue;
    if (STRIP_ENV_PREFIXES.some(prefix => upper.startsWith(prefix))) continue;
    out[key] = value;
  }
  return out;
}

export function normalizeDebugPort(port = DEFAULT_DEBUG_PORT) {
  return Number.isInteger(port) && port >= 0 && port < 65536 ? port : DEFAULT_DEBUG_PORT;
}

export function encodePowerShellCommand(script) {
  return Buffer.from(String(script || ''), 'utf16le').toString('base64');
}

function defaultRunPowerShell(script, { env = process.env, timeoutMs = 8000 } = {}) {
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encodePowerShellCommand(script)],
    {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  ).trim();
}

export function supportsOneClickRelaunch(platform = process.platform) {
  return platform === 'darwin';
}

export function detectWindowsAntigravityPath({
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
  exists = existsSync,
  runPs = defaultRunPowerShell
} = {}) {
  if (platform !== 'win32') return '';
  if (typeof execPath === 'string' && win32.basename(execPath).toLowerCase() === 'antigravity.exe') {
    try {
      if (exists(execPath)) return execPath;
    } catch {}
  }
  try {
    const queryScript = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$p = Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1',
      'if ($p -and $p.Path) { Write-Output $p.Path }'
    ].join('\n');
    const runningPath = runPs(queryScript, { env, timeoutMs: 4000 });
    if (runningPath && exists(runningPath)) return runningPath;
  } catch {}

  const candidates = [
    env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Programs', 'Antigravity', 'Antigravity.exe'),
    env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe'),
    env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Antigravity', 'Antigravity.exe'),
    env.ProgramFiles && win32.join(env.ProgramFiles, 'Antigravity', 'Antigravity.exe'),
    env['ProgramFiles(x86)'] && win32.join(env['ProgramFiles(x86)'], 'Antigravity', 'Antigravity.exe')
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (exists(candidate)) return candidate;
    } catch {}
  }
  return '';
}

export function detectAntigravityAppPath({
  platform = process.platform,
  env = process.env,
  exists = existsSync,
  runPs = defaultRunPowerShell
} = {}) {
  if (platform === 'darwin') return DEFAULT_MAC_APP_PATH;
  if (platform === 'win32') return detectWindowsAntigravityPath({ platform, env, exists, runPs });
  return '';
}

export function detectAntigravityVersion({
  platform = process.platform,
  plistPath = `${DEFAULT_MAC_APP_PATH}/Contents/Info.plist`,
  appPath = '',
  env = process.env,
  exists = existsSync,
  readFile = readFileSync,
  runPs = defaultRunPowerShell
} = {}) {
  if (platform === 'darwin') {
    try {
      const raw = readFile(plistPath, 'utf8');
      const match = raw.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
      if (match?.[1]) return match[1].trim();
    } catch {
      try {
        const out = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', plistPath], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
        if (out) return out;
      } catch {}
    }
    return '';
  }

  if (platform === 'win32') {
    const exePath = appPath || detectWindowsAntigravityPath({ platform, env, exists, runPs });
    if (!exePath) return '';
    try {
      const script = [
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        '$vi = (Get-Item -LiteralPath $env:AGY_WIN_EXE_PATH -ErrorAction Stop).VersionInfo',
        '$v = if ($vi.ProductVersion) { $vi.ProductVersion } else { $vi.FileVersion }',
        'if ($v) { Write-Output ($v.Trim()) }'
      ].join('\n');
      const raw = runPs(script, { env: { ...env, AGY_WIN_EXE_PATH: exePath }, timeoutMs: 4000 });
      const match = String(raw || '').match(/\d+\.\d+(?:\.\d+)?/);
      return match ? match[0] : String(raw || '').trim();
    } catch {}
  }

  return '';
}

export function buildManualLaunchCommand({
  port = DEFAULT_DEBUG_PORT,
  platform = process.platform,
  appPath = ''
} = {}) {
  const safePort = normalizeDebugPort(port);
  if (platform === 'darwin') {
    const target = appPath || DEFAULT_MAC_APP_PATH;
    return `open -a "${target}" --args --remote-debugging-port=${safePort}`;
  }
  if (platform === 'win32') {
    if (appPath && appPath !== DEFAULT_MAC_APP_PATH) {
      return `"${appPath}" --remote-debugging-port=${safePort}`;
    }
    return `Antigravity.exe --remote-debugging-port=${safePort}`;
  }
  return `antigravity --remote-debugging-port=${safePort}`;
}

export function buildMacRelaunchScript({ port = DEFAULT_DEBUG_PORT } = {}) {
  const safePort = normalizeDebugPort(port);
  const drainAndLaunch = [
    'target="$AGY_RELAUNCH_TARGET"; unset AGY_RELAUNCH_TARGET',
    'bundle_pids() { /bin/ps -axww -o pid=,comm= | /usr/bin/awk -v self="$$" -v p="$1" \'BEGIN { lp = tolower(p) } { pid=$1; sub(/^ *[0-9]+ +/, ""); if (pid != self && index(tolower($0), lp) == 1) print pid }\'; }',
    'bundle_alive() { /bin/ps -axww -o pid=,comm= | /usr/bin/awk -v self="$$" -v p="$target/Contents/" \'BEGIN { lp = tolower(p) } { pid=$1; sub(/^ *[0-9]+ +/, ""); if (pid != self && index(tolower($0), lp) == 1) found=1 } END { exit !found }\'; }',
    'main_pids=$(bundle_pids "$target/Contents/MacOS/")',
    'if [ -n "$main_pids" ]; then kill -TERM $main_pids >/dev/null 2>&1 || true; fi',
    'i=0; while [ $i -lt 40 ] && bundle_alive; do sleep 0.25; i=$((i+1)); done',
    'pids=$(bundle_pids "$target/Contents/")',
    'if [ -n "$pids" ]; then kill -TERM $pids >/dev/null 2>&1 || true; i=0; while [ $i -lt 8 ] && bundle_alive; do sleep 0.25; i=$((i+1)); done; pids=$(bundle_pids "$target/Contents/"); if [ -n "$pids" ]; then kill -KILL $pids >/dev/null 2>&1 || true; i=0; while [ $i -lt 15 ] && bundle_alive; do sleep 0.2; i=$((i+1)); done; fi; fi',
    'sleep 1.0',
    `/usr/bin/open -a "$target" --args --remote-debugging-port=${safePort} >/dev/null 2>&1`
  ].join('\n');

  // Double-fork and ignore HUP/TERM so the background relaunch subshell is reparented to launchd (PID 1)
  // and survives Antigravity tearing down the sidecar process tree during shutdown.
  return `trap '' HUP TERM\n(\n${drainAndLaunch}\n) </dev/null >/dev/null 2>&1 &`;
}

export function buildWindowsRelaunchScript({ port = DEFAULT_DEBUG_PORT } = {}) {
  const safePort = normalizeDebugPort(port);
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$exe = $env:AGY_WIN_EXE_PATH',
    'if ([string]::IsNullOrWhiteSpace($exe)) { exit 1 }',
    'Remove-Item Env:AGY_WIN_EXE_PATH -ErrorAction SilentlyContinue',
    'Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue',
    'Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue',
    'Remove-Item Env:NODE_USE_ENV_PROXY -ErrorAction SilentlyContinue',
    '$procs = @(Get-Process -Name Antigravity -ErrorAction SilentlyContinue)',
    'foreach ($p in $procs) { if ($p.MainWindowHandle -ne 0) { $null = $p.CloseMainWindow() } }',
    'for ($i = 0; $i -lt 32; $i++) {',
    '  if (-not (Get-Process -Name Antigravity -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 250',
    '}',
    '$left = @(Get-Process -Name Antigravity -ErrorAction SilentlyContinue)',
    'if ($left.Count -gt 0) {',
    '  $left | Stop-Process -Force -ErrorAction SilentlyContinue',
    '  for ($i = 0; $i -lt 15; $i++) {',
    '    if (-not (Get-Process -Name Antigravity -ErrorAction SilentlyContinue)) { break }',
    '    Start-Sleep -Milliseconds 200',
    '  }',
    '}',
    'Start-Sleep -Milliseconds 1000',
    `Start-Process -FilePath $exe -ArgumentList "--remote-debugging-port=${safePort}"`
  ].join('\n');
}

export function buildCreateWindowsShortcutScript() {
  return [
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$exe = $env:AGY_WIN_EXE_PATH',
    '$name = $env:AGY_WIN_SHORTCUT_NAME',
    '$port = $env:AGY_WIN_DEBUG_PORT',
    '$icon = $env:AGY_WIN_ICON_PATH',
    'if ([string]::IsNullOrWhiteSpace($exe)) { throw "Antigravity executable path not found" }',
    '$desktop = [Environment]::GetFolderPath("Desktop")',
    'if ([string]::IsNullOrWhiteSpace($desktop)) { throw "Desktop directory not found" }',
    '$lnkPath = Join-Path $desktop ($name + ".lnk")',
    '$ws = New-Object -ComObject WScript.Shell',
    '$sc = $ws.CreateShortcut($lnkPath)',
    '$sc.TargetPath = $exe',
    '$sc.Arguments = "--remote-debugging-port=$port"',
    '$sc.WorkingDirectory = Split-Path -Parent $exe',
    'if (-not [string]::IsNullOrWhiteSpace($icon) -and (Test-Path -LiteralPath $icon)) {',
    '  $sc.IconLocation = "$icon,0"',
    '} else {',
    '  $sc.IconLocation = "$exe,0"',
    '}',
    '$sc.Description = "Launch Antigravity with local debug port for Agy Quota"',
    '$sc.Save()',
    'Write-Output $lnkPath'
  ].join('\n');
}

export function buildRemoveWindowsShortcutScript() {
  return [
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$name = $env:AGY_WIN_SHORTCUT_NAME',
    '$desktop = [Environment]::GetFolderPath("Desktop")',
    'if ([string]::IsNullOrWhiteSpace($desktop)) { exit 0 }',
    '$lnkPath = Join-Path $desktop ($name + ".lnk")',
    'if (Test-Path -LiteralPath $lnkPath) { Remove-Item -LiteralPath $lnkPath -Force }',
    'Write-Output $lnkPath'
  ].join('\n');
}

export function buildPatchNativeWindowsShortcutsScript() {
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$port = if ([string]::IsNullOrWhiteSpace($env:AGY_WIN_DEBUG_PORT)) { "0" } else { $env:AGY_WIN_DEBUG_PORT }',
    '$skipName = ($env:AGY_WIN_SHORTCUT_NAME + ".lnk").ToLowerInvariant()',
    '$wsh = New-Object -ComObject WScript.Shell',
    '$rawDirs = if ($env:AGY_WIN_LNK_DIRS) { $env:AGY_WIN_LNK_DIRS -split ";" } else { @(',
    '  [Environment]::GetFolderPath("Desktop"),',
    '  [Environment]::GetFolderPath("CommonDesktopDirectory"),',
    '  (Join-Path $env:APPDATA "Microsoft\\Windows\\Start Menu\\Programs"),',
    '  (Join-Path $env:ProgramData "Microsoft\\Windows\\Start Menu\\Programs"),',
    '  (Join-Path $env:APPDATA "Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar")',
    ') }',
    '$dirs = @($rawDirs | Where-Object { $_ -and (Test-Path -LiteralPath $_) })',
    '$patched = @(); $already = @(); $skipped = @()',
    'foreach ($d in $dirs) {',
    '  Get-ChildItem -LiteralPath $d -Filter "*.lnk" -Recurse -ErrorAction SilentlyContinue | ForEach-Object {',
    '    $lnkPath = $_.FullName',
    '    if ($_.Name.ToLowerInvariant() -eq $skipName) { return }',
    '    try {',
    '      $sc = $wsh.CreateShortcut($lnkPath)',
    '      $leaf = [IO.Path]::GetFileName([string]$sc.TargetPath)',
    '      if ($leaf -ine "Antigravity.exe") { return }',
    '      $argsStr = [string]$sc.Arguments',
    '      if ($argsStr -match "--remote-debugging-port") { $already += $lnkPath; return }',
    '      $sc.Arguments = if ($argsStr.Trim()) { "$($argsStr.Trim()) --remote-debugging-port=$port" } else { "--remote-debugging-port=$port" }',
    '      $sc.Save()',
    '      $patched += $lnkPath',
    '    } catch { $skipped += $lnkPath }',
    '  }',
    '}',
    '@{ patched = $patched; already = $already; skipped = $skipped } | ConvertTo-Json -Compress -Depth 3'
  ].join('\n');
}

export function buildRestoreNativeWindowsShortcutsScript() {
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$skipName = ($env:AGY_WIN_SHORTCUT_NAME + ".lnk").ToLowerInvariant()',
    '$wsh = New-Object -ComObject WScript.Shell',
    '$rawDirs = if ($env:AGY_WIN_LNK_DIRS) { $env:AGY_WIN_LNK_DIRS -split ";" } else { @(',
    '  [Environment]::GetFolderPath("Desktop"),',
    '  [Environment]::GetFolderPath("CommonDesktopDirectory"),',
    '  (Join-Path $env:APPDATA "Microsoft\\Windows\\Start Menu\\Programs"),',
    '  (Join-Path $env:ProgramData "Microsoft\\Windows\\Start Menu\\Programs"),',
    '  (Join-Path $env:APPDATA "Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar")',
    ') }',
    '$dirs = @($rawDirs | Where-Object { $_ -and (Test-Path -LiteralPath $_) })',
    '$restored = @(); $skipped = @()',
    'foreach ($d in $dirs) {',
    '  Get-ChildItem -LiteralPath $d -Filter "*.lnk" -Recurse -ErrorAction SilentlyContinue | ForEach-Object {',
    '    $lnkPath = $_.FullName',
    '    if ($_.Name.ToLowerInvariant() -eq $skipName) { return }',
    '    try {',
    '      $sc = $wsh.CreateShortcut($lnkPath)',
    '      $leaf = [IO.Path]::GetFileName([string]$sc.TargetPath)',
    '      if ($leaf -ine "Antigravity.exe") { return }',
    '      $orig = [string]$sc.Arguments',
    '      $clean = ($orig -replace "(^|\\s)--remote-debugging-port(=\\d+)?(\\s|$)", " ").Trim()',
    '      if ($clean -ne $orig.Trim()) { $sc.Arguments = $clean; $sc.Save(); $restored += $lnkPath }',
    '    } catch { $skipped += $lnkPath }',
    '  }',
    '}',
    '@{ restored = $restored; skipped = $skipped } | ConvertTo-Json -Compress -Depth 3'
  ].join('\n');
}

function parsePsStringList(raw) {
  if (Array.isArray(raw)) return raw.map(v => String(v || '')).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) return [raw.trim()];
  return [];
}

export function syncWindowsDesktopShortcut({
  enabled = false,
  mode = 'patch_native',
  port = DEFAULT_DEBUG_PORT,
  appPath = '',
  iconPath = DEFAULT_WINDOWS_SHORTCUT_ICON,
  shortcutName = DEFAULT_WINDOWS_SHORTCUT_NAME,
  platform = process.platform,
  env = process.env,
  exists = existsSync,
  runPs = defaultRunPowerShell
} = {}) {
  if (platform !== 'win32') {
    return { ok: false, reason: 'unsupported', error: 'Desktop shortcut management is only supported on Windows.' };
  }
  const safePort = normalizeDebugPort(port);
  const safeName = String(shortcutName || DEFAULT_WINDOWS_SHORTCUT_NAME).replace(/[\\/:*?"<>|]/g, '').trim() || DEFAULT_WINDOWS_SHORTCUT_NAME;
  const effectiveMode = mode === 'create_separate' ? 'create_separate' : 'patch_native';

  const removeSeparateBestEffort = () => {
    try {
      return runPs(buildRemoveWindowsShortcutScript(), {
        env: { ...env, AGY_WIN_SHORTCUT_NAME: safeName },
        timeoutMs: 8000
      });
    } catch {
      return '';
    }
  };

  const restoreNativeBestEffort = () => {
    try {
      const raw = runPs(buildRestoreNativeWindowsShortcutsScript(), {
        env: { ...env, AGY_WIN_SHORTCUT_NAME: safeName },
        timeoutMs: 8000
      });
      const parsed = raw ? JSON.parse(raw.replace(/^\uFEFF/, '')) : {};
      return {
        restored: parsePsStringList(parsed.restored),
        skipped: parsePsStringList(parsed.skipped)
      };
    } catch {
      return { restored: [], skipped: [] };
    }
  };

  if (!enabled) {
    try {
      const shortcutPath = runPs(buildRemoveWindowsShortcutScript(), {
        env: { ...env, AGY_WIN_SHORTCUT_NAME: safeName },
        timeoutMs: 8000
      });
      const nativeRes = restoreNativeBestEffort();
      return {
        ok: true,
        action: 'removed',
        mode: effectiveMode,
        shortcutPath,
        restoredCount: nativeRes.restored.length
      };
    } catch (error) {
      return { ok: false, reason: 'remove-failed', error: String(error?.message || error) };
    }
  }

  if (effectiveMode === 'patch_native') {
    try {
      const raw = runPs(buildPatchNativeWindowsShortcutsScript(), {
        env: {
          ...env,
          AGY_WIN_SHORTCUT_NAME: safeName,
          AGY_WIN_DEBUG_PORT: String(safePort)
        },
        timeoutMs: 8000
      });
      const parsed = raw ? JSON.parse(raw.replace(/^\uFEFF/, '')) : {};
      const patched = parsePsStringList(parsed.patched);
      const already = parsePsStringList(parsed.already);
      const skipped = parsePsStringList(parsed.skipped);
      if (patched.length + already.length === 0) {
        return {
          ok: false,
          mode: 'patch_native',
          reason: 'no-native-shortcut',
          error: 'No Antigravity shortcut found on Desktop, Start Menu, or Taskbar. Switch to "Create Separate Icon" mode instead.'
        };
      }
      removeSeparateBestEffort();
      return {
        ok: true,
        action: 'patched',
        mode: 'patch_native',
        patchedCount: patched.length,
        alreadyCount: already.length,
        skippedCount: skipped.length,
        shortcutPath: patched[0] || already[0] || ''
      };
    } catch (error) {
      return { ok: false, mode: 'patch_native', reason: 'patch-failed', error: String(error?.message || error) };
    }
  }

  const exePath = (appPath && appPath !== DEFAULT_MAC_APP_PATH)
    ? appPath
    : detectWindowsAntigravityPath({ platform, env, exists, runPs });
  if (!exePath) {
    return {
      ok: false,
      mode: 'create_separate',
      reason: 'exe-not-found',
      error: 'Could not locate Antigravity.exe automatically.'
    };
  }

  let resolvedIconPath = '';
  if (iconPath) {
    try {
      if (exists(iconPath)) resolvedIconPath = iconPath;
    } catch {}
  }

  try {
    const shortcutPath = runPs(buildCreateWindowsShortcutScript(), {
      env: {
        ...env,
        AGY_WIN_EXE_PATH: exePath,
        AGY_WIN_SHORTCUT_NAME: safeName,
        AGY_WIN_DEBUG_PORT: String(safePort),
        AGY_WIN_ICON_PATH: resolvedIconPath
      },
      timeoutMs: 8000
    });
    restoreNativeBestEffort();
    return { ok: true, action: 'created', mode: 'create_separate', shortcutPath, exePath, iconPath: resolvedIconPath };
  } catch (error) {
    return { ok: false, mode: 'create_separate', reason: 'create-failed', error: String(error?.message || error) };
  }
}

export function hasRecentActiveConversationWal({
  conversationsDir = join(homedir(), '.gemini', 'antigravity', 'conversations'),
  windowSec = 15,
  now = Date.now()
} = {}) {
  if (!conversationsDir || !existsSync(conversationsDir)) return false;
  const windowMs = Math.max(1, Number(windowSec) || 15) * 1000;
  try {
    for (const name of readdirSync(conversationsDir)) {
      if (!name.endsWith('.db-wal')) continue;
      const st = statSync(join(conversationsDir, name), { throwIfNoEntry: false });
      if (st && st.size > 4096 && now - st.mtimeMs < windowMs) {
        return true;
      }
    }
  } catch {}
  return false;
}

export function createRelaunchController({
  stateFile,
  cooldownMs = AUTO_RELAUNCH_COOLDOWN_MS,
  now = () => Date.now(),
  platform = process.platform,
  port = DEFAULT_DEBUG_PORT,
  appPath = '',
  conversationsDir = join(homedir(), '.gemini', 'antigravity', 'conversations'),
  hasActiveWal = ({ nowMs }) => hasRecentActiveConversationWal({ conversationsDir, windowSec: 15, now: nowMs }),
  spawnRelaunch = defaultSpawnRelaunch
} = {}) {
  let lastManualAt = 0;

  function readState() {
    if (!stateFile || !existsSync(stateFile)) return { lastAutoAt: 0, appVersion: '', attempts: 0 };
    try {
      const parsed = JSON.parse(readFileSync(stateFile, 'utf8'));
      return {
        lastAutoAt: Number(parsed?.lastAutoAt) || 0,
        appVersion: typeof parsed?.appVersion === 'string' ? parsed.appVersion : '',
        attempts: Number(parsed?.attempts) || 0
      };
    } catch {
      return { lastAutoAt: 0, appVersion: '', attempts: 0 };
    }
  }

  function writeState(next) {
    if (!stateFile) return;
    try {
      atomicWriteJson(stateFile, next);
    } catch {}
  }

  function canAutoRelaunch({ healthState, appVersion = '', autoEnabled = false } = {}) {
    if (!supportsOneClickRelaunch(platform)) return { allowed: false, reason: 'unsupported' };
    if (!autoEnabled) return { allowed: false, reason: 'disabled' };
    if (healthState !== 'cdp_missing') {
      return { allowed: false, reason: 'not-cdp-missing' };
    }
    const currentNow = now();
    if (typeof hasActiveWal === 'function' && hasActiveWal({ nowMs: currentNow })) {
      return { allowed: false, reason: 'active-conversation' };
    }
    const st = readState();
    const sameVersion = st.appVersion === appVersion;
    const withinCooldown = st.lastAutoAt > 0 && (currentNow - st.lastAutoAt) < cooldownMs;
    if (sameVersion && withinCooldown && st.attempts >= 1) {
      return { allowed: false, reason: 'circuit-breaker', remainingMs: cooldownMs - (currentNow - st.lastAutoAt) };
    }
    return { allowed: true, reason: 'ok' };
  }

  function triggerAutoRelaunch({ healthState, appVersion = '', autoEnabled = false } = {}) {
    const check = canAutoRelaunch({ healthState, appVersion, autoEnabled });
    if (!check.allowed) return { triggered: false, ...check };
    try {
      spawnRelaunch({ port, platform, appPath });
      writeState({ lastAutoAt: now(), appVersion, attempts: 1 });
      return { triggered: true, reason: 'ok' };
    } catch (error) {
      return { triggered: false, reason: 'spawn-failed', error: String(error?.message || error) };
    }
  }

  function triggerManualRelaunch() {
    const currentNow = now();
    if (lastManualAt > 0 && currentNow - lastManualAt < MANUAL_RELAUNCH_THROTTLE_MS) {
      return { triggered: false, reason: 'throttled' };
    }
    try {
      spawnRelaunch({ port, platform, appPath });
      lastManualAt = currentNow;
      return { triggered: true, reason: 'ok' };
    } catch (error) {
      return { triggered: false, reason: 'spawn-failed', error: String(error?.message || error) };
    }
  }

  function recordCdpConnected() {
    const st = readState();
    if (st.attempts > 0) {
      writeState({ lastAutoAt: 0, appVersion: st.appVersion, attempts: 0 });
    }
  }

  function isCircuitBroken({ appVersion = '' } = {}) {
    if (!supportsOneClickRelaunch(platform)) return false;
    const st = readState();
    const currentNow = now();
    return Boolean(st.appVersion === appVersion && st.attempts >= 1 && st.lastAutoAt > 0 && (currentNow - st.lastAutoAt) < cooldownMs);
  }

  return {
    canAutoRelaunch,
    triggerAutoRelaunch,
    triggerManualRelaunch,
    recordCdpConnected,
    isCircuitBroken
  };
}

function defaultSpawnRelaunch({
  port = DEFAULT_DEBUG_PORT,
  platform = process.platform,
  appPath = ''
} = {}) {
  if (platform === 'darwin') {
    const target = appPath || DEFAULT_MAC_APP_PATH;
    const script = buildMacRelaunchScript({ port });
    const env = {
      ...cleanGuiEnv(process.env),
      AGY_RELAUNCH_TARGET: target
    };

    const child = spawn('/bin/sh', ['-c', script], {
      detached: true,
      stdio: 'ignore',
      env
    });
    child.unref();
    return;
  }

  if (platform === 'win32') {
    const exePath = (appPath && appPath !== DEFAULT_MAC_APP_PATH)
      ? appPath
      : detectWindowsAntigravityPath({ platform });
    if (!exePath) {
      throw new Error('Could not locate Antigravity.exe automatically. Please launch with --remote-debugging-port=0.');
    }
    const script = buildWindowsRelaunchScript({ port });
    const env = {
      ...cleanGuiEnv(process.env),
      AGY_WIN_EXE_PATH: exePath
    };
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encodePowerShellCommand(script)],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env
      }
    );
    child.unref();
    return;
  }

  throw new Error('Automatic relaunch helper is currently supported on macOS and Windows.');
}
