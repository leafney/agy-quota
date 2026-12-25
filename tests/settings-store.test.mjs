import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSettingsStore, DEFAULT_SETTINGS } from '../lib/settings-store.mjs';

test('settings-store defaults to English and persists valid updates atomically', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-settings-'));
  try {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    assert.deepEqual(store.get(), DEFAULT_SETTINGS);
    assert.equal(store.get().language, 'en');
    assert.equal(store.get().autoRelaunchOnMissingCdp, false);

    let notified = null;
    store.subscribe(next => { notified = next; });
    store.update({ enabled: false, language: 'zh-CN', decimalPlaces: 2, contextRingEnabled: false, haloTone: 'monochrome', unknownField: 'ignored' });

    assert.equal(notified.enabled, false);
    assert.equal(notified.language, 'zh-CN');
    assert.equal(notified.decimalPlaces, 2);
    assert.equal(notified.contextRingEnabled, false);
    assert.equal(notified.haloTone, 'monochrome');
    assert.equal('unknownField' in notified, false);

    const reloaded = createSettingsStore(file);
    assert.equal(reloaded.get().enabled, false);
    assert.equal(reloaded.get().language, 'zh-CN');
    assert.equal(reloaded.get().decimalPlaces, 2);
    assert.equal(reloaded.get().contextRingEnabled, false);
    assert.equal(reloaded.get().haloTone, 'monochrome');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settings-store sanitizes invalid values and recovers from corrupt JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-settings-bad-'));
  try {
    const file = join(dir, 'settings.json');
    writeFileSync(file, '{ not valid json', 'utf8');
    const store = createSettingsStore(file);
    assert.deepEqual(store.get(), DEFAULT_SETTINGS);

    store.update({ language: 'fr', indicatorPeriod: 'yearly', indicatorPalette: 'invalid', indicatorShowLabels: 'yes', haloEnabled: 'yes', sidebarRunningTone: 'neon' });
    assert.equal(store.get().language, 'en');
    assert.equal(store.get().indicatorPeriod, 'both');
    assert.equal(store.get().indicatorPalette, 'semantic');
    assert.equal(store.get().indicatorShowLabels, false);
    assert.equal(store.get().haloEnabled, false);
    assert.equal(store.get().contextRingEnabled, false);
    assert.equal(store.get().sidebarRunningEnabled, true);
    assert.equal(store.get().sidebarRunningTone, 'teal');
    assert.equal(store.get().composerGitBarEnabled, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
