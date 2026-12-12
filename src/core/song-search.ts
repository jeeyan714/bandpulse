import { createSong } from './storage';
import { clamp, LIMITS, type Song, type TimeSignature } from './types';

/**
 * Online song lookup for the setlist editor.
 *
 * GetSongBPM (songbpm.com data) is used first when the user has saved a free
 * API key. Deezer remains the keyless fallback. Results, BPMs and the user's
 * own added songs are cached in localStorage so repeat searches do not touch
 * the network.
 */
export type SongSearchSource = 'local' | 'songbpm' | 'deezer';

export interface SongSearchResult {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  /** Known tempo from SongBPM, the local library, or a Deezer detail lookup. */
  bpm?: number | null;
  /** Known meter from SongBPM or the local library. */
  timeSignature?: TimeSignature;
  source: SongSearchSource;
}

export type SongSearchErrorReason = 'offline' | 'busy' | 'unavailable' | 'invalid-key';

export class SongSearchError extends Error {
  readonly reason: SongSearchErrorReason;

  constructor(reason: SongSearchErrorReason, message: string) {
    super(message);
    this.name = 'SongSearchError';
    this.reason = reason;
  }
}

export type SongSearchWarning =
  | 'songbpm-invalid'
  | 'songbpm-unavailable'
  | 'songbpm-empty';

export interface SongSearchOutcome {
  results: SongSearchResult[];
  source: 'songbpm' | 'deezer';
  warning?: SongSearchWarning;
}

export interface SongSearchOptions {
  signal?: AbortSignal;
  songbpmKey?: string;
}

export interface BpmLookup {
  bpm: number | null;
  /** true when the request failed, so callers can offer a retry. */
  failed: boolean;
}

const DEEZER_API = 'https://api.deezer.com';
const DEEZER_PROXY = 'https://proxy.cors.dev/https://api.deezer.com';
const SONGBPM_API = 'https://api.getsong.co';
const SEARCH_LIMIT = 8;
const REQUEST_TIMEOUT_MS = 10_000;

const SEARCH_CACHE_KEY = 'bandpulse:v1:search-cache';
const BPM_CACHE_KEY = 'bandpulse:v1:bpm-cache';
const SEARCH_CACHE_LIMIT = 60;
const BPM_CACHE_LIMIT = 300;
const SEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BPM_TTL_MS = 90 * 24 * 60 * 60 * 1000;

interface SearchCacheEntry {
  results: SongSearchResult[];
  source: 'songbpm' | 'deezer';
  warning?: SongSearchWarning;
  savedAt: number;
}

interface BpmCacheEntry {
  bpm: number | null;
  savedAt: number;
}

class CatalogHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Song catalog returned ${status}`);
    this.name = 'CatalogHttpError';
    this.status = status;
  }
}

// ------------------------------------------------------------ text helpers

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

export function parseTimeSignature(raw: unknown): TimeSignature | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const numerator = Math.round(raw);
    if (numerator < LIMITS.numerator.min || numerator > LIMITS.numerator.max) return undefined;
    return { numerator, denominator: 4 };
  }
  if (typeof raw !== 'string') return undefined;
  const match = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/.exec(raw);
  if (!match) return undefined;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]) === 8 ? 8 : 4;
  if (numerator < LIMITS.numerator.min || numerator > LIMITS.numerator.max) return undefined;
  return { numerator, denominator };
}

function readName(value: unknown, key: 'name' | 'title'): string {
  if (!value) return '';
  if (Array.isArray(value)) {
    return value
      .map((item) => readName(item, key))
      .filter(Boolean)
      .join(', ');
  }
  if (typeof value === 'object' && key in value) {
    const found = (value as Record<string, unknown>)[key];
    return typeof found === 'string' ? found.trim() : '';
  }
  return typeof value === 'string' ? value.trim() : '';
}

// ------------------------------------------------------------- provider map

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
    source: 'deezer',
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

export function mapGetSongBpmTrack(raw: unknown): SongSearchResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const track = raw as {
    id?: unknown;
    title?: unknown;
    tempo?: unknown;
    time_sig?: unknown;
    artist?: unknown;
    album?: unknown;
  };
  const id =
    typeof track.id === 'number' || typeof track.id === 'string' ? String(track.id) : '';
  const title = typeof track.title === 'string' ? track.title.trim() : '';
  if (!id || !title) return null;

  const artist = readName(track.artist, 'name');
  const album = readName(track.album, 'title');
  const bpm = parseBpm(track.tempo);
  const timeSignature = parseTimeSignature(track.time_sig);

  return {
    id,
    title,
    artist,
    ...(album ? { album } : {}),
    bpm,
    ...(timeSignature ? { timeSignature } : {}),
    source: 'songbpm',
  };
}

export function mapGetSongBpmSearch(raw: unknown): SongSearchResult[] {
  if (!raw || typeof raw !== 'object') return [];
  const list = (raw as { search?: unknown }).search;
  if (!Array.isArray(list)) return [];

  const seen = new Set<string>();
  const results: SongSearchResult[] = [];
  for (const item of list) {
    const result = mapGetSongBpmTrack(item);
    if (!result) continue;
    const key = songKey(result.title, result.artist);
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(result);
    if (results.length >= SEARCH_LIMIT) break;
  }
  return results;
}

// ---------------------------------------------------------------- song build

export function buildSongFromSearchResult(
  result: SongSearchResult,
  previous?: Song,
  bpm?: number | null,
): Song {
  return createSong({
    title: result.title,
    artist: result.artist || undefined,
    bpm: bpm ?? result.bpm ?? previous?.bpm ?? 120,
    timeSignature: result.timeSignature ?? previous?.timeSignature ?? { numerator: 4, denominator: 4 },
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

// ------------------------------------------------------------ persistence

function readStorage<T>(key: string): T | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A full/private storage should never break search.
  }
}

function getSearchCache(): Map<string, SearchCacheEntry> {
  const stored = readStorage<Record<string, SearchCacheEntry>>(SEARCH_CACHE_KEY) ?? {};
  const now = Date.now();
  const cache = new Map<string, SearchCacheEntry>();
  for (const [key, entry] of Object.entries(stored)) {
    if (!entry || !Array.isArray(entry.results)) continue;
    if (now - entry.savedAt > SEARCH_TTL_MS) continue;
    cache.set(key, entry);
  }
  return cache;
}

function saveSearchCache(cache: Map<string, SearchCacheEntry>): void {
  const entries: Record<string, SearchCacheEntry> = {};
  for (const [key, entry] of cache) entries[key] = entry;
  writeStorage(SEARCH_CACHE_KEY, entries);
}

function getBpmCache(): Map<string, BpmCacheEntry> {
  const stored = readStorage<Record<string, BpmCacheEntry>>(BPM_CACHE_KEY) ?? {};
  const now = Date.now();
  const cache = new Map<string, BpmCacheEntry>();
  for (const [key, entry] of Object.entries(stored)) {
    if (!entry || typeof entry.savedAt !== 'number') continue;
    if (now - entry.savedAt > BPM_TTL_MS) continue;
    cache.set(key, entry);
  }
  return cache;
}

function saveBpmCache(cache: Map<string, BpmCacheEntry>): void {
  const entries: Record<string, BpmCacheEntry> = {};
  for (const [key, entry] of cache) entries[key] = entry;
  writeStorage(BPM_CACHE_KEY, entries);
}

function keyTag(apiKey: string): string {
  let hash = 0;
  for (let index = 0; index < apiKey.length; index += 1) {
    hash = (hash * 31 + apiKey.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}

function searchCacheKey(query: string, songbpmKey?: string): string {
  const provider = songbpmKey ? `songbpm:${keyTag(songbpmKey)}` : 'deezer';
  return `${provider}:${query.trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

function cacheSearch(
  key: string,
  outcome: SongSearchOutcome,
): void {
  const cache = getSearchCache();
  cache.set(key, {
    results: outcome.results,
    source: outcome.source,
    warning: outcome.warning,
    savedAt: Date.now(),
  });
  while (cache.size > SEARCH_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  saveSearchCache(cache);
}

function cachedSearch(key: string): SongSearchOutcome | null {
  const cache = getSearchCache();
  const entry = cache.get(key);
  if (!entry) return null;
  return { results: entry.results, source: entry.source, warning: entry.warning };
}

// --------------------------------------------------------------- transport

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

async function requestJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort);

  try {
    const response = await fetch(url, {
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

/**
 * Last-resort direct Deezer call for networks where the public CORS bridge is
 * unavailable. Only used after a normal request fails.
 */
function jsonpRequest<T>(url: string, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      reject(new Error('JSONP unavailable'));
      return;
    }
    const callbackName = `__bpSongJsonp_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      if (settled) return;
      settled = true;
      delete (window as unknown as Record<string, unknown>)[callbackName];
      script.remove();
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (value: T) => {
      cleanup();
      resolve(value);
    };
    const fail = (error: unknown) => {
      cleanup();
      reject(error);
    };
    const onAbort = () => fail(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => fail(new Error('JSONP timeout')), REQUEST_TIMEOUT_MS);

    (window as unknown as Record<string, unknown>)[callbackName] = finish;
    script.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${callbackName}`;
    script.async = true;
    script.onerror = () => fail(new Error('JSONP failed'));
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort);
    document.head.appendChild(script);
  });
}

