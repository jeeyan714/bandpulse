import { describe, expect, it } from 'vitest';
import { HostEngine } from '../src/core/host/engine';
import type { Setlist } from '../src/core/types';

function makeSetlist(overrides: Partial<Setlist> = {}): Setlist {
  return {
    id: 'set',
    name: 'Test Set',
    transition: { mode: 'hold', gapSeconds: 2, countInOnAdvance: false },
    songs: [
      {
        id: 'a',
        title: 'Song A',
        bpm: 120,
        timeSignature: { numerator: 4, denominator: 4 },
        subdivision: 1,
        countInBars: 0,
        lengthBars: 1,
      },
      {
        id: 'b',
        title: 'Song B',
        bpm: 90,
        timeSignature: { numerator: 3, denominator: 4 },
        subdivision: 2,
        countInBars: 1,
        lengthBars: null,
      },
    ],
    ...overrides,
  };
}

function makeEngine(setlist = makeSetlist()) {
  let now = 1000;
  const engine = new HostEngine({
    roomCode: 'TEST',
    hostName: 'Host',
    now: () => now,
  });
  engine.setSetlists([setlist]);
  return {
    engine,
    setNow: (value: number) => {
      now = value;
    },
    getNow: () => now,
  };
}

describe('HostEngine transport', () => {
  it('starts a free-play song with a count-in and moves to playing on the downbeat', () => {
    const { engine, setNow } = makeEngine();
    engine.startFree(
      { bpm: 120, timeSignature: { numerator: 4, denominator: 4 }, subdivision: 1, countInBars: 1 },
      { leadMs: 0 },
    );
    const started = engine.getSnapshot();
    expect(started.phase).toBe('countin');
    expect(started.startedAt).toBe(3000); // 4 count-in beats at 500ms
    expect(started.anchor).toEqual({ hostTime: 3000, tick: 0 });

    setNow(2999);
    expect(engine.tick()).toBe(false);
    setNow(3000);
    expect(engine.tick()).toBe(true);
    expect(engine.getSnapshot().phase).toBe('playing');
  });

  it('rebases the grid on the next beat when BPM changes mid-song', () => {
    const { engine, setNow } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    expect(engine.getSnapshot().anchor).toEqual({ hostTime: 1000, tick: 0 });

    setNow(1100);
    engine.setBpm(140);
    const snapshot = engine.getSnapshot();
    expect(snapshot.song?.bpm).toBe(140);
    expect(snapshot.anchor).toEqual({ hostTime: 1500, tick: 1 });
    // Last tick is beat 3 of the bar; the anchor is already on beat 1.
    expect(snapshot.endsAt).toBe(1500 + 2 * (60_000 / 140));
  });

  it('re-anchors on a beat when subdivision changes', () => {
    const { engine, setNow } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    setNow(1100);
    engine.setSubdivision(4);
    const snapshot = engine.getSnapshot();
    expect(snapshot.anchor).toEqual({ hostTime: 1500, tick: 4 });
    expect(snapshot.song?.subdivision).toBe(4);
  });

  it('holds at the end of a fixed song when transition mode is hold', () => {
    const { engine, setNow } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    // 1 bar of 4/4 at 120 = last tick at 2500.
    expect(engine.getSnapshot().endsAt).toBe(2500);
    setNow(2600);
    expect(engine.tick()).toBe(true);
    expect(engine.getSnapshot().phase).toBe('finished');
    expect(engine.getSnapshot().transport).toBe('stopped');
  });

  it('auto-advances after a silent gap and starts the next song', () => {
    const setlist = makeSetlist({
      transition: { mode: 'auto', gapSeconds: 2, countInOnAdvance: false },
    });
    const { engine, setNow } = makeEngine(setlist);
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    setNow(2600);
    expect(engine.tick()).toBe(true);
    let snapshot = engine.getSnapshot();
    expect(snapshot.phase).toBe('resting');
    expect(snapshot.transport).toBe('stopped');
    expect(snapshot.restEndsAt).toBe(4600);

    setNow(4700);
    expect(engine.tick()).toBe(true);
    snapshot = engine.getSnapshot();
    expect(snapshot.songIndex).toBe(1);
    expect(snapshot.song?.id).toBe('b');
    expect(snapshot.phase).toBe('playing');
    expect(snapshot.transport).toBe('playing');
  });

  it('applies a count-in on auto-advance when configured', () => {
    const setlist = makeSetlist({
      transition: { mode: 'auto', gapSeconds: 0, countInOnAdvance: true },
    });
    const { engine, setNow } = makeEngine(setlist);
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    setNow(2600);
    engine.tick();
    const snapshot = engine.getSnapshot();
    expect(snapshot.songIndex).toBe(1);
    expect(snapshot.phase).toBe('countin');
    // Song B is 3/4 with subdivision 2 and 1 count-in bar = 6 ticks * 333.33ms.
    expect(engine.getSnapshot().song?.countInBars).toBe(1);
    // 320ms client lead + 6 count-in ticks at 90 BPM (3/4, eighth subdivision).
    expect(snapshot.startedAt).toBe(2600 + 320 + 6 * (60_000 / 90 / 2));
  });

  it('manual next during a rest starts the next song immediately', () => {
    const setlist = makeSetlist({
      transition: { mode: 'auto', gapSeconds: 10, countInOnAdvance: false },
    });
    const { engine, setNow } = makeEngine(setlist);
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    setNow(2600);
    engine.tick();
    expect(engine.getSnapshot().phase).toBe('resting');
    engine.next();
    const snapshot = engine.getSnapshot();
    expect(snapshot.songIndex).toBe(1);
    expect(snapshot.phase).toBe('countin'); // song B has a 1-bar count-in
  });

  it('extends a fixed-length song by bars and recomputes its end', () => {
    const { engine } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    const before = engine.getSnapshot().endsAt;
    engine.extendBars(4);
    const after = engine.getSnapshot().endsAt;
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect((after as number) - (before as number)).toBe(4 * 4 * 500);
  });

  it('stops immediately and can restart the current song', () => {
    const { engine } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    engine.stop();
    expect(engine.getSnapshot().transport).toBe('stopped');
    expect(engine.getSnapshot().phase).toBe('idle');
    engine.restart();
    expect(engine.getSnapshot().transport).toBe('playing');
    expect(engine.getSnapshot().songIndex).toBe(0);
  });

  it('finishes the set after the last song', () => {
    const setlist = makeSetlist({
      transition: { mode: 'auto', gapSeconds: 0, countInOnAdvance: false },
    });
    const { engine, setNow } = makeEngine(setlist);
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    setNow(2600);
    engine.tick(); // advance to open-ended song B
    expect(engine.getSnapshot().songIndex).toBe(1);
    engine.next(); // past the end
    expect(engine.getSnapshot().phase).toBe('finished');
  });

  it('clamps invalid live values', () => {
    const { engine } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    engine.setBpm(999);
    expect(engine.getSnapshot().song?.bpm).toBe(300);
    engine.setBpm(1);
    expect(engine.getSnapshot().song?.bpm).toBe(30);
    engine.setTimeSignature({ numerator: 99, denominator: 4 });
    expect(engine.getSnapshot().song?.timeSignature.numerator).toBe(16);
  });
});

