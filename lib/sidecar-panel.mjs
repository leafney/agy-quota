import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MESSAGES } from './i18n.mjs';
import { buildManualLaunchCommand } from './launcher-control.mjs';

function findPreloadJs(env = process.env) {
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR && join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) {
      try { return readFileSync(p, 'utf8'); } catch {}
    }
  }
  return '';
}

function readJsonBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

export function renderPanelHtml({ version = '1.0.0', launchCommand = buildManualLaunchCommand() } = {}) {
  const boot = JSON.stringify({ version, launchCommand, messages: MESSAGES });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Agy Quota</title>
  <script src="/preload.js"></script>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #111318;
      --card: #181b22;
      --border: rgba(255,255,255,0.1);
      --text: #f3f4f6;
      --muted: rgba(243,244,246,0.62);
      --accent: #3b82f6;
      --ok: #10b981;
      --warn: #f59e0b;
      --danger: #ef4444;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #f8fafc;
        --card: #ffffff;
        --border: rgba(15,23,42,0.1);
        --text: #0f172a;
        --muted: rgba(15,23,42,0.62);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 14px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
    .title { font-size: 15px; font-weight: 600; }
    .version { font-size: 11.5px; color: var(--muted); }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px 14px;
      margin-bottom: 12px;
    }
    .status-card { border-left: 3px solid var(--muted); }
    .status-card[data-level="ok"] { border-left-color: var(--ok); }
    .status-card[data-level="warn"] { border-left-color: var(--warn); }
    .status-card[data-level="danger"] { border-left-color: var(--danger); }
    .status-title { font-weight: 600; margin-bottom: 4px; }
    .status-desc { color: var(--muted); font-size: 12px; margin-bottom: 8px; }
    .status-meta { color: var(--muted); font-size: 11.5px; margin-bottom: 8px; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    button {
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text);
      border-radius: 8px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    .cmd-box {
      margin-top: 8px;
      padding: 7px 9px;
      border-radius: 8px;
      background: rgba(127,127,127,0.12);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      word-break: break-all;
    }
    .section-title {
      font-size: 11.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      margin: 0 0 8px 2px;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 0;
      border-bottom: 1px solid var(--border);
    }
    .row:first-child { padding-top: 2px; }
    .row:last-child { border-bottom: none; padding-bottom: 2px; }
    .row-info { flex: 1; min-width: 0; }
    .row-label { font-weight: 500; }
    .row-desc { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
    select {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 5px 8px;
      font-size: 12px;
    }
    .switch {
      position: relative;
      display: inline-block;
      width: 38px;
      height: 22px;
      flex: none;
    }
    .switch input { opacity: 0; width: 0; height: 0; }
    .slider {
      position: absolute;
      inset: 0;
      border-radius: 999px;
      background: rgba(127,127,127,0.35);
      cursor: pointer;
      transition: background 160ms ease;
    }
    .slider::before {
      content: "";
      position: absolute;
      width: 16px;
      height: 16px;
      left: 3px;
      top: 3px;
      border-radius: 50%;
      background: #fff;
      transition: transform 160ms ease;
    }
    .switch input:checked + .slider { background: var(--accent); }
    .switch input:checked + .slider::before { transform: translateX(16px); }
    .feedback { font-size: 11.5px; color: var(--muted); margin-top: 6px; min-height: 16px; }
  </style>
</head>
<body>
  <div class="header">
    <div class="title">Agy Quota</div>
    <div class="version" id="version">v${version}</div>
  </div>

  <div class="card status-card" id="statusCard" data-level="warn">
    <div class="status-title" id="statusTitle"></div>
    <div class="status-desc" id="statusDesc"></div>
    <div class="status-meta" id="statusMeta"></div>
    <div class="actions" id="statusActions"></div>
    <div class="cmd-box" id="cmdBox" style="display:none"></div>
    <div class="feedback" id="feedback"></div>
  </div>

  <div class="section-title" id="secGeneral"></div>
  <div class="card">
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblLanguage"></div>
        <div class="row-desc" id="descLanguage"></div>
      </div>
      <select id="language">
        <option value="en">English</option>
        <option value="zh-CN">简体中文</option>
      </select>
    </div>
  </div>

  <div class="section-title" id="secIndicator"></div>
  <div class="card">
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblIndicatorToggle"></div>
        <div class="row-desc" id="descIndicatorToggle"></div>
      </div>
      <label class="switch"><input type="checkbox" id="indicatorEnabled" /><span class="slider"></span></label>
    </div>
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblIndicatorPeriod"></div>
        <div class="row-desc" id="descIndicatorPeriod"></div>
      </div>
      <select id="indicatorPeriod"></select>
    </div>
  </div>

  <div class="section-title" id="secHalo"></div>
  <div class="card">
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblHaloToggle"></div>
        <div class="row-desc" id="descHaloToggle"></div>
      </div>
      <label class="switch"><input type="checkbox" id="haloEnabled" /><span class="slider"></span></label>
    </div>
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblHaloPeriod"></div>
        <div class="row-desc" id="descHaloPeriod"></div>
      </div>
      <select id="haloPeriod"></select>
    </div>
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblHaloTone"></div>
        <div class="row-desc" id="descHaloTone"></div>
      </div>
      <select id="haloTone"></select>
    </div>
  </div>

  <div class="section-title" id="secStartup"></div>
  <div class="card">
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblAutoRelaunch"></div>
        <div class="row-desc" id="descAutoRelaunch"></div>
      </div>
      <label class="switch"><input type="checkbox" id="autoRelaunchOnMissingCdp" /><span class="slider"></span></label>
    </div>
  </div>

  <script>
    const BOOT = ${boot};
    const token = new URLSearchParams(location.search).get('token') || '';
    const headers = token ? { 'Content-Type': 'application/json', 'x-sidecar-token': token } : { 'Content-Type': 'application/json' };
    let currentState = { settings: { language: 'en' }, health: { state: 'connecting' } };

    function msg() {
      const lang = currentState?.settings?.language === 'zh-CN' ? 'zh-CN' : 'en';
      return BOOT.messages[lang] || BOOT.messages.en;
    }

    async function api(path, method = 'GET', body) {
      const res = await fetch(path + (token ? ('?token=' + encodeURIComponent(token)) : ''), {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }

    function fillSelect(el, options, value) {
      el.replaceChildren();
      for (const [val, label] of options) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === value) opt.selected = true;
        el.appendChild(opt);
      }
    }

    function render() {
      const m = msg();
      const s = currentState.settings || {};
      const h = currentState.health || {};

      document.getElementById('secGeneral').textContent = m.sectionGeneral;
      document.getElementById('lblLanguage').textContent = m.languageLabel;
      document.getElementById('descLanguage').textContent = m.languageDesc;
      document.getElementById('language').value = s.language || 'en';

      document.getElementById('secIndicator').textContent = m.sectionIndicator;
      document.getElementById('lblIndicatorToggle').textContent = m.indicatorToggleLabel;
      document.getElementById('descIndicatorToggle').textContent = m.indicatorToggleDesc;
      document.getElementById('indicatorEnabled').checked = Boolean(s.indicatorEnabled);
      document.getElementById('lblIndicatorPeriod').textContent = m.indicatorPeriodLabel;
      document.getElementById('descIndicatorPeriod').textContent = m.indicatorPeriodDesc;
      fillSelect(document.getElementById('indicatorPeriod'), [
        ['both', m.periodBoth],
        ['auto', m.periodAuto],
        ['5h', m.period5h],
        ['weekly', m.periodWeekly]
      ], s.indicatorPeriod || 'both');

      document.getElementById('secHalo').textContent = m.sectionHalo;
      document.getElementById('lblHaloToggle').textContent = m.haloToggleLabel;
      document.getElementById('descHaloToggle').textContent = m.haloToggleDesc;
      document.getElementById('haloEnabled').checked = Boolean(s.haloEnabled);
      document.getElementById('lblHaloPeriod').textContent = m.haloPeriodLabel;
      document.getElementById('descHaloPeriod').textContent = m.haloPeriodDesc;
      fillSelect(document.getElementById('haloPeriod'), [
        ['5h', m.period5h],
        ['auto', m.periodAuto],
        ['weekly', m.periodWeekly]
      ], s.haloPeriod || '5h');
      document.getElementById('lblHaloTone').textContent = m.haloToneLabel;
      document.getElementById('descHaloTone').textContent = m.haloToneDesc;
      fillSelect(document.getElementById('haloTone'), [
        ['semantic', m.toneSemantic],
        ['monochrome', m.toneMonochrome]
      ], s.haloTone || 'semantic');

      document.getElementById('secStartup').textContent = m.sectionStartup;
      document.getElementById('lblAutoRelaunch').textContent = m.autoRelaunchLabel;
      document.getElementById('descAutoRelaunch').textContent = m.autoRelaunchDesc;
      document.getElementById('autoRelaunchOnMissingCdp').checked = Boolean(s.autoRelaunchOnMissingCdp);

      const card = document.getElementById('statusCard');
      const titleEl = document.getElementById('statusTitle');
      const descEl = document.getElementById('statusDesc');
      const metaEl = document.getElementById('statusMeta');
      const actionsEl = document.getElementById('statusActions');
      const cmdBox = document.getElementById('cmdBox');

      metaEl.textContent = m.clientVersionLabel + ': ' + (h.appVersion || m.unknownVersion);
      actionsEl.replaceChildren();
      cmdBox.style.display = 'none';

      const st = h.state || 'connecting';
      if (st === 'ok') {
        card.setAttribute('data-level', 'ok');
        titleEl.textContent = m.statusConnected;
        descEl.textContent = m.statusConnectedDesc;
      } else if (st === 'cdp_missing') {
        card.setAttribute('data-level', 'warn');
        titleEl.textContent = h.autoRelaunchBlocked ? m.statusAutoRelaunchBlocked : m.statusCdpMissing;
        descEl.textContent = h.autoRelaunchBlocked ? m.statusAutoRelaunchBlockedDesc : m.statusCdpMissingDesc;
        const btn = document.createElement('button');
        btn.className = 'primary';
        btn.textContent = m.relaunchButton;
        btn.onclick = async () => {
          btn.disabled = true;
          btn.textContent = m.relaunchingButton;
          try {
            await api('/api/relaunch', 'POST', {});
            document.getElementById('feedback').textContent = m.relaunchTriggered;
          } catch {
            document.getElementById('feedback').textContent = m.relaunchFailed;
            btn.disabled = false;
            btn.textContent = m.relaunchButton;
          }
        };
        const copyBtn = document.createElement('button');
        copyBtn.textContent = m.copyCommandButton;
        copyBtn.onclick = async () => {
          try { await navigator.clipboard.writeText(BOOT.launchCommand); } catch {}
          copyBtn.textContent = m.copiedCommand;
          setTimeout(() => { copyBtn.textContent = m.copyCommandButton; }, 1600);
        };
        actionsEl.append(btn, copyBtn);
        cmdBox.style.display = 'block';
        cmdBox.textContent = BOOT.launchCommand;
      } else if (st === 'incompatible_store' || st === 'incompatible_dom' || st === 'runtime_error') {
        card.setAttribute('data-level', 'danger');
        titleEl.textContent = m.statusIncompatibleTitle;
        descEl.textContent = st === 'incompatible_store'
          ? m.statusIncompatibleStore
          : (st === 'incompatible_dom' ? m.statusIncompatibleDom : m.statusRuntimeError);
        const recheckBtn = document.createElement('button');
        recheckBtn.textContent = m.recheckButton;
        recheckBtn.onclick = async () => {
          recheckBtn.disabled = true;
          await api('/api/recheck', 'POST', {});
          await refreshStatus();
        };
        const diagBtn = document.createElement('button');
        diagBtn.textContent = m.copyDiagButton;
        diagBtn.onclick = async () => {
          const diag = JSON.stringify({ pluginVersion: BOOT.version, health: h, settings: s }, null, 2);
          try { await navigator.clipboard.writeText(diag); } catch {}
          diagBtn.textContent = m.copiedDiag;
          setTimeout(() => { diagBtn.textContent = m.copyDiagButton; }, 1600);
        };
        actionsEl.append(recheckBtn, diagBtn);
      } else {
        card.setAttribute('data-level', 'warn');
        titleEl.textContent = m.statusConnecting;
        descEl.textContent = m.statusConnectingDesc;
      }
    }

    async function patchSettings(patch) {
      currentState = await api('/api/settings', 'POST', patch);
      render();
    }

    async function refreshStatus() {
      try {
        currentState = await api('/api/status', 'GET');
        render();
      } catch {}
    }

    document.getElementById('language').addEventListener('change', e => patchSettings({ language: e.target.value }));
    document.getElementById('indicatorEnabled').addEventListener('change', e => patchSettings({ indicatorEnabled: e.target.checked }));
    document.getElementById('indicatorPeriod').addEventListener('change', e => patchSettings({ indicatorPeriod: e.target.value }));
    document.getElementById('haloEnabled').addEventListener('change', e => patchSettings({ haloEnabled: e.target.checked }));
    document.getElementById('haloPeriod').addEventListener('change', e => patchSettings({ haloPeriod: e.target.value }));
    document.getElementById('haloTone').addEventListener('change', e => patchSettings({ haloTone: e.target.value }));
    document.getElementById('autoRelaunchOnMissingCdp').addEventListener('change', e => patchSettings({ autoRelaunchOnMissingCdp: e.target.checked }));

    refreshStatus();
    setInterval(refreshStatus, 3000);
  </script>
</body>
</html>`;
}

export function startSidecarPanel({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
  version = '1.0.0',
  getStatus,
  onUpdateSettings,
  onRelaunch,
  onRecheck,
  env = process.env
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve({ close: async () => {}, port: 0 });
  }
  const preloadJs = findPreloadJs(env);
  const cleanToken = typeof token === 'string' ? token.trim() : '';

  function authorized(req, url) {
    if (!cleanToken) return true;
    const rawHeader = req.headers['x-sidecar-token'];
    const provided = String((Array.isArray(rawHeader) ? rawHeader[0] : rawHeader) || url.searchParams.get('token') || '');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(cleanToken, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    try {
      if (req.method === 'GET' && url.pathname === '/preload.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(preloadJs);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderPanelHtml({ version }));
        return;
      }
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/status') {
        const data = await getStatus();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const data = await onUpdateSettings(body);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/relaunch') {
        const result = await onRelaunch();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/recheck') {
        const result = await onRecheck();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'not_found' }));
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(error?.message || error) }));
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({
        port,
        close: () => new Promise(r => server.close(() => r()))
      });
    });
  });
}