async function deezerRequest(path: string, signal?: AbortSignal): Promise<unknown> {
  try {
    return await requestJson(`${DEEZER_PROXY}${path}`, signal);
  } catch (error) {
    if (isAbortError(error)) throw error;
    return jsonpRequest(`${DEEZER_API}${path}`, signal);
  }
}

async function searchDeezer(query: string, signal?: AbortSignal): Promise<SongSearchResult[]> {
  try {
    const payload = await deezerRequest(
      `/search/track?q=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT}`,
      signal,
    );
    return mapDeezerSearch(payload);
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (error instanceof CatalogHttpError && error.status === 429) {
      throw new SongSearchError('busy', 'The song catalog is busy right now.');
    }
    throw new SongSearchError('unavailable', 'Could not reach the Deezer catalog.');
  }
}

async function searchGetSongBpm(
  query: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<SongSearchResult[]> {
  try {
    const payload = await requestJson(
      `${SONGBPM_API}/search/?api_key=${encodeURIComponent(apiKey)}&type=song&lookup=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT}`,
      signal,
    );
    return mapGetSongBpmSearch(payload);
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (error instanceof CatalogHttpError && (error.status === 401 || error.status === 403)) {
      throw new SongSearchError('invalid-key', 'The SongBPM API key is invalid or inactive.');
    }
    if (error instanceof CatalogHttpError && error.status === 429) {
      throw new SongSearchError('busy', 'SongBPM is busy right now.');
    }
    throw new SongSearchError('unavailable', 'Could not reach SongBPM.');
  }
}

export async function searchSongs(
  query: string,
  options: SongSearchOptions = {},
): Promise<SongSearchOutcome> {
  const cleaned = query.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (cleaned.length < 2) return { results: [], source: 'deezer' };

  const key = searchCacheKey(cleaned, options.songbpmKey);
  const cached = cachedSearch(key);
  if (cached) return cached;

  if (!isOnline()) {
    throw new SongSearchError('offline', 'Song search needs an internet connection.');
  }

  if (options.songbpmKey) {
    try {
      const results = await searchGetSongBpm(cleaned, options.songbpmKey, options.signal);
      if (results.length > 0) {
        const outcome: SongSearchOutcome = { results, source: 'songbpm' };
        cacheSearch(key, outcome);
        return outcome;
      }
      const fallback = await searchDeezer(cleaned, options.signal);
      const outcome: SongSearchOutcome = {
        results: fallback,
        source: 'deezer',
        warning: 'songbpm-empty',
      };
      cacheSearch(key, outcome);
      return outcome;
    } catch (error) {
      if (isAbortError(error)) throw error;
      const warning: SongSearchWarning =
        error instanceof SongSearchError && error.reason === 'invalid-key'
          ? 'songbpm-invalid'
          : 'songbpm-unavailable';
      try {
        const fallback = await searchDeezer(cleaned, options.signal);
        const outcome: SongSearchOutcome = { results: fallback, source: 'deezer', warning };
        cacheSearch(key, outcome);
        return outcome;
      } catch (fallbackError) {
        if (isAbortError(fallbackError)) throw fallbackError;
        if (warning === 'songbpm-invalid') {
          throw new SongSearchError(
            'invalid-key',
            'The SongBPM API key is invalid, and Deezer is unavailable.',
          );
        }
        throw fallbackError instanceof SongSearchError
          ? fallbackError
          : new SongSearchError('unavailable', 'Could not reach a song catalog.');
      }
    }
  }

  const results = await searchDeezer(cleaned, options.signal);
  const outcome: SongSearchOutcome = { results, source: 'deezer' };
  cacheSearch(key, outcome);
  return outcome;
}

/**
 * Resolves a Deezer track's tempo. SongBPM/local results already carry BPM and
 * do not call this. Missing BPM is a normal result; a failed request is flagged
 * so the dialog can offer a retry.
 */
export async function lookupBpm(
  trackId: string,
  signal?: AbortSignal,
): Promise<BpmLookup> {
  const cache = getBpmCache();
  const cached = cache.get(trackId);
  if (cached) return { bpm: cached.bpm, failed: false };

  if (!isOnline()) return { bpm: null, failed: true };

  try {
    const payload = await deezerRequest(`/track/${encodeURIComponent(trackId)}`, signal);
    const bpm = parseBpm((payload as { bpm?: unknown } | null)?.bpm);
    cache.set(trackId, { bpm, savedAt: Date.now() });
    while (cache.size > BPM_CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    saveBpmCache(cache);
    return { bpm, failed: false };
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { bpm: null, failed: true };
  }
}
