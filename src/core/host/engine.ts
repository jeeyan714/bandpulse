import {
  clamp,
  LIMITS,
  normaliseSong,
  normaliseTransition,
  type RoomSnapshot,
  type Setlist,
  type Song,
  type Subdivision,
  type TimeSignature,
  type TransitionConfig,
} from '../types';
import {
  countInTicks,
  songTickCount,
  tickAt,
  tickDurationMs,
  tickTime,
} from '../timing';

/** Delay before the first count-in click, giving clients time to lock on. */
export const START_LEAD_MS = 320;
/** How much silence before the grid must start after a live edit. */
const REBASE_LEAD_MS = 70;

export interface HostEngineOptions {
  roomCode: string;
  hostName: string;
  now?: () => number;
  onChange?: (snapshot: RoomSnapshot) => void;
}

export interface StartOptions {
  countInBars?: number;
  leadMs?: number;
}

/**
 * Authoritative transport + setlist state machine. Pure and deterministic:
 * `now()` is injected so tests can fast-forward through songs, gaps and
 * count-ins without timers.
 */
export class HostEngine {
  private now: () => number;
  private listeners = new Set<(snapshot: RoomSnapshot) => void>();
  private setlists = new Map<string, Setlist>();
  private snapshot: RoomSnapshot;

  constructor(options: HostEngineOptions) {
    this.now = options.now ?? (() => performance.now());
    this.snapshot = {
      v: 1,
      revision: 0,
      roomCode: options.roomCode,
      hostName: options.hostName,
      transport: 'stopped',
      phase: 'idle',
      mode: 'free',
      setlistId: null,
      setlistName: null,
      setlistLength: 0,
      setlist: null,
      songIndex: -1,
      song: null,
      anchor: null,
      startedAt: null,
      endsAt: null,
      restEndsAt: null,
      transition: null,
      sentAt: this.now(),
    };
    if (options.onChange) this.listeners.add(options.onChange);
  }

  // ---------------------------------------------------------------- read
  getSnapshot(): RoomSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: RoomSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSetlists(): Setlist[] {
    return [...this.setlists.values()];
  }

  setSetlists(setlists: Setlist[]): void {
    this.setlists = new Map(setlists.map((s) => [s.id, s]));
  }

  // ------------------------------------------------------------- transport
  startFree(
    input: {
      bpm: number;
      timeSignature: TimeSignature;
      subdivision: Subdivision;
      countInBars: number;
      title?: string;
      artist?: string;
    },
    options: StartOptions = {},
  ): void {
    const song = normaliseSong({
      id: 'free',
      title: input.title?.trim() || 'Free play',
      artist: input.artist?.trim() || undefined,
      bpm: input.bpm,
      timeSignature: input.timeSignature,
      subdivision: input.subdivision,
      countInBars: input.countInBars,
      lengthBars: null,
    });
    this.beginSong(
      song,
      {
        mode: 'free',
        setlistId: null,
        setlistName: null,
        setlistLength: 0,
        songIndex: -1,
        transition: null,
      },
      options,
    );
  }

  startSetlist(setlistId: string, songIndex = 0, options: StartOptions = {}): void {
    const setlist = this.setlists.get(setlistId);
    if (!setlist || setlist.songs.length === 0) return;
    const index = clamp(Math.round(songIndex), 0, setlist.songs.length - 1);
    const song = normaliseSong(setlist.songs[index]);
    this.beginSong(
      song,
      {
        mode: 'setlist',
        setlistId,
        setlistName: setlist.name,
        setlistLength: setlist.songs.length,
        songIndex: index,
        transition: normaliseTransition(setlist.transition),
      },
      options,
    );
  }

  stop(): void {
    this.update((s) => ({
      ...s,
      transport: 'stopped',
      phase: s.song ? 'idle' : 'idle',
      restEndsAt: null,
      sentAt: this.now(),
    }));
  }

  /** Re-start the current song from its first downbeat. */
  restart(): void {
    if (!this.snapshot.song) return;
    if (this.snapshot.mode === 'setlist' && this.snapshot.setlistId) {
      this.startSetlist(this.snapshot.setlistId, this.snapshot.songIndex);
    } else {
      const song = this.snapshot.song;
      this.startFree(
        {
          bpm: song.bpm,
          timeSignature: song.timeSignature,
          subdivision: song.subdivision,
          countInBars: song.countInBars,
          title: song.title,
          artist: song.artist,
        },
        { countInBars: song.countInBars },
      );
    }
  }

  // ------------------------------------------------------------------ edits
  setBpm(bpm: number): void {
    this.editSong((song) => ({ ...song, bpm: Math.round(clamp(bpm, LIMITS.bpm.min, LIMITS.bpm.max)) }));
  }

