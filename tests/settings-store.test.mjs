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
    assert.equal(store.get().windowsDesktopShortcutEnabled, false);
    assert.equal(store.get().windowsDesktopShortcutMode, 'patch_native');
    assert.equal(store.get().autoUpdateCheckEnabled, true);
    assert.equal(store.get().composerUpdateBadgeEnabled, false);
    assert.equal(store.get().popoverDailyWeeklyQuotaMode, 'off');
    assert.equal(store.get().popoverDailyWeeklyQuotaBoundary, 'calendar');

    let notified = null;
    store.subscribe(next => { notified = next; });
    store.update({ enabled: false, language: 'zh-CN', decimalPlaces: 2, contextRingEnabled: false, haloTone: 'monochrome', indicatorStatusPulseEnabled: true, sidebarQuotaCardEnabled: true, turnMetricsEnabled: true, windowsDesktopShortcutMode: 'create_separate', autoUpdateCheckEnabled: false, composerUpdateBadgeEnabled: true, popoverDailyWeeklyQuotaMode: 'budget', popoverDailyWeeklyQuotaBoundary: 'cycle', unknownField: 'ignored' });

    assert.equal(notified.enabled, false);
    assert.equal(notified.language, 'zh-CN');
    assert.equal(notified.decimalPlaces, 2);
    assert.equal(notified.contextRingEnabled, false);
    assert.equal(notified.haloTone, 'monochrome');
    assert.equal(notified.autoUpdateCheckEnabled, false);
    assert.equal(notified.composerUpdateBadgeEnabled, true);
    assert.equal(notified.popoverDailyWeeklyQuotaMode, 'budget');
    assert.equal(notified.popoverDailyWeeklyQuotaBoundary, 'cycle');
    assert.equal(notified.windowsDesktopShortcutMode, 'create_separate');
    assert.equal(notified.sidebarQuotaCardEnabled, true);
    assert.equal(notified.indicatorStatusPulseEnabled, true);
    assert.equal(notified.turnMetricsEnabled, true);
    assert.equal('unknownField' in notified, false);

    const reloaded = createSettingsStore(file);
    assert.equal(reloaded.get().enabled, false);
    assert.equal(reloaded.get().language, 'zh-CN');
    assert.equal(reloaded.get().decimalPlaces, 2);
    assert.equal(reloaded.get().contextRingEnabled, false);
    assert.equal(reloaded.get().haloTone, 'monochrome');
    assert.equal(reloaded.get().autoUpdateCheckEnabled, false);
    assert.equal(reloaded.get().composerUpdateBadgeEnabled, true);
    assert.equal(reloaded.get().popoverDailyWeeklyQuotaMode, 'budget');
    assert.equal(reloaded.get().popoverDailyWeeklyQuotaBoundary, 'cycle');
    assert.equal(reloaded.get().windowsDesktopShortcutMode, 'create_separate');
    assert.equal(reloaded.get().sidebarQuotaCardEnabled, true);
    assert.equal(reloaded.get().indicatorStatusPulseEnabled, true);
    assert.equal(reloaded.get().turnMetricsEnabled, true);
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

    store.update({ language: 'fr', indicatorPeriod: 'yearly', indicatorPalette: 'invalid', indicatorShowLabels: 'yes', indicatorStatusPulseEnabled: 'yes', popoverDailyWeeklyQuotaMode: 'monthly', popoverDailyWeeklyQuotaBoundary: 'hourly', haloEnabled: 'yes', sidebarRunningTone: 'neon', sidebarQuotaCardEnabled: 'yes', turnMetricsEnabled: 'yes', windowsDesktopShortcutEnabled: 'yes', windowsDesktopShortcutMode: 'invalid_mode', autoUpdateCheckEnabled: 'no', composerUpdateBadgeEnabled: 1 });
    assert.equal(store.get().language, 'en');
    assert.equal(store.get().indicatorPeriod, 'both');
    assert.equal(store.get().indicatorPalette, 'semantic');
    assert.equal(store.get().indicatorShowLabels, false);
    assert.equal(store.get().popoverDailyWeeklyQuotaMode, 'off');
    assert.equal(store.get().popoverDailyWeeklyQuotaBoundary, 'calendar');
    assert.equal(store.get().haloEnabled, false);
    assert.equal(store.get().contextRingEnabled, false);
    assert.equal(store.get().sidebarRunningEnabled, true);
    assert.equal(store.get().sidebarQuotaCardEnabled, false);
    assert.equal(store.get().indicatorStatusPulseEnabled, false);
    assert.equal(store.get().turnMetricsEnabled, false);
    assert.equal(store.get().sidebarRunningTone, 'teal');
    assert.equal(store.get().composerGitBarEnabled, true);
    assert.equal(store.get().windowsDesktopShortcutEnabled, false);
    assert.equal(store.get().windowsDesktopShortcutMode, 'patch_native');
    assert.equal(store.get().autoUpdateCheckEnabled, true);
    assert.equal(store.get().composerUpdateBadgeEnabled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
