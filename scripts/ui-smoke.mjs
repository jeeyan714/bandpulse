#!/usr/bin/env node
/**
 * Browser-level smoke test using Edge/Chrome over CDP.
 * Opens the built app, hosts a room, starts the click, opens a second tab as
 * a client, and verifies that a live host BPM edit reaches the client UI.
 * Also writes screenshots for visual inspection.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const EDGE =
  process.env.EDGE ?? 'D:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP = process.env.APP_URL ?? 'http://127.0.0.1:8787/';
const LAN = process.env.TRANSPORT === 'lan';
const RELAY = process.env.RELAY ?? 'ws://127.0.0.1:8787';
const DEBUG_PORT = 9333 + Math.floor(Math.random() * 200);
const OUT = process.env.SHOT_DIR ?? path.join(tmpdir(), 'bandpulse-shots');
mkdirSync(OUT, { recursive: true });

const profile = mkdtempSync(path.join(tmpdir(), 'bp-edge-'));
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

async function waitFor(label, check, timeoutMs = 15000) {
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
  if (result.exceptionDetails) {
    throw new Error(`eval failed: ${result.exceptionDetails.text}`);
  }
  return result.result.value;
}

async function screenshot(cdp, name) {
  const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const file = path.join(OUT, name);
  writeFileSync(file, Buffer.from(result.data, 'base64'));
  console.log(`  screenshot: ${file}`);
}

async function cdpSetMobile(cdp) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}

async function cdpSetDesktop(cdp) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
}

async function openPage(url) {
  const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(url)}`, {
    method: 'PUT',
  });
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

const clickByText = (text, selector = 'button') => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) =>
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
      const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      return res.ok;
    } catch {
      return false;
    }
  });

  const host = await openPage(APP);
  await waitFor('home render', async () => evaluate(host, `!!document.querySelector('.console-panel')`));
  await screenshot(host, LAN ? '01-home-lan.png' : '01-home.png');

  if (!LAN) {
    // A page served by the relay defaults to LAN; this branch keeps the
    // same-device coverage deterministic.
    const opened = await evaluate(
      host,
      `(() => {
        const button = document.querySelector('.connection-card .text-button');
        if (!button) return false;
        button.click();
        return true;
      })()`,
    );
    if (opened) {
      await delay(120);
      await evaluate(host, clickByText('same device', '.transport-advanced .segmented button'));
      await delay(120);
    }
  }

  if (LAN) {
    await evaluate(
      host,
      `(() => {
        const button = document.querySelector('.connection-card .text-button');
        if (!button) return false;
        button.click();
        return true;
      })()`,
    );
    await delay(120);
    await evaluate(host, clickByText('wi-fi / hotspot', '.transport-advanced .segmented button'));
    await delay(150);
    await evaluate(
      host,
      `(() => {
        const input = document.querySelector('.relay-input');
        if (!input) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(RELAY)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    );
  }

  const chooseTheme = async (label) => {
    const opened = await evaluate(
      host,
      `(() => {
        const button = document.querySelector('.nav-settings');
        if (button) { button.click(); return true; }
        const tab = [...document.querySelectorAll('.bottom-nav button')].find((item) =>
          item.textContent.toLowerCase().includes('settings'),
        );
        tab?.click();
        return !!tab;
      })()`,
    );
    if (!opened) throw new Error('Settings entry point not found');
    await waitFor('settings screen', async () =>
      evaluate(host, `!!document.querySelector('.settings-screen')`),
    );
    const selected = await evaluate(
      host,
      `(() => {
        const choice = [...document.querySelectorAll('.theme-choice')].find((item) =>
          item.textContent.includes(${JSON.stringify(label)}),
        );
        choice?.click();
        return !!choice;
      })()`,
    );
    if (!selected) throw new Error(`Theme choice ${label} not found`);
    await waitFor(`${label} theme`, async () =>
      evaluate(host, `document.documentElement.dataset.theme === '${label.toLowerCase()}'`),
    );
    await evaluate(
      host,
      `(() => {
        const back = document.querySelector('.settings-back');
        if (back) { back.click(); return true; }
        const tab = [...document.querySelectorAll('.bottom-nav button')].find((item) =>
          item.textContent.toLowerCase().includes('home'),
        );
        tab?.click();
        return !!tab;
      })()`,
    );
    await waitFor('home after theme', async () =>
      evaluate(host, `!!document.querySelector('.console-panel')`),
    );
  };

  await chooseTheme('Light');
  await delay(250);
  await screenshot(host, '01b-home-light.png');
  await chooseTheme('Dark');

  // Free play is the default; the BPM assertions below use the demo setlist.
  const setlistOpened = await evaluate(
    host,
    `(() => {
      const trigger = document.querySelector('.home-main .dropdown-trigger');
      if (!trigger) return false;
      trigger.click();
      return true;
    })()`,
  );
  if (setlistOpened) {
    await delay(150);
    await evaluate(
      host,
      `(() => {
        const option = [...document.querySelectorAll('.dropdown-option')].find((item) =>
          item.textContent.includes('Saturday Night'),
        );
        option?.click();
        return !!option;
      })()`,
    );
    await delay(150);
  }

  const launched = await evaluate(host, clickByText('open host stage'));
  if (!launched) throw new Error('Host stage button not found');
  await waitFor('host stage', async () => evaluate(host, `!!document.querySelector('.bpm-value')`));
  await delay(600);
  await screenshot(host, '02-host-ready.png');
  await cdpSetMobile(host);
  await delay(350);
  await screenshot(host, '02b-host-ready-mobile.png');
  await cdpSetDesktop(host);
  await delay(250);

  const started = await evaluate(host, clickByText('start click'));
  if (!started) throw new Error('Start click button not found');
  await delay(1200);
  await screenshot(host, '03-host-playing.png');

  const hostBpm = await evaluate(host, readText('.bpm-value'));
  console.log(`  host BPM after start: ${hostBpm}`);

  const invited = await evaluate(host, clickByText('invite'));
  if (!invited) throw new Error('Invite button not found');
  await waitFor('pairing QR', async () => evaluate(host, `!!document.querySelector('.pairing-card .qr-image')`));
  const testing = await evaluate(host, clickByText('test connection', '.pairing-actions button'));
  if (!testing) throw new Error('Test connection button not found');
  await waitFor(
    'self-test passes',
    async () =>
      evaluate(host, `document.querySelector('.test-summary')?.classList.contains('pass') === true`),
    20000,
  );
  console.log('  in-app self-test: relay, host handshake, clock and live state PASS');
  await screenshot(host, '03c-self-test.png');
  await evaluate(host, clickByText('close', '.test-actions button'));
  await delay(200);

  const toneChanged = await evaluate(
    host,
    `(() => {
      const trigger = document.querySelector('.tone-field .dropdown-trigger');
      if (!trigger) return false;
      trigger.click();
      return true;
    })()`,
  );
  if (!toneChanged) throw new Error('Click tone dropdown not found');
  await delay(150);
  const tonePicked = await evaluate(
    host,
    `(() => {
      const option = [...document.querySelectorAll('.dropdown-option')].find(
        (item) => item.textContent.trim() === 'Beep',
      );
      if (!option) return false;
      option.click();
      return true;
    })()`,
  );
  if (!tonePicked) throw new Error('Beep tone option not found');
  await waitFor('tone persisted', async () =>
    evaluate(host, `document.querySelector('.tone-field .dropdown-value')?.textContent?.trim() === 'Beep'`),
  );
  console.log('  click tone switched to beep');

  const roomCode = (await evaluate(host, readText('.room-value'))).replace(/\s+/g, '');
  if (!roomCode) throw new Error('Room code not found in the host stage');
  console.log(`  room code: ${roomCode} (${LAN ? `LAN ${RELAY}` : 'same-device'})`);

  const joinUrl = LAN
    ? `${APP}?join=${roomCode}&transport=lan&relay=${encodeURIComponent(RELAY)}`
    : `${APP}?join=${roomCode}&transport=local`;
  const client = await openPage(joinUrl);
  await waitFor('join form', async () => evaluate(client, `!!document.querySelector('.console-panel')`));
  await screenshot(client, '04-client-join.png');
  await cdpSetMobile(client);
  await delay(350);
  await screenshot(client, '04b-client-join-mobile.png');
  await cdpSetDesktop(client);
  await delay(250);

  if (LAN) {
    await evaluate(client, clickByText('find rooms'));
    await waitFor('room discovery', async () =>
      evaluate(
        client,
        `[...document.querySelectorAll('.room-results button')].some((b) => b.textContent.includes(${JSON.stringify(roomCode)}))`,
      ),
    );
    console.log(`  discovery found room ${roomCode}`);
  }
  const joined = await evaluate(client, clickByText('join the band'));
  if (!joined) throw new Error('Join button not found');

  await waitFor('client stage', async () => evaluate(client, `!!document.querySelector('.client-stage .bpm-value')`));
  await waitFor('client clock lock', async () =>
    evaluate(client, `document.body.innerText.toLowerCase().includes('clock locked')`),
  );
  await delay(500);
  await screenshot(client, '05-client-playing.png');

  const clientBpmBefore = await evaluate(client, readText('.bpm-value'));
  console.log(`  client BPM before edit: ${clientBpmBefore}`);

  const nudged = await evaluate(
    host,
    `(() => { const b = document.querySelector('button[aria-label="Increase tempo by 5 BPM"]'); if (!b) return false; b.click(); return true; })()`,
  );
  if (!nudged) throw new Error('+5 BPM button not found');

  await waitFor('client receives BPM edit', async () => {
    const text = await evaluate(client, readText('.bpm-value'));
    return text.includes('133');
  });
  console.log(`  client BPM after +5: ${await evaluate(client, readText('.bpm-value'))}`);
  await delay(400);
  await screenshot(client, '06-client-synced-bpm.png');

  const title = await evaluate(client, readText('.song-header h1'));
  if (!title) throw new Error('Client did not receive the song title');
  console.log(`  client song title: ${title}`);

  const hostCount = await evaluate(host, readText('.client-count'));
  console.log(`  host connected-client badge: ${hostCount}`);

  await screenshot(host, '07-host-after-sync.png');

  await cdpSetMobile(host);
  await delay(500);
  await screenshot(host, '08-host-mobile.png');
  await cdpSetMobile(client);
  await delay(500);
  await screenshot(client, '09-client-mobile.png');

  const editor = await openPage(APP);
  await waitFor('editor home', async () => evaluate(editor, `!!document.querySelector('.console-panel')`));
  await evaluate(editor, clickByText('setlists', 'button'));
  await waitFor('editor', async () => evaluate(editor, `!!document.querySelector('.editor-main')`));
  await delay(300);
  await screenshot(editor, '10-setlist-editor.png');
  editor.ws.close();

  const mobileHome = await openPage(APP);
  await cdpSetMobile(mobileHome);
  await waitFor('mobile home', async () =>
    evaluate(mobileHome, `!!document.querySelector('.console-panel')`),
  );
  await delay(400);
  await screenshot(mobileHome, '11-home-mobile.png');
  mobileHome.ws.close();

  host.ws.close();
  client.ws.close();
  console.log('PASS — host stage, client join, clock lock and live BPM propagation verified');
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  browser.kill();
}
