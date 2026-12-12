#!/usr/bin/env node
/**
 * JVM smoke test for the Android embedded relay.
 *
 * The Android plugin itself needs the Android SDK, but LanRelayServer is plain
 * Java. This compiles it against NanoHTTPD, serves the real dist/ build and
 * exercises the same handshake/routing the browser uses.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(
  ROOT,
  'android/app/src/main/java/com/bandpulse/app/relay/LanRelayServer.java',
);
const DISCOVERY = path.join(
  ROOT,
  'android/app/src/main/java/com/bandpulse/app/relay/DiscoveryService.java',
);
const DIST = path.join(ROOT, 'dist');
const CACHE = path.join(ROOT, 'node_modules/.cache/bandpulse-native');
const CLASSES = path.join(CACHE, 'classes');
const HARNESS = path.join(CACHE, 'Harness.java');
const PORT = 8900 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;

const JARS = [
  {
    file: 'nanohttpd-2.3.1.jar',
    url: 'https://repo1.maven.org/maven2/org/nanohttpd/nanohttpd/2.3.1/nanohttpd-2.3.1.jar',
  },
  {
    file: 'nanohttpd-websocket-2.3.1.jar',
    url: 'https://repo1.maven.org/maven2/org/nanohttpd/nanohttpd-websocket/2.3.1/nanohttpd-websocket-2.3.1.jar',
  },
  {
    file: 'json-20240303.jar',
    url: 'https://repo1.maven.org/maven2/org/json/json/20240303/json-20240303.jar',
  },
];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(label, check, timeoutMs = 10_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function ensureJar(entry) {
  const file = path.join(CACHE, entry.file);
  if (existsSync(file)) return file;
  const response = await fetch(entry.url);
  if (!response.ok) throw new Error(`Download failed for ${entry.file}: ${response.status}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    ws.messages = [];
    ws.on('message', (raw) => {
      try {
        ws.messages.push(JSON.parse(String(raw)));
      } catch {
        // Ignore non-JSON frames.
      }
    });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function send(ws, payload) {
  ws.send(JSON.stringify(payload));
}

async function waitForMessage(ws, label, predicate, timeoutMs = 5_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const found = ws.messages.find(predicate);
    if (found) return found;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${label}. Messages: ${JSON.stringify(ws.messages)}`);
}

const HARNESS_SOURCE = `import com.bandpulse.app.relay.LanRelayServer;
import com.bandpulse.app.relay.DiscoveryService;
import java.io.FileNotFoundException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;

public class Harness {
    public static void main(String[] args) throws Exception {
        Path root = Paths.get(args[0]).toAbsolutePath().normalize();
        int port = Integer.parseInt(args[1]);
        LanRelayServer server = new LanRelayServer(path -> {
            Path file = root.resolve(path).normalize();
            if (!file.startsWith(root)) throw new FileNotFoundException(path);
            return Files.newInputStream(file);
        }, port);
        server.startRelay();
        System.out.println("LISTENING " + server.getListeningPort());
        System.out.flush();
        DiscoveryService.Responder responder = new DiscoveryService.Responder(server.getListeningPort());
        responder.start();
        try {
            for (int attempt = 0; attempt < 3; attempt += 1) {
                List<DiscoveryService.Endpoint> endpoints =
                    DiscoveryService.discover(server.getListeningPort(), 700);
                if (!endpoints.isEmpty()) {
                    for (DiscoveryService.Endpoint endpoint : endpoints) {
                        System.out.println("DISCOVER " + endpoint.address + " " + endpoint.port);
                    }
                    System.out.flush();
                    break;
                }
            }
        } finally {
            responder.stop();
        }
        Thread.currentThread().join();
    }
}
`;

async function main() {
  mkdirSync(CLASSES, { recursive: true });
  const jars = await Promise.all(JARS.map(ensureJar));
  writeFileSync(HARNESS, HARNESS_SOURCE, 'utf8');

  const compile = spawnSync(
    'javac',
    [
      '-encoding',
      'UTF-8',
      '-d',
      CLASSES,
      '-cp',
      jars.join(path.delimiter),
      SERVER,
      DISCOVERY,
      HARNESS,
    ],
    { stdio: 'inherit' },
  );
  if (compile.status !== 0) throw new Error('javac failed');

  const java = spawn(
    'java',
    ['-cp', [CLASSES, ...jars].join(path.delimiter), 'Harness', DIST, String(PORT)],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  java.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  java.stderr.on('data', (chunk) => {
    output += chunk.toString();
  });

  try {
    await waitFor('embedded relay', async () => {
      try {
        return (await fetch(`${BASE}/api/health`)).ok;
      } catch {
        return false;
      }
    });
    console.log(`  relay listening on ${BASE}`);

    const health = await fetch(`${BASE}/api/health`).then((response) => response.json());
    if (health.ok !== true || !Array.isArray(health.addresses)) {
      throw new Error(`Unexpected health payload: ${JSON.stringify(health)}`);
    }
    console.log(`  health: ok, ${health.addresses.length} LAN address(es)`);

    await waitFor('UDP discovery', async () => output.includes('DISCOVER '), 6_000);
    const discovered = output
      .split(/\r?\n/)
      .filter((line) => line.startsWith('DISCOVER '))
      .map((line) => line.split(' '));
    if (!discovered.some((entry) => Number(entry[2]) === PORT)) {
      throw new Error(`UDP discovery did not report port ${PORT}: ${JSON.stringify(discovered)}`);
    }
    console.log(`  UDP discovery replied with ${discovered.length} relay endpoint(s)`);

    const index = await fetch(`${BASE}/`).then((response) => response.text());
    if (!index.includes('id="root"')) throw new Error('Static index.html was not served');
    const assetPath = index.match(/src="([^"]*assets\/[^"]+\.js)"/)?.[1];
    if (!assetPath) throw new Error('No built JS asset referenced by index.html');
    const asset = await fetch(`${BASE}${assetPath}`);
    if (!asset.ok || !(await asset.text()).length) throw new Error('Built JS asset was not served');
    console.log('  static app + hashed asset served from dist/');

    const host = await connect();
    send(host, { k: 'join', room: 'SMOKE', role: 'host', clientId: 'host1', name: 'Host' });
    await waitForMessage(host, 'host joined', (m) => m.k === 'joined' && m.room === 'SMOKE');

    const client = await connect();
    send(client, { k: 'join', room: 'SMOKE', role: 'client', clientId: 'cli1', name: 'Client' });
    await waitForMessage(
      client,
      'client joined with host online',
      (m) => m.k === 'joined' && m.hostOnline === true,
    );

    send(client, {
      k: 'msg',
      to: 'host',
      msg: { type: 'hello', clientId: 'cli1', name: 'Client' },
    });
    await waitForMessage(
      host,
      'host received hello',
      (m) => m.k === 'msg' && m.from === 'cli1' && m.msg?.type === 'hello',
    );

    send(host, {
      k: 'msg',
      msg: { type: 'state', snapshot: { bpm: 128, roomCode: 'SMOKE' } },
    });
    await waitForMessage(
      client,
      'client received state',
      (m) => m.k === 'msg' && m.from === 'host1' && m.msg?.snapshot?.bpm === 128,
    );

    const rooms = await fetch(`${BASE}/api/rooms`).then((response) => response.json());
    const room = rooms.rooms?.find((entry) => entry.code === 'SMOKE');
    if (!room || room.hostOnline !== true || room.clients !== 1) {
      throw new Error(`Unexpected rooms payload: ${JSON.stringify(rooms)}`);
    }
    console.log('  host/client handshake, routing and room discovery verified');

    client.close();
    await waitForMessage(
      host,
      'host notified of client bye',
      (m) => m.k === 'msg' && m.from === 'relay' && m.msg?.type === 'bye',
    );

    host.close();
    console.log('  disconnect notifications verified');
    console.log('PASS — embedded Android relay serves dist/ and relays rooms on the JVM');
  } finally {
    java.kill();
  }
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
