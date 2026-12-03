import { describe, expect, it } from 'vitest';
import { ClockSync } from '../src/core/sync/clock';

describe('ClockSync', () => {
  it('computes a perfect offset on a zero-latency link', () => {
    const clock = new ClockSync();
    clock.addSample(1000, 6000, 1000);
    expect(clock.offset).toBe(5000);
    expect(clock.rtt).toBe(0);
    expect(clock.isSynced).toBe(true);
    expect(clock.quality).toBe(1);
  });

  it('is insensitive to symmetric transport delay', () => {
    const clock = new ClockSync();
    // 10ms each way; host clock is client clock + 5000.
    clock.addSample(1000, 6010, 1020);
    expect(clock.offset).toBe(5000);
    expect(clock.rtt).toBe(20);
  });

  it('prefers low-RTT samples over queuing spikes', () => {
    const clock = new ClockSync();
    clock.addSample(0, 5000, 4); // 4ms rtt, true offset 4998
    clock.addSample(0, 5200, 400); // 400ms rtt, noisy
    clock.addSample(0, 5120, 240); // 240ms rtt, noisy
    // Best RTT sample: offset = 5000 - 2 = 4998.
    expect(clock.offset).toBe(4998);
    expect(clock.sampleCount).toBe(3);
  });

  it('median-filters near-best samples to reject one-sided jitter', () => {
    const clock = new ClockSync();
    clock.addSample(0, 5000, 4); // rtt 4, offset 4998
    clock.addSample(0, 5002, 4); // rtt 4, offset 5000
    clock.addSample(0, 5001.5, 4); // rtt 4, offset 4999.5
    // Sorted offsets: 4998, 4999.5, 5000 -> median 4999.5.
    expect(clock.offset).toBe(4999.5);
  });

  it('resets cleanly when the host restarts', () => {
    const clock = new ClockSync();
    clock.addSample(0, 5000, 0);
    expect(clock.isSynced).toBe(true);
    clock.reset();
    expect(clock.isSynced).toBe(false);
    expect(clock.sampleCount).toBe(0);
  });
});
