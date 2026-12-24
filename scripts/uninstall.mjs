import { uninstallPlugin } from '../lib/plugin-lifecycle.mjs';

const args = process.argv.slice(2);
const homeIdx = args.indexOf('--home');
const home = homeIdx >= 0 ? args[homeIdx + 1] : undefined;
const removeData = args.includes('--remove-data');

const result = uninstallPlugin({ home, removeData });
if (args.includes('--json')) {
  console.log(JSON.stringify(result));
} else {
  console.log(`Uninstalled ${result.id} from ${result.removedDir}`);
  console.log('Restart Antigravity to complete cleanup.');
}
