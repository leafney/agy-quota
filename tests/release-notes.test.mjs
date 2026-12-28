import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReleaseNotes, findPreviousSemverTag, parseConventionalCommit } from '../lib/release-notes.mjs';
import { extractTarGz } from '../lib/tar-archive.mjs';
import { parseUpdateManifest } from '../lib/update-manager.mjs';
import { buildReleaseArtifacts } from '../scripts/build-release.mjs';
import { bumpVersionFiles, bumpVersionIfNewer, checkVersionParity } from '../scripts/version-bump.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('parseConventionalCommit and buildReleaseNotes categorize commits without short SHAs', () => {
  const parsed = parseConventionalCommit('feat(update): 实现跨平台自动更新检测');
  assert.equal(parsed.type, 'feat');
  assert.equal(parsed.scope, 'update');
  assert.equal(parsed.section, 'features');

  const notes = buildReleaseNotes([
    'e5769d5 fix(quota): 修复额度自动刷新被旧缓存覆盖问题',
    'feat(update): 实现跨平台自动更新检测 (82430e2)',
    'style(git): 优化输入框顶部目录分支栏',
    'docs(readme): 重构中英文说明文档',
    'chore(ci): 新增标签触发发布流水线',
    'chore(release): 自动同步发布版本号',
    '普通提交说明'
  ]);

  assert.match(notes, /### Features[\s\S]*- \*\*update\*\*: 实现跨平台自动更新检测/);
  assert.match(notes, /### Bug Fixes[\s\S]*- \*\*quota\*\*: 修复额度自动刷新被旧缓存覆盖问题/);
  assert.match(notes, /### Improvements[\s\S]*- \*\*git\*\*: 优化输入框顶部目录分支栏/);
  assert.match(notes, /### Documentation[\s\S]*- \*\*readme\*\*: 重构中英文说明文档/);
  assert.match(notes, /### Other Changes[\s\S]*- \*\*ci\*\*: 新增标签触发发布流水线/);
  assert.match(notes, /- 普通提交说明/);
  // Automated release version-sync commits and short SHAs must be excluded
  assert.doesNotMatch(notes, /自动同步发布版本号/);
  assert.doesNotMatch(notes, /e5769d5/);
  assert.doesNotMatch(notes, /82430e2/);

  assert.match(buildReleaseNotes([]), /Maintenance release/);
});

test('findPreviousSemverTag finds the highest semver tag strictly below currentTag', () => {
  const tags = ['v1.0.0', 'v1.1.0', 'v1.2.0', 'v1.10.0', 'non-semver-tag'];
  assert.equal(findPreviousSemverTag(tags, 'v1.10.0'), 'v1.2.0');
  assert.equal(findPreviousSemverTag(tags, 'v1.2.0'), 'v1.1.0');
  assert.equal(findPreviousSemverTag(tags, 'v1.0.0'), '');
});

test('version-bump and build-release produce valid cross-platform release bundle and latest.json', () => {
  const work = mkdtempSync(join(tmpdir(), 'agy-release-test-'));
  try {
    const repoCopy = join(work, 'repo');
    mkdirSync(repoCopy, { recursive: true });
    for (const item of [
      'package.json',
      'plugin.json',
      'README.md',
      'README_ZH.md',
      'assets',
      'lib',
      'sidecars',
      'scripts',
      'install.sh',
      'uninstall.sh',
      'install.cmd',
      'uninstall.cmd',
      'launch-antigravity.sh'
    ]) {
      cpSync(join(REPO_ROOT, item), join(repoCopy, item), { recursive: true });
    }

    const originalPkgVersion = JSON.parse(readFileSync(join(repoCopy, 'package.json'), 'utf8')).version;

    // Building a release for a newer tag stamps ONLY the generated release artifacts,
    // leaving source manifests completely untouched.
    const outDir = join(work, 'dist');
    const rel = buildReleaseArtifacts({
      rootDir: repoCopy,
      outDir,
      tag: 'v9.8.7',
      commitSubjects: [
        'feat(update): 实现自动更新检测',
        'fix(quota): 修复弹窗刷新动效'
      ]
    });

    assert.equal(JSON.parse(readFileSync(join(repoCopy, 'package.json'), 'utf8')).version, originalPkgVersion);
    assert.equal(existsSync(rel.tarballPath), true);
    assert.equal(existsSync(rel.zipPath), true);
    assert.equal(existsSync(rel.checksumsPath), true);
    assert.equal(existsSync(rel.manifestPath), true);
    assert.equal(existsSync(rel.notesPath), true);

    // Manifest passes update-manager's strict GitHub schema validation with tag version
    const manifestJson = JSON.parse(readFileSync(rel.manifestPath, 'utf8'));
    const parsedManifest = parseUpdateManifest(manifestJson);
    assert.equal(parsedManifest.version, '9.8.7');

    // Tarball extracts cleanly with stamped version inside artifacts, excluding tests/docs
    const extractDir = join(work, 'extracted');
    extractTarGz(rel.tarballPath, extractDir);
    const extractedRoot = join(extractDir, 'agy-quota-v9.8.7');
    assert.equal(JSON.parse(readFileSync(join(extractedRoot, 'package.json'), 'utf8')).version, '9.8.7');
    assert.equal(JSON.parse(readFileSync(join(extractedRoot, 'plugin.json'), 'utf8')).version, '9.8.7');
    assert.equal(JSON.parse(readFileSync(join(extractedRoot, 'sidecars', 'quota', 'sidecar.json'), 'utf8')).env.AGY_QUOTA_VERSION, '9.8.7');
    assert.equal(existsSync(join(extractedRoot, 'install.cmd')), true);
    assert.equal(existsSync(join(extractedRoot, 'uninstall.cmd')), true);
    assert.equal(existsSync(join(extractedRoot, 'README.md')), true);
    assert.equal(existsSync(join(extractedRoot, 'tests')), false);
    assert.equal(existsSync(join(extractedRoot, 'docs')), false);

    // Local version-bump helpers still work when invoked explicitly
    const bumped = bumpVersionFiles(repoCopy, 'v1.2.3');
    assert.equal(bumped.version, '1.2.3');
    assert.equal(checkVersionParity(repoCopy, 'v1.2.3').ok, true);
    assert.equal(checkVersionParity(repoCopy, 'v1.9.9').ok, false);
    assert.equal(bumpVersionIfNewer(repoCopy, 'v1.2.0').updated, false);
    assert.equal(bumpVersionIfNewer(repoCopy, 'v1.2.3').updated, false);
    assert.equal(bumpVersionIfNewer(repoCopy, 'v1.2.4').updated, true);
    assert.equal(checkVersionParity(repoCopy, 'v1.2.4').ok, true);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
