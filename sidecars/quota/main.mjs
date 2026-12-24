import { readFileSync } from 'node:fs';
import { installationPaths } from '../../lib/paths.mjs';
import { createSettingsStore } from '../../lib/settings-store.mjs';
import { createRelaunchController, detectAntigravityVersion } from '../../lib/launcher-control.mjs';
import { createCdpInjector } from '../../lib/cdp-injector.mjs';
import { startSidecarPanel } from '../../lib/sidecar-panel.mjs';

const PLUGIN_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

async function main() {
  const paths = installationPaths();
  const appVersion = detectAntigravityVersion();
  const settingsStore = createSettingsStore(paths.settingsFile);
  const relaunchController = createRelaunchController({ stateFile: paths.relaunchStateFile });
  const injector = createCdpInjector({
    version: PLUGIN_VERSION,
    settingsStore,
    relaunchController,
    appVersion
  });

  const getStatus = () => ({
    version: PLUGIN_VERSION,
    settings: settingsStore.get(),
    health: injector.getHealth()
  });

  const panel = await startSidecarPanel({
    version: PLUGIN_VERSION,
    getStatus,
    onUpdateSettings: patch => {
      settingsStore.update(patch);
      return getStatus();
    },
    onRelaunch: () => relaunchController.triggerManualRelaunch(),
    onRecheck: async () => {
      await injector.recheck();
      return getStatus();
    }
  });

  injector.start();

  const shutdown = async () => {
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
