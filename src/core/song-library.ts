import { makeId } from './sync/protocol';
import {
  normaliseMatchValue,
  type SongSearchResult,
} from './song-search';
import type { Setlist, Song } from './types';

/**
 * Songs the user has already seen or added, persisted locally. The song search
 * checks this library first, so a repeat search for a song that is already in
 * a setlist never calls SongBPM or Deezer.
 */
interface LibraryEntry extends SongSearchResult {
  savedAt: number;
}

const LIBRARY_KEY = 'bandpulse:v1:song-library';
const LIBRARY_LIMIT = 500;

function readLibrary(): LibraryEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is LibraryEntry =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as LibraryEntry).title === 'string' &&
        typeof (entry as LibraryEntry).savedAt === 'number',
    );
  } catch {
    return [];
  }
}

function writeLibrary(entries: LibraryEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries));
  } catch {
    // Storage full/private mode: search still works without the cache.
  }
}

function entryKey(entry: SongSearchResult): string {
  return `${normaliseMatchValue(entry.title)}|${normaliseMatchValue(entry.artist)}`;
}

function mergeEntry(existing: LibraryEntry | undefined, next: LibraryEntry): LibraryEntry {
  if (!existing) return next;
  return {
    id: existing.id,
    title: next.title || existing.title,
    artist: next.artist || existing.artist,
    album: next.album || existing.album,
    durationSec: next.durationSec ?? existing.durationSec,
    bpm: next.bpm ?? existing.bpm,
    timeSignature: next.timeSignature ?? existing.timeSignature,
    source: 'local',
    savedAt: Date.now(),
  };
}

function rememberMany(
  incoming: Array<Omit<SongSearchResult, 'source'> & { source?: SongSearchResult['source'] }>,
): number {
  if (incoming.length === 0) return 0;
  const entries = readLibrary();
  const byKey = new Map(entries.map((entry) => [entryKey(entry), entry]));
  let changed = 0;

  for (const item of incoming) {
    const next: LibraryEntry = {
      ...item,
      id: item.id || makeId('local'),
      source: 'local',
      savedAt: Date.now(),
    };
    const key = entryKey(next);
    const existing = byKey.get(key);
    if (
      existing &&
      existing.title === next.title &&
      existing.artist === next.artist &&
      existing.bpm === next.bpm &&
      existing.timeSignature?.numerator === next.timeSignature?.numerator &&
      existing.timeSignature?.denominator === next.timeSignature?.denominator
    ) {
      continue;
    }
    byKey.set(key, mergeEntry(existing, next));
    changed += 1;
  }

  if (changed === 0) return 0;
  const next = [...byKey.values()].sort((a, b) => b.savedAt - a.savedAt).slice(0, LIBRARY_LIMIT);
  writeLibrary(next);
  return changed;
}

/** Persists a result after it has been added (or even just viewed). */
export function rememberSong(result: SongSearchResult): void {
  rememberMany([result]);
}

/** Seeds the cache from anything already in the setlist library. */
export function rememberSongFromSong(song: Song): void {
  rememberMany([
    {
      id: makeId('local'),
      title: song.title,
      artist: song.artist ?? '',
      bpm: song.bpm,
      timeSignature: song.timeSignature,
      source: 'local',
    },
  ]);
}

/** Seeds the cache from every song in the saved setlists, usually at app load. */
export function rememberSongsFromSetlists(setlists: Setlist[]): number {
  const incoming = setlists.flatMap((setlist) =>
    setlist.songs.map((song) => ({
      id: makeId('local'),
      title: song.title,
      artist: song.artist ?? '',
      bpm: song.bpm,
      timeSignature: song.timeSignature,
      source: 'local' as const,
    })),
  );
  return rememberMany(incoming);
}

/**
 * Pure matcher used by the dialog (and tests). Results are ordered by title
 * match first, then artist matches, then recently saved entries.
 */
export function searchLocalEntries(
  entries: SongSearchResult[],
  query: string,
  limit = 8,
): SongSearchResult[] {
  const normalised = normaliseMatchValue(query);
  if (!normalised) return [];

  const scored: Array<{ entry: SongSearchResult; score: number; savedAt: number }> = [];
  for (const entry of entries) {
    const title = normaliseMatchValue(entry.title);
    const artist = normaliseMatchValue(entry.artist);
    let score = 0;
    if (title === normalised) score = 120;
    else if (title.startsWith(normalised)) score = 90;
    else if (title.includes(normalised)) score = 70;
    else if (artist === normalised) score = 60;
    else if (artist.startsWith(normalised)) score = 50;
    else if (artist.includes(normalised)) score = 40;
    if (score === 0) continue;
    if (entry.bpm) score += 3;
    if (entry.timeSignature) score += 2;
    scored.push({
      entry,
      score,
      savedAt: typeof (entry as LibraryEntry).savedAt === 'number' ? (entry as LibraryEntry).savedAt : 0,
    });
  }

  return scored
    .sort((a, b) => b.score - a.score || b.savedAt - a.savedAt)
    .slice(0, limit)
    .map(({ entry }) => ({ ...entry, source: 'local' }));
}

export function searchLocalSongs(query: string, limit = 8): SongSearchResult[] {
  const entries = readLibrary();
  const results = searchLocalEntries(entries, query, limit);
  return results;
}

export function loadLocalSongLibrary(): SongSearchResult[] {
  return readLibrary().map(({ savedAt: _savedAt, ...entry }) => ({ ...entry, source: 'local' }));
}

export function clearLocalSongLibrary(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LIBRARY_KEY);
  } catch {
    // ignore
  }
}
