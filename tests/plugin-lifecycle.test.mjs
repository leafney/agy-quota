import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

test('installPlugin aligns installed version to newer reachable git tag without mutating source files', () => {
  const work = mkdtempSync(join(tmpdir(), 'agy-quota-tag-install-'));
  try {
    const repoDir = join(work, 'repo');
    const fakeHome = join(work, 'home');
    mkdirSync(join(repoDir, 'sidecars', 'quota'), { recursive: true });
    writeFileSync(join(repoDir, 'package.json'), JSON.stringify({ name: 'agy-quota', version: '1.0.0' }, null, 2));
    writeFileSync(join(repoDir, 'plugin.json'), JSON.stringify({ name: 'agy-quota', version: '1.0.0' }, null, 2));
    writeFileSync(join(repoDir, 'sidecars', 'quota', 'sidecar.json'), JSON.stringify({ env: { AGY_QUOTA_VERSION: '1.0.0' } }, null, 2));

    const git = args => execFileSync('git', args, { cwd: repoDir, stdio: 'ignore' });
    git(['init']);
    git(['config', 'user.name', 'Test']);
    git(['config', 'user.email', 'test@example.com']);
    git(['add', '.']);
    git(['commit', '-m', 'init']);
    git(['tag', 'v2.5.0']);

    const installed = installPlugin({ source: repoDir, home: fakeHome });
    assert.equal(installed.version, '2.5.0');
    // Installed copy has v2.5.0 across all manifests
    assert.equal(JSON.parse(readFileSync(join(installed.installedDir, 'package.json'), 'utf8')).version, '2.5.0');
    assert.equal(JSON.parse(readFileSync(join(installed.installedDir, 'plugin.json'), 'utf8')).version, '2.5.0');
    assert.equal(JSON.parse(readFileSync(join(installed.installedDir, 'sidecars', 'quota', 'sidecar.json'), 'utf8')).env.AGY_QUOTA_VERSION, '2.5.0');
    assert.equal(JSON.parse(readFileSync(join(installed.installedDir, '.agy-install.json'), 'utf8')).version, '2.5.0');
    // Source repo files remain completely untouched at 1.0.0
    assert.equal(JSON.parse(readFileSync(join(repoDir, 'package.json'), 'utf8')).version, '1.0.0');
    assert.equal(JSON.parse(readFileSync(join(repoDir, 'plugin.json'), 'utf8')).version, '1.0.0');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
