/**
 * NTP-style clock offset estimation for LAN WebSockets.
 *
 * Client sends t0, host replies with its t1, client observes t2.
 *   offset = t1 - (t0 + t2) / 2
 * We keep the offset from the lowest-RTT sample (least queuing noise) and
 * optionally median-filter near-best samples to reject one-off spikes.
 */
export interface ClockSample {
  offset: number;
  rtt: number;
  at: number;
}

export class ClockSync {
  private samples: ClockSample[] = [];
  private bestOffset = 0;
  private bestRtt = Number.POSITIVE_INFINITY;
  private synced = false;

  addSample(t0: number, t1: number, t2: number): ClockSample {
    const rtt = Math.max(0, t2 - t0);
    const offset = t1 - (t0 + t2) / 2;
    const sample: ClockSample = { offset, rtt, at: t2 };
    this.samples.push(sample);
    if (this.samples.length > 24) this.samples.shift();
    this.recompute();
    return sample;
  }

  /** The most recent 0-RTT burst used when joining a room. */
  get sampleCount(): number {
    return this.samples.length;
  }

  get isSynced(): boolean {
    return this.synced;
  }

  get rtt(): number {
    return this.bestRtt;
  }

  get offset(): number {
    return this.bestOffset;
  }

  /**
   * Quality score 0..1, 1 = sub-millisecond LAN. Used for the connection
   * badge; it does not change scheduling logic.
   */
  get quality(): number {
    if (!this.synced) return 0;
    return Math.max(0, Math.min(1, 1 - this.bestRtt / 120));
  }

  get lastSampleAt(): number | null {
    return this.samples.length ? this.samples[this.samples.length - 1].at : null;
  }

  private recompute(): void {
    if (this.samples.length === 0) return;
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    const threshold = best.rtt + Math.max(3, best.rtt * 0.5);
    const nearBest = this.samples
      .filter((s) => s.rtt <= threshold)
      .map((s) => s.offset)
      .sort((a, b) => a - b);
    const mid = Math.floor(nearBest.length / 2);
    this.bestOffset =
      nearBest.length % 2 === 0 ? (nearBest[mid - 1] + nearBest[mid]) / 2 : nearBest[mid];
    this.bestRtt = best.rtt;
    this.synced = true;
  }

  reset(): void {
    this.samples = [];
    this.bestOffset = 0;
    this.bestRtt = Number.POSITIVE_INFINITY;
    this.synced = false;
  }
}
