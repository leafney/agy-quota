import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect as tlsConnect } from 'node:tls';
import { PLUGIN_ID } from './paths.mjs';
import { installPlugin } from './plugin-lifecycle.mjs';
import { atomicWriteJson } from './settings-store.mjs';
import { extractTarGz } from './tar-archive.mjs';

export const DEFAULT_MANIFEST_URL = 'https://github.com/leafney/agy-quota/releases/latest/download/latest.json';
export const DEFAULT_RELEASES_URL = 'https://github.com/leafney/agy-quota/releases';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const HOURLY_TICK_MS = 60 * 60 * 1000;
const STARTUP_CHECK_DELAY_MS = 5 * 1000;
const MANUAL_CHECK_COOLDOWN_MS = 10 * 1000;
const DEFAULT_TIMEOUT_MS = 15 * 1000;
const DOWNLOAD_TIMEOUT_MS = 45 * 1000;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_TARBALL_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export const TRUSTED_RELEASE_HOSTS = Object.freeze([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'codeload.github.com'
]);

const SHA256_RE = /^[a-f0-9]{64}$/i;

export function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    normalized: `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`
  };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return 0;
}

function isLoopbackHost(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '::1' || lower === '[::1]';
}

export function isTrustedReleaseUrl(rawUrl, { allowLoopback = false } = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed;
  try { parsed = new URL(rawUrl.trim()); } catch { return false; }
  const host = parsed.hostname.toLowerCase();
  if (allowLoopback && isLoopbackHost(host)) {
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  }
  if (parsed.protocol !== 'https:') return false;
  return TRUSTED_RELEASE_HOSTS.includes(host);
}

export function parseUpdateManifest(raw, { allowLoopback = false } = {}) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid update manifest format');
  }
  if (data.id && data.id !== PLUGIN_ID) {
    throw new Error(`Unexpected manifest plugin id: ${data.id}`);
  }
  const semver = parseSemver(data.version || data.tag);
  if (!semver) {
    throw new Error(`Invalid manifest version: ${data.version}`);
  }
  const releaseUrl = typeof data.releaseUrl === 'string' && isTrustedReleaseUrl(data.releaseUrl, { allowLoopback })
    ? data.releaseUrl.trim()
    : DEFAULT_RELEASES_URL;

  const tarball = data.assets?.tarball || {};
  const tarballUrl = typeof tarball.url === 'string' ? tarball.url.trim() : '';
  const sha256 = typeof tarball.sha256 === 'string' ? tarball.sha256.trim().toLowerCase() : '';
  if (!isTrustedReleaseUrl(tarballUrl, { allowLoopback })) {
    throw new Error(`Untrusted or missing tarball URL: ${tarballUrl || '(empty)'}`);
  }
  if (!SHA256_RE.test(sha256)) {
    throw new Error('Manifest tarball sha256 is missing or invalid');
  }

  return {
    id: PLUGIN_ID,
    version: semver.normalized,
    tag: typeof data.tag === 'string' && data.tag.trim() ? data.tag.trim() : `v${semver.normalized}`,
    publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : '',
    releaseUrl,
    tarballUrl,
    tarballName: typeof tarball.name === 'string' ? tarball.name : '',
    sha256
  };
}

function shouldBypassProxy(hostname, noProxyRaw) {
  if (isLoopbackHost(hostname)) return true;
  if (!noProxyRaw) return false;
  const host = String(hostname || '').toLowerCase();
  const entries = String(noProxyRaw).split(/[,;]/).map(s => s.trim().toLowerCase()).filter(Boolean);
  for (const entry of entries) {
    if (entry === '*' || entry === '<local>') return true;
    const ruleHost = entry.replace(/:\d+$/, '').replace(/^\*/, '');
    if (!ruleHost) continue;
    if (host === ruleHost) return true;
    if (ruleHost.startsWith('.') && host.endsWith(ruleHost)) return true;
    if (!ruleHost.startsWith('.') && host.endsWith(`.${ruleHost}`)) return true;
  }
  return false;
}

function normalizeProxyCandidate(raw, defaultScheme = 'http') {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  return `${defaultScheme}://${s}`;
}

