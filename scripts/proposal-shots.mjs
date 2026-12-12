#!/usr/bin/env node
/**
 * Proposal preview: screenshots the real app, then the same screens with
 * docs/proposal/proposal.css injected. Nothing in src/ is modified.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const EDGE = 'D:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP = 'http://localhost:5199/';
const OUT = path.resolve(process.env.SHOT_DIR || 'docs/proposal/shots');
const CSS = readFileSync(path.resolve('docs/proposal/proposal.css'), 'utf8');
const INJECT = process.env.NO_INJECT !== '1';
const PORT = 9500 + Math.floor(Math.random() * 300);
mkdirSync(OUT, { recursive: true });

const profile = mkdtempSync(path.join(tmpdir(), 'bp-proposal-'));
const browser = spawn(EDGE, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--window-size=1440,1000',
  'about:blank',
], { stdio: 'ignore' });

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(label, check, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await check();
    if (value) return value;
    await delay(150);
  }
  throw new Error(`Timed out: ${label}`);
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function evaluate(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text);
  return res.result.value;
}

async function shot(cdp, name) {
  const res = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  writeFileSync(path.join(OUT, name), Buffer.from(res.data, 'base64'));
  console.log(`  ${name}`);
}

async function openPage() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(APP)}`, { method: 'PUT' });
  const target = await res.json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await desktop(cdp);
  return cdp;
}

async function desktop(cdp) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
}

async function mobile(cdp) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}

const inject = (cdp) => {
  if (!INJECT) return Promise.resolve(true);
  return evaluate(cdp, `(() => {
  if (document.getElementById('proposal-css')) return true;
  const style = document.createElement('style');
  style.id = 'proposal-css';
  style.textContent = ${JSON.stringify(CSS)};
  document.head.appendChild(style);
  return true;
})()`);
};

const clickText = (text, selector = 'button') => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) =>
    (node.textContent || '').toLowerCase().includes(${JSON.stringify(text.toLowerCase())}));
  if (!el) return false;
  el.click();
  return true;
})()`;

async function main() {
  await waitFor('devtools', async () => {
    try { return (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok; } catch { return false; }
  });

  const home = await openPage();
  await waitFor('home', () => evaluate(home, `!!document.querySelector('.console-panel')`));
  await delay(400);
  // Present the browser demo in its normal same-device mode instead of the
  // dev-server "relay unreachable" state.
  await evaluate(home, `(() => {
    document.querySelector('.connection-card .text-button')?.click();
    return true;
  })()`);
  await delay(200);
  await evaluate(home, clickText('same device', '.transport-advanced .segmented button'));
  await delay(200);
  await evaluate(home, `(() => {
    const done = [...document.querySelectorAll('.connection-card .text-button')]
      .find((button) => button.textContent.trim() === 'Done');
    done?.click();
    return true;
  })()`);
  await delay(300);
  await shot(home, '01-home-before.png');

  await inject(home);
  await delay(500);
  await shot(home, '02-home-after.png');

  await evaluate(home, `(() => {
    document.documentElement.dataset.theme = 'light';
    return true;
  })()`);
  await delay(350);
  await shot(home, '03-home-after-light.png');
  await evaluate(home, `(() => {
    document.documentElement.dataset.theme = 'dark';
    return true;
  })()`);
  await delay(300);

  await mobile(home);
  await delay(500);
  await shot(home, '04-home-mobile.png');

  await desktop(home);
  await delay(300);
  const hosted = await evaluate(home, `(() => {
    const card = document.querySelector('.setlist-card');
    const button = card && [...card.querySelectorAll('button')].find((b) =>
      b.textContent.toLowerCase().includes('host this set'));
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!hosted) throw new Error('No setlist card host button');
  await waitFor('host stage', () => evaluate(home, `!!document.querySelector('.bpm-value')`));
  await delay(600);
  await shot(home, '05-host-after.png');

  await evaluate(home, clickText('start click'));
  await delay(1400);
  await shot(home, '06-host-playing-after.png');

  await evaluate(home, clickText('invite'));
  await waitFor('pairing card', () => evaluate(home, `!!document.querySelector('.pairing-card')`));
  await delay(300);
  await shot(home, '05b-pairing-after.png');
  await evaluate(home, `document.querySelector('.pairing-card .icon-button')?.click()`);
  await delay(250);

  await mobile(home);
  await delay(500);
  await shot(home, '07-host-mobile-after.png');
  await desktop(home);

  const settings = await openPage();
  await waitFor('settings entry', () => evaluate(settings, `!!document.querySelector('.nav-settings')`));
  await inject(settings);
  await evaluate(settings, `document.querySelector('.nav-settings').click()`);
  await waitFor('settings screen', () => evaluate(settings, `!!document.querySelector('.settings-screen')`));
  await delay(400);
  await shot(settings, '08-settings-after.png');

  const editor = await openPage();
  await waitFor('editor entry', () => evaluate(editor, `!!document.querySelector('.nav-setlists')`));
  await inject(editor);
  await evaluate(editor, `document.querySelector('.nav-setlists').click()`);
  await waitFor('editor', () => evaluate(editor, `!!document.querySelector('.editor-main')`));
  await delay(400);
  await shot(editor, '09-editor-after.png');

  home.ws.close();
  settings.ws.close();
  editor.ws.close();
}

try {
  await main();
  console.log(`\nDone: ${OUT}`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  browser.kill();
}
