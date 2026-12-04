/**
 * A page served over HTTPS cannot open a plain ws:// socket: browsers block it
 * as mixed content. That matters when the app is hosted on Vercel but the relay
 * lives on the LAN. Keep the detection in one place so hosting a setlist and
 * joining a room behave consistently.
 */
export function relayUrlProblem(
  url: string,
  pageProtocol: string = window.location.protocol,
): string | null {
  const value = url.trim();
  if (!value) {
    return 'Enter the relay address — ws://<host-ip>:8787, or wss:// if the relay uses TLS.';
  }
  if (!/^wss?:\/\//i.test(value)) {
    return 'The relay address must start with ws:// or wss://.';
  }
  if (pageProtocol === 'https:' && /^ws:\/\//i.test(value)) {
    return 'This page is HTTPS, so the browser blocks ws://. For offline band rooms, open the relay’s http:// LAN URL on every device — or use a trusted wss:// relay.';
  }
  return null;
}

export function isRelayUsable(url: string, pageProtocol?: string): boolean {
  return relayUrlProblem(url, pageProtocol) === null;
}

/**
 * True for a relay address that points at the device itself. On an Android
 * client this is its own embedded relay, not the host, so joining with it can
 * never reach another phone.
 */
export function isLoopbackRelay(url: string): boolean {
  try {
    const host = new URL(url.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
  } catch {
    return false;
  }
}

export function isHttpsPage(): boolean {
  return window.location.protocol === 'https:';
}
