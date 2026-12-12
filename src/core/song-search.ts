import { createSong } from './storage';
import { clamp, LIMITS, type Song } from './types';

/**
 * Online song lookup for the setlist editor. Deezer is keyless and exposes
 * tempo per track, so it is the only network dependency here. Everything is
 * optional: callers must keep working when this module is offline or the
 * catalog is unreachable.
 */
export interface SongSearchResult {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
}

export type SongSearchErrorReason = 'offline' | 'busy' | 'unavailable';

export class SongSearchError extends Error {
  readonly reason: SongSearchErrorReason;

  constructor(reason: SongSearchErrorReason, message: string) {
    super(message);
    this.name = 'SongSearchError';
    this.reason = reason;
  }
}

/**
 * Deezer sends no CORS headers, so browser requests go through a small
 * keyless bridge. Keeping the base URL here means the app can point at its
 * own relay later without touching the dialog.
 */
const CATALOG_BASE = 'https://proxy.cors.dev/https://api.deezer.com';
const SEARCH_LIMIT = 8;
const SEARCH_CACHE_LIMIT = 20;
const BPM_CACHE_LIMIT = 200;
const REQUEST_TIMEOUT_MS = 10_000;

class CatalogHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Song catalog returned ${status}`);
    this.name = 'CatalogHttpError';
    this.status = status;
  }
}

export function mapDeezerTrack(raw: unknown): SongSearchResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const track = raw as {
    id?: unknown;
    title?: unknown;
    duration?: unknown;
    artist?: { name?: unknown };
    album?: { title?: unknown };
  };
  const id =
    typeof track.id === 'number' || typeof track.id === 'string' ? String(track.id) : '';
  const title = typeof track.title === 'string' ? track.title.trim() : '';
  if (!id || !title) return null;

  const artist = typeof track.artist?.name === 'string' ? track.artist.name.trim() : '';
  const album = typeof track.album?.title === 'string' ? track.album.title.trim() : '';
  const durationSec =
    typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0
      ? Math.round(track.duration)
      : undefined;

  return {
    id,
    title,
    artist,
    ...(album ? { album } : {}),
    ...(durationSec ? { durationSec } : {}),
  };
}

export function mapDeezerSearch(raw: unknown): SongSearchResult[] {
  if (!raw || typeof raw !== 'object') return [];
  const data = (raw as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const seenIds = new Set<string>();
  const seenSongs = new Set<string>();
  const results: SongSearchResult[] = [];
  for (const item of data) {
    const result = mapDeezerTrack(item);
    if (!result) continue;
    const key = songKey(result.title, result.artist);
    if (seenIds.has(result.id) || seenSongs.has(key)) continue;
    seenIds.add(result.id);
    seenSongs.add(key);
    results.push(result);
    if (results.length >= SEARCH_LIMIT) break;
  }
  return results;
}

/** Case/diacritic/punctuation-insensitive text used for duplicate checks. */
export function normaliseMatchValue(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function songKey(title: string, artist?: string): string {
  return `${normaliseMatchValue(title)}|${artist ? normaliseMatchValue(artist) : ''}`;
}

/**
 * Marks a search result as already present. A song without an artist still
 * matches by title, which is safer than silently adding a duplicate.
 */
export function isSameSong(song: Song, result: SongSearchResult): boolean {
  if (normaliseMatchValue(song.title) !== normaliseMatchValue(result.title)) return false;
  const songArtist = song.artist ? normaliseMatchValue(song.artist) : '';
  const resultArtist = result.artist ? normaliseMatchValue(result.artist) : '';
  return !songArtist || !resultArtist || songArtist === resultArtist;
}

export function parseBpm(raw: unknown): number | null {
  const value =
    typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(clamp(value, LIMITS.bpm.min, LIMITS.bpm.max));
}

export function buildSongFromSearchResult(
  result: SongSearchResult,
  previous?: Song,
  bpm?: number | null,
): Song {
  return createSong({
    title: result.title,
    artist: result.artist || undefined,
    bpm: bpm ?? previous?.bpm ?? 120,
    timeSignature: previous?.timeSignature ?? { numerator: 4, denominator: 4 },
    subdivision: previous?.subdivision ?? 1,
    countInBars: previous?.countInBars ?? 1,
    lengthBars: null,
  });
}

export function createSongFromQuery(query: string, previous?: Song): Song {
  const title = query.trim().replace(/\s+/g, ' ').slice(0, 120) || 'New song';
  return createSong({
    title,
    bpm: previous?.bpm ?? 120,
    timeSignature: previous?.timeSignature ?? { numerator: 4, denominator: 4 },
    subdivision: previous?.subdivision ?? 1,
    countInBars: previous?.countInBars ?? 1,
    lengthBars: null,
  });
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

async function fetchJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort);

  try {
    const response = await fetch(`${CATALOG_BASE}${path}`, {
      signal: controller.signal,
      credentials: 'omit',
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new CatalogHttpError(response.status);
    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

const searchCache = new Map<string, SongSearchResult[]>();
const bpmCache = new Map<string, number | null>();

function queryKey(query: string): string {
  return query.trim().replace(/\s+/g, ' ').toLowerCase();
}

function cacheSearchResults(key: string, results: SongSearchResult[]): void {
  searchCache.set(key, results);
  if (searchCache.size > SEARCH_CACHE_LIMIT) {
    const oldest = searchCache.keys().next().value;
    if (oldest !== undefined) searchCache.delete(oldest);
  }
}

function cacheBpm(trackId: string, bpm: number | null): void {
  bpmCache.set(trackId, bpm);
  if (bpmCache.size > BPM_CACHE_LIMIT) {
    const oldest = bpmCache.keys().next().value;
    if (oldest !== undefined) bpmCache.delete(oldest);
  }
}

export async function searchSongs(
  query: string,
  signal?: AbortSignal,
): Promise<SongSearchResult[]> {
  const cleaned = query.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (cleaned.length < 2) return [];

  const key = queryKey(cleaned);
  const cached = searchCache.get(key);
  if (cached) return cached;

  if (!isOnline()) {
    throw new SongSearchError('offline', 'Song search needs an internet connection.');
  }

  try {
    const payload = await fetchJson(
      `/search/track?q=${encodeURIComponent(cleaned)}&limit=${SEARCH_LIMIT}`,
      signal,
    );
    const results = mapDeezerSearch(payload);
    cacheSearchResults(key, results);
    return results;
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (error instanceof CatalogHttpError && error.status === 429) {
      throw new SongSearchError('busy', 'The song catalog is busy right now.');
    }
    throw new SongSearchError('unavailable', 'Could not reach the song catalog.');
  }
}

/**
 * Resolves tempo for a selected track. Missing BPM is a normal outcome
 * (Deezer reports 0 for some tracks), so callers should fall back to the
 * previous song's tempo rather than blocking the add.
 */
export async function lookupBpm(
  trackId: string,
  signal?: AbortSignal,
): Promise<number | null> {
  if (bpmCache.has(trackId)) return bpmCache.get(trackId) ?? null;
  if (!isOnline()) return null;

  try {
    const payload = await fetchJson(`/track/${encodeURIComponent(trackId)}`, signal);
    const bpm = parseBpm((payload as { bpm?: unknown } | null)?.bpm);
    cacheBpm(trackId, bpm);
    return bpm;
  } catch (error) {
    if (isAbortError(error)) throw error;
    return null;
  }
}
