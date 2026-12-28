import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareSemver, parseSemver } from '../lib/update-manager.mjs';

export function readVersionManifests(rootDir) {
  const root = resolve(rootDir);
  const pkgPath = join(root, 'package.json');
  const pluginPath = join(root, 'plugin.json');
  const sidecarPath = join(root, 'sidecars', 'quota', 'sidecar.json');

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const plugin = JSON.parse(readFileSync(pluginPath, 'utf8'));
  const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8'));

  return {
    pkgPath,
    pluginPath,
    sidecarPath,
    pkgVersion: String(pkg?.version || ''),
    pluginVersion: String(plugin?.version || ''),
    sidecarVersion: String(sidecar?.env?.AGY_QUOTA_VERSION || '')
  };
}

export function checkVersionParity(rootDir, expectedVersion = '') {
  const info = readVersionManifests(rootDir);
  const errors = [];
  const base = parseSemver(info.pkgVersion);
  if (!base) {
    errors.push(`Invalid package.json version: ${info.pkgVersion}`);
  }
  if (info.pluginVersion !== info.pkgVersion) {
    errors.push(`plugin.json version (${info.pluginVersion}) does not match package.json (${info.pkgVersion})`);
  }
  if (info.sidecarVersion !== info.pkgVersion) {
    errors.push(`sidecars/quota/sidecar.json AGY_QUOTA_VERSION (${info.sidecarVersion}) does not match package.json (${info.pkgVersion})`);
  }
  if (expectedVersion) {
    const exp = parseSemver(expectedVersion);
    if (!exp) {
      errors.push(`Invalid expected version/tag: ${expectedVersion}`);
    } else if (base && exp.normalized !== base.normalized) {
      errors.push(`Expected version ${exp.normalized} does not match manifest version ${base.normalized}`);
    }
  }
  return {
    ok: errors.length === 0,
    version: base ? base.normalized : info.pkgVersion,
    errors,
    info
  };
}

export function bumpVersionFiles(rootDir, nextRawVersion) {
  const parsed = parseSemver(nextRawVersion);
  if (!parsed) {
    throw new Error(`Invalid semantic version: ${nextRawVersion} (expected format: X.Y.Z or vX.Y.Z)`);
  }
  const version = parsed.normalized;
  const root = resolve(rootDir);

  const pkgPath = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  pkg.version = version;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  const pluginPath = join(root, 'plugin.json');
  const plugin = JSON.parse(readFileSync(pluginPath, 'utf8'));
  plugin.version = version;
  writeFileSync(pluginPath, `${JSON.stringify(plugin, null, 2)}\n`, 'utf8');

  const sidecarPath = join(root, 'sidecars', 'quota', 'sidecar.json');
  const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8'));
  sidecar.env = sidecar.env && typeof sidecar.env === 'object' ? sidecar.env : {};
  sidecar.env.AGY_QUOTA_VERSION = version;
  writeFileSync(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`, 'utf8');

  return { version, updatedFiles: [pkgPath, pluginPath, sidecarPath] };
}

export function bumpVersionIfNewer(rootDir, nextRawVersion) {
  const parsed = parseSemver(nextRawVersion);
  if (!parsed) {
    throw new Error(`Invalid semantic version: ${nextRawVersion} (expected format: X.Y.Z or vX.Y.Z)`);
  }
  const current = readVersionManifests(rootDir);
  const cmp = compareSemver(parsed.normalized, current.pkgVersion);
  const alreadySynced = cmp === 0
    && current.pluginVersion === parsed.normalized
    && current.sidecarVersion === parsed.normalized;
  if (cmp < 0 || alreadySynced) {
    return { updated: false, version: current.pkgVersion, targetVersion: parsed.normalized };
  }
  const res = bumpVersionFiles(rootDir, parsed.normalized);
  return { updated: true, ...res };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const expected = args.find(a => a !== '--check') || '';
    const res = checkVersionParity(rootDir, expected);
    if (!res.ok) {
      for (const e of res.errors) console.error(`Error: ${e}`);
      process.exit(1);
    }
    console.log(`Version parity OK: v${res.version}`);
  } else if (args.includes('--if-newer')) {
    const nextVersion = args.find(a => a !== '--if-newer') || '';
    if (!nextVersion) {
      console.error('Usage: node scripts/version-bump.mjs --if-newer <vX.Y.Z>');
      process.exit(1);
    }
    const res = bumpVersionIfNewer(rootDir, nextVersion);
    if (res.updated) {
      console.log(`Synced version to ${res.version}`);
    } else {
      console.log(`Skipped sync: current v${res.version} is already >= v${res.targetVersion}`);
    }
  } else {
    const nextVersion = args[0];
    if (!nextVersion) {
      console.error('Usage: node scripts/version-bump.mjs <X.Y.Z> | --if-newer <vX.Y.Z> | --check [vX.Y.Z]');
      process.exit(1);
    }
    const res = bumpVersionFiles(rootDir, nextVersion);
    console.log(`Updated version to ${res.version} in:`);
    for (const file of res.updatedFiles) console.log(`  - ${file}`);
  }
}
