import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

function parseSimpleSemver(raw) {
  const m = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), normalized: `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` };
}

function compareSimpleSemver(a, b) {
  const pa = parseSimpleSemver(a);
  const pb = parseSimpleSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return 0;
}

function resolveInstallVersion(srcDir, fallbackVersion) {
  let version = String(fallbackVersion || '');
  if (!existsSync(join(srcDir, '.git'))) return version;
  try {
    const out = execFileSync('git', ['tag', '--merged', 'HEAD', '--list'], {
      cwd: srcDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const tags = out.split(/\r?\n/).map(s => parseSimpleSemver(s)).filter(Boolean);
    for (const t of tags) {
      if (compareSimpleSemver(t.normalized, version) > 0) {
        version = t.normalized;
      }
    }
  } catch {}
  return version;
}

function stampInstalledVersion(targetDir, version) {
  const pkgPath = join(targetDir, 'package.json');
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (pkg.version !== version) {
      pkg.version = version;
      writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    }
  }
  const pluginPath = join(targetDir, 'plugin.json');
  if (existsSync(pluginPath)) {
    const plugin = JSON.parse(readFileSync(pluginPath, 'utf8'));
    if (plugin.version !== version) {
      plugin.version = version;
      writeFileSync(pluginPath, `${JSON.stringify(plugin, null, 2)}\n`, 'utf8');
    }
  }
  const sidecarPath = join(targetDir, 'sidecars', 'quota', 'sidecar.json');
  if (existsSync(sidecarPath)) {
    const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8'));
    sidecar.env = sidecar.env && typeof sidecar.env === 'object' ? sidecar.env : {};
    if (sidecar.env.AGY_QUOTA_VERSION !== version) {
      sidecar.env.AGY_QUOTA_VERSION = version;
      writeFileSync(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`, 'utf8');
    }
  }
}

export function installPlugin({ source, home } = {}) {
  const srcDir = resolve(source);
  const pkg = JSON.parse(readFileSync(join(srcDir, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(srcDir, 'plugin.json'), 'utf8'));
  if (manifest?.name !== PLUGIN_ID) {
    throw new Error(`Unexpected plugin manifest name: ${manifest?.name}`);
  }
  const effectiveVersion = resolveInstallVersion(srcDir, pkg.version);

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

    if (effectiveVersion !== pkg.version) {
      stampInstalledVersion(stagingDir, effectiveVersion);
    }

    atomicWriteJson(join(stagingDir, '.agy-install.json'), {
      id: PLUGIN_ID,
      version: effectiveVersion,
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
    version: effectiveVersion,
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
