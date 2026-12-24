import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { SUPPORTED_LANGUAGES } from './i18n.mjs';

export const INDICATOR_PERIODS = ['both', 'auto', '5h', 'weekly'];
export const HALO_PERIODS = ['5h', 'auto', 'weekly'];
export const HALO_TONES = ['semantic', 'monochrome'];

export const DEFAULT_SETTINGS = Object.freeze({
  language: 'en',
  indicatorEnabled: true,
  indicatorPeriod: 'both',
  haloEnabled: true,
  haloPeriod: '5h',
  haloTone: 'semantic',
  autoRelaunchOnMissingCdp: false
});

export function sanitizeSettings(raw = {}, base = DEFAULT_SETTINGS) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const fallback = base && typeof base === 'object' ? base : DEFAULT_SETTINGS;
  return {
    language: SUPPORTED_LANGUAGES.includes(input.language) ? input.language : fallback.language,
    indicatorEnabled: typeof input.indicatorEnabled === 'boolean' ? input.indicatorEnabled : fallback.indicatorEnabled,
    indicatorPeriod: INDICATOR_PERIODS.includes(input.indicatorPeriod) ? input.indicatorPeriod : fallback.indicatorPeriod,
    haloEnabled: typeof input.haloEnabled === 'boolean' ? input.haloEnabled : fallback.haloEnabled,
    haloPeriod: HALO_PERIODS.includes(input.haloPeriod) ? input.haloPeriod : fallback.haloPeriod,
    haloTone: HALO_TONES.includes(input.haloTone) ? input.haloTone : fallback.haloTone,
    autoRelaunchOnMissingCdp: typeof input.autoRelaunchOnMissingCdp === 'boolean'
      ? input.autoRelaunchOnMissingCdp
      : fallback.autoRelaunchOnMissingCdp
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
