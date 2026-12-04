import type { SendTarget, Transport, TransportStatus, WireMessage } from '../core/sync/protocol';

type ServerFrame =
  | { k: 'joined'; hostOnline: boolean; room: string }
  | { k: 'msg'; from: string; msg: WireMessage }
  | { k: 'error'; message: string };

const MAX_BACKOFF_MS = 5000;

/**
 * LAN WebSocket transport. Works through the tiny relay in /server, which can
 * run on a laptop, a hotspot host, or a phone via Termux. Automatic
 * reconnect with capped exponential backoff.
 */
export class WebSocketTransport implements Transport {
  readonly kind = 'websocket' as const;
  readonly localId: string;
  private url: string;
  private room: string;
  private role: 'host' | 'client';
  private name: string;
  private socket: WebSocket | null = null;
  private messageHandlers = new Set<(message: WireMessage, from: string) => void>();
  private statusHandlers = new Set<(status: TransportStatus) => void>();
  private attempt = 0;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private hasJoined = false;
  private queue: Array<{ message: WireMessage; target: SendTarget }> = [];

  constructor(options: {
    url: string;
    room: string;
    role: 'host' | 'client';
    localId: string;
    name: string;
  }) {
    this.url = options.url;
    this.room = options.room;
    this.role = options.role;
    this.localId = options.localId;
    this.name = options.name;
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    this.emitStatus({
      state: this.attempt === 0 ? 'connecting' : 'reconnecting',
      detail: this.url,
    });
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch (error) {
      this.scheduleReconnect(String(error));
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.hasJoined = false;
      this.emitStatus({ state: 'connected', detail: this.url });
      this.rawSend({
        k: 'join',
        room: this.room,
        role: this.role,
        clientId: this.localId,
        name: this.name,
      });
      for (const queued of this.queue.splice(0)) {
        this.rawSend({ k: 'msg', to: queued.target, msg: queued.message });
      }
    };

    socket.onmessage = (event) => {
      let frame: ServerFrame;
      try {
        frame = JSON.parse(String(event.data)) as ServerFrame;
      } catch {
        return;
      }
      if (frame.k === 'joined') {
        this.hasJoined = true;
        this.emitStatus({
          state: 'connected',
          detail: frame.hostOnline ? 'Room found' : this.role === 'host' ? 'Hosting' : 'Waiting for host',
        });
      } else if (frame.k === 'msg') {
        for (const handler of this.messageHandlers) handler(frame.msg, frame.from);
      } else if (frame.k === 'error') {
        this.emitStatus({ state: 'error', detail: frame.message });
      }
    };

    socket.onclose = () => {
      if (this.socket === socket) this.socket = null;
      if (this.closed) return;
      this.scheduleReconnect('Connection lost');
    };

    socket.onerror = () => {
      // onclose always follows; let it own the retry.
    };
  }

  private scheduleReconnect(detail: string): void {
    if (this.closed) return;
    this.emitStatus({ state: 'reconnecting', detail });
    const delay = Math.min(MAX_BACKOFF_MS, 500 * 2 ** this.attempt);
    this.attempt += 1;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private rawSend(payload: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }

  send(message: WireMessage, target: SendTarget = 'all'): void {
    if (this.socket?.readyState === WebSocket.OPEN && this.hasJoined) {
      this.rawSend({ k: 'msg', to: target, msg: message });
    } else {
      // Keep only the newest control traffic while offline; an unbounded queue
      // of stale pings/hellos helps nobody.
      if (this.queue.length >= 64) this.queue.shift();
      this.queue.push({ message, target });
    }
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
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.socket?.close();
    this.socket = null;
    this.emitStatus({ state: 'idle' });
  }

  private emitStatus(status: TransportStatus): void {
    for (const handler of this.statusHandlers) handler(status);
  }
}

/**
 * Best-guess relay URL for dev and LAN use.
 *
 * When the app is served by the relay itself (port 8787) the socket is
 * same-origin, so http→ws and https→wss are both safe. A hosted HTTPS page
 * (e.g. Vercel) has no safe default LAN address: ws:// would be blocked, and
 * guessing wss://<vercel-host> would be wrong. Return empty so the UI asks.
 */
export function defaultRelayUrl(location: Location = window.location): string {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (location.protocol === 'https:') return '';
  if (!location.host) return `${protocol}//localhost:8787`;
  // Vite dev/preview are not the relay; everything else that serves this app
  // over http (the relay itself, or `npm run host` on a custom PORT) can use
  // the same origin.
  if (location.port === '5173' || location.port === '4173') {
    return `${protocol}//${location.hostname || 'localhost'}:8787`;
  }
  return `${protocol}//${location.host}`;
}
