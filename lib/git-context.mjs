import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GIT_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 8000;
const CACHE_LIMIT = 64;
const UNSAFE_BRANCH_RE = /[\u0000-\u001f\u007f\s~^:?*\[\\]|\.\.|@\{|\/\//;
const gitCache = new Map();

export function fileUriToLocalPath(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  if (input.startsWith('file://')) {
    try {
      return fileURLToPath(input);
    } catch {
      try {
        const decoded = decodeURIComponent(input.replace(/^file:\/\//, ''));
        return /^\/[a-zA-Z]:[\\/]/.test(decoded) ? decoded.slice(1) : decoded;
      } catch {
        return '';
      }
    }
  }
  if (input.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(input)) return input;
  return '';
}

export function isValidBranchName(name) {
  const clean = String(name || '').trim();
  if (!clean || clean.length > 200) return false;
  if (clean.startsWith('-') || clean.startsWith('/') || clean.endsWith('/') || clean.endsWith('.') || clean.endsWith('.lock')) {
    return false;
  }
  return !UNSAFE_BRANCH_RE.test(clean);
}

function runGit(cwd, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile('git', args, {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    }, (error, stdout, stderr) => {
      if (error) {
        const msg = String(stderr || error.message || 'git command failed').trim();
        rejectPromise(new Error(msg));
        return;
      }
      resolvePromise(String(stdout || ''));
    });
  });
}

export function clearGitContextCache() {
  gitCache.clear();
}

export async function inspectWorkspaceGit(workspaceInput, { force = false } = {}) {
  const localPath = fileUriToLocalPath(workspaceInput);
  if (!localPath) return null;
  let dirPath;
  try {
    dirPath = resolve(localPath);
    if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) return null;
  } catch {
    return null;
  }

  const now = Date.now();
  if (!force) {
    const cached = gitCache.get(dirPath);
    if (cached && now - cached.at < CACHE_TTL_MS) {
      return cached.value;
    }
  }

  const folderName = basename(dirPath) || dirPath;
  let value = {
    workspacePath: dirPath,
    folderName,
    isGitRepo: false,
    repoName: '',
    branch: '',
    detached: false,
    dirty: false
  };

  try {
    const topLevel = (await runGit(dirPath, ['rev-parse', '--show-toplevel'])).trim();
    if (topLevel) {
      const headRef = (await runGit(dirPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      let branch = headRef;
      let detached = false;
      if (headRef === 'HEAD') {
        detached = true;
        branch = (await runGit(dirPath, ['rev-parse', '--short', 'HEAD'])).trim();
      }
      let dirty = false;
      try {
        const statusOut = await runGit(dirPath, ['status', '--porcelain', '--untracked-files=normal']);
        dirty = statusOut.trim().length > 0;
      } catch {}

      value = {
        workspacePath: dirPath,
        folderName,
        isGitRepo: true,
        repoName: basename(topLevel) || folderName,
        branch,
        detached,
        dirty
      };
    }
  } catch {
    // Not a git repository or git unavailable; still return folder info.
  }

  if (gitCache.size >= CACHE_LIMIT && !gitCache.has(dirPath)) {
    const oldest = gitCache.keys().next().value;
    if (oldest !== undefined) gitCache.delete(oldest);
  }
  gitCache.set(dirPath, { at: now, value });
  return value;
}

export async function listGitBranches(workspaceInput) {
  const localPath = fileUriToLocalPath(workspaceInput);
  if (!localPath) return { ok: false, branches: [], error: 'Invalid workspace path' };
  try {
    const out = await runGit(resolve(localPath), [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(HEAD)\t%(refname:short)',
      'refs/heads'
    ]);
    const branches = out
      .split('\n')
      .map(line => line.trimEnd())
      .filter(Boolean)
      .map(line => {
        const [head, name] = line.split('\t');
        return { name: String(name || '').trim(), current: head === '*' };
      })
      .filter(b => b.name);
    return { ok: true, branches };
  } catch (err) {
    return { ok: false, branches: [], error: String(err?.message || err) };
  }
}

export async function switchGitBranch(workspaceInput, branchName) {
  const localPath = fileUriToLocalPath(workspaceInput);
  if (!localPath) return { ok: false, error: 'Invalid workspace path' };
  const cleanBranch = String(branchName || '').trim();
  if (!isValidBranchName(cleanBranch)) {
    return { ok: false, error: 'Invalid branch name' };
  }
  try {
    const dirPath = resolve(localPath);
    await runGit(dirPath, ['checkout', cleanBranch]);
    gitCache.delete(dirPath);
    const context = await inspectWorkspaceGit(dirPath, { force: true });
    return { ok: true, context };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
