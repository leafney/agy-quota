import { readFileSync } from 'node:fs';
import { installationPaths } from '../../lib/paths.mjs';
import { createSettingsStore } from '../../lib/settings-store.mjs';
import { createDailyQuotaStore } from '../../lib/daily-quota-store.mjs';
import {
  buildManualLaunchCommand,
  createRelaunchController,
  detectAntigravityAppPath,
  detectAntigravityVersion,
  syncWindowsDesktopShortcut
} from '../../lib/launcher-control.mjs';
import { createCdpInjector } from '../../lib/cdp-injector.mjs';
import { startSidecarPanel } from '../../lib/sidecar-panel.mjs';
import { createUpdateManager } from '../../lib/update-manager.mjs';

const PLUGIN_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

async function main() {
  const paths = installationPaths();
  const appPath = detectAntigravityAppPath();
  const appVersion = detectAntigravityVersion({ appPath });
  const launchCommand = buildManualLaunchCommand({ appPath });
  const settingsStore = createSettingsStore(paths.settingsFile);
  const dailyQuotaStore = createDailyQuotaStore(paths.dailyQuotaStateFile);
  const relaunchController = createRelaunchController({
    stateFile: paths.relaunchStateFile,
    appPath
  });
  const updateManager = createUpdateManager({
    currentVersion: PLUGIN_VERSION,
    stateFile: paths.updateStateFile,
    settingsStore
  });
  const injector = createCdpInjector({
    version: PLUGIN_VERSION,
    settingsStore,
    dailyQuotaStore,
    relaunchController,
    updateManager,
    appVersion
  });

  const getStatus = () => ({
    version: PLUGIN_VERSION,
    settings: settingsStore.get(),
    health: injector.getHealth(),
    update: updateManager.getState()
  });

  const panel = await startSidecarPanel({
    version: PLUGIN_VERSION,
    platform: process.platform,
    launchCommand,
    getStatus,
    onUpdateSettings: patch => {
      if (patch && typeof patch.windowsDesktopShortcutEnabled === 'boolean') {
        const shortcutResult = syncWindowsDesktopShortcut({
          enabled: patch.windowsDesktopShortcutEnabled,
          appPath
        });
        if (!shortcutResult.ok && patch.windowsDesktopShortcutEnabled) {
          settingsStore.update({ ...patch, windowsDesktopShortcutEnabled: false });
          return { ...getStatus(), shortcutResult };
        }
        settingsStore.update(patch);
        return { ...getStatus(), shortcutResult };
      }
      settingsStore.update(patch);
      return getStatus();
    },
    onRelaunch: () => relaunchController.triggerManualRelaunch(),
    onRecheck: async () => {
      await injector.recheck();
      return getStatus();
    },
    onCheckUpdate: async () => {
      await updateManager.checkForUpdates({ manual: true });
      return getStatus();
    },
    onApplyUpdate: async () => {
      await updateManager.applyUpdate();
      return getStatus();
    },
    onDismissUpdate: () => {
      updateManager.dismissUpdate();
      return getStatus();
    }
  });

  injector.start();
  updateManager.start();

  const shutdown = async () => {
    updateManager.stop();
    await injector.stop();
    await panel.close();
    process.exit(0);
  };

  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
}

main().catch(err => {
  console.error('[agy-quota] fatal error:', err);
  process.exit(1);
});