describe('HostEngine live song search helpers', () => {
  it('carries the full setlist in the snapshot for client saving', () => {
    const { engine } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    const snapshot = engine.getSnapshot();
    expect(snapshot.setlist?.id).toBe('set');
    expect(snapshot.setlist?.songs).toHaveLength(2);
  });

  it('overrides the live title without changing the saved setlist', () => {
    const { engine } = makeEngine();
    engine.startSetlist('set', 0, { leadMs: 0, countInBars: 0 });
    engine.setSongMeta('Billie Jean', 'Michael Jackson');
    expect(engine.getSnapshot().song?.title).toBe('Billie Jean');
    expect(engine.getSnapshot().song?.artist).toBe('Michael Jackson');
    expect(engine.getSnapshot().song?.bpm).toBe(120);
    expect(engine.getSnapshot().setlist?.songs[0].title).toBe('Song A');
  });

  it('keeps a searched free-play title when restarting', () => {
    const { engine } = makeEngine();
    engine.startFree(
      {
        bpm: 117,
        timeSignature: { numerator: 4, denominator: 4 },
        subdivision: 1,
        countInBars: 0,
        title: 'Billie Jean',
        artist: 'Michael Jackson',
      },
      { leadMs: 0 },
    );
    engine.stop();
    engine.restart();
    expect(engine.getSnapshot().song?.title).toBe('Billie Jean');
    expect(engine.getSnapshot().song?.bpm).toBe(117);
  });
});
