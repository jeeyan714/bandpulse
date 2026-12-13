import { describe, expect, it } from 'vitest';
import {
  buildSongFromSearchResult,
  createSongFromQuery,
  isSameSong,
  mapDeezerSearch,
  mapDeezerTrack,
  normaliseMatchValue,
  parseBpm,
  songKey,
  type SongSearchResult,
} from '../src/core/song-search';
import { createSong } from '../src/core/storage';

const uptownFunk: SongSearchResult = {
  id: '92734438',
  title: 'Uptown Funk',
  artist: 'Mark Ronson',
  album: 'Uptown Special',
  durationSec: 270,
  source: 'deezer',
};

describe('online song search mapping', () => {
  it('maps a Deezer track into the app result shape', () => {
    expect(
      mapDeezerTrack({
        id: 92734438,
        title: '  Uptown Funk  ',
        duration: 270.4,
        artist: { name: ' Mark Ronson ' },
        album: { title: ' Uptown Special ' },
      }),
    ).toEqual({
      id: '92734438',
      title: 'Uptown Funk',
      artist: 'Mark Ronson',
      album: 'Uptown Special',
      durationSec: 270,
      source: 'deezer',
    });
  });

  it('ignores malformed tracks and duplicate ids', () => {
    expect(mapDeezerTrack(null)).toBeNull();
    expect(mapDeezerTrack({ id: 1, title: '   ' })).toBeNull();
    expect(
      mapDeezerSearch({
        data: [
          { id: 1, title: 'One', artist: { name: 'A' } },
          { id: 1, title: 'One (duplicate)', artist: { name: 'A' } },
          { id: 2, title: 'Two', artist: { name: 'B' } },
          { id: 3, title: 'Two', artist: { name: 'B' } },
        ],
      }),
    ).toHaveLength(2);
  });

  it('normalises text for duplicate matching', () => {
    expect(normaliseMatchValue('  Björk   —  Jóga! ')).toBe('bjork joga');
    expect(songKey('Uptown Funk', 'Mark Ronson')).toBe(
      'uptown funk|mark ronson',
    );
  });

  it('marks songs already in the set, including unknown artists', () => {
    expect(isSameSong(createSong({ title: 'Uptown Funk', artist: 'Mark Ronson' }), uptownFunk)).toBe(
      true,
    );
    expect(isSameSong(createSong({ title: 'Uptown Funk', artist: 'Bruno Mars' }), uptownFunk)).toBe(
      false,
    );
    expect(isSameSong(createSong({ title: 'Uptown Funk' }), uptownFunk)).toBe(true);
  });
});

describe('building songs from search results', () => {
  it('uses catalog BPM and inherits the previous song settings', () => {
    const previous = createSong({
      bpm: 96,
      timeSignature: { numerator: 6, denominator: 8 },
      subdivision: 3,
      countInBars: 2,
    });
    const song = buildSongFromSearchResult(uptownFunk, previous, 114.8);

    expect(song.title).toBe('Uptown Funk');
    expect(song.artist).toBe('Mark Ronson');
    expect(song.bpm).toBe(115);
    expect(song.timeSignature).toEqual({ numerator: 6, denominator: 8 });
    expect(song.subdivision).toBe(3);
    expect(song.countInBars).toBe(2);
    expect(song.lengthBars).toBeNull();
  });

  it('uses a saved song’s tempo and meter directly', () => {
    const previous = createSong({
      bpm: 96,
      timeSignature: { numerator: 6, denominator: 8 },
    });
    const song = buildSongFromSearchResult(
      {
        ...uptownFunk,
        bpm: 115,
        timeSignature: { numerator: 3, denominator: 4 },
        source: 'local',
      },
      previous,
    );

    expect(song.bpm).toBe(115);
    expect(song.timeSignature).toEqual({ numerator: 3, denominator: 4 });
  });

  it('falls back to the previous tempo when the catalog has none', () => {
    const previous = createSong({ bpm: 96 });
    expect(buildSongFromSearchResult(uptownFunk, previous).bpm).toBe(96);
    expect(buildSongFromSearchResult(uptownFunk, undefined).bpm).toBe(120);
  });

  it('creates a new song from a typed title', () => {
    const previous = createSong({ bpm: 96, subdivision: 2 });
    const song = createSongFromQuery('  New   Song  ', previous);

    expect(song.title).toBe('New Song');
    expect(song.artist).toBeUndefined();
    expect(song.bpm).toBe(96);
    expect(song.subdivision).toBe(2);
    expect(song.lengthBars).toBeNull();
  });
});

describe('tempo parsing', () => {
  it('rounds and clamps catalog BPM', () => {
    expect(parseBpm(114.8)).toBe(115);
    expect(parseBpm('117')).toBe(117);
    expect(parseBpm(500)).toBe(300);
    expect(parseBpm(20)).toBe(30);
  });

  it('treats missing or zero BPM as unavailable', () => {
    expect(parseBpm(0)).toBeNull();
    expect(parseBpm(undefined)).toBeNull();
    expect(parseBpm('not a number')).toBeNull();
  });
});
