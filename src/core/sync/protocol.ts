import type { ClientInfo, RoomSnapshot } from '../types';

export type WireMessage =
  | { type: 'hello'; clientId: string; name: string }
  | { type: 'welcome'; hostId: string; hostName: string; snapshot: RoomSnapshot; clients: ClientInfo[] }
  | { type: 'state'; snapshot: RoomSnapshot }
  | { type: 'presence'; clients: ClientInfo[] }
  | { type: 'ping'; seq: number; t0: number }
  | { type: 'pong'; seq: number; t0: number; t1: number }
  | { type: 'bye'; clientId: string }
  | { type: 'host-gone' };

export type SendTarget = 'all' | 'host' | string;

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export interface TransportStatus {
  state: ConnectionState;
  /** Human readable detail, e.g. relay URL or error. */
  detail?: string;
}

/**
 * Transport is deliberately tiny: a broadcast/unicast message pipe. Host
 * election, clock sync, and state authority live above it, so swapping
 * BroadcastChannel (same-device dev) for LAN WebSockets changes nothing else.
 */
export interface Transport {
  readonly kind: 'broadcast' | 'websocket';
  readonly localId: string;
  send(message: WireMessage, target?: SendTarget): void;
  onMessage(handler: (message: WireMessage, from: string) => void): () => void;
  onStatus(handler: (status: TransportStatus) => void): () => void;
  close(): void;
}

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeRoomCode(length = 4): string {
  let out = '';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i += 1) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

export function makeId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normaliseRoomCode(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}
