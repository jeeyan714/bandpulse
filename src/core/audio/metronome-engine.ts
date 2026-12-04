import type { RoomSnapshot } from '../types';
import { clickKindForTick, countInTicks, tickAt, tickDurationMs, tickTime } from '../timing';
import type { ClickPlayer } from './click-player';

/** How far ahead clicks are queued on the Web Audio clock. */
export const LOOKAHEAD_MS = 300;
/** Scheduler wake-up cadence. Not the click timing source! */
export const SCHEDULER_INTERVAL_MS = 25;

export interface MetronomeEngineOptions {
  player: ClickPlayer;
  /** Returns host-clock time: performance.now() on host, offset-adjusted on clients. */
  hostNow: () => number;
}

/**
 * Drives click scheduling from an immutable RoomSnapshot. The same class runs
 * on host and clients, so host-local clicks and remote clicks use identical
 * maths. Timing comes from the snapshot anchor + Web Audio clock; the JS
 * interval only tops up the lookahead queue, so timer jitter never affects
 * rhythm.
 */
export class MetronomeEngine {
  private player: ClickPlayer;
  private hostNow: () => number;
  private snapshot: RoomSnapshot | null = null;
  private nextTick = 0;
  private lastKey = '';
  private isRunning = false;
  /** Client-only calibration: positive values delay scheduled clicks. */
  private scheduleOffsetMs = 0;

  constructor(options: MetronomeEngineOptions) {
    this.player = options.player;
    this.hostNow = options.hostNow;
  }

  get running(): boolean {
    return this.isRunning;
  }

  setSnapshot(snapshot: RoomSnapshot): void {
    this.snapshot = snapshot;

    if (!snapshot.song || snapshot.anchor === null || snapshot.transport !== 'playing') {
      if (this.isRunning) {
        this.isRunning = false;
        this.player.stopAll();
      }
      this.lastKey = '';
      return;
    }

    const key = [
      snapshot.song.id,
      snapshot.anchor.hostTime.toFixed(3),
      snapshot.anchor.tick,
      snapshot.song.bpm,
      snapshot.song.timeSignature.numerator,
      snapshot.song.timeSignature.denominator,
      snapshot.song.subdivision,
    ].join('|');

    if (key !== this.lastKey) {
      const hadQueuedGrid = this.lastKey !== '';
      this.lastKey = key;
      // A BPM/meter/subdivision edit re-anchors the grid. Clear the old
      // lookahead first, otherwise the old beat can overlap the new one and
      // make the next click sound like an extra downbeat or a changed tone.
      if (hadQueuedGrid) this.player.stopAll();
      this.rebuildQueue(snapshot);
    }

    this.isRunning = true;
    this.flush();
  }

  /** Call on a short interval; safe if called more often than necessary. */
  flush(): void {
    const snapshot = this.snapshot;
    if (!this.isRunning || !snapshot?.song || !snapshot.anchor) return;
    if (snapshot.transport !== 'playing' || !this.player.ready) return;

    const song = snapshot.song;
    const tickMs = tickDurationMs(song.bpm, song.timeSignature.denominator, song.subdivision);
    const now = this.hostNow();
    const horizon = now + LOOKAHEAD_MS;
    const preRoll = countInTicks(
      song.countInBars,
      song.timeSignature.numerator,
      song.subdivision,
    );
    const firstTick = -preRoll;
    const totalTicks =
      song.lengthBars === null
        ? Number.POSITIVE_INFINITY
        : song.lengthBars * song.timeSignature.numerator * song.subdivision;

    // If the clock jumped backwards or the snapshot is far ahead, re-seat.
    if (this.nextTick < firstTick) this.nextTick = firstTick;

    let guard = 0;
    while (this.nextTick < totalTicks && guard < 512) {
      guard += 1;
      const time = tickTime(snapshot.anchor, tickMs, this.nextTick);
      if (time > horizon) break;
      // If the main thread was briefly busy, play the late tick immediately
      // instead of dropping it. Missing a click is far more noticeable than a
      // few milliseconds of lateness.
      if (time >= now - 100) {
        const kind = clickKindForTick(
          this.nextTick,
          song.subdivision,
          song.timeSignature.numerator,
        );
        // host time -> local performance time -> audio output time. Mapping
        // through getOutputTimestamp accounts for the device's output latency.
        const localPerformanceTime =
          performance.now() + (time - now) + this.scheduleOffsetMs;
        this.player.play(kind, this.player.audioTimeFor(localPerformanceTime));
      }
      this.nextTick += 1;
    }
  }

  /**
   * Client calibration offset in milliseconds. Positive values make this
   * device's click later, which is what you need when it sounds ahead of the
   * host (or when its audio path has less output latency than the host's).
   */
  setScheduleOffset(ms: number): void {
    this.scheduleOffsetMs = Math.max(-400, Math.min(400, Math.round(ms)));
  }

  /**
   * Re-seat the lookahead after a material clock correction. Used by clients
   * when the estimated host offset moves, so queued clicks do not drift.
   */
  resync(): void {
    const snapshot = this.snapshot;
    if (!this.isRunning || !snapshot?.song || !snapshot.anchor) return;
    this.player.stopAll();
    this.rebuildQueue(snapshot);
    this.flush();
  }

  /** Stops scheduling and silences queued clicks immediately. */
  stop(): void {
    this.isRunning = false;
    this.lastKey = '';
    this.player.stopAll();
  }

  dispose(): void {
    this.stop();
    this.snapshot = null;
  }

  private rebuildQueue(snapshot: RoomSnapshot): void {
    const song = snapshot.song;
    const anchor = snapshot.anchor;
    if (!song || !anchor) return;
    const tickMs = tickDurationMs(song.bpm, song.timeSignature.denominator, song.subdivision);
    const now = this.hostNow();
    const current = tickAt(anchor, tickMs, now);
    const preRoll = countInTicks(
      song.countInBars,
      song.timeSignature.numerator,
      song.subdivision,
    );
    const firstTick = -preRoll;
    const upcoming = Math.max(firstTick, Math.ceil(current - 0.001));
    // A beat boundary edit can land a few ms in the past; skip those ticks.
    this.nextTick = upcoming;
  }
}
