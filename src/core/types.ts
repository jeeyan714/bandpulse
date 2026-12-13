/**
 * Core domain model. Everything in this file is transport-agnostic and
 * serialisable so the exact same objects flow over LAN WebSockets,
 * BroadcastChannel, or stay local on a single device.
 */

export type Subdivision = 1 | 2 | 3 | 4;
export type TimeSignatureDenominator = 4 | 8;
export type ThemeMode = 'dark' | 'light';
export type AccentId = 'green' | 'amber' | 'sky' | 'violet' | 'rose' | 'cyan';
export type ClickSound = 'classic' | 'mechanical' | 'beep' | 'wood' | 'tick';

export const ACCENT_OPTIONS: Array<{ id: AccentId; label: string; swatch: string }> = [
  { id: 'green', label: 'Green', swatch: '#1ed760' },
  { id: 'amber', label: 'Amber', swatch: '#ffa42b' },
  { id: 'sky', label: 'Sky', swatch: '#7aa7ff' },
  { id: 'violet', label: 'Violet', swatch: '#b48cff' },
  { id: 'rose', label: 'Rose', swatch: '#ff8fa8' },
  { id: 'cyan', label: 'Cyan', swatch: '#5ee0c8' },
];

export const CLICK_SOUND_OPTIONS: Array<{ id: ClickSound; label: string }> = [
  { id: 'mechanical', label: 'Mechanical' },
  { id: 'classic', label: 'Classic' },
  { id: 'beep', label: 'Beep' },
  { id: 'wood', label: 'Woodblock' },
  { id: 'tick', label: 'Tick' },
];
export type TransportState = 'stopped' | 'playing';
export type Phase = 'idle' | 'countin' | 'playing' | 'resting' | 'finished';
export type TransitionMode = 'hold' | 'auto';
export type ClickKind = 'accent' | 'beat' | 'sub';

export interface TimeSignature {
  numerator: number;
  denominator: TimeSignatureDenominator;
}

/** How a setlist moves between songs. */
export interface TransitionConfig {
  /** hold = wait for the bandleader; auto = advance after the gap. */
  mode: TransitionMode;
  /** Silent seconds between two songs. */
  gapSeconds: number;
  /** Run a count-in when auto-advancing into the next song. */
  countInOnAdvance: boolean;
}

export interface Song {
  id: string;
  title: string;
  artist?: string;
  bpm: number;
  timeSignature: TimeSignature;
  /** Clicks per beat: 1 quarter, 2 eighth, 3 triplet, 4 sixteenth. */
  subdivision: Subdivision;
  countInBars: number;
  /** Bars before the song is considered finished. null = hold until cue. */
  lengthBars: number | null;
  notes?: string;
}

export interface Setlist {
  id: string;
  name: string;
  songs: Song[];
  transition: TransitionConfig;
}

/** A precise musical anchor: tick N happens at this host timestamp. */
export interface Anchor {
  hostTime: number;
  tick: number;
}

/**
 * Immutable, broadcastable view of the live transport. The host is the only
 * writer; clients render and schedule from it.
 */
export interface RoomSnapshot {
  v: 1;
  revision: number;
  roomCode: string;
  hostName: string;
  transport: TransportState;
  phase: Phase;
  mode: 'free' | 'setlist';
  setlistId: string | null;
  setlistName: string | null;
  setlistLength: number;
  /** Full setlist data so a client can save it for solo practice. */
  setlist?: Setlist | null;
  songIndex: number;
  song: Song | null;
  anchor: Anchor | null;
  /** Host time at which tick 0 (song downbeat) occurs. */
  startedAt: number | null;
  /** Host time of the final tick of a fixed-length song. */
  endsAt: number | null;
  /** Host time at which the next auto-advance may begin. */
  restEndsAt: number | null;
  transition: TransitionConfig | null;
  /** Host perf-clock time when this snapshot was produced. */
  sentAt: number;
}

export interface AppSettings {
  hostName: string;
  /** Empty = derive from location (ws://<host>:8787). */
  relayUrl: string;
  /**
   * Stable host room code for this band. Empty until the first Home render
   * generates one; the host's New code button rotates it.
   */
  roomCode: string;
  /** Remembers the last chosen room transport when hosting from a setlist. */
  transport: 'local' | 'lan';
  /**
   * Client only: extra milliseconds added to scheduled clicks. Compensates
   * for the difference between this device's audio output and the host's.
   */
  clientDelayMs: number;
  volume: number;
  clickSound: ClickSound;
  theme: ThemeMode;
  accent: AccentId;
  reducedMotion: boolean;
}

export interface ClientInfo {
  id: string;
  name: string;
  joinedAt: number;
}

export const LIMITS = {
  bpm: { min: 30, max: 300 },
  numerator: { min: 1, max: 16 },
  countInBars: { min: 0, max: 8 },
  lengthBars: { min: 1, max: 512 },
  gapSeconds: { min: 0, max: 60 },
} as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normaliseSong(song: Song): Song {
  return {
    ...song,
    title: song.title.trim() || 'Untitled song',
    bpm: Math.round(clamp(song.bpm, LIMITS.bpm.min, LIMITS.bpm.max)),
    timeSignature: {
      numerator: Math.round(
        clamp(song.timeSignature.numerator, LIMITS.numerator.min, LIMITS.numerator.max),
      ),
      denominator: song.timeSignature.denominator === 8 ? 8 : 4,
    },
    subdivision: ([1, 2, 3, 4] as const).includes(song.subdivision) ? song.subdivision : 1,
    countInBars: Math.round(clamp(song.countInBars, LIMITS.countInBars.min, LIMITS.countInBars.max)),
    lengthBars:
      song.lengthBars === null
        ? null
        : Math.round(clamp(song.lengthBars, LIMITS.lengthBars.min, LIMITS.lengthBars.max)),
  };
}

export function normaliseTransition(transition: TransitionConfig): TransitionConfig {
  return {
    mode: transition.mode === 'auto' ? 'auto' : 'hold',
    gapSeconds: clamp(Number.isFinite(transition.gapSeconds) ? transition.gapSeconds : 2, 0, 60),
    countInOnAdvance: Boolean(transition.countInOnAdvance),
  };
}
