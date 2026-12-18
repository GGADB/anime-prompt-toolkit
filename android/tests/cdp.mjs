// Minimal Chrome DevTools Protocol helper used by the app's local UI tests.
// Usage example is in tests/e2e_handbook.mjs / tests/e2e_translator.mjs.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('Chrome/Edge not found; set CHROME_PATH');
}

export class Page {
  constructor(ws, chrome, profileDir, events) {
    this.ws = ws; this.chrome = chrome; this.profileDir = profileDir;
    this.seq = 0; this.pending = new Map(); this.events = events; this.errors = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') {
        this.errors.push('exception: ' + JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      } else if (m.method === 'Runtime.consoleAPICalled') {
        const txt = m.params.args.map(a => a.value !== undefined ? String(a.value) : (a.description || '')).join(' ');
        if (m.params.type === 'error' || m.params.type === 'warning') this.errors.push(m.params.type + ': ' + txt);
        for (let i = this.events.length - 1; i >= 0; i--) {
          if (this.events[i].method === m.method) { this.events[i].resolve(m.params); this.events.splice(i, 1); break; }
        }
      } else {
        for (let i = this.events.length - 1; i >= 0; i--) {
          if (this.events[i].method === m.method) { this.events[i].resolve(m.params); this.events.splice(i, 1); break; }
        }
      }
    };
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  once(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const rec = { method, resolve: (p) => { clearTimeout(timer); resolve(p); } };
      const timer = setTimeout(() => { const i = this.events.indexOf(rec); if (i >= 0) this.events.splice(i, 1); reject(new Error('timeout waiting for ' + method)); }, timeout);
      this.events.push(rec);
    });
  }
  async goto(url) {
    const loaded = this.once('Page.loadEventFired', 20000);
    await this.send('Page.navigate', { url });
    await loaded;
    await sleep(350);
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async screenshot(outPath, opts = {}) {
    mkdirSync(path.dirname(outPath), { recursive: true });
    const shot = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!opts.fullPage });
    writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
    return outPath;
  }
  async close() {
    try { this.ws.close(); } catch {}
    try { this.chrome.kill(); } catch {}
    await sleep(250);
  }
}

export async function launchPage({ width = 412, height = 915, mobile = true, port = 9345, dsf = 2 } = {}) {
  const chromePath = findChrome();
  const profileDir = path.join(os.tmpdir(), 'anima-ui-test-' + port + '-' + Date.now());
  mkdirSync(profileDir, { recursive: true });
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--disable-background-networking', '--mute-audio', '--disable-extensions',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, 'about:blank'
  ], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch {}
    await sleep(150);
  }
  if (!target) { chrome.kill(); throw new Error('Chrome devtools target not available'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const events = [];
  const page = new Page(ws, chrome, profileDir, events);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
  return page;
}

export function fileUrl(p) {
  return 'file:///' + path.resolve(p).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace('C%3A', 'C:');
}
