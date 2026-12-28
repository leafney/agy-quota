import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSettingsStore } from '../lib/settings-store.mjs';
import { createTarGzFromDir } from '../lib/tar-archive.mjs';
import {
  compareSemver,
  createUpdateManager,
  isTrustedReleaseUrl,
  parseMacScutilProxy,
  parseUpdateManifest,
  parseWindowsRegProxy,
  resolveProxyUrl,
  UPDATE_CHECK_INTERVAL_MS
} from '../lib/update-manager.mjs';

function makeMockReleaseArchive(workDir, version, { pluginName = 'agy-quota', manifestVersion = version } = {}) {
  const pkgDir = join(workDir, `pkg-${version}-${Math.random().toString(16).slice(2, 8)}`);
  mkdirSync(join(pkgDir, 'lib'), { recursive: true });
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'agy-quota', version }, null, 2));
  writeFileSync(join(pkgDir, 'plugin.json'), JSON.stringify({ name: pluginName, version: manifestVersion }, null, 2));
  writeFileSync(join(pkgDir, 'lib', 'marker.txt'), `installed-${version}`);
  writeFileSync(join(pkgDir, 'install.cmd'), '@echo off\r\n');
  const tarBuf = createTarGzFromDir(pkgDir, null, { prefix: `agy-quota-v${version}` });
  const sha256 = createHash('sha256').update(tarBuf).digest('hex');
  return { tarBuf, sha256 };
}

test('compareSemver compares versions cleanly with optional v prefix', () => {
  assert.equal(compareSemver('1.2.0', '1.1.0'), 1);
  assert.equal(compareSemver('v2.0.0', '1.9.9'), 1);
  assert.equal(compareSemver('1.1.0', 'v1.1.0'), 0);
  assert.equal(compareSemver('1.0.9', '1.1.0'), -1);
  assert.equal(compareSemver('1.10.0', '1.2.0'), 1);
});

test('isTrustedReleaseUrl and parseUpdateManifest enforce GitHub host allowlist and sha256', () => {
  assert.equal(isTrustedReleaseUrl('https://github.com/leafney/agy-quota/releases/latest/download/latest.json'), true);
  assert.equal(isTrustedReleaseUrl('https://objects.githubusercontent.com/some-asset.tar.gz'), true);
  assert.equal(isTrustedReleaseUrl('http://github.com/leafney/agy-quota/releases/latest/download/latest.json'), false);
  assert.equal(isTrustedReleaseUrl('https://evil.example.com/latest.json'), false);
  assert.equal(isTrustedReleaseUrl('http://127.0.0.1:8080/latest.json', { allowLoopback: true }), true);

  const validHash = 'a'.repeat(64);
  const parsed = parseUpdateManifest({
    id: 'agy-quota',
    version: '1.2.0',
    tag: 'v1.2.0',
    releaseUrl: 'https://github.com/leafney/agy-quota/releases/tag/v1.2.0',
    assets: {
      tarball: {
        name: 'agy-quota-v1.2.0.tar.gz',
        url: 'https://github.com/leafney/agy-quota/releases/download/v1.2.0/agy-quota-v1.2.0.tar.gz',
        sha256: validHash
      }
    }
  });
  assert.equal(parsed.version, '1.2.0');
  assert.equal(parsed.sha256, validHash);

  assert.throws(() => parseUpdateManifest({
    id: 'agy-quota',
    version: '1.2.0',
    assets: {
      tarball: {
        url: 'https://evil.example.com/agy-quota.tar.gz',
        sha256: validHash
      }
    }
  }), /untrusted/i);

  assert.throws(() => parseUpdateManifest({
    id: 'agy-quota',
    version: '1.2.0',
    assets: {
      tarball: {
        url: 'https://github.com/leafney/agy-quota/releases/download/v1.2.0/a.tar.gz',
        sha256: 'short'
      }
    }
  }), /sha256/i);
});

test('proxy resolution handles env vars, NO_PROXY, loopback bypass, macOS scutil, and Windows registry', () => {
  // Always bypass loopback
  assert.equal(resolveProxyUrl('http://127.0.0.1:9222/json/list', {
    env: { HTTPS_PROXY: 'http://127.0.0.1:7890', HTTP_PROXY: 'http://127.0.0.1:7890' },
    systemProxyResolver: () => ({ proxy: 'http://127.0.0.1:7890', override: '' })
  }), '');

  // Env proxy respected for GitHub
  assert.equal(resolveProxyUrl('https://github.com/leafney/agy-quota', {
    env: { HTTPS_PROXY: 'http://127.0.0.1:7890' },
    systemProxyResolver: () => ({ proxy: '', override: '' })
  }), 'http://127.0.0.1:7890');

  // NO_PROXY bypasses matching host
  assert.equal(resolveProxyUrl('https://github.com/leafney/agy-quota', {
    env: { HTTPS_PROXY: 'http://127.0.0.1:7890', NO_PROXY: 'localhost,.github.com,github.com' },
    systemProxyResolver: () => ({ proxy: '', override: '' })
  }), '');

  // macOS scutil parsing
  const scutilOut = [
    '<dictionary> {',
    '  HTTPEnable : 1',
    '  HTTPPort : 7890',
    '  HTTPProxy : 127.0.0.1',
    '  HTTPSEnable : 1',
    '  HTTPSPort : 7891',
    '  HTTPSProxy : 127.0.0.1',
    '}'
  ].join('\n');
  assert.equal(parseMacScutilProxy(scutilOut, 'https:'), 'http://127.0.0.1:7891');

  // Windows registry parsing
  const regOut = [
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    '    ProxyEnable    REG_DWORD    0x1',
    '    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7892',
    '    ProxyOverride    REG_SZ    localhost;127.*;<local>'
  ].join('\r\n');
  assert.deepEqual(parseWindowsRegProxy(regOut, 'https:'), {
    proxy: 'http://127.0.0.1:7892',
    override: 'localhost;127.*;<local>'
  });
});

