// test_callscreen_fix.mjs: media/callscreen_fix.js (the call screen reloads
// itself when its api-daemon setup never finished or was lost) against a fake
// page: timers, events, sessionStorage, telephony, XHR and location.reload.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'media/callscreen_fix.js'), 'utf8');

let bad = 0;
const check = (name, ok) => {
  if (!ok) { bad++; console.log('FAIL ' + name); }
};

// One page load. No sessionStorage or localStorage in the fake: using either
// throws here (the real page runs in the parent process, where they block).
function load({ hidden = true } = {}) {
  let now = 1000;
  const timers = new Map();
  let nextId = 1;
  const setTimeout = (f, ms) => { const id = nextId++; timers.set(id, { f, at: now + ms }); return id; };
  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      let first = null;
      for (const [id, t] of timers) if (t.at <= end && (!first || t.at < first[1].at)) first = [id, t];
      if (!first) break;
      timers.delete(first[0]);
      now = first[1].at;
      first[1].f();
    }
    now = end;
  };
  const listeners = {};
  const requests = [];
  const page = { reloads: 0, calls: [] };
  class XMLHttpRequest {
    open(m, url) { this.url = url; }
    send() { requests.push(this.url.replace(/&_=\d+$/, '')); setTimeout(() => this.onloadend && this.onloadend(), 5); }
  }
  const win = {
    setTimeout,
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
  };
  const ctx = {
    window: win,
    document: { hidden },
    navigator: { b2g: { telephony: { calls: page.calls, conferenceGroup: { calls: [], state: '' } } } },
    location: { reload: () => { page.reloads++; } },
    XMLHttpRequest,
    setTimeout,
    Date: { now: () => now },
    Math,
    parseInt,
    String,
  };
  vm.runInNewContext(src, ctx);
  const fire = (t) => (listeners[t] || []).forEach((f) => f({}));
  // index.js's setup finishing (our build edit).
  const ready = () => { win.__csReady = true; };
  return { advance, fire, ready, requests, page, ctx };
}

// A healthy page: a call arrives, nothing happens; idle checks do nothing.
{
  const p = load();
  p.advance(2000);
  p.ready();
  p.advance(60000);
  p.fire('hashchange');
  p.advance(3600000);
  check('healthy: no reload', p.page.reloads === 0);
  check('healthy: no csfix request', p.requests.length === 0);
}

// The page was just loaded fresh for this call (stock, after a free): its
// setup is still running, so a call within 15 s must not reload it.
{
  const p = load();
  p.advance(500);
  p.fire('hashchange');
  p.advance(5000);
  check('fresh page: a call does not reload', p.page.reloads === 0);
}

// Setup never finished: the next call reloads, after marking why.
{
  const p = load({ hidden: false });
  p.advance(20000);
  p.page.calls.push({ state: 'incoming' });
  p.fire('hashchange');
  check('not ready + call: mark first', p.requests[0] === '/manifest.webmanifest?csfix=notready-call');
  check('not ready + call: reload waits for the mark', p.page.reloads === 0);
  p.advance(10);
  check('not ready + call: reload', p.page.reloads === 1);
  p.fire('hashchange');
  p.advance(2000);
  check('not ready + call: only one reload', p.page.reloads === 1);
}

// Connection lost after a good setup: the next call reloads.
{
  const p = load({ hidden: false });
  p.advance(2000);
  p.ready();
  p.fire('session-disconnected');
  p.page.calls.push({ state: 'dialing' });
  p.fire('hashchange');
  p.advance(10);
  check('lost + call: reload', p.page.reloads === 1);
  check('lost + call: reason', p.requests[0] === '/manifest.webmanifest?csfix=lost-call');
}

// Connection lost, then back (lib_session reconnects): no reload.
{
  const p = load();
  p.advance(2000);
  p.ready();
  p.fire('session-disconnected');
  p.fire('services-load-complete');
  p.fire('hashchange');
  p.advance(3600000);
  check('lost then back: no reload', p.page.reloads === 0);
}

// Idle and hidden with setup never finished: the 60 s check reloads.
{
  const p = load();
  p.advance(59000);
  check('idle: nothing before 60 s', p.page.reloads === 0);
  p.advance(2000);
  check('idle not ready: reload at 60 s', p.page.reloads === 1);
  check('idle not ready: reason', p.requests[0] === '/manifest.webmanifest?csfix=notready-idle');
}

// Idle but shown, or during a call: never reload from the timer.
{
  const p = load({ hidden: false });
  p.advance(3600000);
  check('idle shown: no reload', p.page.reloads === 0);
  const q = load();
  q.page.calls.push({ state: 'connected' });
  q.advance(3600000);
  check('idle in a call: no reload', q.page.reloads === 0);
}

// Idle checks back off: 60 s, 120 s, 240 s, 480 s, then every 600 s.
{
  const p = load({ hidden: false });
  p.ready();
  p.advance(1000);
  const p2 = load();
  p2.ready();
  // Becomes broken late: lost at 1000 s after load.
  p2.advance(1000000);
  p2.fire('session-disconnected');
  // Checks so far at 60, 180, 420, 900, 1500 s: the next one is at 1500 s.
  p2.advance(499000);
  check('backoff: no check before 1500 s', p2.page.reloads === 0);
  p2.advance(2000);
  check('backoff: check at 1500 s reloads', p2.page.reloads === 1);
}

// Nothing that blocks: no web storage, no indexedDB, no synchronous XHR.
{
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  check('no sessionStorage/localStorage/indexedDB', !/sessionStorage|localStorage|indexedDB/.test(code));
  check('no synchronous XHR', !/\.open\([^)]*,\s*false\s*\)/.test(code));
  check('no importScripts/document.write', !/importScripts|document\.write/.test(code));
}

if (bad) {
  console.log(`test_callscreen_fix: ${bad} failed`);
  process.exit(1);
}
console.log('test_callscreen_fix: all passed');
