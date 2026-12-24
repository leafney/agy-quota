import { existsSync, openSync, readSync, statSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const TAIL_BYTES = 256 * 1024;
const SAFE_CONV_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/;

export function inferContextWindowLimit(modelName = '') {
  const lower = String(modelName || '').toLowerCase();
  if (/gemini|neon|carbon|helium|hydrogen|argon|orchestrator/.test(lower)) return 1_000_000;
  if (/claude/.test(lower)) return 200_000;
  if (/gpt-5|o1|o3|o4/.test(lower)) return 200_000;
  if (/gpt-4/.test(lower)) return 128_000;
  return 1_000_000;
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

export function readTailLines(filePath, maxBytes = TAIL_BYTES) {
  if (!filePath || !existsSync(filePath)) return [];
  const stat = statSync(filePath);
  if (!stat.size) return [];
  const start = Math.max(0, stat.size - maxBytes);
  const length = stat.size - start;
  const buf = Buffer.allocUnsafe(length);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, buf, 0, length, start);
  } finally {
    closeSync(fd);
  }
  const text = buf.toString('utf8');
  const lines = text.split('\n');
  if (start > 0) lines.shift(); // drop possibly truncated leading line
  return lines;
}

export function readConversationContextUsage(conversationId, {
  brainDir = join(homedir(), '.gemini', 'antigravity', 'brain')
} = {}) {
  if (!conversationId || !SAFE_CONV_ID_RE.test(conversationId)) return null;
  const transcriptPath = join(brainDir, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!existsSync(transcriptPath)) return null;

  let lines;
  try {
    lines = readTailLines(transcriptPath);
  } catch {
    return null;
  }

  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i].trim();
    if (!raw || raw[0] !== '{') continue;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      continue;
    }
    const inputTokens = Number(entry?.input_tokens);
    const cacheReadTokens = Number(entry?.cache_read_tokens || 0);
    const outputTokens = Number(entry?.output_tokens || 0);
    if (!Number.isFinite(inputTokens) || (inputTokens <= 0 && cacheReadTokens <= 0)) continue;

    const usedTokens = Math.max(0, Math.round(inputTokens + (Number.isFinite(cacheReadTokens) ? cacheReadTokens : 0)));
    const model = typeof entry.model === 'string' ? entry.model : '';
    const maxTokens = inferContextWindowLimit(model);
    return {
      conversationId,
      model,
      usedTokens,
      maxTokens,
      usedFraction: Math.max(0, Math.min(1, usedTokens / maxTokens)),
      inputTokens: Math.max(0, Math.round(inputTokens)),
      cacheReadTokens: Math.max(0, Math.round(Number.isFinite(cacheReadTokens) ? cacheReadTokens : 0)),
      outputTokens: Math.max(0, Math.round(Number.isFinite(outputTokens) ? outputTokens : 0))
    };
  }
  return null;
}
