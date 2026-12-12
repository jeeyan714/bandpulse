import { makeId } from './sync/protocol';
import type { AccentId, AppSettings, Setlist, Song } from './types';
import { ACCENT_OPTIONS, normaliseSong, normaliseTransition } from './types';

const ACCENT_IDS = new Set(ACCENT_OPTIONS.map((option) => option.id));

const STORAGE_KEY = 'bandpulse:v1:setlists';
const SETTINGS_KEY = 'bandpulse:v1:settings';

export const DEFAULT_SETTINGS: AppSettings = {
  hostName: 'Bandleader',
  relayUrl: '',
  roomCode: '',
  transport: 'local',
  clientDelayMs: 0,
  songbpmKey: '',
  volume: 0.9,
  clickSound: 'classic',
  theme: 'dark',
  accent: 'lime',
  reducedMotion: false,
};

export function createSong(partial: Partial<Song> = {}): Song {
  return normaliseSong({
    id: makeId('song'),
    title: partial.title ?? 'New song',
    artist: partial.artist,
    bpm: partial.bpm ?? 120,
    timeSignature: partial.timeSignature ?? { numerator: 4, denominator: 4 },
    subdivision: partial.subdivision ?? 1,
    countInBars: partial.countInBars ?? 1,
    lengthBars: partial.lengthBars ?? null,
    notes: partial.notes,
  });
}

export function createSetlist(name = 'New setlist'): Setlist {
  return {
    id: makeId('set'),
    name,
    songs: [],
    transition: { mode: 'hold', gapSeconds: 3, countInOnAdvance: true },
  };
}

export function seedSetlists(): Setlist[] {
  const song = (partial: Partial<Song>): Song => createSong(partial);
  return [
    {
      id: 'set_stage_one',
      name: 'Saturday Night — Main Set',
      transition: { mode: 'auto', gapSeconds: 4, countInOnAdvance: true },
      songs: [
        song({
          title: 'Neon Divide',
          artist: 'Original',
          bpm: 128,
          timeSignature: { numerator: 4, denominator: 4 },
          subdivision: 2,
          countInBars: 1,
          lengthBars: 32,
          notes: 'Verse groove — 32 bars, straight into Slow Burn.',
        }),
        song({
          title: 'Slow Burn',
          artist: 'Original',
          bpm: 72,
          timeSignature: { numerator: 6, denominator: 8 },
          subdivision: 1,
          countInBars: 1,
          lengthBars: 24,
          notes: '6/8 ballad. Watch the count-in.',
        }),
        song({
          title: 'Half Light',
          artist: 'Original',
          bpm: 112,
          timeSignature: { numerator: 4, denominator: 4 },
          subdivision: 2,
          countInBars: 1,
          lengthBars: 32,
          notes: 'Off-beat eighths.',
        }),
        song({
          title: 'Wildfire (Encore)',
          artist: 'Original',
          bpm: 140,
          timeSignature: { numerator: 4, denominator: 4 },
          subdivision: 4,
          countInBars: 0,
          lengthBars: null,
          notes: 'Open-ended — hold until cue.',
        }),
      ],
    },
    {
      id: 'set_rehearsal',
      name: 'Rehearsal — Tighten Transitions',
      transition: { mode: 'hold', gapSeconds: 2, countInOnAdvance: true },
      songs: [
        song({
          title: 'Warmup / Click Check',
          bpm: 100,
          timeSignature: { numerator: 4, denominator: 4 },
          subdivision: 2,
          countInBars: 2,
          lengthBars: 8,
        }),
        song({
          title: 'Groove A',
          bpm: 96,
          timeSignature: { numerator: 4, denominator: 4 },
          subdivision: 3,
          countInBars: 1,
          lengthBars: 16,
          notes: 'Triplet subdivision — lock the ride.',
        }),
        song({
          title: 'Groove B',
          bpm: 118,
          timeSignature: { numerator: 7, denominator: 8 },
          subdivision: 1,
          countInBars: 1,
          lengthBars: 16,
          notes: 'Odd meter: 7/8.',
        }),
      ],
    },
  ];
}

export function sanitiseSetlist(raw: unknown): Setlist | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<Setlist>;
  if (typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  const songs = Array.isArray(value.songs)
    ? value.songs
        .filter((item): item is Song => Boolean(item && typeof item === 'object'))
        .map((item) => normaliseSong(item))
    : [];
  return {
    id: value.id,
    name: value.name,
    songs,
    transition: normaliseTransition(
      value.transition ?? { mode: 'hold', gapSeconds: 3, countInOnAdvance: true },
    ),
  };
}

export function serialiseSetlist(setlist: Setlist): string {
  return JSON.stringify(setlist, null, 2);
}

export function parseSetlistJson(text: string): Setlist | null {
  try {
    return sanitiseSetlist(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

export function loadSetlists(): Setlist[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded = seedSetlists();
      saveSetlists(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return seedSetlists();
    const cleaned = parsed.map(sanitiseSetlist).filter((s): s is Setlist => s !== null);
    return cleaned.length ? cleaned : seedSetlists();
  } catch {
    return seedSetlists();
  }
}

export function saveSetlists(setlists: Setlist[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(setlists));
  } catch {
    /* storage full / private mode — playback still works */
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      hostName: typeof parsed.hostName === 'string' && parsed.hostName.trim() ? parsed.hostName : 'Bandleader',
      relayUrl: typeof parsed.relayUrl === 'string' ? parsed.relayUrl : '',
      roomCode:
        typeof parsed.roomCode === 'string' && /^[A-Z0-9]{3,6}$/.test(parsed.roomCode)
          ? parsed.roomCode
          : '',
      transport: parsed.transport === 'lan' ? 'lan' : 'local',
      clientDelayMs:
        typeof parsed.clientDelayMs === 'number' && Number.isFinite(parsed.clientDelayMs)
          ? Math.max(-400, Math.min(400, Math.round(parsed.clientDelayMs)))
          : 0,
      songbpmKey: typeof parsed.songbpmKey === 'string' ? parsed.songbpmKey.trim() : '',
      volume:
        typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1
          ? parsed.volume
          : 0.9,
      clickSound:
        parsed.clickSound === 'mechanical' ||
        parsed.clickSound === 'beep' ||
        parsed.clickSound === 'wood' ||
        parsed.clickSound === 'tick'
          ? parsed.clickSound
          : 'classic',
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      accent: ACCENT_IDS.has(parsed.accent as AccentId) ? (parsed.accent as AccentId) : 'lime',
      reducedMotion: Boolean(parsed.reducedMotion),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}
