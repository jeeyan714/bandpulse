import type { SendTarget, Transport, TransportStatus, WireMessage } from '../core/sync/protocol';

interface Envelope {
  from: string;
  to: SendTarget;
  msg: WireMessage;
}

/**
 * Zero-infrastructure transport for same-device multi-tab demos and tests.
 * Two tabs on the same origin behave exactly like a host + client on a LAN.
 */
export class BroadcastTransport implements Transport {
  readonly kind = 'broadcast' as const;
  readonly localId: string;
  private channel: BroadcastChannel;
  private messageHandlers = new Set<(message: WireMessage, from: string) => void>();
  private statusHandlers = new Set<(status: TransportStatus) => void>();
  private role: 'host' | 'client';
  private closed = false;

  constructor(roomCode: string, role: 'host' | 'client', localId: string) {
    this.localId = localId;
    this.role = role;
    this.channel = new BroadcastChannel(`bandpulse:${roomCode}`);
    this.channel.onmessage = (event: MessageEvent<Envelope>) => {
      const envelope = event.data;
      if (!envelope || envelope.from === this.localId) return;
      const addressed =
        envelope.to === 'all' ||
        envelope.to === this.localId ||
        (envelope.to === 'host' && this.role === 'host');
      if (!addressed) return;
      for (const handler of this.messageHandlers) handler(envelope.msg, envelope.from);
    };
    queueMicrotask(() => this.emitStatus({ state: 'connected', detail: 'Same-device channel' }));
  }

  send(message: WireMessage, target: SendTarget = 'all'): void {
    if (this.closed) return;
    const envelope: Envelope = { from: this.localId, to: target, msg: message };
    this.channel.postMessage(envelope);
  }

  onMessage(handler: (message: WireMessage, from: string) => void): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onStatus(handler: (status: TransportStatus) => void): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  close(): void {
    this.closed = true;
    this.channel.close();
    this.emitStatus({ state: 'idle' });
  }

  private emitStatus(status: TransportStatus): void {
    for (const handler of this.statusHandlers) handler(status);
  }
}
