#!/usr/bin/env node
/**
 * End-to-end smoke test for the LAN relay: starts server/index.mjs on a
 * throwaway port, connects a host + client over real WebSockets, and checks
 * join, hello/welcome, ping/pong and state broadcast + disconnect notices.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const PORT = 8788 + Math.floor(Math.random() * 100);
const URL = `ws://127.0.0.1:${PORT}`;
const ROOM = 'SMOKE';

const server = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let output = '';
server.stdout.on('data', (chunk) => {
  output += chunk.toString();
});
server.stderr.on('data', (chunk) => {
  output += chunk.toString();
  process.stderr.write(chunk);
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(label, check, timeoutMs = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await delay(25);
  }
  throw new Error(`Timeout waiting for ${label}. Server output:\n${output}`);
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.onmessage = (event) => {
      try {
        const frame = JSON.parse(String(event.data));
        ws.messages.push(frame);
      } catch {
        /* ignore */
      }
    };
    ws.messages = [];
  });
}

function send(ws, payload) {
  ws.send(JSON.stringify(payload));
}

async function main() {
  await waitFor('server listen', () => output.includes('listening'));

  const health = await fetch(`http://127.0.0.1:${PORT}/api/health`).then((response) => response.json());
  if (health.ok !== true || !Array.isArray(health.addresses)) {
    throw new Error(`Unexpected health payload: ${JSON.stringify(health)}`);
  }
  console.log(`  health: ok, ${health.addresses.length} LAN address(es) reported`);

  const host = await connect();
  const client = await connect();

  send(host, { k: 'join', room: ROOM, role: 'host', clientId: 'host1', name: 'Host' });
  await waitFor('host joined', () => host.messages.some((m) => m.k === 'joined'));

  send(client, { k: 'join', room: ROOM, role: 'client', clientId: 'cli1', name: 'Client' });
  await waitFor(
    'client joined with host online',
    () => client.messages.some((m) => m.k === 'joined' && m.hostOnline === true),
  );

  send(client, {
    k: 'msg',
    to: 'host',
    msg: { type: 'hello', clientId: 'cli1', name: 'Client' },
  });
  await waitFor(
    'host receives hello',
    () => host.messages.some((m) => m.k === 'msg' && m.msg?.type === 'hello'),
  );

  send(host, {
    k: 'msg',
    to: 'cli1',
    msg: {
      type: 'welcome',
      hostId: 'host1',
      hostName: 'Host',
      snapshot: { v: 1 },
      clients: [],
    },
  });
  await waitFor(
    'client receives welcome',
    () => client.messages.some((m) => m.k === 'msg' && m.msg?.type === 'welcome'),
  );

  send(client, { k: 'msg', to: 'host', msg: { type: 'ping', seq: 1, t0: 123 } });
  await waitFor(
    'host receives ping',
    () => host.messages.some((m) => m.k === 'msg' && m.msg?.type === 'ping'),
  );

  send(host, {
    k: 'msg',
    to: 'cli1',
    msg: { type: 'pong', seq: 1, t0: 123, t1: 456 },
  });
  await waitFor(
    'client receives pong',
    () => client.messages.some((m) => m.k === 'msg' && m.msg?.type === 'pong'),
  );

  send(host, { k: 'msg', to: 'all', msg: { type: 'state', snapshot: { v: 1, bpm: 140 } } });
  await waitFor(
    'client receives broadcast state',
    () => client.messages.some((m) => m.k === 'msg' && m.msg?.type === 'state'),
  );

  client.close();
  await waitFor(
    'host notified of client disconnect',
    () => host.messages.some((m) => m.k === 'msg' && m.msg?.type === 'bye'),
  );

  host.close();

  // Clients can join before the host exists; the relay replays their hello
  // when the host arrives so presence and welcome still work.
  const earlyClient = await connect();
  send(earlyClient, {
    k: 'join',
    room: `${ROOM}2`,
    role: 'client',
    clientId: 'early1',
    name: 'Early Bird',
  });
  await waitFor('early client joined', () => earlyClient.messages.some((m) => m.k === 'joined'));

  const lateHost = await connect();
  send(lateHost, { k: 'join', room: `${ROOM}2`, role: 'host', clientId: 'host2', name: 'Late Host' });
  await waitFor(
    'host receives replayed hello',
    () =>
      lateHost.messages.some(
        (m) => m.k === 'msg' && m.msg?.type === 'hello' && m.msg?.clientId === 'early1',
      ),
  );
  earlyClient.close();
  lateHost.close();

  console.log(
    `PASS — relay handshake, targeting, broadcast, disconnect and late-host hello replay on ws://127.0.0.1:${PORT}`,
  );
}

try {
  await main();
  server.kill();
  process.exit(0);
} catch (error) {
  console.error(error);
  server.kill();
  process.exit(1);
}
