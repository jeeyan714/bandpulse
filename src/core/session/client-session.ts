import type { ClientInfo, RoomSnapshot } from '../types';
import { MetronomeEngine } from '../audio/metronome-engine';
import type { ClickPlayer } from '../audio/click-player';
import { ClockSync } from '../sync/clock';
import type { ConnectionState, SendTarget, Transport, WireMessage } from '../sync/protocol';

export interface ClientMetrics {
  synced: boolean;
  offsetMs: number;
  rttMs: number;
  quality: number;
  samples: number;
}

export interface ClientSessionState {
  connection: ConnectionState;
  detail?: string;
  snapshot: RoomSnapshot | null;
  hostName: string;
  clients: ClientInfo[];
  metrics: ClientMetrics;
  /** True when a snapshot is arriving but the clock is not locked yet. */
  awaitingSync: boolean;
  stale: boolean;
}

const PING_INTERVAL_MS = 1_000;
const STATE_TIMEOUT_MS = 8_000;

/**
 * Read-only client: estimates clock offset against the host, then schedules
 * the identical click engine from the host's snapshot. The host's clock is
 * the single source of truth for both timing and setlist position.
 */
export class ClientSession {
  private transport: Transport;
  private engine: MetronomeEngine;
  private clock = new ClockSync();
  private listeners = new Set<(state: ClientSessionState) => void>();
  private snapshot: RoomSnapshot | null = null;
  private pendingSnapshot: RoomSnapshot | null = null;
  private lastStateAt = 0;
  private welcomed = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private helloTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private burstTimers: Array<ReturnType<typeof setTimeout>> = [];
  private visibilityHandler: (() => void) | null = null;
  private seq = 0;
  private unsubscribe: Array<() => void> = [];
  private state: ClientSessionState;

  constructor(transport: Transport, player: ClickPlayer, private name: string) {
    this.transport = transport;
    this.engine = new MetronomeEngine({
      player,
      hostNow: () => performance.now() + this.clock.offset,
    });
    this.state = {
      connection: 'connecting',
      snapshot: null,
      hostName: '',
      clients: [],
      metrics: this.metrics(),
      awaitingSync: true,
      stale: false,
    };
  }

