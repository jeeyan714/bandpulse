import { describe, expect, it } from 'vitest';
import { MetronomeEngine } from '../src/core/audio/metronome-engine';
import type { ClickPlayer } from '../src/core/audio/click-player';
import type { RoomSnapshot } from '../src/core/types';

interface Played {
  kind: string;
  when: number;
}

function makePlayer() {
  const played: Played[] = [];
  let stops = 0;
  const raw = {
    ready: true,
    currentTime: 0,
    play: (kind: string, when: number) => played.push({ kind, when }),
    audioTimeFor: (localPerformanceTime: number) =>
      raw.currentTime + (localPerformanceTime - performance.now()) / 1000,
    stopAll: () => {
      stops += 1;
    },
  };
  return {
    player: raw as unknown as ClickPlayer,
    played,
    stops: () => stops,
    /** Keep the fake AudioContext clock in step with the fake host clock. */
    setAudioTime: (seconds: number) => {
      raw.currentTime = seconds;
    },
  };
}

function makeSnapshot(overrides: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    v: 1,
    revision: 1,
    roomCode: 'TEST',
    hostName: 'Host',
    transport: 'playing',
    phase: 'playing',
    mode: 'setlist',
    setlistId: 'set',
    setlistName: 'Set',
    setlistLength: 1,
    songIndex: 0,
    song: {
      id: 'song',
      title: 'Song',
      bpm: 120,
      timeSignature: { numerator: 4, denominator: 4 },
      subdivision: 1,
      countInBars: 0,
      lengthBars: null,
    },
    anchor: { hostTime: 1000, tick: 0 },
    startedAt: 1000,
    endsAt: null,
    restEndsAt: null,
    transition: null,
    sentAt: 1000,
    ...overrides,
  };
}

describe('MetronomeEngine scheduling', () => {
  it('schedules accent then beat on the Web Audio clock', () => {
    const { player, played, setAudioTime } = makePlayer();
    let now = 1000;
    const engine = new MetronomeEngine({ player, hostNow: () => now });
    engine.setSnapshot(makeSnapshot());
    expect(played).toHaveLength(1);
    expect(played[0].kind).toBe('accent');
    expect(played[0].when).toBeCloseTo(0, 3);

    now = 1400;
    setAudioTime(0.4);
    engine.flush();
    expect(played).toHaveLength(2);
    expect(played[1].kind).toBe('beat');
    expect(played[1].when).toBeCloseTo(0.5, 3);
  });

  it('shifts scheduled clicks by the client calibration offset', () => {
    const { player, played, setAudioTime } = makePlayer();
    let now = 1000;
    const engine = new MetronomeEngine({ player, hostNow: () => now });
    engine.setScheduleOffset(50);
    engine.setSnapshot(makeSnapshot());
    expect(played).toHaveLength(1);
    expect(played[0].when).toBeCloseTo(0.05, 3);

    now = 1400;
    setAudioTime(0.4);
    engine.flush();
    expect(played[1].kind).toBe('beat');
    expect(played[1].when).toBeCloseTo(0.55, 3);
  });

  it('emits subdivision ticks at the correct spacing', () => {
    const { player, played, setAudioTime } = makePlayer();
    let now = 1000;
    const engine = new MetronomeEngine({ player, hostNow: () => now });
    const snapshot = makeSnapshot({
      song: {
        id: 'song',
        title: 'Song',
        bpm: 60,
        timeSignature: { numerator: 4, denominator: 4 },
        subdivision: 4,
        countInBars: 0,
        lengthBars: null,
      },
    });
    engine.setSnapshot(snapshot);
    // 300ms lookahead covers the accent and the first subdivision tick.
    expect(played.map((p) => p.kind)).toEqual(['accent', 'sub']);

    for (const time of [1200, 1500, 1750, 2000]) {
      now = time;
      setAudioTime((time - 1000) / 1000);
      engine.flush();
    }
    const kinds = played.map((p) => p.kind);
    expect(kinds.slice(0, 5)).toEqual(['accent', 'sub', 'sub', 'sub', 'beat']);
    const times = played.map((p) => p.when);
    expect(times[1] - times[0]).toBeCloseTo(0.25, 3);
    expect(times[4] - times[0]).toBeCloseTo(1.0, 3);
  });

  it('does not replay ticks when the same snapshot is re-applied', () => {
    const { player, played } = makePlayer();
    let now = 1000;
    const engine = new MetronomeEngine({ player, hostNow: () => now });
    const snapshot = makeSnapshot();
    engine.setSnapshot(snapshot);
    engine.setSnapshot(snapshot);
    engine.setSnapshot(snapshot);
    expect(played).toHaveLength(1);
  });

  it('reschedules from a new anchor after a live BPM edit', () => {
    const { player, played, setAudioTime, stops } = makePlayer();
    let now = 1000;
    const engine = new MetronomeEngine({ player, hostNow: () => now });
    engine.setSnapshot(makeSnapshot());
    now = 1400;
    setAudioTime(0.4);
    engine.setSnapshot(
      makeSnapshot({
        revision: 2,
        song: { ...makeSnapshot().song!, bpm: 60 },
        anchor: { hostTime: 1500, tick: 1 },
      }),
    );
    // Old queued grid is cleared so the previous beat cannot overlap the new one.
    expect(stops()).toBeGreaterThan(0);
    // Next beat is 100ms in the future on the host clock, 0.5s on the audio clock.
    expect(played.at(-1)?.kind).toBe('beat');
    expect(played.at(-1)?.when).toBeCloseTo(0.5, 4);
  });

  it('stops and silences queued output when the host stops', () => {
    const { player, played, stops } = makePlayer();
    const engine = new MetronomeEngine({ player, hostNow: () => 1000 });
    engine.setSnapshot(makeSnapshot());
    engine.setSnapshot(makeSnapshot({ transport: 'stopped', phase: 'idle' }));
    expect(stops()).toBeGreaterThan(0);
    expect(played).toHaveLength(1);
  });

  it('schedules count-in ticks with negative tick indices', () => {
    const { player, played } = makePlayer();
    let now = 0;
    const engine = new MetronomeEngine({ player, hostNow: () => now });
    const snapshot = makeSnapshot({
      phase: 'countin',
      song: { ...makeSnapshot().song!, countInBars: 1 },
      // Downbeat one bar in the future (4 beats at 120).
      anchor: { hostTime: 3000, tick: 0 },
      startedAt: 3000,
    });
    now = 1000;
    engine.setSnapshot(snapshot);
    // 1000..1140 horizon includes ticks -4..-3? Count-in starts at 1000.
    expect(played[0].kind).toBe('accent');
    now = 1500;
    engine.flush();
    expect(played.length).toBeGreaterThan(1);
  });
});
