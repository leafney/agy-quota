import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearContextCache,
  extractConversationIdFromPathname,
  inferContextWindowLimit,
  readConversationContextUsage
} from '../lib/context-reader.mjs';

test('extractConversationIdFromPathname extracts valid conversation ids', () => {
  assert.equal(extractConversationIdFromPathname('/c/abc-123_def'), 'abc-123_def');
  assert.equal(extractConversationIdFromPathname('/c/first-id+second-id?foo=1'), 'first-id');
  assert.equal(extractConversationIdFromPathname('/settings'), '');
  assert.equal(extractConversationIdFromPathname('/c/../escape'), '');
});

test('inferContextWindowLimit maps model families with accurate capacities', () => {
  assert.equal(inferContextWindowLimit('gemini-4-neon-high'), 512_000);
  assert.equal(inferContextWindowLimit('gemini-4-carbon-medium'), 512_000);
  assert.equal(inferContextWindowLimit('gemini-2.5-pro'), 1_000_000);
  assert.equal(inferContextWindowLimit('claude-sonnet-4'), 200_000);
  assert.equal(inferContextWindowLimit('gpt-5'), 200_000);
});

test('readConversationContextUsage parses latest usage, compactions, cache split, and ignores CHECKPOINT usage', () => {
  clearContextCache();
  const brainDir = mkdtempSync(join(tmpdir(), 'agy-quota-brain-'));
  try {
    const cid = 'conv-test-001';
    const logDir = join(brainDir, cid, '.system_generated', 'logs');
    mkdirSync(logDir, { recursive: true });
    writeFileSync(join(logDir, 'transcript.jsonl'), [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'hi' }),
      JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 100000, cache_read_tokens: 50000, output_tokens: 300 }),
      JSON.stringify({ step_index: 2, type: 'CHECKPOINT', input_tokens: 999999, cache_read_tokens: 0, content: '# Resuming from a compaction' }),
      JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 2700, cache_read_tokens: 206400, output_tokens: 500 })
    ].join('\n') + '\n', 'utf8');

    const usage = readConversationContextUsage(cid, { brainDir });
    assert.ok(usage);
    assert.equal(usage.usedTokens, 209100);
    assert.equal(usage.maxTokens, 512_000);
    assert.equal(usage.freeTokens, 512_000 - 209100);
    assert.equal(usage.compactions, 1);
    assert.equal(Number((usage.usedFraction * 100).toFixed(1)), 40.8);
    assert.equal(Number((usage.cacheHitFraction * 100).toFixed(1)), 98.7);
    assert.equal(Number((usage.newInputFraction * 100).toFixed(1)), 1.3);
  } finally {
    rmSync(brainDir, { recursive: true, force: true });
  }
});
