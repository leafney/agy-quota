import { existsSync, readFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { devToolsPortFileCandidates } from './paths.mjs';
import { buildRendererInjectionScript } from './renderer-ui.mjs';
import { extractConversationIdFromPathname, readConversationContextUsage } from './context-reader.mjs';
import { readConversationTurnMetrics } from './turn-metrics-reader.mjs';
import { inspectWorkspaceGit, listGitBranches, switchGitBranch } from './git-context.mjs';

const IGNORED_TARGET_SCHEMES = ['data:', 'devtools:', 'about:', 'chrome:', 'chrome-extension:', 'plugin:', 'blob:'];

export function selectAntigravityPageTarget(targets = []) {
  const candidates = (Array.isArray(targets) ? targets : []).filter(t => {
    if (t?.type !== 'page' || typeof t.webSocketDebuggerUrl !== 'string' || !t.webSocketDebuggerUrl) return false;
    const url = String(t.url || '').trim().toLowerCase();
    if (!url) return false;
    return !IGNORED_TARGET_SCHEMES.some(scheme => url.startsWith(scheme));
  });
  if (!candidates.length) return null;

  const isLoopback = url => /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(url);
  return (
    candidates.find(t => isLoopback(String(t.url || '')) && /antigravity/i.test(String(t.title || '')))
    || candidates.find(t => isLoopback(String(t.url || '')) && /\/c\/|\/settings|\/customizations/i.test(String(t.url || '')))
    || candidates.find(t => isLoopback(String(t.url || '')))
    || candidates[0]
  );
}

function readPortFile(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const lines = readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
    const port = Number(lines[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { port, browserWsPath: lines[1] || '' };
  } catch {
    return null;
  }
}

function fetchJson(url, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const req = httpGet(url, { timeout: timeoutMs }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        try { resolve(JSON.parse(body)); }
        catch (err) { reject(err); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const closeListeners = new Set();
    const eventListeners = new Set();

    const failAll = err => {
      for (const { reject: r } of pending.values()) r(err);
      pending.clear();
    };

    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            if (ws.readyState !== WebSocket.OPEN) {
              rej(new Error('CDP socket closed'));
              return;
            }
            const id = nextId++;
            pending.set(id, { resolve: res, reject: rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        onEvent(fn) { eventListeners.add(fn); },
        onClose(fn) { closeListeners.add(fn); },
        close() { try { ws.close(); } catch {} }
      });
    });

    ws.addEventListener('message', event => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.id && pending.has(msg.id)) {
          const entry = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
          else entry.resolve(msg.result);
        } else if (msg.method) {
          for (const fn of eventListeners) {
            try { fn(msg); } catch {}
          }
        }
      } catch {}
    });

    ws.addEventListener('error', err => {
      failAll(new Error(String(err?.message || 'CDP socket error')));
      reject(new Error('CDP socket error'));
    });

    ws.addEventListener('close', () => {
      failAll(new Error('CDP socket closed'));
      for (const fn of closeListeners) { try { fn(); } catch {} }
    });
  });
}