test('update-manager respects autoUpdateCheckEnabled, 24h interval, dismiss, and 404 grace', async () => {
  const work = mkdtempSync(join(tmpdir(), 'agy-upd-sched-'));
  try {
    let clock = 1_700_000_000_000;
    let calls = 0;
    const settingsStore = createSettingsStore(join(work, 'settings.json'));
    const stateFile = join(work, 'update-state.json');

    // Disable auto check first
    settingsStore.update({ autoUpdateCheckEnabled: false });
    const mgrDisabled = createUpdateManager({
      currentVersion: '1.1.0',
      stateFile,
      settingsStore,
      now: () => clock,
      allowLoopback: true,
      manifestUrl: 'http://127.0.0.1:9999/latest.json',
      fetchBuffer: async () => {
        calls += 1;
        return { statusCode: 404, body: Buffer.alloc(0) };
      }
    });
    await mgrDisabled.checkForUpdates({ manual: false });
    assert.equal(calls, 0);

    // Manual check still runs even when autoUpdateCheckEnabled is false, and 404 stays clean up_to_date
    const after404 = await mgrDisabled.checkForUpdates({ manual: true });
    assert.equal(calls, 1);
    assert.equal(after404.phase, 'up_to_date');
    assert.equal(after404.error, '');

    // Enable auto check and serve a newer manifest
    settingsStore.update({ autoUpdateCheckEnabled: true });
    const validHash = 'b'.repeat(64);
    let servedVersion = '1.2.0';
    const mgr = createUpdateManager({
      currentVersion: '1.1.0',
      stateFile,
      settingsStore,
      now: () => clock,
      allowLoopback: true,
      manifestUrl: 'http://127.0.0.1:9999/latest.json',
      fetchBuffer: async () => {
        calls += 1;
        return {
          statusCode: 200,
          body: Buffer.from(JSON.stringify({
            id: 'agy-quota',
            version: servedVersion,
            tag: `v${servedVersion}`,
            releaseUrl: `http://127.0.0.1:9999/releases/tag/v${servedVersion}`,
            assets: {
              tarball: {
                name: `agy-quota-v${servedVersion}.tar.gz`,
                url: `http://127.0.0.1:9999/agy-quota-v${servedVersion}.tar.gz`,
                sha256: validHash
              }
            }
          }))
        };
      }
    });

    clock += UPDATE_CHECK_INTERVAL_MS + 1000;
    const avail = await mgr.checkForUpdates({ manual: false });
    assert.equal(avail.phase, 'available');
    assert.equal(avail.hasAvailableUpdate, true);

    // Dismiss hides banner for same version
    const dismissed = mgr.dismissUpdate();
    assert.equal(dismissed.dismissedVersion, '1.2.0');
    assert.equal(dismissed.hasAvailableUpdate, false);

    // Manual check resurfaces dismissed version
    clock += 15_000;
    const resurfaced = await mgr.checkForUpdates({ manual: true });
    assert.equal(resurfaced.hasAvailableUpdate, true);

    // Dismiss again, then publish 1.3.0 -> automatically shows again
    mgr.dismissUpdate();
    assert.equal(mgr.getState().hasAvailableUpdate, false);
    servedVersion = '1.3.0';
    clock += UPDATE_CHECK_INTERVAL_MS + 1000;
    const newer = await mgr.checkForUpdates({ manual: false });
    assert.equal(newer.latestVersion, '1.3.0');
    assert.equal(newer.hasAvailableUpdate, true);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('update-manager end-to-end download, sha256 verification, atomic install, and failure rollback', async () => {
  const work = mkdtempSync(join(tmpdir(), 'agy-upd-e2e-'));
  const fakeHome = join(work, 'home');
  const installedDir = join(fakeHome, '.gemini', 'config', 'plugins', 'agy-quota');
  const configDir = join(fakeHome, '.gemini', 'config');
  mkdirSync(join(installedDir, 'lib'), { recursive: true });
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(installedDir, 'plugin.json'), JSON.stringify({ name: 'agy-quota', version: '1.1.0' }));
  writeFileSync(join(installedDir, 'package.json'), JSON.stringify({ name: 'agy-quota', version: '1.1.0' }));
  writeFileSync(join(installedDir, 'lib', 'marker.txt'), 'old-1.1.0');
  writeFileSync(join(configDir, 'config.json'), JSON.stringify({
    plugins: { 'other-plugin': { enabled: true }, 'agy-quota': { enabled: true } }
  }));

  const goodArchive = makeMockReleaseArchive(work, '1.2.0');
  const badManifestArchive = makeMockReleaseArchive(work, '1.2.0', { manifestVersion: '9.9.9' });
  const base = 'https://github.com/leafney/agy-quota/releases';
  let mode = 'good';

  const stubFetchBuffer = async (url) => {
    if (url.endsWith('/latest.json')) {
      const target = mode === 'bad-manifest' ? badManifestArchive : goodArchive;
      const hash = mode === 'bad-sha' ? '0'.repeat(64) : target.sha256;
      return {
        statusCode: 200,
        finalUrl: url,
        body: Buffer.from(JSON.stringify({
          id: 'agy-quota',
          version: '1.2.0',
          tag: 'v1.2.0',
          releaseUrl: `${base}/tag/v1.2.0`,
          assets: {
            tarball: {
              name: 'agy-quota-v1.2.0.tar.gz',
              url: `${base}/download/v1.2.0/agy-quota-v1.2.0.tar.gz`,
              sha256: hash
            }
          }
        }))
      };
    }
    if (url.endsWith('.tar.gz')) {
      const target = mode === 'bad-manifest' ? badManifestArchive : goodArchive;
      return { statusCode: 200, finalUrl: url, body: target.tarBuf };
    }
    return { statusCode: 404, finalUrl: url, body: Buffer.alloc(0) };
  };

  try {
    const settingsStore = createSettingsStore(join(work, 'settings.json'));
    const stateFile = join(work, 'update-state.json');

    // 1. SHA256 mismatch rejects update and preserves old 1.1.0 installation
    mode = 'bad-sha';
    const mgrBadSha = createUpdateManager({
      currentVersion: '1.1.0',
      stateFile,
      settingsStore,
      home: fakeHome,
      manifestUrl: `${base}/latest/download/latest.json`,
      platform: 'win32',
      fetchBuffer: stubFetchBuffer
    });
    const badShaRes = await mgrBadSha.applyUpdate();
    assert.equal(badShaRes.phase, 'error');
    assert.match(badShaRes.error, /sha256/i);
    assert.equal(readFileSync(join(installedDir, 'lib', 'marker.txt'), 'utf8'), 'old-1.1.0');

    // 2. Archive manifest version mismatch rejects update and preserves old 1.1.0 installation
    mode = 'bad-manifest';
    const mgrBadMan = createUpdateManager({
      currentVersion: '1.1.0',
      stateFile: join(work, 'update-state-2.json'),
      settingsStore,
      home: fakeHome,
      manifestUrl: `${base}/latest/download/latest.json`,
      platform: 'linux',
      fetchBuffer: stubFetchBuffer
    });
    const badManRes = await mgrBadMan.applyUpdate();
    assert.equal(badManRes.phase, 'error');
    assert.match(badManRes.error, /version mismatch/i);
    assert.equal(readFileSync(join(installedDir, 'lib', 'marker.txt'), 'utf8'), 'old-1.1.0');

    // 3. Good update succeeds, replaces plugin, preserves other plugins
    mode = 'good';
    const phases = [];
    const mgrGood = createUpdateManager({
      currentVersion: '1.1.0',
      stateFile: join(work, 'update-state-3.json'),
      settingsStore,
      home: fakeHome,
      manifestUrl: `${base}/latest/download/latest.json`,
      platform: 'win32',
      fetchBuffer: stubFetchBuffer
    });
    mgrGood.subscribe(st => phases.push(st.phase));
    const okRes = await mgrGood.applyUpdate();
    assert.equal(okRes.phase, 'updated_pending_reload');
    assert.equal(okRes.updatedToVersion, '1.2.0');
    assert.equal(okRes.canOneClickRelaunch, false);
    assert.ok(phases.includes('downloading'));
    assert.ok(phases.includes('verifying'));
    assert.ok(phases.includes('installing'));
    assert.equal(readFileSync(join(installedDir, 'lib', 'marker.txt'), 'utf8'), 'installed-1.2.0');
    assert.equal(existsSync(join(installedDir, 'install.cmd')), true);
    const cfg = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8'));
    assert.deepEqual(cfg.plugins['other-plugin'], { enabled: true });
    assert.equal(cfg.plugins['agy-quota'].enabled, true);

    // 4. After restarting at v1.2.0, pending reload state clears automatically
    const mgrReloaded = createUpdateManager({
      currentVersion: '1.2.0',
      stateFile: join(work, 'update-state-3.json'),
      settingsStore,
      home: fakeHome,
      manifestUrl: `${base}/latest/download/latest.json`,
      platform: 'win32',
      fetchBuffer: stubFetchBuffer
    });
    assert.equal(mgrReloaded.getState().updatedToVersion, '');
    assert.equal(mgrReloaded.getState().phase, 'up_to_date');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
