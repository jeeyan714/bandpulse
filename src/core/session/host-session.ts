import type { ClientInfo, RoomSnapshot } from '../types';
import type { HostEngine } from '../host/engine';
import type { ConnectionState, Transport, TransportStatus, WireMessage } from '../sync/protocol';

export interface HostSessionState {
  connection: ConnectionState;
  detail?: string;
  clients: ClientInfo[];
  snapshot: RoomSnapshot;
}

const CLIENT_TIMEOUT_MS = 12_000;
const HEARTBEAT_MS = 2_000;

/**
 * Wires the HostEngine to a Transport. Everything is host-authoritative:
 * clients never write musical state, they only receive snapshots and ping for
 * clock offset.
 */
export class HostSession {
  private engine: HostEngine;
  private transport: Transport;
  private clients = new Map<string, ClientInfo>();
  private lastSeen = new Map<string, number>();
  private stateListeners = new Set<(state: HostSessionState) => void>();
  private status: TransportStatus = { state: 'connecting' };
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: Array<() => void> = [];
  private state: HostSessionState;

  constructor(engine: HostEngine, transport: Transport) {
    this.engine = engine;
    this.transport = transport;
    this.state = {
      connection: 'connecting',
      clients: [],
      snapshot: engine.getSnapshot(),
    };
  }

  start(): void {
    this.unsubscribe.push(
      this.engine.subscribe((snapshot) => {
        this.patch({ snapshot });
        this.broadcastState();
      }),
      this.transport.onMessage((message, from) => this.handleMessage(message, from)),
      this.transport.onStatus((status) => {
        this.status = status;
        this.patch({ connection: status.state, detail: status.detail });
        if (status.state === 'connected') {
          this.broadcastState();
          this.broadcastPresence();
        }
      }),
    );

    this.tickTimer = setInterval(() => {
      const changed = this.engine.tick();
      if (changed) this.broadcastState();
      this.pruneClients();
    }, 40);

    this.heartbeatTimer = setInterval(() => {
      this.broadcastState();
      this.broadcastPresence();
    }, HEARTBEAT_MS);

    const initial = this.engine.getSnapshot();
    this.patch({ snapshot: initial, connection: this.status.state, detail: this.status.detail });
  }

  stop(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.tickTimer = null;
    this.heartbeatTimer = null;
    this.transport.close();
    this.clients.clear();
    this.lastSeen.clear();
    this.patch({ clients: [] });
  }

  getState(): HostSessionState {
    return this.state;
  }

  subscribe(listener: (state: HostSessionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  private handleMessage(message: WireMessage, from: string): void {
    switch (message.type) {
      case 'hello': {
        this.clients.set(message.clientId, {
          id: message.clientId,
          name: message.name || 'Bandmate',
          joinedAt: performance.now(),
        });
        this.lastSeen.set(message.clientId, performance.now());
        this.transport.send(
          {
            type: 'welcome',
            hostId: this.transport.localId,
            hostName: this.engine.getSnapshot().hostName,
            snapshot: this.engine.getSnapshot(),
            clients: [...this.clients.values()],
          },
          message.clientId,
        );
        this.patch({ clients: [...this.clients.values()] });
        this.broadcastPresence();
        break;
      }
      case 'ping': {
        this.lastSeen.set(from, performance.now());
        this.transport.send(
          { type: 'pong', seq: message.seq, t0: message.t0, t1: performance.now() },
          from,
        );
        break;
      }
      case 'bye': {
        this.removeClient(message.clientId);
        break;
      }
      default:
        break;
    }
  }

  private removeClient(clientId: string): void {
    const existed = this.clients.delete(clientId);
    this.lastSeen.delete(clientId);
    if (existed) {
      this.patch({ clients: [...this.clients.values()] });
      this.broadcastPresence();
    }
  }

  private pruneClients(): void {
    const now = performance.now();
    let changed = false;
    for (const [id, seen] of this.lastSeen) {
      if (now - seen > CLIENT_TIMEOUT_MS) {
        this.clients.delete(id);
        this.lastSeen.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.patch({ clients: [...this.clients.values()] });
      this.broadcastPresence();
    }
  }

  private broadcastState(): void {
    this.transport.send({ type: 'state', snapshot: this.engine.getSnapshot() });
  }

  private broadcastPresence(): void {
    this.transport.send({ type: 'presence', clients: [...this.clients.values()] });
  }

  private patch(partial: Partial<HostSessionState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.stateListeners) listener(this.state);
  }
}
