import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';

export const PLUGIN_ID = 'agy-quota';

export function antigravityUserDataDir({
  platform = process.platform,
  env = process.env,
  home = homedir()
} = {}) {
  if (env.ANTIGRAVITY_USER_DATA_DIR) return env.ANTIGRAVITY_USER_DATA_DIR;
  const p = platform === 'win32' ? win32 : posix;
  if (platform === 'win32') {
    return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'Antigravity');
  }
  if (platform === 'darwin') {
    return p.join(home, 'Library', 'Application Support', 'Antigravity');
  }
  return p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'Antigravity');
}

export function devToolsPortFile({
  portFile,
  platform = process.platform,
  env = process.env,
  home = homedir()
} = {}) {
  if (portFile) return portFile;
  if (env.ANTIGRAVITY_CDP_PORT_FILE) return env.ANTIGRAVITY_CDP_PORT_FILE;
  if (env.AGY_BROWSER_ACTIVE_PORT_FILE) return env.AGY_BROWSER_ACTIVE_PORT_FILE;
  const p = platform === 'win32' ? win32 : posix;
  return p.join(antigravityUserDataDir({ platform, env, home }), 'DevToolsActivePort');
}

export function devToolsPortFileCandidates({
  portFile,
  platform = process.platform,
  env = process.env,
  home = homedir()
} = {}) {
  const primary = devToolsPortFile({ portFile, platform, env, home });
  const list = [primary];
  if (portFile || env.ANTIGRAVITY_CDP_PORT_FILE || env.AGY_BROWSER_ACTIVE_PORT_FILE) {
    return list;
  }
  if (platform === 'win32') {
    const extras = [
      win32.join(env.APPDATA || win32.join(home, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort'),
      win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), 'Antigravity', 'DevToolsActivePort'),
      win32.join(home, '.gemini', 'antigravity', 'DevToolsActivePort')
    ];
    for (const candidate of extras) {
      if (candidate && !list.some(item => item.toLowerCase() === candidate.toLowerCase())) {
        list.push(candidate);
      }
    }
  }
  return list;
}

export function installationPaths({ home = homedir() } = {}) {
  const root = join(home, '.gemini');
  return {
    home,
    root,
    config: join(root, 'config', 'config.json'),
    pluginsDir: join(root, 'config', 'plugins'),
    installed: join(root, 'config', 'plugins', PLUGIN_ID),
    dataDir: join(root, 'antigravity', 'plugin_data', PLUGIN_ID),
    settingsFile: join(root, 'antigravity', 'plugin_data', PLUGIN_ID, 'settings.json'),
    relaunchStateFile: join(root, 'antigravity', 'plugin_data', PLUGIN_ID, 'relaunch-state.json'),
    updateStateFile: join(root, 'antigravity', 'plugin_data', PLUGIN_ID, 'update-state.json'),
    dailyQuotaStateFile: join(root, 'antigravity', 'plugin_data', PLUGIN_ID, 'daily-quota-state.json')
  };
}
