import { describe, expect, it } from 'vitest';
import {
  barsRemaining,
  beatDurationMs,
  beatInBar,
  clickKindForTick,
  countInTicks,
  currentTick,
  nextBoundary,
  songEndHostTime,
  tickDurationMs,
  tickTime,
} from '../src/core/timing';
import type { RoomSnapshot } from '../src/core/types';

describe('timing primitives', () => {
  it('derives beat duration from BPM and denominator', () => {
    expect(beatDurationMs(120, 4)).toBe(500);
    expect(beatDurationMs(120, 8)).toBe(1000);
    expect(beatDurationMs(60, 4)).toBe(1000);
  });

  it('derives subdivision tick duration', () => {
    expect(tickDurationMs(120, 4, 1)).toBe(500);
    expect(tickDurationMs(120, 4, 2)).toBe(250);
    expect(tickDurationMs(120, 4, 3)).toBeCloseTo(166.666, 2);
    expect(tickDurationMs(120, 4, 4)).toBe(125);
  });

  it('marks downbeats, beats and subdivisions', () => {
    expect(clickKindForTick(0, 2, 4)).toBe('accent');
    expect(clickKindForTick(1, 2, 4)).toBe('sub');
    expect(clickKindForTick(2, 2, 4)).toBe('beat');
    expect(clickKindForTick(4, 4, 4)).toBe('beat');
    expect(clickKindForTick(16, 4, 4)).toBe('accent');
    expect(clickKindForTick(8, 4, 4)).toBe('beat');
    // Negative ticks are count-in ticks and must wrap correctly.
    expect(clickKindForTick(-16, 4, 4)).toBe('accent');
    expect(clickKindForTick(-7, 4, 4)).toBe('sub');
  });

  it('counts bars and beats for negative count-ins', () => {
    expect(beatInBar(-4, 1, 4)).toBe(0);
    expect(beatInBar(-3, 1, 4)).toBe(1);
    expect(beatInBar(-1, 1, 4)).toBe(3);
    expect(countInTicks(2, 4, 2)).toBe(16);
  });

  it('anchors and advances ticks exactly', () => {
    const anchor = { hostTime: 10_000, tick: 4 };
    expect(tickTime(anchor, 250, 4)).toBe(10_000);
    expect(tickTime(anchor, 250, 8)).toBe(11_000);
    expect(nextBoundary(anchor, 250, 10_100)).toEqual({ tick: 5, hostTime: 10_250 });
    expect(nextBoundary(anchor, 250, 10_250)).toEqual({ tick: 5, hostTime: 10_250 });
  });

  it('computes the end host time of a fixed-length song', () => {
    const end = songEndHostTime(
      1000,
      { bpm: 120, timeSignature: { numerator: 4, denominator: 4 }, subdivision: 1 },
      2,
    );
    // 8 beats of 500ms: last click at 1000 + 7*500.
    expect(end).toBe(4500);
  });
});

describe('snapshot projection', () => {
  const snapshot: RoomSnapshot = {
    v: 1,
    revision: 1,
    roomCode: 'TEST',
    hostName: 'Host',
    transport: 'playing',
    phase: 'playing',
    mode: 'setlist',
    setlistId: 'set',
    setlistName: 'Set',
    setlistLength: 2,
    songIndex: 0,
    song: {
      id: 'song',
      title: 'Song',
      bpm: 120,
      timeSignature: { numerator: 4, denominator: 4 },
      subdivision: 1,
      countInBars: 1,
      lengthBars: 2,
    },
    anchor: { hostTime: 10_000, tick: 0 },
    startedAt: 10_000,
    endsAt: 13_500,
    restEndsAt: null,
    transition: { mode: 'hold', gapSeconds: 2, countInOnAdvance: true },
    sentAt: 10_000,
  };

  it('projects ticks and bars remaining', () => {
    expect(currentTick(snapshot, 10_000)).toBe(0);
    expect(currentTick(snapshot, 11_000)).toBe(2);
    expect(barsRemaining(snapshot, 10_000)).toBe(2);
    expect(barsRemaining(snapshot, 12_000)).toBe(1);
    expect(barsRemaining(snapshot, 13_500)).toBe(0);
    // Before the downbeat (during count-in) never report more than song length.
    expect(barsRemaining(snapshot, 9_000)).toBe(2);
  });
});
