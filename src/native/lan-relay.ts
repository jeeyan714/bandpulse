import { Capacitor, registerPlugin } from '@capacitor/core';

export interface RelayStatus {
  running: boolean;
  port: number;
  addresses: string[];
}

interface LanRelayPlugin {
  start(options?: { port?: number }): Promise<RelayStatus>;
  stop(): Promise<{ running: boolean }>;
  status(): Promise<RelayStatus>;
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
