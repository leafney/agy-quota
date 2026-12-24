import { existsSync, readFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { atomicWriteJson } from './settings-store.mjs';

export const DEFAULT_DEBUG_PORT = 9222;
export const AUTO_RELAUNCH_COOLDOWN_MS = 10 * 60 * 1000;
const MANUAL_RELAUNCH_THROTTLE_MS = 15 * 1000;

export function detectAntigravityVersion({
  platform = process.platform,
  plistPath = '/Applications/Antigravity.app/Contents/Info.plist',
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

export function buildManualLaunchCommand({ port = DEFAULT_DEBUG_PORT, platform = process.platform } = {}) {
  const safePort = Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_DEBUG_PORT;
  if (platform === 'darwin') {
    return `open -a Antigravity --args --remote-debugging-port=${safePort}`;
  }
  if (platform === 'win32') {
    return `Antigravity.exe --remote-debugging-port=${safePort}`;
  }
  return `antigravity --remote-debugging-port=${safePort}`;
}

export function createRelaunchController({
  stateFile,
  cooldownMs = AUTO_RELAUNCH_COOLDOWN_MS,
  now = () => Date.now(),
  platform = process.platform,
  port = DEFAULT_DEBUG_PORT,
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
      spawnRelaunch({ port, platform });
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
      spawnRelaunch({ port, platform });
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

function defaultSpawnMacRelaunch({ port = DEFAULT_DEBUG_PORT, platform = process.platform } = {}) {
  if (platform !== 'darwin') {
    throw new Error('Automatic relaunch helper is currently supported on macOS only.');
  }
  const safePort = Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_DEBUG_PORT;
  const script = [
    'osascript -e \'tell application "Antigravity" to quit\' >/dev/null 2>&1 || true',
    'for i in $(seq 1 30); do',
    '  pgrep -x "Antigravity" >/dev/null 2>&1 || break',
    '  sleep 0.25',
    'done',
    `open -a "Antigravity" --args --remote-debugging-port=${safePort}`
  ].join('\n');

  const child = spawn('/bin/sh', ['-c', script], {
    detached: true,
    stdio: 'ignore'
  });
  child.unref();
}
