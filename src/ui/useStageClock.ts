import { useEffect, useState } from 'react';
import type { RoomSnapshot } from '../core/types';
import { barsRemaining, countInTicks, currentTick } from '../core/timing';

export interface StageClock {
  tick: number;
  beatKey: number;
  beatInBar: number;
  subdivisionOffset: number;
  countInBeat: number;
  countInBeatsTotal: number;
  barsLeft: number | null;
  restSeconds: number | null;
  progress: number;
  phase: RoomSnapshot['phase'];
  running: boolean;
}

const EMPTY: StageClock = {
  tick: 0,
  beatKey: 0,
  beatInBar: 0,
  subdivisionOffset: 0,
  countInBeat: 0,
  countInBeatsTotal: 0,
  barsLeft: null,
  restSeconds: null,
  progress: 0,
  phase: 'idle',
  running: false,
};

function sameClock(a: StageClock, b: StageClock): boolean {
  return (
    a.tick === b.tick &&
    a.beatKey === b.beatKey &&
    a.beatInBar === b.beatInBar &&
    a.subdivisionOffset === b.subdivisionOffset &&
    a.countInBeat === b.countInBeat &&
    a.barsLeft === b.barsLeft &&
    a.restSeconds === b.restSeconds &&
    a.phase === b.phase &&
    a.running === b.running
  );
}

/**
 * Read-only 60fps projection of the snapshot onto the host clock. Audio is
 * never driven from this loop — it only feeds the visual beat indicators.
 */
export function useStageClock(
  snapshot: RoomSnapshot | null,
  hostNow: () => number,
): StageClock {
  const [clock, setClock] = useState<StageClock>(EMPTY);

  useEffect(() => {
    if (!snapshot?.song || !snapshot.anchor) {
      setClock(EMPTY);
      return;
    }
    let frame = 0;
    let last: StageClock = EMPTY;

    const loop = () => {
      frame = requestAnimationFrame(loop);
      const now = hostNow();
      const song = snapshot.song!;
      const tick = currentTick(snapshot, now) ?? 0;
      const beatFloat = tick / song.subdivision;
      const beat = Math.floor(beatFloat);
      const inBar = ((beat % song.timeSignature.numerator) + song.timeSignature.numerator) % song.timeSignature.numerator;
      const countInTotal = countInTicks(
        song.countInBars,
        song.timeSignature.numerator,
        song.subdivision,
      );
      const countInBeat =
        snapshot.phase === 'countin' ? Math.max(0, Math.ceil(-tick / song.subdivision)) : 0;
      const bars = barsRemaining(snapshot, now);
      const restSeconds =
        snapshot.restEndsAt !== null ? Math.max(0, Math.ceil((snapshot.restEndsAt - now) / 1000)) : null;

      const next: StageClock = {
        tick,
        beatKey: Math.floor(tick),
        beatInBar: inBar,
        subdivisionOffset: ((Math.floor(tick) % song.subdivision) + song.subdivision) % song.subdivision,
        countInBeat,
        countInBeatsTotal: countInTotal / song.subdivision,
        barsLeft: bars === null ? null : Math.max(0, Math.ceil(bars)),
        restSeconds,
        progress: Math.min(1, Math.max(0, tick - Math.floor(tick))),
        phase: snapshot.phase,
        running: snapshot.transport === 'playing',
      };
      if (!sameClock(last, next)) {
        last = next;
        setClock(next);
      }
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [snapshot, hostNow]);

  return clock;
}
