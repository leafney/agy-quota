import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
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

test('inferContextWindowLimit maps common model families', () => {
  assert.equal(inferContextWindowLimit('gemini-4-neon-medium'), 1_000_000);
  assert.equal(inferContextWindowLimit('claude-sonnet-4'), 200_000);
  assert.equal(inferContextWindowLimit('gpt-5'), 200_000);
});

test('readConversationContextUsage reads latest model token usage from transcript.jsonl', () => {
  const brainDir = mkdtempSync(join(tmpdir(), 'agy-quota-brain-'));
  try {
    const cid = 'conv-test-001';
    const logDir = join(brainDir, cid, '.system_generated', 'logs');
    mkdirSync(logDir, { recursive: true });
    writeFileSync(join(logDir, 'transcript.jsonl'), [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'hi' }),
      JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-medium', input_tokens: 12000, cache_read_tokens: 4000, output_tokens: 300 }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-medium', input_tokens: 25000, cache_read_tokens: 58000, output_tokens: 500 })
    ].join('\n') + '\n', 'utf8');

    const usage = readConversationContextUsage(cid, { brainDir });
    assert.ok(usage);
    assert.equal(usage.usedTokens, 83000);
    assert.equal(usage.maxTokens, 1_000_000);
    assert.equal(Number((usage.usedFraction * 100).toFixed(1)), 8.3);
    assert.equal(usage.inputTokens, 25000);
    assert.equal(usage.cacheReadTokens, 58000);
  } finally {
    rmSync(brainDir, { recursive: true, force: true });
  }
});
