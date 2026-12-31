import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { SUPPORTED_LANGUAGES } from './i18n.mjs';
import { DAILY_WEEKLY_QUOTA_BOUNDARIES, DAILY_WEEKLY_QUOTA_MODES } from './daily-weekly-quota.mjs';

export { DAILY_WEEKLY_QUOTA_BOUNDARIES, DAILY_WEEKLY_QUOTA_MODES };
export const INDICATOR_PERIODS = ['both', 'auto', '5h', 'weekly'];
export const INDICATOR_PALETTES = ['semantic', 'ocean', 'aurora', 'coral', 'sunset', 'slate'];
export const HALO_PERIODS = ['5h', 'auto', 'weekly'];
export const HALO_TONES = ['semantic', 'monochrome'];
export const SIDEBAR_RUNNING_TONES = ['teal', 'accent'];
export const WINDOWS_SHORTCUT_MODES = ['patch_native', 'create_separate'];
export const DECIMAL_PLACES_OPTIONS = [0, 1, 2];

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  language: 'en',
  decimalPlaces: 0,
  contextRingEnabled: false,
  indicatorEnabled: true,
  indicatorPeriod: 'both',
  indicatorPalette: 'semantic',
  indicatorShowLabels: false,
  indicatorStatusPulseEnabled: false,
  popoverDailyWeeklyQuotaMode: 'off',
  popoverDailyWeeklyQuotaBoundary: 'calendar',
  haloEnabled: false,
  haloPeriod: '5h',
  haloTone: 'semantic',
  sidebarRunningEnabled: true,
  sidebarRunningTone: 'teal',
  sidebarQuotaCardEnabled: false,
  turnMetricsEnabled: false,
  composerGitBarEnabled: true,
  autoRelaunchOnMissingCdp: false,
  windowsDesktopShortcutEnabled: false,
  windowsDesktopShortcutMode: 'patch_native',
  autoUpdateCheckEnabled: true,
  composerUpdateBadgeEnabled: false
});

function parseDecimalPlaces(value, fallback) {
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return Number.isInteger(num) && DECIMAL_PLACES_OPTIONS.includes(num) ? num : fallback;
}

export function sanitizeSettings(raw = {}, base = DEFAULT_SETTINGS) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const fallback = base && typeof base === 'object' ? base : DEFAULT_SETTINGS;
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : fallback.enabled,
    language: SUPPORTED_LANGUAGES.includes(input.language) ? input.language : fallback.language,
    decimalPlaces: parseDecimalPlaces(input.decimalPlaces, fallback.decimalPlaces),
    contextRingEnabled: typeof input.contextRingEnabled === 'boolean' ? input.contextRingEnabled : fallback.contextRingEnabled,
    indicatorEnabled: typeof input.indicatorEnabled === 'boolean' ? input.indicatorEnabled : fallback.indicatorEnabled,
    indicatorPeriod: INDICATOR_PERIODS.includes(input.indicatorPeriod) ? input.indicatorPeriod : fallback.indicatorPeriod,
    indicatorPalette: INDICATOR_PALETTES.includes(input.indicatorPalette) ? input.indicatorPalette : fallback.indicatorPalette,
    indicatorShowLabels: typeof input.indicatorShowLabels === 'boolean' ? input.indicatorShowLabels : fallback.indicatorShowLabels,
    indicatorStatusPulseEnabled: typeof input.indicatorStatusPulseEnabled === 'boolean'
      ? input.indicatorStatusPulseEnabled
      : fallback.indicatorStatusPulseEnabled,
    popoverDailyWeeklyQuotaMode: DAILY_WEEKLY_QUOTA_MODES.includes(input.popoverDailyWeeklyQuotaMode)
      ? input.popoverDailyWeeklyQuotaMode
      : fallback.popoverDailyWeeklyQuotaMode,
    popoverDailyWeeklyQuotaBoundary: DAILY_WEEKLY_QUOTA_BOUNDARIES.includes(input.popoverDailyWeeklyQuotaBoundary)
      ? input.popoverDailyWeeklyQuotaBoundary
      : fallback.popoverDailyWeeklyQuotaBoundary,
    haloEnabled: typeof input.haloEnabled === 'boolean' ? input.haloEnabled : fallback.haloEnabled,
    haloPeriod: HALO_PERIODS.includes(input.haloPeriod) ? input.haloPeriod : fallback.haloPeriod,
    haloTone: HALO_TONES.includes(input.haloTone) ? input.haloTone : fallback.haloTone,
    sidebarRunningEnabled: typeof input.sidebarRunningEnabled === 'boolean'
      ? input.sidebarRunningEnabled
      : fallback.sidebarRunningEnabled,
    sidebarRunningTone: SIDEBAR_RUNNING_TONES.includes(input.sidebarRunningTone)
      ? input.sidebarRunningTone
      : fallback.sidebarRunningTone,
    sidebarQuotaCardEnabled: typeof input.sidebarQuotaCardEnabled === 'boolean'
      ? input.sidebarQuotaCardEnabled
      : fallback.sidebarQuotaCardEnabled,
    turnMetricsEnabled: typeof input.turnMetricsEnabled === 'boolean'
      ? input.turnMetricsEnabled
      : fallback.turnMetricsEnabled,
    composerGitBarEnabled: typeof input.composerGitBarEnabled === 'boolean'
      ? input.composerGitBarEnabled
      : fallback.composerGitBarEnabled,
    autoRelaunchOnMissingCdp: typeof input.autoRelaunchOnMissingCdp === 'boolean'
      ? input.autoRelaunchOnMissingCdp
      : fallback.autoRelaunchOnMissingCdp,
    windowsDesktopShortcutEnabled: typeof input.windowsDesktopShortcutEnabled === 'boolean'
      ? input.windowsDesktopShortcutEnabled
      : fallback.windowsDesktopShortcutEnabled,
    windowsDesktopShortcutMode: WINDOWS_SHORTCUT_MODES.includes(input.windowsDesktopShortcutMode)
      ? input.windowsDesktopShortcutMode
      : fallback.windowsDesktopShortcutMode,
    autoUpdateCheckEnabled: typeof input.autoUpdateCheckEnabled === 'boolean'
      ? input.autoUpdateCheckEnabled
      : fallback.autoUpdateCheckEnabled,
    composerUpdateBadgeEnabled: typeof input.composerUpdateBadgeEnabled === 'boolean'
      ? input.composerUpdateBadgeEnabled
      : fallback.composerUpdateBadgeEnabled
  };
}

export function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

export function createSettingsStore(filePath) {
  let current = { ...DEFAULT_SETTINGS };
  const listeners = new Set();

  function load() {
    if (!existsSync(filePath)) {
      current = { ...DEFAULT_SETTINGS };
      return { ...current };
    }
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      current = sanitizeSettings(parsed, DEFAULT_SETTINGS);
    } catch {
      current = { ...DEFAULT_SETTINGS };
    }
    return { ...current };
  }

  function get() {
    return { ...current };
  }

  function update(patch = {}) {
    const next = sanitizeSettings(patch, current);
    const changed = Object.keys(DEFAULT_SETTINGS).some(k => next[k] !== current[k]);
    current = next;
    atomicWriteJson(filePath, current);
    if (changed) {
      for (const listener of listeners) {
        try { listener({ ...current }); } catch {}
      }
    }
    return { ...current };
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  load();
  return { load, get, update, subscribe, filePath };
}
