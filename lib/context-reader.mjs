import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const SAFE_CONV_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/;
const CACHE_LIMIT = 64;
const parseCache = new Map();

export function inferContextWindowLimit(modelName = '') {
  const lower = String(modelName || '').toLowerCase();
  if (/neon|carbon|hydrogen|helium|argon/.test(lower)) return 512_000;
  if (/claude/.test(lower)) return 200_000;
  if (/gpt-5|o1|o3|o4/.test(lower)) return 200_000;
  if (/gpt-4/.test(lower)) return 128_000;
  if (/gemini/.test(lower)) return 1_000_000;
  return 512_000;
}

export function extractConversationIdFromPathname(pathname = '') {
  const match = String(pathname || '').match(/^\/c\/([^/?#]+)/);
  if (!match) return '';
  const first = match[1].split('+')[0];
  try {
    const decoded = decodeURIComponent(first);
    return SAFE_CONV_ID_RE.test(decoded) ? decoded : '';
  } catch {
    return '';
  }
}

function parseTranscriptText(conversationId, text) {
  const lines = text.split('\n');
  let checkpointCount = 0;
  let dropCompactions = 0;
  let prevUsed = 0;
  let latest = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw[0] !== '{') continue;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      continue;
    }

    if (entry.type === 'CHECKPOINT') {
      checkpointCount += 1;
      continue;
    }

    const inputTokens = Number(entry?.input_tokens);
    const cacheReadTokens = Number(entry?.cache_read_tokens || 0);
    const outputTokens = Number(entry?.output_tokens || 0);
    if (!Number.isFinite(inputTokens) || (inputTokens <= 0 && cacheReadTokens <= 0)) continue;

    const cleanInput = Math.max(0, Math.round(inputTokens));
    const cleanCache = Math.max(0, Math.round(Number.isFinite(cacheReadTokens) ? cacheReadTokens : 0));
    const cleanOutput = Math.max(0, Math.round(Number.isFinite(outputTokens) ? outputTokens : 0));
    const usedTokens = cleanInput + cleanCache;

    if (prevUsed > 0 && usedTokens < prevUsed * 0.72 && (prevUsed - usedTokens) > 30_000) {
      dropCompactions += 1;
    }
    prevUsed = usedTokens;

    latest = {
      model: typeof entry.model === 'string' ? entry.model : (latest?.model || ''),
      usedTokens,
      inputTokens: cleanInput,
      cacheReadTokens: cleanCache,
      outputTokens: cleanOutput
    };
  }

  if (!latest) return null;

  const maxTokens = inferContextWindowLimit(latest.model);
  const usedTokens = latest.usedTokens;
  const freeTokens = Math.max(0, maxTokens - usedTokens);
  const usedFraction = Math.max(0, Math.min(1, usedTokens / maxTokens));
  const freeFraction = Math.max(0, Math.min(1, freeTokens / maxTokens));
  const stepTotal = latest.cacheReadTokens + latest.inputTokens;
  const cacheHitFraction = stepTotal > 0 ? latest.cacheReadTokens / stepTotal : 0;
  const newInputFraction = stepTotal > 0 ? latest.inputTokens / stepTotal : 0;
  const compactions = Math.max(checkpointCount, dropCompactions);

  return {
    conversationId,
    model: latest.model,
    usedTokens,
    maxTokens,
    freeTokens,
    usedFraction,
    freeFraction,
    inputTokens: latest.inputTokens,
    cacheReadTokens: latest.cacheReadTokens,
    outputTokens: latest.outputTokens,
    cacheHitFraction,
    newInputFraction,
    compactions
  };
}

export function clearContextCache() {
  parseCache.clear();
}

export function readConversationContextUsage(conversationId, {
  brainDir = join(homedir(), '.gemini', 'antigravity', 'brain')
} = {}) {
  if (!conversationId || !SAFE_CONV_ID_RE.test(conversationId)) return null;
  const transcriptPath = join(brainDir, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!existsSync(transcriptPath)) return null;

  let stat;
  try {
    stat = statSync(transcriptPath);
  } catch {
    return null;
  }
  if (!stat.size) return null;

  const cacheKey = transcriptPath;
  const stamp = `${stat.size}:${stat.mtimeMs}`;
  const cached = parseCache.get(cacheKey);
  if (cached && cached.stamp === stamp) {
    return cached.value;
  }

  let text;
  try {
    text = readFileSync(transcriptPath, 'utf8');
  } catch {
    return null;
  }

  const value = parseTranscriptText(conversationId, text);
  if (parseCache.size >= CACHE_LIMIT) {
    const oldestKey = parseCache.keys().next().value;
    if (oldestKey !== undefined) parseCache.delete(oldestKey);
  }
  parseCache.set(cacheKey, { stamp, value });
  return value;
}