  nudgeBpm(delta: number): void {
    if (!this.snapshot.song) return;
    this.setBpm(this.snapshot.song.bpm + delta);
  }

  setTimeSignature(timeSignature: TimeSignature): void {
    this.editSong((song) => ({
      ...song,
      timeSignature: {
        numerator: Math.round(
          clamp(timeSignature.numerator, LIMITS.numerator.min, LIMITS.numerator.max),
        ),
        denominator: timeSignature.denominator === 8 ? 8 : 4,
      },
    }));
  }

  setSubdivision(subdivision: Subdivision): void {
    this.editSong((song) => ({ ...song, subdivision }));
  }

  setCountInBars(countInBars: number): void {
    this.editSong((song) => ({
      ...song,
      countInBars: Math.round(clamp(countInBars, LIMITS.countInBars.min, LIMITS.countInBars.max)),
    }));
  }

  /**
   * Live title/artist override used by on-the-spot song search. It does not
   * re-anchor the click and never writes back to the saved setlist.
   */
  setSongMeta(title: string, artist?: string): void {
    const current = this.snapshot.song;
    if (!current) return;
    const song = normaliseSong({
      ...current,
      title: title.trim() || current.title,
      artist: artist?.trim() || undefined,
    });
    this.update((snapshot) => ({ ...snapshot, song, sentAt: this.now() }));
  }

  setGapSeconds(seconds: number): void {
    this.update((s) => {
      if (!s.transition) return s;
      const transition: TransitionConfig = normaliseTransition({
        ...s.transition,
        gapSeconds: seconds,
      });
      return { ...s, transition };
    });
  }

  setTransitionMode(mode: 'hold' | 'auto'): void {
    this.update((s) => {
      if (!s.transition) return s;
      return { ...s, transition: normaliseTransition({ ...s.transition, mode }) };
    });
  }

  setCountInOnAdvance(value: boolean): void {
    this.update((s) => {
      if (!s.transition) return s;
      return { ...s, transition: normaliseTransition({ ...s.transition, countInOnAdvance: value }) };
    });
  }

  /** Extend (positive) or shorten the current song by N bars. */
  extendBars(delta: number): void {
    const { song } = this.snapshot;
    if (!song || song.lengthBars === null) return;
    const lengthBars = Math.round(
      clamp(song.lengthBars + delta, LIMITS.lengthBars.min, LIMITS.lengthBars.max),
    );
    this.editSong((current) => ({ ...current, lengthBars }));
  }

  // ------------------------------------------------------------- navigation
  next(options: { manual?: boolean } = {}): void {
    this.moveTo(this.snapshot.songIndex + 1, options.manual ?? true);
  }

  previous(): void {
    this.moveTo(this.snapshot.songIndex - 1, true);
  }

  jumpTo(index: number): void {
    this.moveTo(index, true);
  }

  // ------------------------------------------------------------------ clock
  /**
   * Drives count-ins, fixed-length songs and auto-advance. Call ~every 40ms.
   * Returns true if the snapshot changed.
   */
  tick(): boolean {
    const s = this.snapshot;
    if (!s.song) return false;
    // A rest has transport=stopped (no clicks) but must keep advancing.
    if (s.transport !== 'playing' && s.phase !== 'resting') return false;
    const now = this.now();

    if (s.phase === 'countin' && s.startedAt !== null && now >= s.startedAt) {
      this.update((current) => ({ ...current, phase: 'playing', sentAt: now }));
      return true;
    }

    if (s.phase === 'playing' && s.endsAt !== null && now >= s.endsAt + 40) {
      if (s.setlistId && s.transition) {
        if (s.transition.mode === 'auto') {
          const gapMs = s.transition.gapSeconds * 1000;
          if (gapMs > 0) {
            this.update((current) => ({
              ...current,
              transport: 'stopped',
              phase: 'resting',
              restEndsAt: now + gapMs,
              sentAt: now,
            }));
            return true;
          }
          this.moveTo(s.songIndex + 1, false, true);
          return true;
        }
        this.update((current) => ({
          ...current,
          transport: 'stopped',
          phase: 'finished',
          restEndsAt: null,
          sentAt: now,
        }));
        return true;
      }
    }

    if (s.phase === 'resting' && s.restEndsAt !== null && now >= s.restEndsAt) {
      if (s.transition?.mode === 'auto') {
        this.moveTo(s.songIndex + 1, false, true);
      } else {
        this.update((current) => ({
          ...current,
          phase: 'finished',
          restEndsAt: null,
          sentAt: now,
        }));
      }
      return true;
    }
    return false;
  }

