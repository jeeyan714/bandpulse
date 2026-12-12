import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearLocalSongLibrary,
  rememberSong,
  rememberSongsFromSetlists,
  searchLocalEntries,
  searchLocalSongs,
} from '../src/core/song-library';
import { createSong, createSetlist } from '../src/core/storage';
import type { SongSearchResult } from '../src/core/song-search';

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  });
});

afterEach(() => {
  clearLocalSongLibrary();
});

describe('local song library', () => {
  it('orders exact title matches before artist-only matches', () => {
    const entries: SongSearchResult[] = [
      { id: '1', title: 'Uptown Funk', artist: 'Mark Ronson', source: 'local' },
      { id: '2', title: 'Funk Soul Brother', artist: 'Fatboy Slim', source: 'local' },
      { id: '3', title: 'Other', artist: 'Uptown Funk', source: 'local' },
    ];
    const results = searchLocalEntries(entries, 'uptown funk');
    expect(results[0].id).toBe('1');
    expect(results[1].id).toBe('3');
  });

  it('stores added songs and finds them without another API call', () => {
    rememberSong({
      id: 'deezer-1',
      title: 'Uptown Funk',
      artist: 'Mark Ronson',
      album: 'Uptown Special',
      bpm: 115,
      timeSignature: { numerator: 4, denominator: 4 },
      source: 'deezer',
    });

    const results = searchLocalSongs('uptown');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      title: 'Uptown Funk',
      artist: 'Mark Ronson',
      bpm: 115,
      source: 'local',
    });
  });

  it('seeds from existing setlist songs', () => {
    const setlist = createSetlist('Saturday');
    setlist.songs = [
      createSong({
        title: 'Slow Burn',
        artist: 'Original',
        bpm: 72,
        timeSignature: { numerator: 6, denominator: 8 },
      }),
    ];

    rememberSongsFromSetlists([setlist]);
    const results = searchLocalSongs('slow burn');
    expect(results[0]).toMatchObject({
      title: 'Slow Burn',
      bpm: 72,
      timeSignature: { numerator: 6, denominator: 8 },
      source: 'local',
    });
  });
});
