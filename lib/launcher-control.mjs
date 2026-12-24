import { existsSync, readFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { atomicWriteJson } from './settings-store.mjs';

export const DEFAULT_DEBUG_PORT = 0;
export const DEFAULT_MAC_APP_PATH = '/Applications/Antigravity.app';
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

export function detectAntigravityVersion({
  platform = process.platform,
  plistPath = `${DEFAULT_MAC_APP_PATH}/Contents/Info.plist`,
  readFile = readFileSync
} = {}) {
  if (platform !== 'darwin') return '';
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

export function buildManualLaunchCommand({
  port = DEFAULT_DEBUG_PORT,
  platform = process.platform,
  appPath = DEFAULT_MAC_APP_PATH
} = {}) {
  const safePort = normalizeDebugPort(port);
  if (platform === 'darwin') {
    return `open -a "${appPath}" --args --remote-debugging-port=${safePort}`;
  }
  if (platform === 'win32') {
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

export function createRelaunchController({
  stateFile,
  cooldownMs = AUTO_RELAUNCH_COOLDOWN_MS,
  now = () => Date.now(),
  platform = process.platform,
  port = DEFAULT_DEBUG_PORT,
  appPath = DEFAULT_MAC_APP_PATH,
  spawnRelaunch = defaultSpawnMacRelaunch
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
    if (!autoEnabled) return { allowed: false, reason: 'disabled' };
    if (healthState !== 'cdp_missing') {
      return { allowed: false, reason: 'not-cdp-missing' };
    }
    const st = readState();
    const currentNow = now();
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
    const currentNow = now();
    writeState({ lastAutoAt: currentNow, appVersion, attempts: 1 });
    try {
      spawnRelaunch({ port, platform, appPath });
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
    lastManualAt = currentNow;
    try {
      spawnRelaunch({ port, platform, appPath });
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

function defaultSpawnMacRelaunch({
  port = DEFAULT_DEBUG_PORT,
  platform = process.platform,
  appPath = DEFAULT_MAC_APP_PATH
} = {}) {
  if (platform !== 'darwin') {
    throw new Error('Automatic relaunch helper is currently supported on macOS only.');
  }
  const script = buildMacRelaunchScript({ port });
  const env = {
    ...cleanGuiEnv(process.env),
    AGY_RELAUNCH_TARGET: appPath
  };

  const child = spawn('/bin/sh', ['-c', script], {
    detached: true,
    stdio: 'ignore',
    env
  });
  child.unref();
}