export function parseMacScutilProxy(output, protocol = 'https:') {
  const text = String(output || '');
  const getVal = key => {
    const m = text.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm'));
    return m ? m[1].trim() : '';
  };
  if (protocol === 'https:' && getVal('HTTPSEnable') === '1') {
    const host = getVal('HTTPSProxy');
    const port = getVal('HTTPSPort');
    if (host && port) return `http://${host}:${port}`;
  }
  if (getVal('HTTPEnable') === '1') {
    const host = getVal('HTTPProxy');
    const port = getVal('HTTPPort');
    if (host && port) return `http://${host}:${port}`;
  }
  if (getVal('SOCKSEnable') === '1') {
    const host = getVal('SOCKSProxy');
    const port = getVal('SOCKSPort');
    if (host && port) return `socks5h://${host}:${port}`;
  }
  return '';
}

export function parseWindowsRegProxy(output, protocol = 'https:') {
  const text = String(output || '');
  const enableMatch = text.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i);
  if (!enableMatch || parseInt(enableMatch[1], 16) !== 1) return { proxy: '', override: '' };
  const serverMatch = text.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
  const overrideMatch = text.match(/ProxyOverride\s+REG_SZ\s+(.+)/i);
  const override = overrideMatch ? overrideMatch[1].trim() : '';
  const server = serverMatch ? serverMatch[1].trim() : '';
  if (!server) return { proxy: '', override };

  if (!server.includes('=')) {
    return { proxy: normalizeProxyCandidate(server, 'http'), override };
  }
  const map = {};
  for (const part of server.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (v) map[k] = v;
  }
  if (protocol === 'https:' && map.https) return { proxy: normalizeProxyCandidate(map.https, 'http'), override };
  if (map.http) return { proxy: normalizeProxyCandidate(map.http, 'http'), override };
  if (map.socks) return { proxy: normalizeProxyCandidate(map.socks, 'socks5h'), override };
  return { proxy: '', override };
}

let cachedSystemProxy = { at: 0, platform: '', protocol: '', proxy: '', override: '' };

function detectSystemProxy(platform, protocol) {
  const now = Date.now();
  if (
    cachedSystemProxy.platform === platform
    && cachedSystemProxy.protocol === protocol
    && (now - cachedSystemProxy.at) < 60_000
  ) {
    return { proxy: cachedSystemProxy.proxy, override: cachedSystemProxy.override };
  }
  let result = { proxy: '', override: '' };
  try {
    if (platform === 'darwin') {
      const out = execFileSync('/usr/sbin/scutil', ['--proxy'], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      result = { proxy: parseMacScutilProxy(out, protocol), override: '' };
    } else if (platform === 'win32') {
      const out = execFileSync('reg', [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
      ], {
        encoding: 'utf8',
        timeout: 2000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      result = parseWindowsRegProxy(out, protocol);
    }
  } catch {}
  cachedSystemProxy = { at: now, platform, protocol, ...result };
  return result;
}

export function resolveProxyUrl(targetUrlStr, {
  env = process.env,
  platform = process.platform,
  systemProxyResolver = detectSystemProxy
} = {}) {
  const target = typeof targetUrlStr === 'string' ? new URL(targetUrlStr) : targetUrlStr;
  const noProxy = env.NO_PROXY || env.no_proxy || '';
  if (shouldBypassProxy(target.hostname, noProxy)) return '';

  const envCandidates = target.protocol === 'https:'
    ? [env.HTTPS_PROXY, env.https_proxy, env.ALL_PROXY, env.all_proxy, env.HTTP_PROXY, env.http_proxy]
    : [env.HTTP_PROXY, env.http_proxy, env.ALL_PROXY, env.all_proxy];
  for (const cand of envCandidates) {
    if (cand && String(cand).trim()) {
      return normalizeProxyCandidate(cand, 'http');
    }
  }

  const sys = systemProxyResolver(platform, target.protocol);
  if (sys?.proxy && !shouldBypassProxy(target.hostname, sys.override)) {
    return sys.proxy;
  }
  return '';
}

function requestViaCurl(urlStr, { proxyUrl, timeoutMs, maxBytes, platform = process.platform }) {
  return new Promise((resolve, reject) => {
    const bin = platform === 'win32' ? 'curl.exe' : 'curl';
    const args = [
      '--silent',
      '--show-error',
      '--max-redirs', '0',
      '--max-time', String(Math.max(3, Math.ceil(timeoutMs / 1000))),
      '--proxy', proxyUrl,
      '--header', 'User-Agent: agy-quota-updater',
      '--dump-header', '-',
      urlStr
    ];
    execFile(bin, args, { encoding: 'buffer', maxBuffer: maxBytes + 65536, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`Proxy request failed: ${String(stderr || err.message || err).trim()}`));
        return;
      }
      const sepBuf = Buffer.from('\r\n\r\n');
      let sepIdx = stdout.indexOf(sepBuf);
      let sepLen = 4;
      if (sepIdx < 0) {
        sepIdx = stdout.indexOf(Buffer.from('\n\n'));
        sepLen = 2;
      }
      if (sepIdx < 0) {
        reject(new Error('Invalid HTTP response via proxy'));
        return;
      }
      const headerText = stdout.subarray(0, sepIdx).toString('utf8');
      const body = stdout.subarray(sepIdx + sepLen);
      const statusMatch = headerText.match(/^HTTP\/[\d.]+\s+(\d{3})/m);
      const statusCode = statusMatch ? Number(statusMatch[1]) : 0;
      const locMatch = headerText.match(/^location:\s*(.+)$/im);
      resolve({
        statusCode,
        headers: { location: locMatch ? locMatch[1].trim() : '' },
        body
      });
    });
  });
}

