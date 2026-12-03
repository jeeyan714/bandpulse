import { normaliseRoomCode } from '../core/sync/protocol';

export interface PairingInput {
  roomCode: string;
  transport: 'local' | 'lan';
  relayUrl: string;
}

export type PairingTarget = PairingInput;

function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * Builds the URL encoded in the host's QR code. When the host opened the app
 * on localhost but configured a LAN relay, phones need the relay's address
 * rather than the host's loopback origin.
 */
export function buildJoinUrl(pageHref: string, input: PairingInput): string {
  const url = new URL(pageHref);
  url.search = '';
  url.hash = '';

  if (input.transport === 'lan' && input.relayUrl) {
    try {
      const relay = new URL(input.relayUrl);
      if (isLoopback(url.hostname) && !isLoopback(relay.hostname)) {
        url.protocol = relay.protocol === 'wss:' ? 'https:' : 'http:';
        url.host = relay.host;
      }
    } catch {
      // A malformed relay URL is reported by the form; keep the page origin.
    }
  }

  url.searchParams.set('join', input.roomCode);
  url.searchParams.set('transport', input.transport);
  if (input.transport === 'lan' && input.relayUrl) {
    url.searchParams.set('relay', input.relayUrl);
  }
  return url.toString();
}

/**
 * Reads a scanned QR payload. A join link carries the room code, transport
 * and (optionally) relay address, so no internet or account lookup is needed.
 */
export function isLocalhostUrl(value: string): boolean {
  try {
    return isLoopback(new URL(value).hostname);
  } catch {
    return false;
  }
}

export function parsePairingPayload(raw: string): PairingTarget | null {
  const text = raw.trim();
  if (!text) return null;

  // A bare room code is a valid pairing payload too.
  if (!/[/:?#.\s]/.test(text)) {
    const code = normaliseRoomCode(text);
    return code.length >= 3 ? { roomCode: code, transport: 'lan', relayUrl: '' } : null;
  }

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }

  const roomCode = normaliseRoomCode(url.searchParams.get('join') ?? '');
  if (roomCode.length < 3) return null;

  const transport = url.searchParams.get('transport') === 'local' ? 'local' : 'lan';
  let relayUrl = url.searchParams.get('relay') ?? '';
  if (transport === 'lan' && !relayUrl && !isLoopback(url.hostname)) {
    relayUrl = `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}`;
  }

  return { roomCode, transport, relayUrl };
}
