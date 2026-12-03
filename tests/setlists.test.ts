import { describe, expect, it } from 'vitest';
import { parseSetlistJson, seedSetlists, serialiseSetlist } from '../src/core/storage';

describe('setlist import / export', () => {
  it('round-trips a setlist through JSON', () => {
    const original = seedSetlists()[0];
    const parsed = parseSetlistJson(serialiseSetlist(original));
    expect(parsed).not.toBeNull();
    expect(parsed?.name).toBe(original.name);
    expect(parsed?.songs).toHaveLength(original.songs.length);
    expect(parsed?.songs[0].title).toBe(original.songs[0].title);
    expect(parsed?.songs[0].timeSignature).toEqual(original.songs[0].timeSignature);
    expect(parsed?.transition).toEqual(original.transition);
  });

  it('rejects malformed files', () => {
    expect(parseSetlistJson('not json')).toBeNull();
    expect(parseSetlistJson('{}')).toBeNull();
    expect(parseSetlistJson('{"id":"x","name":"y","songs":"nope"}')).not.toBeNull();
  });
});
