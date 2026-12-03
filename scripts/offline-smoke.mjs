#!/usr/bin/env node
/**
 * Offline PWA + same-device sync smoke test.
 *
 * 1. Loads the built app once so the service worker can precache the shell.
 * 2. Emulates a fully offline network at the browser protocol level.
 * 3. Reloads: the app must still boot from the service worker cache.
 * 4. Hosts a room, starts the click, opens a second offline tab as a client,
 *    and verifies BroadcastChannel sync still works with no network at all.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const EDGE =
  process.env.EDGE ?? 'D:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP = process.env.APP_URL ?? 'http://127.0.0.1:8787/';
const DEBUG_PORT = 9550 + Math.floor(Math.random() * 200);
const OUT = process.env.SHOT_DIR ?? path.join(tmpdir(), 'bandpulse-offline');
mkdirSync(OUT, { recursive: true });

const profile = mkdtempSync(path.join(tmpdir(), 'bp-offline-edge-'));
const browser = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1440,1000',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(label, check, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await check();
    if (value) return value;
    await delay(120);
  }
  throw new Error(`Timed out waiting for ${label}`);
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
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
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
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (result.exceptionDetails) throw new Error(`eval failed: ${result.exceptionDetails.text}`);
  return result.result.value;
}

async function screenshot(cdp, name) {
  const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const file = path.join(OUT, name);
  writeFileSync(file, Buffer.from(result.data, 'base64'));
  console.log(`  screenshot: ${file}`);
}

async function setOffline(cdp, offline) {
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline,
    latency: 0,
    downloadThroughput: offline ? 0 : -1,
    uploadThroughput: offline ? 0 : -1,
    connectionType: offline ? 'none' : 'wifi',
  });
}

async function openPage(url) {
  const response = await fetch(
    `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(url || 'about:blank')}`,
    { method: 'PUT' },
  );
  const target = await response.json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  return cdp;
}

const clickByText = (text) => `(() => {
  const el = [...document.querySelectorAll('button')].find((node) =>
    (node.textContent || '').toLowerCase().includes(${JSON.stringify(text.toLowerCase())}),
  );
  if (!el) return false;
  el.click();
  return true;
})()`;

const readText = (selector) => `document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`;

async function main() {
  await waitFor('devtools', async () => {
    try {
      return (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).ok;
    } catch {
      return false;
    }
  });

  const host = await openPage(APP);
  await waitFor('initial online load', async () => evaluate(host, `!!document.querySelector('.console-panel')`));
  await waitFor('service worker control', async () =>
    evaluate(
      host,
      `navigator.serviceWorker && navigator.serviceWorker.controller !== null`,
    ),
  );
  await evaluate(host, `navigator.serviceWorker.ready.then(() => true)`);
  await delay(700);
  console.log('  service worker precached the app shell');

  await setOffline(host, true);
  await host.send('Page.reload', { ignoreCache: true });
  await waitFor(
    'offline reload',
    async () => evaluate(host, `!!document.querySelector('.console-panel')`),
  );
  const online = await evaluate(host, `navigator.onLine`);
  if (online) throw new Error('Browser still reports online during offline test');
  console.log('  app booted with the network fully offline');
  await screenshot(host, '01-offline-home.png');

  await evaluate(host, clickByText('open host stage'));
  await waitFor('offline host stage', async () => evaluate(host, `!!document.querySelector('.bpm-value')`));
  await evaluate(host, clickByText('start click'));
  await delay(900);
  const roomCode = (await evaluate(host, readText('.room-value'))).replace(/\s+/g, '');
  const hostBpm = await evaluate(host, readText('.bpm-value'));
  console.log(`  offline host room ${roomCode}, BPM ${hostBpm}`);
  await screenshot(host, '02-offline-host.png');

  const client = await openPage('about:blank');
  await setOffline(client, true);
  await client.send('Page.navigate', { url: `${APP}?join=${roomCode}&transport=local` });
  await waitFor(
    'offline client load',
    async () => evaluate(client, `!!document.querySelector('.console-panel')`),
  );
  await evaluate(client, clickByText('join the band'));
  await waitFor(
    'offline client stage',
    async () => evaluate(client, `!!document.querySelector('.client-stage .bpm-value')`),
  );
  await waitFor('offline clock lock', async () =>
    evaluate(client, `document.body.innerText.toLowerCase().includes('clock locked')`),
  );
  const clientBpm = await evaluate(client, readText('.bpm-value'));
  console.log(`  offline client locked, BPM ${clientBpm}`);
  await screenshot(client, '03-offline-client.png');

  await evaluate(
    host,
    `(() => { const b = document.querySelector('button[aria-label="Increase tempo by 5 BPM"]'); if (!b) return false; b.click(); return true; })()`,
  );
  await waitFor('offline BPM propagation', async () =>
    (await evaluate(client, readText('.bpm-value'))).includes('133'),
  );
  console.log('  offline live BPM edit propagated 128 → 133');

  await setOffline(host, false);
  await setOffline(client, false);
  host.ws.close();
  client.ws.close();
  console.log(
    'PASS — PWA boots offline from the service worker and host/client sync works with no network',
  );
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  browser.kill();
}
