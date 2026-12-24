import test from 'node:test';
import assert from 'node:assert/strict';
import { selectAntigravityPageTarget } from '../lib/cdp-injector.mjs';

test('selectAntigravityPageTarget ignores data: splash/backdrop pages and picks main Antigravity window', () => {
  const targets = [
    {
      id: 'splash-1',
      type: 'page',
      title: 'data:text/html;charset=utf-8,...',
      url: 'data:text/html;charset=utf-8,%3C!DOCTYPE%20html%3E...',
      webSocketDebuggerUrl: 'ws://127.0.0.1:50000/devtools/page/splash-1'
    },
    {
      id: 'main-1',
      type: 'page',
      title: 'My Session - Antigravity',
      url: 'http://127.0.0.1:61903/c/abc-123?tab=sidecar',
      webSocketDebuggerUrl: 'ws://127.0.0.1:50000/devtools/page/main-1'
    },
    {
      id: 'sidecar-iframe',
      type: 'iframe',
      title: 'plugin://agy-quota--quota/',
      url: 'plugin://agy-quota--quota/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:50000/devtools/page/sidecar-iframe'
    },
    {
      id: 'backdrop-1',
      type: 'page',
      title: 'data:text/html,<!doctype html>',
      url: 'data:text/html,<!doctype html>',
      webSocketDebuggerUrl: 'ws://127.0.0.1:50000/devtools/page/backdrop-1'
    }
  ];

  const picked = selectAntigravityPageTarget(targets);
  assert.equal(picked?.id, 'main-1');
});

test('selectAntigravityPageTarget returns null when only splash or devtools pages exist', () => {
  const targets = [
    { id: 'splash', type: 'page', url: 'data:text/html,splash', webSocketDebuggerUrl: 'ws://127.0.0.1/splash' },
    { id: 'dev', type: 'page', url: 'devtools://devtools/bundled/inspector.html', webSocketDebuggerUrl: 'ws://127.0.0.1/dev' }
  ];
  assert.equal(selectAntigravityPageTarget(targets), null);
});
