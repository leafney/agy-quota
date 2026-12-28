import { execFileSync } from 'node:child_process';
import { compareSemver, parseSemver } from './update-manager.mjs';

const SECTIONS = Object.freeze([
  { key: 'features', title: 'Features', types: new Set(['feat', 'feature']) },
  { key: 'fixes', title: 'Bug Fixes', types: new Set(['fix', 'bugfix']) },
  { key: 'improvements', title: 'Improvements', types: new Set(['perf', 'refactor', 'style']) },
  { key: 'docs', title: 'Documentation', types: new Set(['docs', 'doc']) },
  { key: 'other', title: 'Other Changes', types: new Set(['chore', 'ci', 'build', 'test', 'revert']) }
]);

const SHORT_SHA_PREFIX_RE = /^[a-f0-9]{7,40}\s+/i;
const SHORT_SHA_SUFFIX_RE = /\s*\([a-f0-9]{7,40}\)\s*$/i;
const CONVENTIONAL_RE = /^([a-zA-Z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;

export function parseConventionalCommit(rawSubject) {
  let cleaned = String(rawSubject || '').trim();
  if (!cleaned) return null;
  cleaned = cleaned.replace(SHORT_SHA_PREFIX_RE, '').replace(SHORT_SHA_SUFFIX_RE, '').trim();
  if (!cleaned) return null;

  const match = cleaned.match(CONVENTIONAL_RE);
  if (!match) {
    return {
      type: 'other',
      scope: '',
      breaking: false,
      description: cleaned,
      section: 'other'
    };
  }

  const type = match[1].toLowerCase();
  const scope = (match[2] || '').trim();
  const breaking = Boolean(match[3]);
  const description = match[4].trim();
  const sectionEntry = SECTIONS.find(s => s.types.has(type));
  return {
    type,
    scope,
    breaking,
    description,
    section: sectionEntry ? sectionEntry.key : 'other'
  };
}

export function buildReleaseNotes(commitSubjects = []) {
  const buckets = new Map(SECTIONS.map(s => [s.key, []]));
  const seen = new Set();

  for (const subject of Array.isArray(commitSubjects) ? commitSubjects : []) {
    const parsed = parseConventionalCommit(subject);
    if (!parsed || !parsed.description) continue;
    if (parsed.type === 'chore' && parsed.scope.toLowerCase() === 'release') continue;
    const item = parsed.scope
      ? `- **${parsed.scope}**: ${parsed.description}`
      : `- ${parsed.description}`;
    const dedupeKey = `${parsed.section}|${item}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    buckets.get(parsed.section).push(item);
  }

  const blocks = [];
  for (const section of SECTIONS) {
    const items = buckets.get(section.key);
    if (!items.length) continue;
    blocks.push(`### ${section.title}\n\n${items.join('\n')}`);
  }

  if (!blocks.length) {
    return '### Other Changes\n\n- Maintenance release.\n';
  }
  return `${blocks.join('\n\n')}\n`;
}

export function findPreviousSemverTag(tags = [], currentTag = '') {
  const currentSemver = currentTag ? parseSemver(currentTag) : null;
  const parsedTags = (Array.isArray(tags) ? tags : [])
    .map(t => ({ tag: String(t || '').trim(), semver: parseSemver(t) }))
    .filter(item => item.tag && item.semver);

  const candidates = parsedTags.filter(item => {
    if (!currentSemver) return true;
    return compareSemver(item.semver.normalized, currentSemver.normalized) < 0;
  });

  candidates.sort((a, b) => compareSemver(b.semver.normalized, a.semver.normalized));
  return candidates[0]?.tag || '';
}

export function collectCommitsSincePreviousTag({ cwd = process.cwd(), currentTag = '' } = {}) {
  let allTags = [];
  try {
    const rawTags = execFileSync('git', ['tag', '--list'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    allTags = rawTags.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch {
    allTags = [];
  }

  const previousTag = findPreviousSemverTag(allTags, currentTag);
  const range = previousTag ? `${previousTag}..HEAD` : 'HEAD';
  let subjects = [];
  try {
    const out = execFileSync('git', ['log', range, '--no-merges', '--pretty=format:%s'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    subjects = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch {
    subjects = [];
  }
  return { previousTag, subjects };
}
