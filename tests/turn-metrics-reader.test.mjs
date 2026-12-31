import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearTurnMetricsCache,
  readConversationTurnMetrics
} from '../lib/turn-metrics-reader.mjs';

function encodeVarint(value) {
  let v = Math.max(0, Math.floor(Number(value) || 0));
  const bytes = [];
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function fieldVarint(fn, val) {
  return Buffer.concat([encodeVarint((fn << 3) | 0), encodeVarint(val)]);
}

function fieldBytes(fn, buf) {
  const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
  return Buffer.concat([encodeVarint((fn << 3) | 2), encodeVarint(payload.length), payload]);
}

function buildGenBlob({
  inTok = 0,
  outTok = 0,
  cacheWrite = 0,
  cacheRead = 0,
  thinkTok = 0,
  respTok = 0,
  maxCtx = 512000,
  ttftSec = 2,
  streamSec = 10,
  stepIdx = 1,
  modelName = 'Gemini Neon (Extra High)'
}) {
  const usage = Buffer.concat([
    fieldVarint(2, inTok),
    fieldVarint(3, outTok),
    ...(cacheWrite ? [fieldVarint(4, cacheWrite)] : []),
    fieldVarint(5, cacheRead),
    fieldVarint(9, thinkTok),
    fieldVarint(10, respTok)
  ]);
  const ctxMeta = fieldVarint(4, maxCtx);
  const chatStart = fieldBytes(10, ctxMeta);
  const ttft = fieldVarint(1, ttftSec);
  const stream = fieldVarint(1, streamSec);
  const chat = Buffer.concat([
    fieldBytes(4, usage),
    fieldBytes(9, chatStart),
    fieldBytes(11, ttft),
    fieldBytes(12, stream),
    fieldBytes(21, modelName)
  ]);
  return Buffer.concat([
    fieldBytes(1, chat),
    fieldBytes(2, encodeVarint(stepIdx))
  ]);
}

test('readConversationTurnMetrics decodes per-turn stats, multi-model breakdowns, and signature caching from SQLite', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-turns-'));
  try {
    clearTurnMetricsCache();
    const cid = '11111111-2222-3333-4444-555555555555';
    const dbPath = join(dir, `${cid}.db`);
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER);
      CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
    `);

    // Turn 1 starts at step 0, single model step at step 1
    db.prepare('INSERT INTO steps (idx, step_type) VALUES (?, ?)').run(0, 14);
    db.prepare('INSERT INTO steps (idx, step_type) VALUES (?, ?)').run(1, 15);
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(
      0,
      buildGenBlob({
        inTok: 4156,
        cacheRead: 308716,
        outTok: 1726,
        thinkTok: 998,
        respTok: 728,
        maxCtx: 512000,
        ttftSec: 9,
        streamSec: 11,
        stepIdx: 1,
        modelName: 'Gemini Neon (XHigh)'
      })
    );

    // Turn 2 starts at step 5, switches from Orchestrator to Gemini Carbon across steps 6 & 7
    db.prepare('INSERT INTO steps (idx, step_type) VALUES (?, ?)').run(5, 14);
    db.prepare('INSERT INTO steps (idx, step_type) VALUES (?, ?)').run(6, 15);
    db.prepare('INSERT INTO steps (idx, step_type) VALUES (?, ?)').run(7, 15);
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(
      1,
      buildGenBlob({
        inTok: 1200,
        cacheRead: 50000,
        outTok: 400,
        thinkTok: 200,
        respTok: 200,
        maxCtx: 512000,
        ttftSec: 1,
        streamSec: 4,
        stepIdx: 6,
        modelName: 'Orchestrator'
      })
    );
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(
      2,
      buildGenBlob({
        inTok: 2000,
        cacheRead: 60000,
        outTok: 1000,
        thinkTok: 400,
        respTok: 600,
        maxCtx: 512000,
        ttftSec: 1,
        streamSec: 5,
        stepIdx: 7,
        modelName: 'Gemini Carbon (High)'
      })
    );
    db.close();

    const first = await readConversationTurnMetrics(cid, { conversationsDir: dir });
    assert.ok(first);
    assert.equal(first.turns.length, 2);

    const t1 = first.turns[0];
    assert.equal(t1.turnIndex, 1);
    assert.equal(t1.startStepIdx, 0);
    assert.equal(t1.endStepIdx, 4);
    assert.equal(t1.steps, 1);
    assert.equal(t1.model, 'Gemini Neon (Extra High)');
    assert.equal(t1.lastCtx, 312872);
    assert.equal(t1.ctxPct, 61);
    assert.equal(t1.outTok, 1726);
    assert.equal(t1.thinkTok, 998);
    assert.equal(t1.respTok, 728);
    assert.equal(t1.cacheRate, '98.7%');
    assert.equal(t1.tps, Math.round(1726 / 11));
    assert.equal(t1.byModel, undefined);

    const t2 = first.turns[1];
    assert.equal(t2.turnIndex, 2);
    assert.equal(t2.steps, 2);
    assert.equal(t2.model, 'Orchestrator → Gemini Carbon (High)');
    assert.equal(Array.isArray(t2.byModel), true);
    assert.equal(t2.byModel.length, 2);
    assert.equal(t2.byModel[0].model, 'Orchestrator');
    assert.equal(t2.byModel[1].model, 'Gemini Carbon (High)');

    // Second call hits cache cleanly
    const cached = await readConversationTurnMetrics(cid, { conversationsDir: dir });
    assert.equal(cached, first);

    // Missing conversation returns null cleanly
    assert.equal(await readConversationTurnMetrics('99999999-9999-9999-9999-999999999999', { conversationsDir: dir }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
