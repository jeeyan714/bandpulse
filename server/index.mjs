#!/usr/bin/env node
/**
 * BandPulse LAN relay.
 *
 * One process does two jobs so a band can share a single hotspot:
 *   1. serves the built web app over HTTP (npm run build && npm run lan)
 *   2. relays room messages over WebSockets on the same port
 *
 * It is a dumb star relay: host authority, clock sync and setlist logic all
 * live in the browser clients, so the relay can be restarted mid-show without
 * losing musical state (clients auto-reconnect).
 */
import http from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT ?? 8787);
const SERVE_DIST = process.argv.includes('--serve-dist') || process.env.SERVE_DIST === '1';
const startedAt = Date.now();

/** @type {Map<string, {host: import('ws').WebSocket|null, clients: Map<string, import('ws').WebSocket>}>} */
const rooms = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

const IGNORED_INTERFACE = /^(tun|ppp|rmnet|utun|ipsec|docker|veth|virbr|vEthernet|VMware|VirtualBox)/i;

function addressScore(ip) {
  if (ip.startsWith('192.168.')) return 40;
  if (ip.startsWith('10.')) return 30;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 20;
  return 10;
}

function lanAddresses() {
  const addresses = new Set();
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    if (IGNORED_INTERFACE.test(name)) continue;
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      addresses.add(entry.address);
    }
  }
  return [...addresses].sort((a, b) => addressScore(b) - addressScore(a));
}

function getRoom(code) {
  let room = rooms.get(code);
  if (!room) {
    room = { host: null, clients: new Map() };
    rooms.set(code, room);
  }
  return room;
}

function roomSummary() {
  return [...rooms.entries()]
    .filter(([, room]) => room.host || room.clients.size > 0)
    .map(([code, room]) => ({
      code,
      hostOnline: Boolean(room.host && room.host.readyState === 1),
      clients: room.clients.size,
    }));
}

function send(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function normaliseCode(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        rooms: rooms.size,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        addresses: lanAddresses(),
      }),
    );
    return;
  }

  if (url.pathname === '/api/rooms') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ rooms: roomSummary() }));
    return;
  }

  if (!SERVE_DIST) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(
      [
        'BandPulse relay is running.',
        '',
        `WebSocket endpoint: ws://<this-host>:${PORT}`,
        'Run `npm run dev` for the app, or `npm run build && npm run lan` to serve it from here.',
      ].join('\n'),
    );
    return;
  }

  let filePath;
  try {
    filePath = path.join(DIST, decodeURIComponent(url.pathname));
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end('Bad request');
    return;
  }
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = path.join(filePath, 'index.html');
  } catch {
    // SPA fallback.
    filePath = path.join(DIST, 'index.html');
  }
  if (!existsSync(filePath)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Build output not found. Run `npm run build` first.');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] ?? 'application/octet-stream' });
  createReadStream(filePath).pipe(res);
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  /** @type {{room: string, role: 'host'|'client', id: string}|null} */
  let identity = null;

  ws.on('message', (raw) => {
    let frame;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (frame.k === 'join') {
      const code = normaliseCode(frame.room);
      if (!code) {
        send(ws, { k: 'error', message: 'Room code required' });
        return;
      }
      const role = frame.role === 'host' ? 'host' : 'client';
      const room = getRoom(code);
      identity = { room: code, role, id: String(frame.clientId || `cli_${Math.random()}`) };

      if (role === 'host') {
        room.host = ws;
        // Clients may have joined before the host. Replay their hellos so the
        // host can welcome them and populate its presence list.
        for (const [clientId, clientWs] of room.clients) {
          if (clientWs.readyState === 1) {
            send(ws, {
              k: 'msg',
              from: clientId,
              msg: { type: 'hello', clientId, name: clientWs.clientName ?? 'Bandmate' },
            });
          }
        }
      } else {
        ws.clientName = typeof frame.name === 'string' ? frame.name : 'Bandmate';
        room.clients.set(identity.id, ws);
      }
      send(ws, {
        k: 'joined',
        room: code,
        hostOnline: Boolean(room.host && room.host.readyState === 1),
      });
      console.log(
        `[room ${code}] ${role} ${identity.id} joined (${room.clients.size} clients, host=${Boolean(room.host)})`,
      );
      return;
    }

    if (frame.k === 'msg' && identity) {
      const room = rooms.get(identity.room);
      if (!room) return;
      const envelope = { k: 'msg', from: identity.id, msg: frame.msg };
      const target = frame.to ?? 'all';
      if (target === 'host') {
        send(room.host, envelope);
      } else if (target === 'all') {
        if (identity.role === 'host') {
          for (const client of room.clients.values()) send(client, envelope);
        } else {
          send(room.host, envelope);
          for (const [id, client] of room.clients) {
            if (id !== identity.id) send(client, envelope);
          }
        }
      } else {
        const client = room.clients.get(target);
        if (client) send(client, envelope);
      }
    }
  });

  ws.on('close', () => {
    if (!identity) return;
    const room = rooms.get(identity.room);
    if (!room) return;
    if (identity.role === 'host') {
      if (room.host === ws) {
        room.host = null;
        for (const client of room.clients.values()) {
          send(client, { k: 'msg', from: 'relay', msg: { type: 'host-gone' } });
        }
      }
    } else {
      room.clients.delete(identity.id);
      send(room.host, {
        k: 'msg',
        from: 'relay',
        msg: { type: 'bye', clientId: identity.id },
      });
    }
    console.log(
      `[room ${identity.room}] ${identity.role} ${identity.id} left (${room.clients.size} clients, host=${Boolean(room.host)})`,
    );
    if (!room.host && room.clients.size === 0) rooms.delete(identity.room);
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  BandPulse relay listening');
  console.log(`  Local:  http://localhost:${PORT}`);
  for (const address of lanAddresses()) console.log(`  LAN:    http://${address}:${PORT}`);
  console.log(`  Socket: ws://localhost:${PORT}`);
  console.log(
    SERVE_DIST
      ? '  Serving dist/ — band members join by opening the LAN URL.'
      : '  Relay only — run `npm run dev` for the app.',
  );
  console.log('');
});