export function createCdpInjector({
  version = '1.1.0',
  settingsStore,
  dailyQuotaStore = null,
  relaunchController,
  updateManager = null,
  appVersion = '',
  portFile = '',
  portFiles = portFile ? [portFile] : devToolsPortFileCandidates(),
  pollIntervalMs = 2000,
  coldStartGraceMs = 4500
} = {}) {
  let stopped = false;
  let timer = null;
  let startedAt = Date.now();
  let cdp = null;
  let targetId = '';
  let newDocScriptId = '';
  let lastContextSig = '';
  let lastGitSig = '';
  let lastTurnMetricsSig = '';
  let health = { state: 'connecting', appVersion, detail: '', activeModel: '', groupCount: 0, lastSyncedAt: 0 };

  async function evalExpr(expression) {
    if (!cdp) return null;
    const res = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: false
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Evaluation exception');
    }
    return res?.result?.value;
  }

  async function syncContextUsage(pathname, forcePush = false) {
    if (!cdp) return;
    const cid = extractConversationIdFromPathname(pathname);
    if (!cid) return;
    const usage = readConversationContextUsage(cid);
    const sig = usage
      ? `${usage.conversationId}:${usage.usedTokens}:${usage.maxTokens}:${usage.compactions}:${usage.cacheReadTokens}:${usage.inputTokens}`
      : `none:${cid}`;
    if (!forcePush && sig === lastContextSig) return;
    lastContextSig = sig;
    try {
      await evalExpr(`globalThis.__agyQuotaRuntime?.applyContextUsage?.(${JSON.stringify(cid)}, ${JSON.stringify(usage)}) || null`);
    } catch {}
  }

  async function syncTurnMetrics(pathname, forcePush = false) {
    if (!cdp) return;
    if (!settingsStore.get().turnMetricsEnabled) return;
    const cid = extractConversationIdFromPathname(pathname);
    if (!cid) return;
    const data = await readConversationTurnMetrics(cid);
    const sig = data ? `${cid}:${data.sig}:${data.turns?.length || 0}` : `none:${cid}`;
    if (!forcePush && sig === lastTurnMetricsSig) return;
    lastTurnMetricsSig = sig;
    try {
      await evalExpr(`globalThis.__agyQuotaRuntime?.applyTurnMetrics?.(${JSON.stringify(cid)}, ${JSON.stringify(data)}) || null`);
    } catch {}
  }

  async function syncGitContext(cid, workspaceUri, forcePush = false) {
    if (!cdp || !cid) return;
    if (!workspaceUri) {
      const sig = `none:${cid}`;
      if (!forcePush && sig === lastGitSig) return;
      lastGitSig = sig;
      try {
        await evalExpr(`globalThis.__agyQuotaRuntime?.applyGitContext?.(${JSON.stringify(cid)}, null) || null`);
      } catch {}
      return;
    }
    const gitCtx = await inspectWorkspaceGit(workspaceUri, { force: forcePush });
    const sig = gitCtx
      ? `${cid}:${gitCtx.workspacePath}:${gitCtx.isGitRepo ? 1 : 0}:${gitCtx.branch}:${gitCtx.dirty ? 1 : 0}`
      : `none:${cid}`;
    if (!forcePush && sig === lastGitSig) return;
    lastGitSig = sig;
    try {
      await evalExpr(`globalThis.__agyQuotaRuntime?.applyGitContext?.(${JSON.stringify(cid)}, ${JSON.stringify(gitCtx)}) || null`);
    } catch {}
  }

  async function handleGitAction(rawPayload) {
    if (!cdp) return;
    let payload;
    try { payload = JSON.parse(String(rawPayload || '{}')); } catch { return; }
    const reqId = String(payload?.reqId || '');
    const action = String(payload?.action || '');
    const workspacePath = String(payload?.workspacePath || '');
    const cid = String(payload?.cid || '');
    let result = { ok: false, error: 'Unsupported git action' };
    try {
      if (action === 'list') {
        result = await listGitBranches(workspacePath);
      } else if (action === 'switch') {
        result = await switchGitBranch(workspacePath, payload?.branch);
        if (result.ok && result.context && cid) {
          lastGitSig = '';
          await evalExpr(`globalThis.__agyQuotaRuntime?.applyGitContext?.(${JSON.stringify(cid)}, ${JSON.stringify(result.context)}) || null`);
        }
      }
    } catch (err) {
      result = { ok: false, error: String(err?.message || err) };
    }
    if (reqId) {
      try {
        await evalExpr(`globalThis.__agyQuotaRuntime?.resolveGitAction?.(${JSON.stringify(reqId)}, ${JSON.stringify(result)}) || null`);
      } catch {}
    }
  }

  async function handleUpdateAction(rawPayload) {
    if (!updateManager) return;
    let payload;
    try { payload = JSON.parse(String(rawPayload || '{}')); } catch { return; }
    const action = String(payload?.action || '');
    if (action === 'apply') {
      await updateManager.applyUpdate();
    } else if (action === 'check') {
      await updateManager.checkForUpdates({ manual: true });
    } else if (action === 'dismiss') {
      updateManager.dismissUpdate();
    }
  }

  function handleDailyStateSave(rawPayload) {
    if (!dailyQuotaStore) return;
    let payload;
    try { payload = JSON.parse(String(rawPayload || '{}')); } catch { return; }
    const groupKey = String(payload?.groupKey || '');
    if (!groupKey || !payload?.entry || typeof payload.entry !== 'object') return;
    try {
      dailyQuotaStore.upsertEntry(groupKey, payload.entry);
    } catch {}
  }

  async function pushUpdateState(nextUpdate) {
    if (!cdp) return;
    try {
      await evalExpr(
        `globalThis.__agyQuotaRuntime?.applyUpdateState?.(${JSON.stringify(nextUpdate)}) || null`
      );
    } catch {}
  }

  async function attachBindings() {
    if (!cdp) return;
    try {
      await cdp.send('Runtime.enable');
      await cdp.send('Page.enable');
      await cdp.send('Runtime.addBinding', { name: '__agyQuotaRequestContext' });
      await cdp.send('Runtime.addBinding', { name: '__agyQuotaRequestGit' });
      await cdp.send('Runtime.addBinding', { name: '__agyQuotaGitAction' });
      await cdp.send('Runtime.addBinding', { name: '__agyQuotaUpdateAction' });
      await cdp.send('Runtime.addBinding', { name: '__agyQuotaSaveDailyState' });
      await cdp.send('Runtime.addBinding', { name: '__agyQuotaRequestTurnMetrics' });
    } catch {}
  }

  async function registerNewDocScript(script) {
    if (!cdp) return;
    try {
      if (newDocScriptId) {
        const oldId = newDocScriptId;
        newDocScriptId = '';
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: oldId });
      }
      const res = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
      if (res?.identifier) newDocScriptId = String(res.identifier);
    } catch {}
  }

  async function injectAndSync() {
    const script = buildRendererInjectionScript({
      version,
      initialSettings: settingsStore.get(),
      initialUpdate: updateManager?.getState?.() || null,
      initialDailyState: dailyQuotaStore?.get?.() || null
    });
    lastContextSig = '';
    lastGitSig = '';
    lastTurnMetricsSig = '';
    await registerNewDocScript(script);
    const reported = await evalExpr(script);
    if (reported && typeof reported === 'object') {
      health = { ...health, ...reported, appVersion };
      await syncContextUsage(reported.pathname || '', true);
      await syncTurnMetrics(reported.pathname || '', true);
      const cid = extractConversationIdFromPathname(reported.pathname || '');
      if (cid && reported.workspaceUri) {
        await syncGitContext(cid, reported.workspaceUri, true);
      }
    }
  }

  async function pushSettings(nextSettings) {
    if (!cdp) return;
    try {
      const reported = await evalExpr(
        `globalThis.__agyQuotaRuntime?.applySettings?.(${JSON.stringify(nextSettings)}) || null`
      );
      if (reported && typeof reported === 'object') {
        health = { ...health, ...reported, appVersion };
        if (nextSettings?.turnMetricsEnabled) {
          await syncTurnMetrics(reported.pathname || '', true);
        }
      }
    } catch {}
  }

  async function recheck() {
    if (!cdp) {
      await tick();
      return getHealth();
    }
    try {
      const reported = await evalExpr('globalThis.__agyQuotaRuntime?.recheck?.() || null');
      if (reported && typeof reported === 'object') {
        health = { ...health, ...reported, appVersion };
        await syncContextUsage(reported.pathname || '', true);
      } else {
        await injectAndSync();
      }
    } catch {
      disconnect();
      await tick();
    }
    return getHealth();
  }

  function disconnect() {
    if (cdp) {
      cdp.close();
      cdp = null;
      targetId = '';
      newDocScriptId = '';
    }
  }

  async function tick() {
    if (stopped) return;
    const candidates = (Array.isArray(portFiles) ? portFiles : [portFiles]).filter(Boolean);
    const portInfos = candidates
      .map(file => {
        const info = readPortFile(file);
        return info ? { ...info, file } : null;
      })
      .filter(Boolean);
    if (!portInfos.length) {
      disconnect();
      const missingState = (Date.now() - startedAt) < coldStartGraceMs ? 'connecting' : 'cdp_missing';
      health = {
        state: missingState,
        appVersion,
        detail: 'DevToolsActivePort not found',
        activeModel: '',
        groupCount: 0,
        lastSyncedAt: 0
      };
      if (missingState === 'cdp_missing' && relaunchController) {
        const s = settingsStore.get();
        if (s.autoRelaunchOnMissingCdp) {
          relaunchController.triggerAutoRelaunch({
            healthState: 'cdp_missing',
            appVersion,
            autoEnabled: true
          });
        }
      }
      return;
    }

    let targets = null;
    let lastError = null;
    for (const portInfo of portInfos) {
      try {
        targets = await fetchJson(`http://127.0.0.1:${portInfo.port}/json/list`);
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!targets) {
      disconnect();
      const missingState = (Date.now() - startedAt) < coldStartGraceMs ? 'connecting' : 'cdp_missing';
      health = {
        state: missingState,
        appVersion,
        detail: String(lastError?.message || lastError || 'CDP endpoint unreachable'),
        activeModel: '',
        groupCount: 0,
        lastSyncedAt: 0
      };
      if (missingState === 'cdp_missing' && relaunchController) {
        const s = settingsStore.get();
        if (s.autoRelaunchOnMissingCdp) {
          relaunchController.triggerAutoRelaunch({
            healthState: 'cdp_missing',
            appVersion,
            autoEnabled: true
          });
        }
      }
      return;
    }

    try {
      const page = selectAntigravityPageTarget(targets);
      if (!page) {
        disconnect();
        health = { state: 'connecting', appVersion, detail: 'No Antigravity page target yet', activeModel: '', groupCount: 0, lastSyncedAt: 0 };
        return;
      }

      if (!cdp || targetId !== page.id) {
        disconnect();
        cdp = await createCdpClient(page.webSocketDebuggerUrl);
        targetId = page.id;
        cdp.onClose(() => {
          cdp = null;
          targetId = '';
        });
        cdp.onEvent(msg => {
          if (msg.method !== 'Runtime.bindingCalled') return;
          const name = msg.params?.name;
          const payload = String(msg.params?.payload || '');
          if (name === '__agyQuotaRequestContext') {
            void syncContextUsage(payload, true);
          } else if (name === '__agyQuotaRequestGit') {
            try {
              const req = JSON.parse(payload);
              void syncGitContext(String(req?.cid || ''), String(req?.workspaceUri || ''), Boolean(req?.force));
            } catch {}
          } else if (name === '__agyQuotaGitAction') {
            void handleGitAction(payload);
          } else if (name === '__agyQuotaUpdateAction') {
            void handleUpdateAction(payload);
          } else if (name === '__agyQuotaSaveDailyState') {
            handleDailyStateSave(payload);
          } else if (name === '__agyQuotaRequestTurnMetrics') {
            void syncTurnMetrics(payload, true);
          }
        });
        await attachBindings();
        relaunchController?.recordCdpConnected?.();
        await injectAndSync();
      } else {
        const reported = await evalExpr('globalThis.__agyQuotaRuntime?.getHealth?.() || null');
        if (!reported) {
          await injectAndSync();
        } else {
          health = { ...health, ...reported, appVersion };
          await syncContextUsage(reported.pathname || '', false);
          await syncTurnMetrics(reported.pathname || '', false);
          const cid = extractConversationIdFromPathname(reported.pathname || '');
          if (cid && reported.workspaceUri) {
            await syncGitContext(cid, reported.workspaceUri, false);
          }
        }
      }
    } catch (err) {
      disconnect();
      const missingState = (Date.now() - startedAt) < coldStartGraceMs ? 'connecting' : 'cdp_missing';
      health = {
        state: missingState,
        appVersion,
        detail: String(err?.message || err),
        activeModel: '',
        groupCount: 0,
        lastSyncedAt: 0
      };
    }
  }

  const unsubscribe = settingsStore.subscribe(next => {
    void pushSettings(next);
  });
  const unsubscribeUpdate = updateManager?.subscribe
    ? updateManager.subscribe(next => { void pushUpdateState(next); })
    : () => {};

  function start() {
    if (timer) return;
    startedAt = Date.now();
    void tick();
    timer = setInterval(() => { void tick(); }, pollIntervalMs);
  }

  async function stop() {
    stopped = true;
    unsubscribe();
    unsubscribeUpdate();
    if (timer) { clearInterval(timer); timer = null; }
    if (cdp) {
      if (newDocScriptId) {
        try { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: newDocScriptId }); } catch {}
        newDocScriptId = '';
      }
      try { await evalExpr('globalThis.__agyQuotaRuntime?.dispose?.()'); } catch {}
      disconnect();
    }
  }

  function getHealth() {
    const autoRelaunchBlocked = Boolean(relaunchController?.isCircuitBroken?.({ appVersion }));
    return { ...health, autoRelaunchBlocked };
  }

  return { start, stop, recheck, getHealth };
}