function performSingleRequest(urlStr, { timeoutMs, maxBytes, proxyUrl, platform }) {
  const target = new URL(urlStr);
  const reqHeaders = {
    'User-Agent': 'agy-quota-updater',
    Accept: '*/*'
  };

  if (proxyUrl && /^socks/i.test(proxyUrl)) {
    return requestViaCurl(urlStr, { proxyUrl, timeoutMs, maxBytes, platform });
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };

    const handleResponse = res => {
      const chunks = [];
      let total = 0;
      res.on('data', chunk => {
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          done(reject, new Error(`Response exceeded limit (${maxBytes} bytes)`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        done(resolve, {
          statusCode: res.statusCode || 0,
          headers: res.headers || {},
          body: Buffer.concat(chunks)
        });
      });
      res.on('error', err => done(reject, err));
    };

    if (!proxyUrl) {
      const fn = target.protocol === 'https:' ? httpsRequest : httpRequest;
      const req = fn(target, { method: 'GET', headers: reqHeaders, timeout: timeoutMs }, handleResponse);
      req.on('timeout', () => req.destroy(new Error('Request timeout')));
      req.on('error', err => done(reject, err));
      req.end();
      return;
    }

    const proxy = new URL(proxyUrl);
    const proxyHeaders = {};
    if (proxy.username || proxy.password) {
      const cred = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64');
      proxyHeaders['Proxy-Authorization'] = `Basic ${cred}`;
    }

    if (target.protocol === 'http:') {
      const req = httpRequest({
        hostname: proxy.hostname,
        port: Number(proxy.port) || 80,
        method: 'GET',
        path: target.toString(),
        headers: { ...reqHeaders, ...proxyHeaders, Host: target.host },
        timeout: timeoutMs
      }, handleResponse);
      req.on('timeout', () => req.destroy(new Error('Proxy request timeout')));
      req.on('error', err => done(reject, err));
      req.end();
      return;
    }

    // HTTPS over HTTP/HTTPS proxy via CONNECT tunnel
    const targetPort = Number(target.port) || 443;
    const connectFn = proxy.protocol === 'https:' ? httpsRequest : httpRequest;
    const connectReq = connectFn({
      hostname: proxy.hostname,
      port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: { Host: `${target.hostname}:${targetPort}`, ...proxyHeaders },
      timeout: timeoutMs
    });

    connectReq.on('timeout', () => connectReq.destroy(new Error('Proxy tunnel timeout')));
    connectReq.on('error', err => done(reject, err));
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        done(reject, new Error(`Proxy CONNECT failed with HTTP ${res.statusCode}`));
        return;
      }
      const tlsSocket = tlsConnect({
        socket,
        servername: target.hostname
      });
      const req = httpsRequest({
        hostname: target.hostname,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: reqHeaders,
        createConnection: () => tlsSocket,
        timeout: timeoutMs
      }, handleResponse);
      req.on('timeout', () => req.destroy(new Error('Request timeout')));
      req.on('error', err => done(reject, err));
      req.end();
    });
    connectReq.end();
  });
}

