import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPlugin, uninstallPlugin } from '../lib/plugin-lifecycle.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('installPlugin and uninstallPlugin preserve other plugins in config.json', () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agy-quota-home-'));
  try {
    const configDir = join(fakeHome, '.gemini', 'config');
    mkdirSync(configDir, { recursive: true });
    const configPath = join(configDir, 'config.json');
    writeFileSync(configPath, JSON.stringify({
      plugins: {
        'other-plugin': { enabled: true }
      },
      userPreference: 'keep-me'
    }, null, 2));

    const installed = installPlugin({ source: REPO_ROOT, home: fakeHome });
    assert.equal(installed.id, 'agy-quota');
    assert.equal(existsSync(join(installed.installedDir, 'plugin.json')), true);
    assert.equal(existsSync(join(installed.installedDir, '.agy-install.json')), true);
    assert.equal(existsSync(join(installed.installedDir, 'install.cmd')), true);
    assert.equal(existsSync(join(installed.installedDir, 'uninstall.cmd')), true);

    // Corrupt config.json triggers rollback and preserves existing installed files
    writeFileSync(configPath, '{ broken json', 'utf8');
    assert.throws(() => installPlugin({ source: REPO_ROOT, home: fakeHome }));
    assert.equal(existsSync(join(installed.installedDir, 'plugin.json')), true);

    // Restore valid config.json before checking normal state & uninstall
    writeFileSync(configPath, JSON.stringify({
      plugins: {
        'other-plugin': { enabled: true },
        'agy-quota': { enabled: true }
      },
      userPreference: 'keep-me'
    }, null, 2));

    const afterInstall = JSON.parse(readFileSync(configPath, 'utf8'));
    assert.equal(afterInstall.userPreference, 'keep-me');
    assert.deepEqual(afterInstall.plugins['other-plugin'], { enabled: true });
    assert.equal(afterInstall.plugins['agy-quota'].enabled, true);

    const uninstalled = uninstallPlugin({ home: fakeHome });
    assert.equal(existsSync(uninstalled.removedDir), false);

    const afterUninstall = JSON.parse(readFileSync(configPath, 'utf8'));
    assert.equal(afterUninstall.userPreference, 'keep-me');
    assert.deepEqual(afterUninstall.plugins['other-plugin'], { enabled: true });
    assert.equal('agy-quota' in afterUninstall.plugins, false);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});
