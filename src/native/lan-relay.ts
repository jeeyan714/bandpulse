import { Capacitor, registerPlugin } from '@capacitor/core';

export interface RelayStatus {
  running: boolean;
  port: number;
  addresses: string[];
}

export interface DiscoveredRelay {
  address: string;
  port: number;
}

interface LanRelayPlugin {
  start(options?: { port?: number }): Promise<RelayStatus>;
  stop(): Promise<{ running: boolean }>;
  status(): Promise<RelayStatus>;
  discover(options?: { port?: number }): Promise<{ relays: DiscoveredRelay[] }>;
}

const LanRelay = registerPlugin<LanRelayPlugin>('LanRelay');

/** True inside the Capacitor Android shell, false in a browser or iOS for now. */
export function isNativeHost(): boolean {
  return Capacitor.getPlatform() === 'android';
}

/**
 * Makes sure the embedded relay is up. The Android plugin starts it with the
 * app; this call is idempotent and returns null in a browser.
 */
export async function ensureNativeRelay(): Promise<RelayStatus | null> {
  if (!isNativeHost()) return null;
  try {
    const status = await LanRelay.status();
    if (status.running) return status;
    return await LanRelay.start({ port: 8787 });
  } catch {
    return null;
  }
}

/** Reads the relay's addresses without binding the port (safe for clients). */
export async function nativeRelayStatus(): Promise<RelayStatus | null> {
  if (!isNativeHost()) return null;
  try {
    return await LanRelay.status();
  } catch {
    return null;
  }
}

/** Frees port 8787 when this app is acting as a client or has stopped hosting. */
export async function stopNativeRelay(): Promise<RelayStatus | null> {
  if (!isNativeHost()) return null;
  try {
    await LanRelay.stop();
    return await LanRelay.status();
  } catch {
    return null;
  }
}

/**
 * Scans the local Wi-Fi/hotspot subnets for BandPulse relays. Returns ws://
 * URLs the caller can query for open rooms. Browsers cannot do this, so they
 * still rely on the page origin, QR link or a typed address.
 */
export async function discoverNativeRelays(port = 8787): Promise<string[]> {
  if (!isNativeHost()) return [];
  try {
    const result = await LanRelay.discover({ port });
    const seen = new Set<string>();
    const urls: string[] = [];
    for (const relay of result.relays ?? []) {
      const url = `ws://${relay.address}:${relay.port}`;
      if (!seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    }
    return urls;
  } catch {
    return [];
  }
}