export async function fetchExternalBuffer(urlStr, {
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = MAX_MANIFEST_BYTES,
  maxRedirects = MAX_REDIRECTS,
  env = process.env,
  platform = process.platform,
  allowLoopback = false,
  systemProxyResolver = detectSystemProxy
} = {}) {
  let currentUrl = urlStr;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isTrustedReleaseUrl(currentUrl, { allowLoopback })) {
      throw new Error(`Untrusted URL blocked: ${currentUrl}`);
    }
    const proxyUrl = resolveProxyUrl(currentUrl, { env, platform, systemProxyResolver });
    const res = await performSingleRequest(currentUrl, { timeoutMs, maxBytes, proxyUrl, platform });
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers?.location) {
      currentUrl = new URL(res.headers.location, currentUrl).toString();
      continue;
    }
    return { statusCode: res.statusCode, body: res.body, finalUrl: currentUrl };
  }
  throw new Error('Too many redirects');
}

function resolveExtractedPluginRoot(extractDir) {
  if (existsSync(join(extractDir, 'plugin.json'))) return extractDir;
  const entries = readdirSync(extractDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && !d.name.startsWith('.'));
  if (entries.length === 1) {
    const nested = join(extractDir, entries[0].name);
    if (existsSync(join(nested, 'plugin.json'))) return nested;
  }
  throw new Error('Extracted archive does not contain plugin.json');
}

