import type { Transport } from '../core/sync/protocol';
import { makeId } from '../core/sync/protocol';
import type { SessionConfig } from '../App';
import { BroadcastTransport } from '../transport/broadcast-transport';
import { defaultRelayUrl, WebSocketTransport } from '../transport/websocket-transport';

export function createHostTransport(config: SessionConfig): Transport {
  if (config.transport === 'lan') {
    return new WebSocketTransport({
      url: config.relayUrl || defaultRelayUrl(),
      room: config.roomCode,
      role: 'host',
      localId: makeId('host'),
      name: config.hostName,
    });
  }
  return new BroadcastTransport(config.roomCode, 'host', makeId('host'));
}

export function createClientTransport(config: SessionConfig): Transport {
  if (config.transport === 'lan') {
    return new WebSocketTransport({
      url: config.relayUrl || defaultRelayUrl(),
      room: config.roomCode,
      role: 'client',
      localId: makeId('cli'),
      name: config.name,
    });
  }
  return new BroadcastTransport(config.roomCode, 'client', makeId('cli'));
}
