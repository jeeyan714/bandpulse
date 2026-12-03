import type { Anchor, RoomSnapshot, Subdivision, ClickKind } from './types';

/**
 * Millisecond duration of one counted beat. BPM always refers to the
 * denominator unit (e.g. 6/8 at 120 = 120 eighth notes per minute).
 */
export function beatDurationMs(bpm: number, denominator: 4 | 8): number {
  const quarterMs = 60_000 / bpm;
  return denominator === 8 ? quarterMs * 2 : quarterMs;
}

export function tickDurationMs(bpm: number, denominator: 4 | 8, subdivision: Subdivision): number {
  return beatDurationMs(bpm, denominator) / subdivision;
}

/** Absolute host time for a tick relative to an anchor. */
export function tickTime(anchor: Anchor, tickMs: number, tick: number = anchor.tick): number {
  return anchor.hostTime + (tick - anchor.tick) * tickMs;
}

/** Fractional tick at a given host timestamp. */
export function tickAt(anchor: Anchor, tickMs: number, hostTime: number): number {
  return anchor.tick + (hostTime - anchor.hostTime) / tickMs;
}

/** Zero-based beat index inside the bar for a tick. */
export function beatInBar(tick: number, subdivision: Subdivision, numerator: number): number {
  const beat = Math.floor(tick / subdivision);
  return ((beat % numerator) + numerator) % numerator;
}

export function clickKindForTick(tick: number, subdivision: Subdivision, numerator: number): ClickKind {
  const sub = ((tick % subdivision) + subdivision) % subdivision;
  if (sub !== 0) return 'sub';
  return beatInBar(tick, subdivision, numerator) === 0 ? 'accent' : 'beat';
}

/**
 * Number of subdivision ticks in a song. `lengthBars === null` means open-ended.
 */
export function songTickCount(
  lengthBars: number | null,
  numerator: number,
  subdivision: Subdivision,
): number | null {
  if (lengthBars === null) return null;
  return lengthBars * numerator * subdivision;
}

/**
 * Given a live snapshot and a host timestamp, returns the tick currently
 * sounding (negative during a count-in).
 */
export function currentTick(snapshot: RoomSnapshot, hostTime: number): number | null {
  if (!snapshot.anchor || snapshot.phase === 'idle') return null;
  const { song, anchor } = snapshot;
  if (!song) return null;
  const ms = tickDurationMs(song.bpm, song.timeSignature.denominator, song.subdivision);
  return tickAt(anchor, ms, hostTime);
}

export function currentBeatInBar(snapshot: RoomSnapshot, hostTime: number): number | null {
  const tick = currentTick(snapshot, hostTime);
  if (tick === null || !snapshot.song) return null;
  const t = Math.floor(tick);
  return beatInBar(t, snapshot.song.subdivision, snapshot.song.timeSignature.numerator);
}

/**
 * The next musically clean tick boundary at or after `hostTime`. BPM edits
 * rebase here so the grid never jumps mid-beat.
 */
export function nextBoundary(
  anchor: Anchor,
  tickMs: number,
  hostTime: number,
  minLeadMs = 0,
): { tick: number; hostTime: number } {
  const raw = tickAt(anchor, tickMs, hostTime + minLeadMs);
  const tick = Math.ceil(raw - 1e-6);
  return { tick, hostTime: tickTime(anchor, tickMs, tick) };
}

/** Total count-in ticks that precede the song downbeat. */
export function countInTicks(countInBars: number, numerator: number, subdivision: Subdivision): number {
  return countInBars * numerator * subdivision;
}

/** Host-time at which a song's last tick sounds. */
export function songEndHostTime(
  startedAt: number,
  song: { bpm: number; timeSignature: { numerator: number; denominator: 4 | 8 }; subdivision: Subdivision },
  lengthBars: number,
): number {
  const tickMs = tickDurationMs(song.bpm, song.timeSignature.denominator, song.subdivision);
  return startedAt + lengthBars * song.timeSignature.numerator * subdivisionToTicks(song.subdivision) * tickMs - tickMs;
}

function subdivisionToTicks(subdivision: Subdivision): number {
  return subdivision;
}

/**
 * Bars remaining for a fixed-length song at a host timestamp.
 * Returns null for open-ended songs.
 */
export function barsRemaining(snapshot: RoomSnapshot, hostTime: number): number | null {
  if (!snapshot.song || snapshot.song.lengthBars === null || snapshot.endsAt === null) return null;
  const ms = tickDurationMs(
    snapshot.song.bpm,
    snapshot.song.timeSignature.denominator,
    snapshot.song.subdivision,
  );
  const barMs = ms * snapshot.song.timeSignature.numerator * snapshot.song.subdivision;
  const bars = Math.max(0, Math.ceil((snapshot.endsAt - hostTime) / barMs));
  // During a count-in the end timestamp is further away than the song length.
  return Math.min(bars, snapshot.song.lengthBars);
}

export function formatBpm(bpm: number): string {
  return bpm.toFixed(bpm % 1 === 0 ? 0 : 1);
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
