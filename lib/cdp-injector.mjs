import { existsSync, readFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { devToolsPortFile } from './paths.mjs';
import { buildRendererInjectionScript } from './renderer-ui.mjs';
import { extractConversationIdFromPathname, readConversationContextUsage } from './context-reader.mjs';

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
  version = '1.0.0',
  settingsStore,
  relaunchController,
  appVersion = '',
  portFile = devToolsPortFile(),
  pollIntervalMs = 3000,
  coldStartGraceMs = 4500
} = {}) {
  let stopped = false;
  let timer = null;
  let startedAt = Date.now();
  let cdp = null;
  let targetId = '';
  let lastContextSig = '';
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

  async function syncContextUsage(pathname) {
    if (!cdp) return;
    const cid = extractConversationIdFromPathname(pathname);
    const usage = cid ? readConversationContextUsage(cid) : null;
    const sig = usage ? `${usage.conversationId}:${usage.usedTokens}:${usage.maxTokens}` : `none:${cid}`;
    if (sig === lastContextSig) return;
    lastContextSig = sig;
    try {
      await evalExpr(`globalThis.__agyQuotaRuntime?.applyContextUsage?.(${JSON.stringify(usage)}) || null`);
    } catch {}
  }

  async function injectAndSync() {
    const script = buildRendererInjectionScript({
      version,
      initialSettings: settingsStore.get()
    });
    lastContextSig = '';
    const reported = await evalExpr(script);
    if (reported && typeof reported === 'object') {
      health = { ...health, ...reported, appVersion };
      await syncContextUsage(reported.pathname || '');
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
    }
  }

  async function tick() {
    if (stopped) return;
    const portInfo = readPortFile(portFile);
    if (!portInfo) {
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

    try {
      const targets = await fetchJson(`http://127.0.0.1:${portInfo.port}/json/list`);
      const page = (Array.isArray(targets) ? targets : []).find(t =>
        t?.type === 'page' &&
        typeof t.webSocketDebuggerUrl === 'string' &&
        !String(t.url || '').startsWith('devtools://')
      );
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
        relaunchController?.recordCdpConnected?.();
        await injectAndSync();
      } else {
        const reported = await evalExpr('globalThis.__agyQuotaRuntime?.getHealth?.() || null');
        if (!reported) {
          await injectAndSync();
        } else {
          health = { ...health, ...reported, appVersion };
          await syncContextUsage(reported.pathname || '');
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

  function start() {
    if (timer) return;
    startedAt = Date.now();
    void tick();
    timer = setInterval(() => { void tick(); }, pollIntervalMs);
  }

  async function stop() {
    stopped = true;
    unsubscribe();
    if (timer) { clearInterval(timer); timer = null; }
    if (cdp) {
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