  // --------------------------------------------------------------- internals
  private beginSong(
    song: Song,
    context: Pick<RoomSnapshot, 'mode' | 'setlistId' | 'setlistName' | 'setlistLength' | 'songIndex' | 'transition'>,
    options: StartOptions,
  ): void {
    const now = this.now();
    const leadMs = options.leadMs ?? START_LEAD_MS;
    const countInBars = Math.round(
      clamp(
        options.countInBars ?? song.countInBars,
        LIMITS.countInBars.min,
        LIMITS.countInBars.max,
      ),
    );
    const liveSong: Song = { ...song, countInBars };
    const tickMs = tickDurationMs(liveSong.bpm, liveSong.timeSignature.denominator, liveSong.subdivision);
    const preRollTicks = countInTicks(countInBars, liveSong.timeSignature.numerator, liveSong.subdivision);
    const startedAt = now + leadMs + preRollTicks * tickMs;
    const totalTicks = songTickCount(liveSong.lengthBars, liveSong.timeSignature.numerator, liveSong.subdivision);

    this.update(() => ({
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      transport: 'playing',
      phase: preRollTicks > 0 ? 'countin' : 'playing',
      ...context,
      setlist: context.setlistId ? this.setlists.get(context.setlistId) ?? null : null,
      song: liveSong,
      anchor: { hostTime: startedAt, tick: 0 },
      startedAt,
      endsAt: totalTicks === null ? null : startedAt + (totalTicks - 1) * tickMs,
      restEndsAt: null,
      sentAt: now,
    }));
  }

  /** Switch song immediately, keeping the setlist context. */
  private moveTo(index: number, manual: boolean, auto = false): void {
    const s = this.snapshot;
    if (!s.setlistId) return;
    const setlist = this.setlists.get(s.setlistId);
    if (!setlist) return;

    if (index >= setlist.songs.length) {
      this.update((current) => ({
        ...current,
        transport: 'stopped',
        phase: 'finished',
        restEndsAt: null,
        sentAt: this.now(),
      }));
      return;
    }
    const bounded = clamp(index, 0, setlist.songs.length - 1);
    const song = normaliseSong(setlist.songs[bounded]);
    const countInBars = auto
      ? s.transition?.countInOnAdvance
        ? song.countInBars || 1
        : 0
      : song.countInBars;
    this.beginSong(
      song,
      {
        mode: 'setlist',
        setlistId: s.setlistId,
        setlistName: s.setlistName,
        setlistLength: setlist.songs.length,
        songIndex: bounded,
        transition: s.transition,
      },
      { countInBars: manual ? song.countInBars : countInBars },
    );
  }

  /**
   * Applies a live edit. If the transport is running, the grid is re-anchored
   * on the next whole beat so no click is cut off or doubled.
   */
  private editSong(edit: (song: Song) => Song): void {
    const s = this.snapshot;
    if (!s.song) return;
    const nextSong = normaliseSong(edit(s.song));
    const now = this.now();

    if (s.transport !== 'playing' || !s.anchor) {
      this.update((current) => ({ ...current, song: nextSong, sentAt: now }));
      return;
    }

    const oldTickMs = tickDurationMs(
      s.song.bpm,
      s.song.timeSignature.denominator,
      s.song.subdivision,
    );
    const rawBeat = tickAt(s.anchor, oldTickMs, now + REBASE_LEAD_MS) / s.song.subdivision;
    const beat = Math.ceil(rawBeat - 1e-6);
    const hostTime = tickTime(s.anchor, oldTickMs, beat * s.song.subdivision);
    const newAnchor = { hostTime, tick: beat * nextSong.subdivision };
    const newTickMs = tickDurationMs(
      nextSong.bpm,
      nextSong.timeSignature.denominator,
      nextSong.subdivision,
    );
    const totalTicks = songTickCount(
      nextSong.lengthBars,
      nextSong.timeSignature.numerator,
      nextSong.subdivision,
    );
    const endsAt =
      totalTicks === null
        ? null
        : newAnchor.hostTime + (totalTicks - 1 - newAnchor.tick) * newTickMs;

    this.update((current) => ({
      ...current,
      song: nextSong,
      anchor: newAnchor,
      endsAt,
      sentAt: now,
    }));
  }

  private update(mutate: (snapshot: RoomSnapshot) => RoomSnapshot): void {
    const draft = mutate(this.snapshot);
    this.snapshot = { ...draft, revision: this.snapshot.revision + 1 };
    for (const listener of this.listeners) listener(this.snapshot);
  }
}

export { tickTime };
