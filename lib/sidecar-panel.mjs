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

export function renderPanelHtml({
  version = '1.1.0',
  platform = process.platform,
  launchCommand = buildManualLaunchCommand({ platform })
} = {}) {
  const boot = JSON.stringify({ version, platform, launchCommand, messages: MESSAGES });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Quota</title>
  <script src="/preload.js"></script>
  <style>
    :root {
      color-scheme: light dark;
      --agy-accent: var(--primary, #3b82f6);
      --agy-accent-fg: var(--primary-foreground, #ffffff);
      --agy-ok: #10b981;
      --agy-warn: #f59e0b;
      --agy-danger: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 14px;
      background: var(--background, #111318);
      color: var(--foreground, #f3f4f6);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    .card {
      background: var(--card, color-mix(in srgb, var(--foreground, #ffffff) 5%, var(--background, #111318)));
      border: 1px solid var(--border, color-mix(in srgb, var(--foreground, #ffffff) 14%, transparent));
      border-radius: 12px;
      padding: 12px 14px;
      margin-bottom: 12px;
    }
    .status-card {
      padding: 10px 12px;
      border-left: 3px solid var(--muted-foreground, #888);
    }
    .status-card[data-level="ok"] { border-left-color: var(--agy-ok); }
    .status-card[data-level="warn"] { border-left-color: var(--agy-warn); }
    .status-card[data-level="danger"] { border-left-color: var(--agy-danger); }
    .status-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px 10px;
    }
    .status-left {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-weight: 600;
      font-size: 13px;
      color: var(--foreground, inherit);
    }
    .status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex: none;
      background: var(--muted-foreground, #888);
    }
    .status-card[data-level="ok"] .status-dot { background: var(--agy-ok); }
    .status-card[data-level="warn"] .status-dot { background: var(--agy-warn); }
    .status-card[data-level="danger"] .status-dot { background: var(--agy-danger); }
    .status-meta {
      color: var(--muted-foreground, color-mix(in srgb, var(--foreground, #f3f4f6) 66%, transparent));
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .status-quick-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 6px;
      margin-top: 8px;
    }
    .status-quick-actions button {
      padding: 4px 9px;
      font-size: 11.5px;
      border-radius: 7px;
    }
    .status-extra {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--border, color-mix(in srgb, var(--foreground, #ffffff) 10%, transparent));
    }
    .status-desc {
      color: var(--muted-foreground, color-mix(in srgb, var(--foreground, #f3f4f6) 72%, transparent));
      font-size: 12px;
      margin-bottom: 8px;
    }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    button {
      border: 1px solid var(--border, color-mix(in srgb, var(--foreground, #ffffff) 20%, transparent));
      background: color-mix(in srgb, var(--foreground, #ffffff) 6%, transparent);
      color: var(--foreground, inherit);
      border-radius: 8px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    button:hover { background: color-mix(in srgb, var(--foreground, #ffffff) 12%, transparent); }
    button.primary {
      background: var(--agy-accent);
      border-color: var(--agy-accent);
      color: var(--agy-accent-fg);
    }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    .cmd-box {
      margin-top: 8px;
      padding: 7px 9px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--foreground, #ffffff) 8%, transparent);
      color: var(--foreground, inherit);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      word-break: break-all;
    }
    .section-title {
      font-size: 11.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted-foreground, color-mix(in srgb, var(--foreground, #f3f4f6) 68%, transparent));
      margin: 0 0 8px 2px;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 0;
      border-bottom: 1px solid var(--border, color-mix(in srgb, var(--foreground, #ffffff) 10%, transparent));
    }
    .row:first-child { padding-top: 2px; }
    .row:last-child { border-bottom: none; padding-bottom: 2px; }
    .row-stack {
      display: flex;
      flex-direction: column;
      gap: 9px;
      padding: 10px 0;
      border-bottom: 1px solid var(--border, color-mix(in srgb, var(--foreground, #ffffff) 10%, transparent));
    }
    .row-stack:first-child { padding-top: 2px; }
    .row-stack:last-child,
    .row-stack[data-last="true"] { border-bottom: none; padding-bottom: 2px; }
    .row-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .row-info { flex: 1; min-width: 0; }
    .row-label { font-weight: 500; color: var(--foreground, inherit); }
    .row-desc {
      font-size: 11.5px;
      color: var(--muted-foreground, color-mix(in srgb, var(--foreground, #f3f4f6) 70%, transparent));
      margin-top: 2px;
    }
    .pill-group {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
    }
    .option-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 999px;
      border: 1px solid var(--border, color-mix(in srgb, var(--foreground, #ffffff) 18%, transparent));
      background: color-mix(in srgb, var(--foreground, #ffffff) 4%, transparent);
      color: var(--muted-foreground, color-mix(in srgb, var(--foreground, #f3f4f6) 78%, transparent));
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    }
    .option-pill:hover {
      background: color-mix(in srgb, var(--foreground, #ffffff) 10%, transparent);
      color: var(--foreground, inherit);
    }
    .option-pill[data-active="true"] {
      border-color: var(--agy-accent);
      background: color-mix(in srgb, var(--agy-accent) 18%, transparent);
      color: var(--foreground, inherit);
      box-shadow: 0 0 0 1px color-mix(in srgb, var(--agy-accent) 35%, transparent);
    }
    .pill-swatch {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      flex: none;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,0.22);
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
      background: color-mix(in srgb, var(--foreground, #ffffff) 26%, transparent);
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
      background: #ffffff;
      box-shadow: 0 1px 2px rgba(0,0,0,0.3);
      transition: transform 160ms ease;
    }
    .switch input:checked + .slider { background: var(--agy-accent); }
    .switch input:checked + .slider::before { transform: translateX(16px); }
    .feedback {
      font-size: 11.5px;
      color: var(--muted-foreground, color-mix(in srgb, var(--foreground, #f3f4f6) 70%, transparent));
      margin-top: 6px;
    }
    .feedback:empty { display: none; }
    .update-card {
      padding: 10px 12px;
      border-left: 3px solid var(--agy-accent);
    }
    .update-card[data-level="ok"] { border-left-color: var(--agy-ok); }
    .update-card[data-level="danger"] { border-left-color: var(--agy-danger); }
    .update-title {
      font-weight: 600;
      font-size: 13px;
      color: var(--foreground, inherit);
      margin-bottom: 4px;
    }
    .update-desc {
      font-size: 12px;
      color: var(--muted-foreground, color-mix(in srgb, var(--foreground, #f3f4f6) 72%, transparent));
      margin-bottom: 8px;
    }
    .link-btn {
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--border, color-mix(in srgb, var(--foreground, #ffffff) 20%, transparent));
      background: color-mix(in srgb, var(--foreground, #ffffff) 6%, transparent);
      color: var(--foreground, inherit);
      border-radius: 8px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 500;
      text-decoration: none;
      cursor: pointer;
    }
    .link-btn:hover { background: color-mix(in srgb, var(--foreground, #ffffff) 12%, transparent); }
    .depend-enabled[data-disabled="true"] {
      opacity: 0.45;
      pointer-events: none;
      user-select: none;
    }
  </style>
</head>
<body>
  <div class="card status-card" id="statusCard" data-level="warn">
    <div class="status-line">
      <span class="status-left">
        <span class="status-dot"></span>
        <span id="statusTitle"></span>
      </span>
      <span class="status-meta" id="statusMeta"></span>
    </div>
    <div class="status-quick-actions" id="quickActions"></div>
    <div class="status-extra" id="statusExtra" style="display:none">
      <div class="status-desc" id="statusDesc"></div>
      <div class="actions" id="statusActions"></div>
      <div class="cmd-box" id="cmdBox" style="display:none"></div>
    </div>
    <div class="feedback" id="feedback"></div>
  </div>

  <div class="card update-card" id="updateCard" style="display:none" data-level="info">
    <div class="update-title" id="updateTitle"></div>
    <div class="update-desc" id="updateDesc"></div>
    <div class="actions" id="updateActions"></div>
  </div>

  <div class="depend-enabled" id="startupSection">
    <div class="section-title" id="secStartup"></div>
    <div class="card">
      <div class="row" id="autoRelaunchRow">
        <div class="row-info">
          <div class="row-label" id="lblAutoRelaunch"></div>
          <div class="row-desc" id="descAutoRelaunch"></div>
        </div>
        <label class="switch"><input type="checkbox" id="autoRelaunchOnMissingCdp" /><span class="slider"></span></label>
      </div>
      <div class="row" id="desktopShortcutRow" style="display:none">
        <div class="row-info">
          <div class="row-label" id="lblDesktopShortcut"></div>
          <div class="row-desc" id="descDesktopShortcut"></div>
          <div class="feedback" id="shortcutFeedback"></div>
        </div>
        <label class="switch"><input type="checkbox" id="windowsDesktopShortcutEnabled" /><span class="slider"></span></label>
      </div>
      <div class="row-stack" id="desktopShortcutModeRow" style="display:none">
        <div class="row-info">
          <div class="row-label" id="lblDesktopShortcutMode"></div>
          <div class="row-desc" id="descDesktopShortcutMode"></div>
        </div>
        <div class="pill-group" id="desktopShortcutModeGroup"></div>
      </div>
    </div>
  </div>

  <div class="section-title" id="secGeneral"></div>
  <div class="card">
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblEnabled"></div>
        <div class="row-desc" id="descEnabled"></div>
      </div>
      <label class="switch"><input type="checkbox" id="enabled" /><span class="slider"></span></label>
    </div>
    <div class="row-stack depend-enabled">
      <div class="row-info">
        <div class="row-label" id="lblLanguage"></div>
        <div class="row-desc" id="descLanguage"></div>
      </div>
      <div class="pill-group" id="languageGroup"></div>
    </div>
    <div class="row-stack depend-enabled">
      <div class="row-info">
        <div class="row-label" id="lblDecimalPlaces"></div>
        <div class="row-desc" id="descDecimalPlaces"></div>
      </div>
      <div class="pill-group" id="decimalPlacesGroup"></div>
    </div>
  </div>

  <div class="depend-enabled" id="subSettings">
    <div class="section-title" id="secContextRing"></div>
    <div class="card">
      <div class="row">
        <div class="row-info">
          <div class="row-label" id="lblContextRingToggle"></div>
          <div class="row-desc" id="descContextRingToggle"></div>
        </div>
        <label class="switch"><input type="checkbox" id="contextRingEnabled" /><span class="slider"></span></label>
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
      <div class="row-stack">
        <div class="row-info">
          <div class="row-label" id="lblIndicatorPeriod"></div>
          <div class="row-desc" id="descIndicatorPeriod"></div>
        </div>
        <div class="pill-group" id="indicatorPeriodGroup"></div>
      </div>
      <div class="row-stack">
        <div class="row-info">
          <div class="row-label" id="lblIndicatorPalette"></div>
          <div class="row-desc" id="descIndicatorPalette"></div>
        </div>
        <div class="pill-group" id="indicatorPaletteGroup"></div>
      </div>
      <div class="row">
        <div class="row-info">
          <div class="row-label" id="lblIndicatorShowLabels"></div>
          <div class="row-desc" id="descIndicatorShowLabels"></div>
        </div>
        <label class="switch"><input type="checkbox" id="indicatorShowLabels" /><span class="slider"></span></label>
      </div>
      <div class="row">
        <div class="row-info">
          <div class="row-label" id="lblIndicatorStatusPulse"></div>
          <div class="row-desc" id="descIndicatorStatusPulse"></div>
        </div>
        <label class="switch"><input type="checkbox" id="indicatorStatusPulseEnabled" /><span class="slider"></span></label>
      </div>
      <div class="row-stack" id="popoverDailyQuotaRow" data-last="true">
        <div class="row-head">
          <div class="row-info">
            <div class="row-label" id="lblPopoverDailyQuota"></div>
            <div class="row-desc" id="descPopoverDailyQuota"></div>
          </div>
          <label class="switch"><input type="checkbox" id="popoverDailyQuotaEnabled" /><span class="slider"></span></label>
        </div>
        <div class="pill-group" id="popoverDailyQuotaGroup" style="display:none"></div>
      </div>
      <div class="row-stack" id="popoverDailyBoundaryRow" style="display:none">
        <div class="row-info">
          <div class="row-label" id="lblPopoverDailyBoundary"></div>
          <div class="row-desc" id="descPopoverDailyBoundary"></div>
        </div>
        <div class="pill-group" id="popoverDailyBoundaryGroup"></div>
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
      <div class="row-stack">
        <div class="row-info">
          <div class="row-label" id="lblHaloPeriod"></div>
          <div class="row-desc" id="descHaloPeriod"></div>
        </div>
        <div class="pill-group" id="haloPeriodGroup"></div>
      </div>
      <div class="row-stack">
        <div class="row-info">
          <div class="row-label" id="lblHaloTone"></div>
          <div class="row-desc" id="descHaloTone"></div>
        </div>
        <div class="pill-group" id="haloToneGroup"></div>
      </div>
    </div>

    <div class="section-title" id="secSidebarRunning"></div>
    <div class="card">
      <div class="row">
        <div class="row-info">
          <div class="row-label" id="lblSidebarRunningToggle"></div>
          <div class="row-desc" id="descSidebarRunningToggle"></div>
        </div>
        <label class="switch"><input type="checkbox" id="sidebarRunningEnabled" /><span class="slider"></span></label>
      </div>
      <div class="row-stack">
        <div class="row-info">
          <div class="row-label" id="lblSidebarRunningTone"></div>
          <div class="row-desc" id="descSidebarRunningTone"></div>
        </div>
        <div class="pill-group" id="sidebarRunningToneGroup"></div>
      </div>
    </div>

    <div class="section-title" id="secSidebarQuotaCard"></div>
    <div class="card">
      <div class="row">
        <div class="row-info">
          <div class="row-label" id="lblSidebarQuotaCardToggle"></div>
          <div class="row-desc" id="descSidebarQuotaCardToggle"></div>
        </div>
        <label class="switch"><input type="checkbox" id="sidebarQuotaCardEnabled" /><span class="slider"></span></label>
      </div>
    </div>

    <div class="section-title" id="secComposerGitBar"></div>
    <div class="card">
      <div class="row">
        <div class="row-info">
          <div class="row-label" id="lblComposerGitBarToggle"></div>
          <div class="row-desc" id="descComposerGitBarToggle"></div>
        </div>
        <label class="switch"><input type="checkbox" id="composerGitBarEnabled" /><span class="slider"></span></label>
      </div>
    </div>
  </div>

  <div class="section-title" id="secUpdates"></div>
  <div class="card">
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblAutoUpdateCheck"></div>
        <div class="row-desc" id="descAutoUpdateCheck"></div>
      </div>
      <label class="switch"><input type="checkbox" id="autoUpdateCheckEnabled" /><span class="slider"></span></label>
    </div>
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblComposerUpdateBadge"></div>
        <div class="row-desc" id="descComposerUpdateBadge"></div>
      </div>
      <label class="switch"><input type="checkbox" id="composerUpdateBadgeEnabled" /><span class="slider"></span></label>
    </div>
    <div class="row">
      <div class="row-info">
        <div class="row-label" id="lblUpdateCheck"></div>
        <div class="row-desc" id="descUpdateCheck"></div>
      </div>
      <button type="button" id="checkUpdateBtn"></button>
    </div>
  </div>

  <script>
    const BOOT = ${boot};
    const token = new URLSearchParams(location.search).get('token') || '';
    const headers = token ? { 'Content-Type': 'application/json', 'x-sidecar-token': token } : { 'Content-Type': 'application/json' };
    let currentState = { settings: { enabled: true, language: 'en', decimalPlaces: 0 }, health: { state: 'connecting' } };
    let lastDailyQuotaMode = 'live';

    function msg() {
      const lang = currentState?.settings?.language === 'zh-CN' ? 'zh-CN' : 'en';
      return BOOT.messages[lang] || BOOT.messages.en;
    }

    function fmt(tpl, vars) {
      return String(tpl || '').replace(/\\{(\\w+)\\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : ''));
    }

    function formatCheckedTime(ts) {
      if (!ts) return msg().updateNeverChecked;
      try {
        const d = new Date(ts);
        const pad = n => String(n).padStart(2, '0');
        const label = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
        return fmt(msg().updateLastChecked, { time: label });
      } catch {
        return msg().updateNeverChecked;
      }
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

    function renderPills(containerId, options, activeValue, onSelect) {
      const el = document.getElementById(containerId);
      el.replaceChildren();
      for (const opt of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'option-pill';
        btn.setAttribute('data-active', String(String(opt.value) === String(activeValue)));
        if (opt.swatch) {
          const sw = document.createElement('span');
          sw.className = 'pill-swatch';
          sw.style.background = opt.swatch;
          btn.appendChild(sw);
        }
        const txt = document.createElement('span');
        txt.textContent = opt.label;
        btn.appendChild(txt);
        btn.onclick = () => onSelect(opt.value);
        el.appendChild(btn);
      }
    }

    function render() {
      const m = msg();
      const s = currentState.settings || {};
      const h = currentState.health || {};
      const isEnabled = s.enabled !== false;

      document.getElementById('secGeneral').textContent = m.sectionGeneral;
      document.getElementById('lblEnabled').textContent = m.enabledLabel;
      document.getElementById('descEnabled').textContent = m.enabledDesc;
      document.getElementById('enabled').checked = isEnabled;

      document.getElementById('lblLanguage').textContent = m.languageLabel;
      document.getElementById('descLanguage').textContent = m.languageDesc;
      renderPills('languageGroup', [
        { value: 'en', label: m.langEn },
        { value: 'zh-CN', label: m.langZh }
      ], s.language || 'en', value => patchSettings({ language: value }));

      document.getElementById('lblDecimalPlaces').textContent = m.decimalPlacesLabel;
      document.getElementById('descDecimalPlaces').textContent = m.decimalPlacesDesc;
      renderPills('decimalPlacesGroup', [
        { value: 0, label: m.decimal0 },
        { value: 1, label: m.decimal1 },
        { value: 2, label: m.decimal2 }
      ], s.decimalPlaces ?? 0, value => patchSettings({ decimalPlaces: Number(value) }));

      document.getElementById('secContextRing').textContent = m.sectionContextRing;
      document.getElementById('lblContextRingToggle').textContent = m.contextRingToggleLabel;
      document.getElementById('descContextRingToggle').textContent = m.contextRingToggleDesc;
      document.getElementById('contextRingEnabled').checked = Boolean(s.contextRingEnabled);

      document.getElementById('secIndicator').textContent = m.sectionIndicator;
      document.getElementById('lblIndicatorToggle').textContent = m.indicatorToggleLabel;
      document.getElementById('descIndicatorToggle').textContent = m.indicatorToggleDesc;
      document.getElementById('indicatorEnabled').checked = Boolean(s.indicatorEnabled);
      document.getElementById('lblIndicatorPeriod').textContent = m.indicatorPeriodLabel;
      document.getElementById('descIndicatorPeriod').textContent = m.indicatorPeriodDesc;
      renderPills('indicatorPeriodGroup', [
        { value: 'auto', label: m.periodAuto },
        { value: '5h', label: m.period5h },
        { value: 'weekly', label: m.periodWeekly },
        { value: 'both', label: m.periodBoth }
      ], s.indicatorPeriod || 'both', value => patchSettings({ indicatorPeriod: value }));

      document.getElementById('lblIndicatorPalette').textContent = m.indicatorPaletteLabel;
      document.getElementById('descIndicatorPalette').textContent = m.indicatorPaletteDesc;
      renderPills('indicatorPaletteGroup', [
        { value: 'semantic', label: m.paletteSemantic, swatch: 'conic-gradient(#10b981 0deg 140deg, #f59e0b 140deg 250deg, #ef4444 250deg 360deg)' },
        { value: 'ocean', label: m.paletteOcean, swatch: 'linear-gradient(135deg, #10b981 50%, #38bdf8 50%)' },
        { value: 'aurora', label: m.paletteAurora, swatch: 'linear-gradient(135deg, #10b981 50%, #a78bfa 50%)' },
        { value: 'coral', label: m.paletteCoral, swatch: 'linear-gradient(135deg, #22d3ee 50%, #fb7185 50%)' },
        { value: 'sunset', label: m.paletteSunset, swatch: 'linear-gradient(135deg, #38bdf8 50%, #f59e0b 50%)' },
        { value: 'slate', label: m.paletteSlate, swatch: 'linear-gradient(135deg, #10b981 50%, #94a3b8 50%)' }
      ], s.indicatorPalette || 'semantic', value => patchSettings({ indicatorPalette: value }));

      document.getElementById('lblIndicatorShowLabels').textContent = m.indicatorShowLabelsLabel;
      document.getElementById('descIndicatorShowLabels').textContent = m.indicatorShowLabelsDesc;
      document.getElementById('indicatorShowLabels').checked = Boolean(s.indicatorShowLabels);

      document.getElementById('lblIndicatorStatusPulse').textContent = m.indicatorStatusPulseLabel;
      document.getElementById('descIndicatorStatusPulse').textContent = m.indicatorStatusPulseDesc;
      document.getElementById('indicatorStatusPulseEnabled').checked = Boolean(s.indicatorStatusPulseEnabled);

      const dailyMode = s.popoverDailyWeeklyQuotaMode || 'off';
      const dailyQuotaOn = dailyMode === 'live' || dailyMode === 'budget';
      if (dailyQuotaOn) lastDailyQuotaMode = dailyMode;
      const dailyQuotaRow = document.getElementById('popoverDailyQuotaRow');
      const dailyQuotaGroup = document.getElementById('popoverDailyQuotaGroup');
      const dailyBoundaryRow = document.getElementById('popoverDailyBoundaryRow');

      document.getElementById('lblPopoverDailyQuota').textContent = m.popoverDailyQuotaLabel;
      document.getElementById('descPopoverDailyQuota').textContent = m.popoverDailyQuotaDesc;
      document.getElementById('popoverDailyQuotaEnabled').checked = dailyQuotaOn;
      dailyQuotaGroup.style.display = dailyQuotaOn ? '' : 'none';
      if (dailyQuotaOn) {
        dailyQuotaRow.removeAttribute('data-last');
      } else {
        dailyQuotaRow.setAttribute('data-last', 'true');
      }
      renderPills('popoverDailyQuotaGroup', [
        { value: 'live', label: m.dailyQuotaLive },
        { value: 'budget', label: m.dailyQuotaBudget }
      ], dailyQuotaOn ? dailyMode : lastDailyQuotaMode, value => {
        lastDailyQuotaMode = value;
        patchSettings({ popoverDailyWeeklyQuotaMode: value });
      });

      dailyBoundaryRow.style.display = dailyQuotaOn ? '' : 'none';
      document.getElementById('lblPopoverDailyBoundary').textContent = m.popoverDailyBoundaryLabel;
      document.getElementById('descPopoverDailyBoundary').textContent = m.popoverDailyBoundaryDesc;
      renderPills('popoverDailyBoundaryGroup', [
        { value: 'calendar', label: m.dailyBoundaryCalendar },
        { value: 'cycle', label: m.dailyBoundaryCycle }
      ], s.popoverDailyWeeklyQuotaBoundary || 'calendar', value => patchSettings({ popoverDailyWeeklyQuotaBoundary: value }));

      document.getElementById('secHalo').textContent = m.sectionHalo;
      document.getElementById('lblHaloToggle').textContent = m.haloToggleLabel;
      document.getElementById('descHaloToggle').textContent = m.haloToggleDesc;
      document.getElementById('haloEnabled').checked = Boolean(s.haloEnabled);
      document.getElementById('lblHaloPeriod').textContent = m.haloPeriodLabel;
      document.getElementById('descHaloPeriod').textContent = m.haloPeriodDesc;
      renderPills('haloPeriodGroup', [
        { value: 'auto', label: m.periodAuto },
        { value: '5h', label: m.period5h },
        { value: 'weekly', label: m.periodWeekly }
      ], s.haloPeriod || '5h', value => patchSettings({ haloPeriod: value }));

      document.getElementById('lblHaloTone').textContent = m.haloToneLabel;
      document.getElementById('descHaloTone').textContent = m.haloToneDesc;
      renderPills('haloToneGroup', [
        { value: 'semantic', label: m.toneSemantic, swatch: 'conic-gradient(#10b981 0deg 140deg, #f59e0b 140deg 250deg, #ef4444 250deg 360deg)' },
        { value: 'monochrome', label: m.toneMonochrome, swatch: 'linear-gradient(135deg, #94a3b8 50%, #e2e8f0 50%)' }
      ], s.haloTone || 'semantic', value => patchSettings({ haloTone: value }));

      document.getElementById('secSidebarRunning').textContent = m.sectionSidebarRunning;
      document.getElementById('lblSidebarRunningToggle').textContent = m.sidebarRunningToggleLabel;
      document.getElementById('descSidebarRunningToggle').textContent = m.sidebarRunningToggleDesc;
      document.getElementById('sidebarRunningEnabled').checked = s.sidebarRunningEnabled !== false;
      document.getElementById('lblSidebarRunningTone').textContent = m.sidebarRunningToneLabel;
      document.getElementById('descSidebarRunningTone').textContent = m.sidebarRunningToneDesc;
      renderPills('sidebarRunningToneGroup', [
        { value: 'teal', label: m.sidebarToneTeal, swatch: '#10b981' },
        { value: 'accent', label: m.sidebarToneAccent, swatch: '#3b82f6' }
      ], s.sidebarRunningTone || 'teal', value => patchSettings({ sidebarRunningTone: value }));

      document.getElementById('secSidebarQuotaCard').textContent = m.sectionSidebarQuotaCard;
      document.getElementById('lblSidebarQuotaCardToggle').textContent = m.sidebarQuotaCardToggleLabel;
      document.getElementById('descSidebarQuotaCardToggle').textContent = m.sidebarQuotaCardToggleDesc;
      document.getElementById('sidebarQuotaCardEnabled').checked = Boolean(s.sidebarQuotaCardEnabled);

      document.getElementById('secComposerGitBar').textContent = m.sectionComposerGitBar;
      document.getElementById('lblComposerGitBarToggle').textContent = m.composerGitBarToggleLabel;
      document.getElementById('descComposerGitBarToggle').textContent = m.composerGitBarToggleDesc;
      document.getElementById('composerGitBarEnabled').checked = s.composerGitBarEnabled !== false;

      document.getElementById('secStartup').textContent = m.sectionStartup;
      document.getElementById('lblAutoRelaunch').textContent = m.autoRelaunchLabel;
      document.getElementById('descAutoRelaunch').textContent = m.autoRelaunchDesc;
      document.getElementById('autoRelaunchOnMissingCdp').checked = Boolean(s.autoRelaunchOnMissingCdp);
      const startupSection = document.getElementById('startupSection');
      const autoRelaunchRow = document.getElementById('autoRelaunchRow');
      const shortcutRow = document.getElementById('desktopShortcutRow');
      const shortcutModeRow = document.getElementById('desktopShortcutModeRow');
      if (BOOT.platform === 'win32') {
        startupSection.style.display = 'block';
        autoRelaunchRow.style.display = 'none';
        shortcutRow.style.display = 'flex';
        shortcutModeRow.style.display = 'flex';
        document.getElementById('lblDesktopShortcut').textContent = m.desktopShortcutLabel;
        document.getElementById('descDesktopShortcut').textContent = m.desktopShortcutDesc;
        document.getElementById('windowsDesktopShortcutEnabled').checked = Boolean(s.windowsDesktopShortcutEnabled);
        document.getElementById('lblDesktopShortcutMode').textContent = m.desktopShortcutModeLabel;
        document.getElementById('descDesktopShortcutMode').textContent = m.desktopShortcutModeDesc;
        renderPills('desktopShortcutModeGroup', [
          { value: 'patch_native', label: m.desktopShortcutModePatchNative },
          { value: 'create_separate', label: m.desktopShortcutModeCreateSeparate }
        ], s.windowsDesktopShortcutMode || 'patch_native', value => patchSettings({ windowsDesktopShortcutMode: value }));
      } else if (BOOT.platform === 'darwin') {
        startupSection.style.display = 'block';
        autoRelaunchRow.style.display = 'flex';
        shortcutRow.style.display = 'none';
        shortcutModeRow.style.display = 'none';
      } else {
        startupSection.style.display = 'none';
      }

      const u = currentState.update || {};
      const uPhase = u.phase || 'idle';
      const uBusy = uPhase === 'downloading' || uPhase === 'verifying' || uPhase === 'installing';
      document.getElementById('secUpdates').textContent = m.sectionUpdates;
      document.getElementById('lblAutoUpdateCheck').textContent = m.autoUpdateCheckLabel;
      document.getElementById('descAutoUpdateCheck').textContent = m.autoUpdateCheckDesc;
      document.getElementById('autoUpdateCheckEnabled').checked = s.autoUpdateCheckEnabled !== false;
      document.getElementById('lblComposerUpdateBadge').textContent = m.composerUpdateBadgeLabel;
      document.getElementById('descComposerUpdateBadge').textContent = m.composerUpdateBadgeDesc;
      document.getElementById('composerUpdateBadgeEnabled').checked = Boolean(s.composerUpdateBadgeEnabled);
      document.getElementById('lblUpdateCheck').textContent = m.updateCheckLabel + ' v' + BOOT.version;
      const upToDateLine = uPhase === 'up_to_date' && u.lastCheckedAt
        ? (fmt(m.updateUpToDate, { version: BOOT.version }) + ' · ' + formatCheckedTime(u.lastCheckedAt))
        : formatCheckedTime(u.lastCheckedAt);
      document.getElementById('descUpdateCheck').textContent = upToDateLine;
      const checkUpdateBtn = document.getElementById('checkUpdateBtn');
      checkUpdateBtn.disabled = uPhase === 'checking' || uBusy;
      checkUpdateBtn.textContent = uPhase === 'checking' ? m.checkingUpdateButton : m.checkUpdateButton;

      const updateCard = document.getElementById('updateCard');
      const updateTitle = document.getElementById('updateTitle');
      const updateDesc = document.getElementById('updateDesc');
      const updateActions = document.getElementById('updateActions');
      updateActions.replaceChildren();
      const showUpdateCard = Boolean(u.hasAvailableUpdate || uBusy || uPhase === 'updated_pending_reload' || uPhase === 'error');
      if (!showUpdateCard) {
        updateCard.style.display = 'none';
      } else {
        updateCard.style.display = 'block';
        const releaseHref = u.releaseUrl || 'https://github.com/leafney/agy-quota/releases';
        const makeReleaseLink = () => {
          const a = document.createElement('a');
          a.className = 'link-btn';
          a.href = releaseHref;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = m.viewReleaseButton;
          return a;
        };

        if (uPhase === 'updated_pending_reload') {
          updateCard.setAttribute('data-level', 'ok');
          updateTitle.textContent = fmt(m.updateDoneTitle, { version: u.updatedToVersion || u.latestVersion || '' });
          updateDesc.textContent = u.canOneClickRelaunch
            ? m.updateDoneDescMac
            : (BOOT.platform === 'win32'
              ? ((s.windowsDesktopShortcutMode || 'patch_native') !== 'create_separate' ? m.updateDoneDescWinNative : m.updateDoneDescWin)
              : m.updateDoneDescOther);
          if (u.canOneClickRelaunch) {
            const relaunchAfterUpd = document.createElement('button');
            relaunchAfterUpd.type = 'button';
            relaunchAfterUpd.className = 'primary';
            relaunchAfterUpd.textContent = m.relaunchButton;
            relaunchAfterUpd.onclick = async () => {
              relaunchAfterUpd.disabled = true;
              relaunchAfterUpd.textContent = m.relaunchingButton;
              try {
                const res = await api('/api/relaunch', 'POST', {});
                if (res && res.triggered === false) {
                  document.getElementById('feedback').textContent = res.error || m.relaunchFailed;
                  relaunchAfterUpd.disabled = false;
                  relaunchAfterUpd.textContent = m.relaunchButton;
                } else {
                  document.getElementById('feedback').textContent = m.relaunchTriggered;
                }
              } catch {
                document.getElementById('feedback').textContent = m.relaunchFailed;
                relaunchAfterUpd.disabled = false;
                relaunchAfterUpd.textContent = m.relaunchButton;
              }
            };
            updateActions.append(relaunchAfterUpd);
          }
          updateActions.append(makeReleaseLink());
        } else if (uBusy) {
          updateCard.setAttribute('data-level', 'info');
          updateTitle.textContent = fmt(m.updateAvailableTitle, { version: u.latestVersion || '' });
          const stepText = uPhase === 'downloading'
            ? fmt(m.updateDownloading, { version: u.latestVersion || '' })
            : (uPhase === 'verifying' ? m.updateVerifying : fmt(m.updateInstalling, { version: u.latestVersion || '' }));
          updateDesc.textContent = stepText;
          const busyBtn = document.createElement('button');
          busyBtn.type = 'button';
          busyBtn.className = 'primary';
          busyBtn.disabled = true;
          busyBtn.textContent = m.updatingButton;
          updateActions.append(busyBtn);
        } else if (uPhase === 'error') {
          updateCard.setAttribute('data-level', 'danger');
          updateTitle.textContent = m.updateErrorTitle;
          updateDesc.textContent = u.error || '';
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'primary';
          retryBtn.textContent = m.retryUpdateButton;
          retryBtn.onclick = async () => {
            retryBtn.disabled = true;
            try {
              const targetApi = u.latestVersion ? '/api/update/apply' : '/api/update/check';
              currentState = await api(targetApi, 'POST', {});
              render();
            } finally {
              await refreshStatus();
            }
          };
          updateActions.append(retryBtn, makeReleaseLink());
        } else {
          updateCard.setAttribute('data-level', 'info');
          updateTitle.textContent = fmt(m.updateAvailableTitle, { version: u.latestVersion || '' });
          updateDesc.textContent = m.updateAvailableDesc;
          const applyBtn = document.createElement('button');
          applyBtn.type = 'button';
          applyBtn.className = 'primary';
          applyBtn.textContent = m.updateNowButton;
          applyBtn.onclick = async () => {
            applyBtn.disabled = true;
            applyBtn.textContent = m.updatingButton;
            try {
              currentState = await api('/api/update/apply', 'POST', {});
              render();
            } finally {
              await refreshStatus();
            }
          };
          const dismissBtn = document.createElement('button');
          dismissBtn.type = 'button';
          dismissBtn.textContent = m.dismissUpdateButton;
          dismissBtn.onclick = async () => {
            dismissBtn.disabled = true;
            currentState = await api('/api/update/dismiss', 'POST', {});
            render();
          };
          updateActions.append(applyBtn, makeReleaseLink(), dismissBtn);
        }
      }

      for (const block of document.querySelectorAll('.depend-enabled')) {
        block.setAttribute('data-disabled', String(!isEnabled));
        for (const ctrl of block.querySelectorAll('button, input, select')) {
          ctrl.disabled = !isEnabled;
        }
      }

      const card = document.getElementById('statusCard');
      const titleEl = document.getElementById('statusTitle');
      const quickEl = document.getElementById('quickActions');
      const extraEl = document.getElementById('statusExtra');
      const descEl = document.getElementById('statusDesc');
      const metaEl = document.getElementById('statusMeta');
      const actionsEl = document.getElementById('statusActions');
      const cmdBox = document.getElementById('cmdBox');

      metaEl.textContent = 'Antigravity ' + (h.appVersion || m.unknownVersion) + ' | v' + BOOT.version;
      quickEl.replaceChildren();
      actionsEl.replaceChildren();
      cmdBox.style.display = 'none';
      extraEl.style.display = 'none';

      const st = !isEnabled ? 'disabled' : (h.state || 'connecting');

      const recheckBtn = document.createElement('button');
      recheckBtn.type = 'button';
      recheckBtn.textContent = m.recheckButton;
      recheckBtn.onclick = async () => {
        recheckBtn.disabled = true;
        try {
          await api('/api/recheck', 'POST', {});
          await refreshStatus();
        } finally {
          recheckBtn.disabled = false;
        }
      };

      quickEl.append(recheckBtn);
      if (BOOT.platform === 'darwin') {
        const relaunchBtn = document.createElement('button');
        relaunchBtn.type = 'button';
        if (st === 'cdp_missing') relaunchBtn.className = 'primary';
        relaunchBtn.textContent = m.relaunchButton;
        relaunchBtn.onclick = async () => {
          relaunchBtn.disabled = true;
          relaunchBtn.textContent = m.relaunchingButton;
          try {
            const res = await api('/api/relaunch', 'POST', {});
            if (res && res.triggered === false) {
              document.getElementById('feedback').textContent = res.error || m.relaunchFailed;
              relaunchBtn.disabled = false;
              relaunchBtn.textContent = m.relaunchButton;
            } else {
              document.getElementById('feedback').textContent = m.relaunchTriggered;
            }
          } catch {
            document.getElementById('feedback').textContent = m.relaunchFailed;
            relaunchBtn.disabled = false;
            relaunchBtn.textContent = m.relaunchButton;
          }
        };
        quickEl.append(relaunchBtn);
      }

      if (st === 'disabled') {
        card.setAttribute('data-level', 'warn');
        titleEl.textContent = m.statusDisabled;
      } else if (st === 'ok') {
        card.setAttribute('data-level', 'ok');
        titleEl.textContent = m.statusConnected;
      } else if (st === 'cdp_missing') {
        card.setAttribute('data-level', 'warn');
        if (BOOT.platform === 'win32') {
          const isPatchMode = (s.windowsDesktopShortcutMode || 'patch_native') !== 'create_separate';
          titleEl.textContent = m.statusCdpMissing;
          descEl.textContent = s.windowsDesktopShortcutEnabled
            ? (isPatchMode ? m.statusCdpMissingDescWinNativeReady : m.statusCdpMissingDescWinReady)
            : m.statusCdpMissingDescWin;
        } else if (BOOT.platform === 'darwin') {
          titleEl.textContent = h.autoRelaunchBlocked ? m.statusAutoRelaunchBlocked : m.statusCdpMissing;
          descEl.textContent = h.autoRelaunchBlocked ? m.statusAutoRelaunchBlockedDesc : m.statusCdpMissingDesc;
        } else {
          titleEl.textContent = m.statusCdpMissing;
          descEl.textContent = m.statusCdpMissingDescLinux;
        }
        extraEl.style.display = 'block';
        if (BOOT.platform === 'win32') {
          const isPatchMode = (s.windowsDesktopShortcutMode || 'patch_native') !== 'create_separate';
          const shortcutBtn = document.createElement('button');
          shortcutBtn.type = 'button';
          if (!s.windowsDesktopShortcutEnabled) shortcutBtn.className = 'primary';
          shortcutBtn.textContent = s.windowsDesktopShortcutEnabled
            ? (isPatchMode ? m.repatchNativeShortcutButton : m.recreateDesktopShortcutButton)
            : (isPatchMode ? m.patchNativeShortcutButton : m.createDesktopShortcutButton);
          shortcutBtn.onclick = async () => {
            shortcutBtn.disabled = true;
            shortcutBtn.textContent = m.creatingDesktopShortcutButton;
            try {
              const res = await patchSettings({ windowsDesktopShortcutEnabled: true });
              const sr = res?.shortcutResult;
              if (sr?.ok && sr.action === 'patched') {
                const total = Number(sr.patchedCount || 0) + Number(sr.alreadyCount || 0);
                document.getElementById('feedback').textContent = fmt(m.desktopShortcutPatched, { count: total });
              } else if (sr?.ok) {
                document.getElementById('feedback').textContent = fmt(m.desktopShortcutCreated, { path: sr.shortcutPath || '' });
              } else if (sr) {
                document.getElementById('feedback').textContent = fmt(m.desktopShortcutFailed, { error: sr.error || sr.reason || 'Unknown error' });
              }
            } catch {
              document.getElementById('feedback').textContent = fmt(m.desktopShortcutFailed, { error: 'Request failed' });
              render();
            }
          };
          actionsEl.append(shortcutBtn);
        }
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.textContent = m.copyCommandButton;
        copyBtn.onclick = async () => {
          try { await navigator.clipboard.writeText(BOOT.launchCommand); } catch {}
          copyBtn.textContent = m.copiedCommand;
          setTimeout(() => { copyBtn.textContent = m.copyCommandButton; }, 1600);
        };
        const diagBtn = document.createElement('button');
        diagBtn.type = 'button';
        diagBtn.textContent = m.copyDiagButton;
        diagBtn.onclick = async () => {
          const diag = JSON.stringify({ pluginVersion: BOOT.version, platform: BOOT.platform, health: h, settings: s }, null, 2);
          try { await navigator.clipboard.writeText(diag); } catch {}
          diagBtn.textContent = m.copiedDiag;
          setTimeout(() => { diagBtn.textContent = m.copyDiagButton; }, 1600);
        };
        actionsEl.append(copyBtn, diagBtn);
        cmdBox.style.display = 'block';
        cmdBox.textContent = BOOT.launchCommand;
      } else if (st === 'incompatible_store' || st === 'incompatible_dom' || st === 'runtime_error') {
        card.setAttribute('data-level', 'danger');
        titleEl.textContent = m.statusIncompatibleTitle;
        descEl.textContent = st === 'incompatible_store'
          ? m.statusIncompatibleStore
          : (st === 'incompatible_dom' ? m.statusIncompatibleDom : m.statusRuntimeError);
        extraEl.style.display = 'block';
        const diagBtn = document.createElement('button');
        diagBtn.type = 'button';
        diagBtn.textContent = m.copyDiagButton;
        diagBtn.onclick = async () => {
          const diag = JSON.stringify({ pluginVersion: BOOT.version, health: h, settings: s }, null, 2);
          try { await navigator.clipboard.writeText(diag); } catch {}
          diagBtn.textContent = m.copiedDiag;
          setTimeout(() => { diagBtn.textContent = m.copyDiagButton; }, 1600);
        };
        actionsEl.append(diagBtn);
      } else {
        card.setAttribute('data-level', 'warn');
        titleEl.textContent = m.statusConnecting;
      }
    }

    async function patchSettings(patch) {
      const res = await api('/api/settings', 'POST', patch);
      currentState = res;
      if (res && res.shortcutResult) {
        const sr = res.shortcutResult;
        const m = msg();
        const fb = document.getElementById('shortcutFeedback');
        if (sr.ok && sr.action === 'patched') {
          const total = Number(sr.patchedCount || 0) + Number(sr.alreadyCount || 0);
          fb.textContent = fmt(m.desktopShortcutPatched, { count: total });
        } else if (sr.ok && sr.action === 'created') {
          fb.textContent = fmt(m.desktopShortcutCreated, { path: sr.shortcutPath || '' });
        } else if (sr.ok && sr.action === 'removed') {
          fb.textContent = m.desktopShortcutRemoved;
        } else if (!sr.ok) {
          fb.textContent = fmt(m.desktopShortcutFailed, { error: sr.error || sr.reason || 'Unknown error' });
        }
      }
      render();
      return res;
    }

    async function refreshStatus() {
      try {
        currentState = await api('/api/status', 'GET');
        render();
      } catch {}
    }

    document.getElementById('enabled').addEventListener('change', e => patchSettings({ enabled: e.target.checked }));
    document.getElementById('contextRingEnabled').addEventListener('change', e => patchSettings({ contextRingEnabled: e.target.checked }));
    document.getElementById('indicatorEnabled').addEventListener('change', e => patchSettings({ indicatorEnabled: e.target.checked }));
    document.getElementById('indicatorShowLabels').addEventListener('change', e => patchSettings({ indicatorShowLabels: e.target.checked }));
    document.getElementById('indicatorStatusPulseEnabled').addEventListener('change', e => patchSettings({ indicatorStatusPulseEnabled: e.target.checked }));
    document.getElementById('popoverDailyQuotaEnabled').addEventListener('change', e => {
      patchSettings({ popoverDailyWeeklyQuotaMode: e.target.checked ? lastDailyQuotaMode : 'off' });
    });
    document.getElementById('haloEnabled').addEventListener('change', e => patchSettings({ haloEnabled: e.target.checked }));
    document.getElementById('sidebarRunningEnabled').addEventListener('change', e => patchSettings({ sidebarRunningEnabled: e.target.checked }));
    document.getElementById('sidebarQuotaCardEnabled').addEventListener('change', e => patchSettings({ sidebarQuotaCardEnabled: e.target.checked }));
    document.getElementById('composerGitBarEnabled').addEventListener('change', e => patchSettings({ composerGitBarEnabled: e.target.checked }));
    document.getElementById('autoRelaunchOnMissingCdp').addEventListener('change', e => patchSettings({ autoRelaunchOnMissingCdp: e.target.checked }));
    document.getElementById('windowsDesktopShortcutEnabled').addEventListener('change', e => patchSettings({ windowsDesktopShortcutEnabled: e.target.checked }));
    document.getElementById('autoUpdateCheckEnabled').addEventListener('change', e => patchSettings({ autoUpdateCheckEnabled: e.target.checked }));
    document.getElementById('composerUpdateBadgeEnabled').addEventListener('change', e => patchSettings({ composerUpdateBadgeEnabled: e.target.checked }));
    document.getElementById('checkUpdateBtn').addEventListener('click', async () => {
      const btn = document.getElementById('checkUpdateBtn');
      btn.disabled = true;
      btn.textContent = msg().checkingUpdateButton;
      try {
        currentState = await api('/api/update/check', 'POST', {});
        render();
      } catch {
        await refreshStatus();
      }
    });

    refreshStatus();
    setInterval(refreshStatus, 3000);
  </script>
</body>
</html>`;
}

export function startSidecarPanel({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
  version = '1.1.0',
  platform = process.platform,
  launchCommand = buildManualLaunchCommand({ platform }),
  getStatus,
  onUpdateSettings,
  onRelaunch,
  onRecheck,
  onCheckUpdate,
  onApplyUpdate,
  onDismissUpdate,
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
        res.end(renderPanelHtml({ version, platform, launchCommand }));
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
      if (req.method === 'POST' && url.pathname === '/api/update/check' && onCheckUpdate) {
        const result = await onCheckUpdate();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/update/apply' && onApplyUpdate) {
        const result = await onApplyUpdate();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/update/dismiss' && onDismissUpdate) {
        const result = await onDismissUpdate();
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
