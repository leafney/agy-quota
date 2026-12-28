import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installationPaths, PLUGIN_ID } from './paths.mjs';
import { syncWindowsDesktopShortcut } from './launcher-control.mjs';
import { atomicWriteJson } from './settings-store.mjs';

export const COPY_ITEMS = Object.freeze([
  'package.json',
  'plugin.json',
  'assets',
  'lib',
  'sidecars',
  'scripts',
  'install.sh',
  'uninstall.sh',
  'install.cmd',
  'uninstall.cmd',
  'launch-antigravity.sh'
]);

function readConfig(configPath) {
  if (!existsSync(configPath)) return {};
  const raw = readFileSync(configPath, 'utf8');
  if (!raw.trim()) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid config.json format at ${configPath}`);
  }
  return parsed;
}

export function installPlugin({ source, home } = {}) {
  const srcDir = resolve(source);
  const pkg = JSON.parse(readFileSync(join(srcDir, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(srcDir, 'plugin.json'), 'utf8'));
  if (manifest?.name !== PLUGIN_ID) {
    throw new Error(`Unexpected plugin manifest name: ${manifest?.name}`);
  }

  const paths = installationPaths({ home });
  mkdirSync(paths.pluginsDir, { recursive: true });

  const suffix = `${process.pid}.${randomBytes(4).toString('hex')}`;
  const stagingDir = join(paths.pluginsDir, `.${PLUGIN_ID}.staging.${suffix}`);
  const backupDir = join(paths.pluginsDir, `.${PLUGIN_ID}.backup.${suffix}`);
  let movedToBackup = false;

  try {
    mkdirSync(stagingDir, { recursive: true });
    for (const item of COPY_ITEMS) {
      const from = join(srcDir, item);
      if (!existsSync(from)) continue;
      cpSync(from, join(stagingDir, item), { recursive: true });
    }

    atomicWriteJson(join(stagingDir, '.agy-install.json'), {
      id: PLUGIN_ID,
      version: pkg.version,
      installedAt: new Date().toISOString()
    });

    if (existsSync(paths.installed)) {
      renameSync(paths.installed, backupDir);
      movedToBackup = true;
    }

    renameSync(stagingDir, paths.installed);

    const config = readConfig(paths.config);
    config.plugins = config.plugins && typeof config.plugins === 'object' ? config.plugins : {};
    config.plugins[PLUGIN_ID] = {
      ...(config.plugins[PLUGIN_ID] && typeof config.plugins[PLUGIN_ID] === 'object' ? config.plugins[PLUGIN_ID] : {}),
      enabled: true
    };
    atomicWriteJson(paths.config, config);

    if (movedToBackup) {
      try { rmSync(backupDir, { recursive: true, force: true }); } catch {}
    }
  } catch (error) {
    try { rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    if (movedToBackup && existsSync(backupDir)) {
      try {
        if (existsSync(paths.installed)) {
          rmSync(paths.installed, { recursive: true, force: true });
        }
        renameSync(backupDir, paths.installed);
      } catch {}
    }
    throw error;
  }

  return {
    id: PLUGIN_ID,
    version: pkg.version,
    installedDir: paths.installed,
    configPath: paths.config
  };
}

export function uninstallPlugin({ home, removeData = false, platform = process.platform } = {}) {
  const paths = installationPaths({ home });
  rmSync(paths.installed, { recursive: true, force: true });
  if (removeData) {
    rmSync(paths.dataDir, { recursive: true, force: true });
  }
  if (platform === 'win32') {
    try { syncWindowsDesktopShortcut({ enabled: false, platform }); } catch {}
  }

  if (existsSync(paths.config)) {
    const config = readConfig(paths.config);
    if (config.plugins && typeof config.plugins === 'object' && PLUGIN_ID in config.plugins) {
      delete config.plugins[PLUGIN_ID];
      atomicWriteJson(paths.config, config);
    }
  }

  return {
    id: PLUGIN_ID,
    removedDir: paths.installed,
    removedData: Boolean(removeData),
    configPath: paths.config
  };
}
