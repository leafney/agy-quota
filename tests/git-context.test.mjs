import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearGitContextCache,
  fileUriToLocalPath,
  inspectWorkspaceGit,
  isValidBranchName,
  listGitBranches,
  switchGitBranch
} from '../lib/git-context.mjs';

test('fileUriToLocalPath and isValidBranchName validate inputs safely', () => {
  assert.equal(fileUriToLocalPath('file:///Users/test/my%20repo'), '/Users/test/my repo');
  assert.equal(fileUriToLocalPath('/tmp/project'), '/tmp/project');
  assert.equal(fileUriToLocalPath('C:\\Users\\demo\\project'), 'C:\\Users\\demo\\project');
  assert.equal(fileUriToLocalPath('https://example.com'), '');

  assert.equal(isValidBranchName('main'), true);
  assert.equal(isValidBranchName('feat/ui-bar'), true);
  assert.equal(isValidBranchName('-bad-flag'), false);
  assert.equal(isValidBranchName('bad..name'), false);
  assert.equal(isValidBranchName('bad name'), false);
});

test('inspectWorkspaceGit, listGitBranches, and switchGitBranch work on a real git repo', async () => {
  clearGitContextCache();
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-git-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: dir, stdio: 'ignore' });
    writeFileSync(join(dir, 'README.md'), '# hello\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['branch', 'feat/demo'], { cwd: dir, stdio: 'ignore' });

    const clean = await inspectWorkspaceGit(`file://${dir}`, { force: true });
    assert.equal(clean.isGitRepo, true);
    assert.equal(clean.branch, 'main');
    assert.equal(clean.dirty, false);

    // Modify file -> dirty becomes true
    writeFileSync(join(dir, 'README.md'), '# changed\n', 'utf8');
    const dirty = await inspectWorkspaceGit(dir, { force: true });
    assert.equal(dirty.dirty, true);

    const listRes = await listGitBranches(dir);
    assert.equal(listRes.ok, true);
    assert.deepEqual(
      listRes.branches.map(b => b.name).sort(),
      ['feat/demo', 'main']
    );

    const badSwitch = await switchGitBranch(dir, '--force');
    assert.equal(badSwitch.ok, false);

    const switched = await switchGitBranch(dir, 'feat/demo');
    assert.equal(switched.ok, true);
    assert.equal(switched.context.branch, 'feat/demo');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
