import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ID } from '../lib/paths.mjs';
import { COPY_ITEMS } from '../lib/plugin-lifecycle.mjs';
import { buildReleaseNotes, collectCommitsSincePreviousTag } from '../lib/release-notes.mjs';
import { createTarGzFromDir, createZipFromDir } from '../lib/tar-archive.mjs';
import { parseSemver } from '../lib/update-manager.mjs';
import { bumpVersionFiles } from './version-bump.mjs';

const RELEASE_EXTRA_ITEMS = ['README.md', 'README_ZH.md'];

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function buildReleaseArtifacts({
  rootDir,
  outDir,
  tag = '',
  repo = 'leafney/agy-quota',
  commitSubjects = null,
  publishedAt = new Date().toISOString()
} = {}) {
  const absRoot = resolve(rootDir);
  const pkg = JSON.parse(readFileSync(join(absRoot, 'package.json'), 'utf8'));
  const targetSemver = parseSemver(tag || pkg?.version);
  if (!targetSemver) {
    throw new Error(`Invalid release version/tag: ${tag || pkg?.version}`);
  }

  const version = targetSemver.normalized;
  const normalizedTag = `v${version}`;
  const absOut = resolve(outDir || join(absRoot, 'dist'));
  mkdirSync(absOut, { recursive: true });

  const stageRoot = mkdtempSync(join(tmpdir(), 'agy-quota-release-stage-'));
  try {
    const bundleItems = [...COPY_ITEMS, ...RELEASE_EXTRA_ITEMS];
    for (const item of bundleItems) {
      const from = join(absRoot, item);
      if (!existsSync(from)) continue;
      cpSync(from, join(stageRoot, item), { recursive: true });
    }

    // Stamp tag version ONLY inside the ephemeral release staging directory;
    // source repository files remain completely untouched.
    bumpVersionFiles(stageRoot, version);

    const prefix = `${PLUGIN_ID}-${normalizedTag}`;
    const tarballName = `${PLUGIN_ID}-${normalizedTag}.tar.gz`;
    const zipName = `${PLUGIN_ID}-${normalizedTag}.zip`;
    const tarballPath = join(absOut, tarballName);
    const zipPath = join(absOut, zipName);

    const tarBuf = createTarGzFromDir(stageRoot, tarballPath, { prefix });
    const zipBuf = createZipFromDir(stageRoot, zipPath, { prefix });
    const tarSha = sha256Hex(tarBuf);
    const zipSha = sha256Hex(zipBuf);

    const checksumsPath = join(absOut, 'SHA256SUMS.txt');
    writeFileSync(checksumsPath, `${tarSha}  ${tarballName}\n${zipSha}  ${zipName}\n`, 'utf8');

    const baseDownload = `https://github.com/${repo}/releases/download/${normalizedTag}`;
    const manifest = {
      id: PLUGIN_ID,
      version,
      tag: normalizedTag,
      publishedAt,
      releaseUrl: `https://github.com/${repo}/releases/tag/${normalizedTag}`,
      assets: {
        tarball: {
          name: tarballName,
          url: `${baseDownload}/${tarballName}`,
          sha256: tarSha
        },
        zip: {
          name: zipName,
          url: `${baseDownload}/${zipName}`,
          sha256: zipSha
        }
      }
    };
    const manifestPath = join(absOut, 'latest.json');
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const subjects = Array.isArray(commitSubjects)
      ? commitSubjects
      : collectCommitsSincePreviousTag({ cwd: absRoot, currentTag: normalizedTag }).subjects;
    const notes = buildReleaseNotes(subjects);
    const notesPath = join(absOut, 'RELEASE_NOTES.md');
    writeFileSync(notesPath, notes, 'utf8');

    return {
      version,
      tag: normalizedTag,
      outDir: absOut,
      tarballPath,
      zipPath,
      checksumsPath,
      manifestPath,
      notesPath,
      manifest,
      notes
    };
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const args = process.argv.slice(2);
  const getArg = flag => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? (args[idx + 1] || '') : '';
  };
  const tag = getArg('--tag');
  const outDir = getArg('--out-dir') || join(rootDir, 'dist');
  const repo = getArg('--repo') || 'leafney/agy-quota';

  const result = buildReleaseArtifacts({ rootDir, outDir, tag, repo });
  console.log(`Built release ${result.tag} in ${result.outDir}:`);
  console.log(`  - ${result.tarballPath}`);
  console.log(`  - ${result.zipPath}`);
  console.log(`  - ${result.checksumsPath}`);
  console.log(`  - ${result.manifestPath}`);
  console.log(`  - ${result.notesPath}`);
}
