import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installationPaths, PLUGIN_ID } from './paths.mjs';
import { atomicWriteJson } from './settings-store.mjs';

const COPY_ITEMS = [
  'package.json',
  'plugin.json',
  'assets',
  'lib',
  'sidecars',
  'scripts',
  'install.sh',
  'uninstall.sh',
  'launch-antigravity.sh'
];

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
  const paths = installationPaths({ home });

  mkdirSync(paths.pluginsDir, { recursive: true });
  rmSync(paths.installed, { recursive: true, force: true });
  mkdirSync(paths.installed, { recursive: true });

  for (const item of COPY_ITEMS) {
    const from = join(srcDir, item);
    if (!existsSync(from)) continue;
    cpSync(from, join(paths.installed, item), { recursive: true });
  }

  atomicWriteJson(join(paths.installed, '.agy-install.json'), {
    id: PLUGIN_ID,
    version: pkg.version,
    installedAt: new Date().toISOString()
  });

  const config = readConfig(paths.config);
  config.plugins = config.plugins && typeof config.plugins === 'object' ? config.plugins : {};
  config.plugins[PLUGIN_ID] = {
    ...(config.plugins[PLUGIN_ID] && typeof config.plugins[PLUGIN_ID] === 'object' ? config.plugins[PLUGIN_ID] : {}),
    enabled: true
  };
  atomicWriteJson(paths.config, config);

  return {
    id: PLUGIN_ID,
    version: pkg.version,
    installedDir: paths.installed,
    configPath: paths.config
  };
}

export function uninstallPlugin({ home, removeData = false } = {}) {
  const paths = installationPaths({ home });
  rmSync(paths.installed, { recursive: true, force: true });
  if (removeData) {
    rmSync(paths.dataDir, { recursive: true, force: true });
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
