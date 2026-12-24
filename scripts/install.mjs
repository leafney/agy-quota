import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPlugin } from '../lib/plugin-lifecycle.mjs';
import { buildManualLaunchCommand } from '../lib/launcher-control.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('Node.js 22.13 or higher is required.');
  process.exit(1);
}

const args = process.argv.slice(2);
const homeIdx = args.indexOf('--home');
const home = homeIdx >= 0 ? args[homeIdx + 1] : undefined;
const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const result = installPlugin({ source, home });
if (args.includes('--json')) {
  console.log(JSON.stringify(result));
} else {
  console.log(`Installed ${result.id} v${result.version} to ${result.installedDir}`);
  console.log('Restart Antigravity to load the plugin (running client was not closed).');
  console.log(`Zero-relaunch start command: ${buildManualLaunchCommand()}`);
}