export function createUpdateManager({
  currentVersion = '1.1.0',
  stateFile,
  settingsStore,
  home,
  manifestUrl = DEFAULT_MANIFEST_URL,
  releasesUrl = DEFAULT_RELEASES_URL,
  platform = process.platform,
  now = () => Date.now(),
  fetchBuffer = fetchExternalBuffer,
  installFn = installPlugin,
  checkIntervalMs = UPDATE_CHECK_INTERVAL_MS,
  startupDelayMs = STARTUP_CHECK_DELAY_MS,
  allowLoopback = false
} = {}) {
  const listeners = new Set();
  let startupTimer = null;
  let periodicTimer = null;
  let checkPromise = null;
  let applyPromise = null;
  let lastManualCheckAt = 0;
  let stopped = false;

  let persisted = {
    lastCheckedAt: 0,
    latestVersion: '',
    tag: '',
    releaseUrl: releasesUrl,
    tarballUrl: '',
    sha256: '',
    publishedAt: '',
    dismissedVersion: '',
    updatedToVersion: ''
  };

  let phase = 'idle';
  let error = '';

  function loadPersisted() {
    if (!stateFile || !existsSync(stateFile)) return;
    try {
      const raw = JSON.parse(readFileSync(stateFile, 'utf8'));
      if (!raw || typeof raw !== 'object') return;
      persisted = {
        lastCheckedAt: Number(raw.lastCheckedAt) || 0,
        latestVersion: typeof raw.latestVersion === 'string' ? raw.latestVersion : '',
        tag: typeof raw.tag === 'string' ? raw.tag : '',
        releaseUrl: typeof raw.releaseUrl === 'string' && raw.releaseUrl ? raw.releaseUrl : releasesUrl,
        tarballUrl: typeof raw.tarballUrl === 'string' ? raw.tarballUrl : '',
        sha256: typeof raw.sha256 === 'string' ? raw.sha256 : '',
        publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : '',
        dismissedVersion: typeof raw.dismissedVersion === 'string' ? raw.dismissedVersion : '',
        updatedToVersion: typeof raw.updatedToVersion === 'string' ? raw.updatedToVersion : ''
      };
    } catch {}

    // If the plugin is now running at or above updatedToVersion, clear the pending reload marker.
    if (persisted.updatedToVersion && compareSemver(currentVersion, persisted.updatedToVersion) >= 0) {
      persisted.updatedToVersion = '';
      savePersisted();
    }

    if (persisted.updatedToVersion && compareSemver(persisted.updatedToVersion, currentVersion) > 0) {
      phase = 'updated_pending_reload';
    } else if (persisted.latestVersion && compareSemver(persisted.latestVersion, currentVersion) > 0) {
      phase = 'available';
    } else if (persisted.lastCheckedAt > 0) {
      phase = 'up_to_date';
    }
  }

  function savePersisted() {
    if (!stateFile) return;
    try { atomicWriteJson(stateFile, persisted); } catch {}
  }

  function getState() {
    const isNewer = Boolean(persisted.latestVersion && compareSemver(persisted.latestVersion, currentVersion) > 0);
    const isPendingReload = Boolean(persisted.updatedToVersion && compareSemver(persisted.updatedToVersion, currentVersion) > 0);
    const isDismissed = Boolean(isNewer && persisted.dismissedVersion && persisted.dismissedVersion === persisted.latestVersion);
    const hasAvailableUpdate = Boolean(isNewer && !isPendingReload && !isDismissed);
    const isBusy = phase === 'downloading' || phase === 'verifying' || phase === 'installing';
    return {
      phase,
      currentVersion,
      latestVersion: persisted.latestVersion,
      tag: persisted.tag,
      releaseUrl: persisted.releaseUrl || releasesUrl,
      publishedAt: persisted.publishedAt,
      lastCheckedAt: persisted.lastCheckedAt,
      dismissedVersion: persisted.dismissedVersion,
      updatedToVersion: persisted.updatedToVersion,
      hasAvailableUpdate,
      hasUndismissedBanner: Boolean(hasAvailableUpdate || isBusy || isPendingReload),
      canOneClickRelaunch: platform === 'darwin',
      error
    };
  }

  function emit() {
    const snapshot = getState();
    for (const fn of listeners) {
      try { fn(snapshot); } catch {}
    }
  }

  function isAutoCheckEnabled() {
    return settingsStore?.get?.()?.autoUpdateCheckEnabled !== false;
  }

  async function checkForUpdates({ manual = false, _internal = false } = {}) {
    if (applyPromise && !_internal) return getState();
    if (!manual && !isAutoCheckEnabled()) return getState();
    const currentNow = now();
    if (manual && !_internal && phase !== 'error' && lastManualCheckAt > 0 && (currentNow - lastManualCheckAt) < MANUAL_CHECK_COOLDOWN_MS) {
      return getState();
    }
    if (checkPromise) return checkPromise;

    if (manual) lastManualCheckAt = currentNow;
    const prevPhase = phase;
    phase = 'checking';
    if (manual) error = '';
    emit();

    checkPromise = (async () => {
      try {
        const res = await fetchBuffer(manifestUrl, {
          timeoutMs: DEFAULT_TIMEOUT_MS,
          maxBytes: MAX_MANIFEST_BYTES,
          platform,
          allowLoopback
        });
        const checkedAt = now();
        if (res.statusCode === 404) {
          persisted.lastCheckedAt = checkedAt;
          savePersisted();
          error = '';
          phase = persisted.updatedToVersion ? 'updated_pending_reload' : 'up_to_date';
          return getState();
        }
        if (res.statusCode !== 200) {
          throw new Error(`HTTP ${res.statusCode}`);
        }

        const manifest = parseUpdateManifest(res.body.toString('utf8'), { allowLoopback });
        persisted.lastCheckedAt = checkedAt;
        persisted.latestVersion = manifest.version;
        persisted.tag = manifest.tag;
        persisted.releaseUrl = manifest.releaseUrl;
        persisted.tarballUrl = manifest.tarballUrl;
        persisted.sha256 = manifest.sha256;
        persisted.publishedAt = manifest.publishedAt;

        if (compareSemver(manifest.version, currentVersion) > 0) {
          if (manual && persisted.dismissedVersion === manifest.version) {
            persisted.dismissedVersion = '';
          }
          if (persisted.updatedToVersion && compareSemver(persisted.updatedToVersion, manifest.version) >= 0) {
            phase = 'updated_pending_reload';
          } else {
            persisted.updatedToVersion = '';
            phase = 'available';
          }
        } else {
          persisted.dismissedVersion = '';
          phase = persisted.updatedToVersion ? 'updated_pending_reload' : 'up_to_date';
        }
        error = '';
        savePersisted();
        return getState();
      } catch (err) {
        if (manual) {
          error = String(err?.message || err);
          phase = 'error';
        } else {
          // Keep automatic checks completely silent on transient network failures.
          phase = prevPhase === 'checking' ? 'idle' : prevPhase;
        }
        return getState();
      } finally {
        checkPromise = null;
        emit();
      }
    })();

    return checkPromise;
  }

  async function applyUpdate() {
    if (applyPromise) return applyPromise;
    error = '';

    applyPromise = (async () => {
      let tempRoot = '';
      try {
        if (!persisted.tarballUrl || !persisted.sha256 || compareSemver(persisted.latestVersion, currentVersion) <= 0) {
          const checked = await checkForUpdates({ manual: true, _internal: true });
          if (checked.phase === 'error') {
            throw new Error(checked.error || 'Failed to check for updates');
          }
        }
        if (compareSemver(persisted.latestVersion, currentVersion) <= 0) {
          phase = persisted.updatedToVersion ? 'updated_pending_reload' : 'up_to_date';
          return getState();
        }
        if (!isTrustedReleaseUrl(persisted.tarballUrl, { allowLoopback })) {
          throw new Error('Untrusted release package URL');
        }

        const targetVersion = persisted.latestVersion;
        phase = 'downloading';
        emit();

        const res = await fetchBuffer(persisted.tarballUrl, {
          timeoutMs: DOWNLOAD_TIMEOUT_MS,
          maxBytes: MAX_TARBALL_BYTES,
          platform,
          allowLoopback
        });
        if (res.statusCode !== 200) {
          throw new Error(`Download failed with HTTP ${res.statusCode}`);
        }

        phase = 'verifying';
        emit();

        const actualHash = createHash('sha256').update(res.body).digest('hex');
        if (actualHash.toLowerCase() !== persisted.sha256.toLowerCase()) {
          throw new Error('SHA256 checksum mismatch');
        }

        tempRoot = mkdtempSync(join(tmpdir(), 'agy-quota-update-'));
        const extractDir = join(tempRoot, 'extracted');
        extractTarGz(res.body, extractDir, { platform });

        const pluginRoot = resolveExtractedPluginRoot(extractDir);
        const extractedManifest = JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8'));
        const extractedPkg = JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8'));
        if (extractedManifest?.name !== PLUGIN_ID) {
          throw new Error(`Unexpected plugin name in archive: ${extractedManifest?.name}`);
        }
        if (compareSemver(extractedManifest?.version, targetVersion) !== 0 || compareSemver(extractedPkg?.version, targetVersion) !== 0) {
          throw new Error(`Archive version mismatch (expected ${targetVersion})`);
        }

        phase = 'installing';
        emit();

        installFn({ source: pluginRoot, home });

        persisted.updatedToVersion = targetVersion;
        persisted.dismissedVersion = '';
        savePersisted();
        error = '';
        phase = 'updated_pending_reload';
        return getState();
      } catch (err) {
        error = String(err?.message || err);
        phase = 'error';
        return getState();
      } finally {
        if (tempRoot) {
          try { rmSync(tempRoot, { recursive: true, force: true }); } catch {}
        }
        applyPromise = null;
        emit();
      }
    })();

    return applyPromise;
  }

  function dismissUpdate() {
    if (persisted.latestVersion && compareSemver(persisted.latestVersion, currentVersion) > 0) {
      persisted.dismissedVersion = persisted.latestVersion;
      savePersisted();
      emit();
    }
    return getState();
  }

  function maybeAutoCheck() {
    if (stopped || !isAutoCheckEnabled()) return;
    const elapsed = now() - (persisted.lastCheckedAt || 0);
    if (persisted.lastCheckedAt === 0 || elapsed >= checkIntervalMs) {
      void checkForUpdates({ manual: false });
    }
  }

  function start() {
    stopped = false;
    if (!startupTimer) {
      startupTimer = setTimeout(() => {
        startupTimer = null;
        maybeAutoCheck();
      }, startupDelayMs);
      startupTimer.unref?.();
    }
    if (!periodicTimer) {
      periodicTimer = setInterval(() => {
        maybeAutoCheck();
      }, HOURLY_TICK_MS);
      periodicTimer.unref?.();
    }
  }

  function stop() {
    stopped = true;
    if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
    if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  loadPersisted();

  return {
    start,
    stop,
    getState,
    checkForUpdates,
    applyUpdate,
    dismissUpdate,
    subscribe
  };
}
