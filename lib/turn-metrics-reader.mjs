import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inferContextWindowLimit } from './context-reader.mjs';

const SAFE_CID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/;
const MIN_STREAM_DUR_SEC = 0.5;
const MAX_SANITY_STREAM_TPS = 1000;
const CACHE_LIMIT = 24;
const turnCache = new Map();

let sqliteLoadPromise = null;
let cachedDatabaseSync = null;

async function getDatabaseSync() {
  if (cachedDatabaseSync) return cachedDatabaseSync;
  if (!sqliteLoadPromise) {
    sqliteLoadPromise = import('node:sqlite')
      .then(mod => {
        cachedDatabaseSync = typeof mod?.DatabaseSync === 'function' ? mod.DatabaseSync : null;
        return cachedDatabaseSync;
      })
      .catch(() => null);
  }
  return sqliteLoadPromise;
}

export function parseProto(buf) {
  let i = 0;
  const out = new Map();
  if (!buf || typeof buf.length !== 'number') return out;
  while (i < buf.length) {
    let tag = 0;
    let shift = 0;
    while (i < buf.length) {
      const b = buf[i++];
      tag |= (b & 0x7f) << shift;
      if (!(b & 0x80)) break;
      shift += 7;
    }
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn <= 0 || fn > 10000) break;
    if (wt === 0) {
      let val = 0;
      let s = 0;
      while (i < buf.length) {
        const b = buf[i++];
        val += (b & 0x7f) * Math.pow(2, s);
        if (!(b & 0x80)) break;
        s += 7;
      }
      out.set(fn, val);
    } else if (wt === 2) {
      let len = 0;
      let s = 0;
      while (i < buf.length) {
        const b = buf[i++];
        len |= (b & 0x7f) << s;
        if (!(b & 0x80)) break;
        s += 7;
      }
      if (len < 0 || i + len > buf.length) break;
      out.set(fn, buf.subarray(i, i + len));
      i += len;
    } else if (wt === 1) {
      if (i + 8 > buf.length) break;
      out.set(fn, buf.subarray(i, i + 8));
      i += 8;
    } else if (wt === 5) {
      if (i + 4 > buf.length) break;
      out.set(fn, buf.subarray(i, i + 4));
      i += 4;
    } else {
      break;
    }
  }
  return out;
}

export function extractMaxStepIdx(raw) {
  if (typeof raw === 'number') return raw >= 0 ? raw : -1;
  if (!raw || typeof raw.length !== 'number' || raw.length === 0) return -1;
  let i = 0;
  let maxVal = -1;
  while (i < raw.length) {
    let val = 0;
    let s = 0;
    while (i < raw.length) {
      const b = raw[i++];
      val += (b & 0x7f) * Math.pow(2, s);
      if (!(b & 0x80)) break;
      s += 7;
    }
    if (val > maxVal) maxVal = val;
  }
  return maxVal;
}

export function formatDisplayModelName(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s
    .replace(/\(\s*(?:x[\s_-]*high|extra[\s_-]*high)\s*\)/gi, '(Extra High)')
    .replace(/\bx[\s_-]*high\b/gi, 'Extra High');
}

export function parseGenMetadataRow(row) {
  const top = parseProto(row?.data);
  const chat = top.has(1) ? parseProto(top.get(1)) : new Map();
  const usage = chat.has(4) ? parseProto(chat.get(4)) : new Map();
  const chatStart = chat.has(9) ? parseProto(chat.get(9)) : new Map();
  const ctxMeta = chatStart.has(10) ? parseProto(chatStart.get(10)) : new Map();
  const ttftMap = chat.has(11) ? parseProto(chat.get(11)) : new Map();
  const streamMap = chat.has(12) ? parseProto(chat.get(12)) : new Map();
  const planner = top.has(3) ? parseProto(top.get(3)) : new Map();

  const inTok = usage.get(2) || 0;
  const outTok = usage.get(3) || 0;
  const cacheWrite = usage.get(4) || 0;
  const cacheRead = usage.get(5) || 0;
  const maxCtx = ctxMeta.get(4) || 0;
  const maxStepIdx = extractMaxStepIdx(top.get(2));
  const thinkTok = usage.get(9) || 0;
  const respTok = usage.get(10) || 0;
  const ttft = (ttftMap.get(1) || 0) + (ttftMap.get(2) || 0) / 1e9;
  const stream = (streamMap.get(1) || 0) + (streamMap.get(2) || 0) / 1e9;
  const rawModelName =
    (chat.has(21) ? Buffer.from(chat.get(21)).toString('utf8').trim() : '') ||
    (chat.has(19) ? Buffer.from(chat.get(19)).toString('utf8').trim() : '') ||
    (planner.has(28) ? Buffer.from(planner.get(28)).toString('utf8').trim() : '');
  const modelName = formatDisplayModelName(rawModelName);

  return {
    idx: Number(row?.idx) || 0,
    inTok,
    outTok,
    cacheWrite,
    cacheRead,
    ctx: inTok + cacheWrite + cacheRead,
    maxCtx,
    maxStepIdx,
    modelName,
    thinkTok,
    respTok,
    ttft,
    stream,
    totDur: ttft + stream
  };
}

