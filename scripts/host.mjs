#!/usr/bin/env node
/**
 * Phone / hotspot host launcher.
 *
 * Starts the relay with the built app on the same port, then prints the LAN
 * URLs and a scannable QR for each one. Designed for `npm run host` on a laptop
 * or Android/Termux, where the host device may only have a terminal.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');
const PORT = Number(process.env.PORT ?? 8787);
const FORCE_BUILD = process.argv.includes('--build');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const IGNORED_INTERFACE = /^(tun|ppp|rmnet|utun|ipsec|docker|veth|virbr|vEthernet|VMware|VirtualBox)/i;

function addressScore(ip) {
  if (ip.startsWith('192.168.')) return 40;
  if (ip.startsWith('10.')) return 30;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 20;
  return 10;
}

/** Public IPv4 addresses the band can actually reach on the hotspot/LAN. */
function lanAddresses() {
  if (process.env.HOST_IP) return [process.env.HOST_IP];
  const found = new Set();
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    if (IGNORED_INTERFACE.test(name)) continue;
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      found.add(entry.address);
    }
  }
  // Prefer 192.168.x hotspot/Wi-Fi addresses over VPN or virtual adapters.
  return [...found].sort((a, b) => addressScore(b) - addressScore(a));
}

function run(command, args, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32' && command === npm,
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${label} exited with code ${code}`)),
    );
  });
}

async function waitForHealth(url, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return true;
    } catch {
      // Relay is not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function printQr(url) {
  try {
    const code = await QRCode.toString(url, {
      type: 'terminal',
      small: true,
      margin: 1,
      errorCorrectionLevel: 'L',
    });
    process.stdout.write(`${code}\n`);
  } catch {
    // The printed URL is authoritative; QR rendering is a convenience.
  }
}

async function main() {
  if (FORCE_BUILD || !existsSync(DIST_INDEX)) {
    console.log('\nBuilding the app first…\n');
    await run(npm, ['run', 'build'], 'build');
  }

  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs'), '--serve-dist'], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  const shutdown = () => {
    if (!server.killed) server.kill();
    setTimeout(() => process.exit(0), 250);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.on('exit', (code) => process.exit(code ?? 0));

  const healthy = await waitForHealth(`http://127.0.0.1:${PORT}/api/health`);
  if (!healthy) {
    console.error(`\nRelay did not start on port ${PORT}. Is another process using it?`);
    shutdown();
    return;
  }

  const addresses = lanAddresses();
  console.log('\n  Phone / hotspot hosting ready');
  console.log('  ------------------------------------------------');
  if (addresses.length === 0) {
    console.log('  No LAN IPv4 address found. Turn on the hotspot or join Wi-Fi,');
    console.log('  then run again (or set HOST_IP=<your-ip>).');
    console.log('');
    return;
  }

  console.log('  1. Turn on the hotspot (or stay on the same Wi-Fi).');
  console.log('  2. Let the band connect and scan one of these:');
  console.log('');
  for (const address of addresses.slice(0, 3)) {
    const url = `http://${address}:${PORT}/`;
    console.log(`  ${url}`);
    await printQr(url);
  }
  console.log('  3. Open this page on the host device, host a room, then tap Show QR.');
  console.log('  Everything stays on the local network.\n');
}

try {
  await main();
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