  start(): void {
    this.unsubscribe.push(
      this.transport.onMessage((message, from) => this.handleMessage(message, from)),
      this.transport.onStatus((status) => {
        this.patch({ connection: status.state, detail: status.detail });
        if (status.state === 'connected') this.sayHello();
        if (status.state === 'reconnecting' || status.state === 'error') {
          this.clock.reset();
          this.welcomed = false;
          this.pendingSnapshot = this.snapshot;
          this.engine.stop();
          this.patch({ awaitingSync: true });
        }
      }),
    );

    // The engine schedules a short Web Audio lookahead; keep topping it up.
    // Without this the first 140 ms burst would be the only clicks a client
    // hears between host state broadcasts.
    this.flushTimer = setInterval(() => this.engine.flush(), 25);

    this.watchdogTimer = setInterval(() => {
      if (this.lastStateAt > 0 && performance.now() - this.lastStateAt > STATE_TIMEOUT_MS) {
        if (!this.state.stale) {
          this.clock.reset();
          this.engine.stop();
          this.patch({ stale: true, awaitingSync: true });
        }
      }
    }, 1_000);

    // Transport queues the hello until the socket/join is ready. Keep
    // re-announcing until a snapshot arrives: in a same-device/local room the
    // host may have opened its tab after this client.
    this.sayHello();
    this.helloTimer = setInterval(() => {
      if (!this.welcomed) this.sayHello();
    }, 2_000);

    // Backgrounding throttles timers, so refresh the clock estimate as soon
    // as the app is visible again instead of waiting for the next interval.
    if (typeof document !== 'undefined') {
      this.visibilityHandler = () => {
        if (document.visibilityState === 'visible' && this.welcomed) this.burstPings();
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  stop(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    for (const timer of this.burstTimers) clearTimeout(timer);
    this.burstTimers = [];
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.helloTimer) clearInterval(this.helloTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    this.pingTimer = null;
    this.helloTimer = null;
    this.watchdogTimer = null;
    this.flushTimer = null;
    this.engine.stop();
    this.transport.send({ type: 'bye', clientId: this.transport.localId }, 'host');
    this.transport.close();
    this.clock.reset();
    this.welcomed = false;
    this.snapshot = null;
    this.pendingSnapshot = null;
    this.patch({ snapshot: null, stale: false, awaitingSync: true });
  }

  getState(): ClientSessionState {
    return this.state;
  }

  subscribe(listener: (state: ClientSessionState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  hostNow(): number {
    return performance.now() + this.clock.offset;
  }

  /**
   * Per-device audio alignment. This does not change the clock estimate or
   * the on-screen beat; it only shifts when this device's click is scheduled.
   */
  setDelayMs(ms: number): void {
    this.engine.setScheduleOffset(ms);
  }

  private sayHello(): void {
    this.transport.send(
      { type: 'hello', clientId: this.transport.localId, name: this.name },
      'host' as SendTarget,
    );
  }

  private handleMessage(message: WireMessage, _from: string): void {
    switch (message.type) {
      case 'welcome': {
        this.welcomed = true;
        if (this.helloTimer) {
          clearInterval(this.helloTimer);
          this.helloTimer = null;
        }
        this.receiveSnapshot(message.snapshot);
        this.patch({
          hostName: message.hostName,
          clients: message.clients,
          stale: false,
        });
        this.startPinging();
        break;
      }
      case 'state': {
        this.receiveSnapshot(message.snapshot);
        this.patch({ stale: false });
        break;
      }
      case 'presence': {
        this.patch({ clients: message.clients });
        break;
      }
      case 'pong': {
        const previousOffset = this.clock.offset;
        this.clock.addSample(message.t0, message.t1, performance.now());
        this.patch({ metrics: this.metrics(), awaitingSync: !this.clock.isSynced });
        if (this.clock.isSynced && Math.abs(this.clock.offset - previousOffset) > 20) {
          this.engine.resync();
        }
        if (this.clock.isSynced) {
          if (this.pendingSnapshot) {
            this.snapshot = this.pendingSnapshot;
            this.pendingSnapshot = null;
            this.lastStateAt = performance.now();
            this.engine.setSnapshot(this.snapshot);
            this.patch({ snapshot: this.snapshot, awaitingSync: false });
          } else if (this.snapshot) {
            // Re-seat if the offset estimate moved materially (e.g. after a
            // host restart), but never for the usual sub-5ms jitter.
            this.engine.setSnapshot(this.snapshot);
          }
        }
        break;
      }
      case 'host-gone': {
        this.engine.stop();
        this.clock.reset();
        this.patch({ stale: true, awaitingSync: true, connection: 'reconnecting' });
        break;
      }
      default:
        break;
    }
  }

  private receiveSnapshot(snapshot: RoomSnapshot): void {
    this.snapshot = snapshot;
    this.lastStateAt = performance.now();
    if (!this.clock.isSynced) {
      this.pendingSnapshot = snapshot;
      return;
    }
    this.engine.setSnapshot(snapshot);
    this.patch({ snapshot });
  }

  private startPinging(): void {
    if (this.pingTimer) return;
    this.burstPings();
    this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
  }

  private burstPings(): void {
    // The first pong is enough to lock the clock; extra samples arrive while
    // the host is already sending state. Starting at 0 removes a needless
    // 40 ms from every join.
    for (const delay of [0, 35, 90, 170, 280]) {
      this.burstTimers.push(setTimeout(() => this.ping(), delay));
    }
  }

  private ping(): void {
    this.seq += 1;
    this.transport.send({ type: 'ping', seq: this.seq, t0: performance.now() }, 'host');
  }

  private metrics(): ClientMetrics {
    return {
      synced: this.clock.isSynced,
      offsetMs: Math.round(this.clock.offset * 100) / 100,
      rttMs: Number.isFinite(this.clock.rtt) ? Math.round(this.clock.rtt * 10) / 10 : 0,
      quality: this.clock.quality,
      samples: this.clock.sampleCount,
    };
  }

  private patch(partial: Partial<ClientSessionState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) listener(this.state);
  }
}