export function formatTurnModelName(gens = []) {
  const models = [];
  for (const g of gens) {
    if (g?.modelName && !models.includes(g.modelName)) models.push(g.modelName);
  }
  if (!models.length) return '';
  if (models.length === 1) return models[0];
  const first = models[0];
  let last = models[models.length - 1];
  if (/^Orchestrator\b/i.test(first)) {
    last = last.replace(/\s*\(Orchestrator\)\s*$/i, '').trim();
  }
  const extra = models.length > 2 ? ` (+${models.length - 2})` : '';
  return last && last !== first ? `${first} → ${last}${extra}` : `${first}${extra}`;
}

export function formatCompactCount(tokens) {
  const n = Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2)}m`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(n));
}

export function formatContextLimitShort(tokens) {
  const n = Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '512k';
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return Number.isInteger(m) ? `${m}m` : `${m.toFixed(1)}m`;
  }
  return `${Math.round(n / 1000)}k`;
}

export function buildTurnSummaries(valid = [], userStepIdxs = []) {
  if (!Array.isArray(valid) || !valid.length || !valid.some(it => it.maxStepIdx >= 0)) {
    return [];
  }
  const bucketMap = new Map();
  for (const item of valid) {
    const si = item.maxStepIdx;
    if (si < 0) continue;
    let lo = 0;
    let hi = userStepIdxs.length - 1;
    let foundIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (userStepIdxs[mid] <= si) {
        foundIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const key = foundIdx >= 0 ? foundIdx : -1;
    let arr = bucketMap.get(key);
    if (!arr) {
      arr = [];
      bucketMap.set(key, arr);
    }
    arr.push(item);
  }

  const keys = Array.from(bucketMap.keys()).sort((a, b) => a - b);
  const turns = [];

  for (const k of keys) {
    const gens = bucketMap.get(k);
    if (!gens || !gens.length) continue;

    const startStepIdx = k >= 0 ? userStepIdxs[k] : -1;
    const nextUserStep = k + 1 < userStepIdxs.length ? userStepIdxs[k + 1] : Infinity;
    const endStepIdx = Number.isFinite(nextUserStep) ? nextUserStep - 1 : -1;

    let inTokSum = 0;
    let cacheWriteSum = 0;
    let cacheReadSum = 0;
    let outTokSum = 0;
    let thinkTokSum = 0;
    let respTokSum = 0;
    let streamSum = 0;
    let totDurSum = 0;
    let validStreamOutSum = 0;
    let validStreamDurSum = 0;
    let nativeMaxCtx = 0;
    const modelBuckets = new Map();

    for (const g of gens) {
      inTokSum += g.inTok;
      cacheWriteSum += g.cacheWrite;
      cacheReadSum += g.cacheRead;
      outTokSum += g.outTok;
      thinkTokSum += g.thinkTok;
      respTokSum += g.respTok;
      streamSum += g.stream;
      totDurSum += g.totDur;
      const isValidStream = g.stream >= MIN_STREAM_DUR_SEC && g.outTok > 0 && (g.outTok / g.stream) <= MAX_SANITY_STREAM_TPS;
      if (isValidStream) {
        validStreamOutSum += g.outTok;
        validStreamDurSum += g.stream;
      }
      if (g.maxCtx > 0) nativeMaxCtx = g.maxCtx;

      const mKey = String(g.modelName || '').trim() || 'Unknown';
      let mb = modelBuckets.get(mKey);
      if (!mb) {
        mb = {
          model: mKey,
          steps: 0,
          inTok: 0,
          cacheWrite: 0,
          cacheRead: 0,
          outTok: 0,
          thinkTok: 0,
          respTok: 0,
          stream: 0,
          totDur: 0,
          validStreamOut: 0,
          validStreamDur: 0
        };
        modelBuckets.set(mKey, mb);
      }
      mb.steps += 1;
      mb.inTok += g.inTok;
      mb.cacheWrite += g.cacheWrite;
      mb.cacheRead += g.cacheRead;
      mb.outTok += g.outTok;
      mb.thinkTok += g.thinkTok;
      mb.respTok += g.respTok;
      mb.stream += g.stream;
      mb.totDur += g.totDur;
      if (isValidStream) {
        mb.validStreamOut += g.outTok;
        mb.validStreamDur += g.stream;
      }
    }

    let byModel = null;
    if (modelBuckets.size >= 2) {
      byModel = [];
      for (const mb of modelBuckets.values()) {
        const mPrompt = mb.inTok + mb.cacheWrite + mb.cacheRead;
        const mStreamTps = mb.validStreamDur >= MIN_STREAM_DUR_SEC ? mb.validStreamOut / mb.validStreamDur : 0;
        const mE2eTps = mb.totDur > 0 ? mb.outTok / mb.totDur : 0;
        const mTps = Math.round(mStreamTps > 0 && mStreamTps <= MAX_SANITY_STREAM_TPS ? mStreamTps : mE2eTps);
        byModel.push({
          model: mb.model,
          steps: mb.steps,
          promptTok: mPrompt,
          promptStr: formatCompactCount(mPrompt),
          outTok: mb.outTok,
          outStr: formatCompactCount(mb.outTok),
          cacheRate: mPrompt > 0 ? `${((mb.cacheRead / mPrompt) * 100).toFixed(1)}%` : '0.0%',
          totDur: Number(mb.totDur.toFixed(1)),
          tps: mTps
        });
      }
    }

    const firstG = gens[0];
    const lastG = gens[gens.length - 1];
    const model = formatTurnModelName(gens);
    const lastCtx = lastG.ctx;
    const contextLimit = nativeMaxCtx > 0 ? nativeMaxCtx : inferContextWindowLimit(lastG.modelName || model);
    const streamTps = validStreamDurSum >= MIN_STREAM_DUR_SEC ? validStreamOutSum / validStreamDurSum : 0;
    const e2eTps = totDurSum > 0 ? outTokSum / totDurSum : 0;
    const tps = Math.round(streamTps > 0 && streamTps <= MAX_SANITY_STREAM_TPS ? streamTps : e2eTps);
    const promptTok = inTokSum + cacheWriteSum + cacheReadSum;
    const cacheRate = promptTok > 0 ? `${((cacheReadSum / promptTok) * 100).toFixed(1)}%` : '0.0%';

    turns.push({
      turnIndex: k >= 0 ? k + 1 : 0,
      startStepIdx,
      endStepIdx,
      minGenIdx: firstG.idx,
      maxGenIdx: lastG.idx,
      steps: gens.length,
      model,
      lastCtx,
      contextLimit,
      limitStr: formatContextLimitShort(contextLimit),
      ctxPct: contextLimit > 0 ? Math.round((lastCtx / contextLimit) * 100) : 0,
      promptTok,
      promptStr: formatCompactCount(promptTok),
      inTok: inTokSum,
      cacheWrite: cacheWriteSum,
      cacheRead: cacheReadSum,
      cacheRate,
      outTok: outTokSum,
      outStr: formatCompactCount(outTokSum),
      thinkTok: thinkTokSum,
      respTok: respTokSum,
      tps,
      e2eTps: Number(e2eTps.toFixed(1)),
      streamDur: Number(streamSum.toFixed(1)),
      totDur: Number(totDurSum.toFixed(1)),
      ...(byModel ? { byModel } : {})
    });
  }

  return turns;
}

export function clearTurnMetricsCache() {
  turnCache.clear();
}

export async function readConversationTurnMetrics(conversationId, {
  conversationsDir = join(homedir(), '.gemini', 'antigravity', 'conversations')
} = {}) {
  if (!conversationId || !SAFE_CID_RE.test(conversationId)) return null;
  const DatabaseSync = await getDatabaseSync();
  if (!DatabaseSync) return null;

  const dbPath = join(conversationsDir, `${conversationId}.db`);
  if (!existsSync(dbPath)) return null;

  let st;
  try {
    st = statSync(dbPath);
  } catch {
    return null;
  }
  const wst = statSync(`${dbPath}-wal`, { throwIfNoEntry: false });
  const sig = `${st.mtimeMs}:${st.size}|${wst ? `${wst.mtimeMs}:${wst.size}` : '0:0'}`;

  const cached = turnCache.get(dbPath);
  if (cached && cached.sig === sig) {
    return cached.payload;
  }

  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 200 });
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    if (!tables.has('gen_metadata') || !tables.has('steps')) {
      return null;
    }
    const userSteps = db.prepare('SELECT idx FROM steps WHERE step_type = 14 ORDER BY idx ASC').all().map(r => r.idx);
    const rows = db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx ASC').all();
    const valid = [];
    for (const r of rows) {
      const parsed = parseGenMetadataRow(r);
      if (parsed.ctx > 0 || parsed.outTok > 0) valid.push(parsed);
    }
    const turns = buildTurnSummaries(valid, userSteps);
    const payload = { conversationId, sig, turns };
    if (turnCache.size >= CACHE_LIMIT) {
      const oldest = turnCache.keys().next().value;
      if (oldest !== undefined) turnCache.delete(oldest);
    }
    turnCache.set(dbPath, { sig, payload });
    return payload;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {}
  }
}
