import { describe, expect, it } from 'vitest';
import {
  parseSetlistFile,
  prepareImportedSetlists,
  serialiseSetlistBundle,
  serialiseSetlistFile,
} from '../src/core/setlist-file';
import { seedSetlists, serialiseSetlist } from '../src/core/storage';

describe('setlist file format', () => {
  it('round-trips a single setlist', () => {
    const original = seedSetlists()[0];
    const parsed = parseSetlistFile(serialiseSetlistFile(original));

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.kind).toBe('single');
    expect(parsed.setlists[0].name).toBe(original.name);
    expect(parsed.setlists[0].songs).toHaveLength(original.songs.length);
  });

  it('round-trips a bundle and keeps every setlist', () => {
    const original = seedSetlists();
    const parsed = parseSetlistFile(serialiseSetlistBundle(original));

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.kind).toBe('bundle');
    expect(parsed.setlists).toHaveLength(original.length);
    expect(parsed.setlists.map((setlist) => setlist.name)).toEqual(
      original.map((setlist) => setlist.name),
    );
  });

  it('still reads the older raw single-setlist export', () => {
    const original = seedSetlists()[0];
    const parsed = parseSetlistFile(serialiseSetlist(original));

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.kind).toBe('single');
    expect(parsed.setlists[0].songs).toHaveLength(4);
  });

  it('reads an array of setlists', () => {
    const parsed = parseSetlistFile(JSON.stringify(seedSetlists()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.kind).toBe('array');
    expect(parsed.setlists).toHaveLength(2);
  });

  it('rejects malformed or newer files', () => {
    expect(parseSetlistFile('nope').ok).toBe(false);
    expect(
      parseSetlistFile(
        JSON.stringify({ format: 'bandpulse-setlists', version: 99, setlists: [] }),
      ).ok,
    ).toBe(false);
    expect(parseSetlistFile('{}').ok).toBe(false);
  });
});

describe('setlist import preparation', () => {
  it('regenerates ids and renames duplicate names', () => {
    const original = seedSetlists()[0];
    const existing = [{ ...seedSetlists()[1], name: original.name }];
    const imported = prepareImportedSetlists([original, original], existing);

    expect(imported[0].id).not.toBe(original.id);
    expect(imported[0].name).toBe(`${original.name} (imported)`);
    expect(imported[1].name).toBe(`${original.name} (imported) 2`);
    expect(imported[0].songs[0].id).not.toBe(original.songs[0].id);
  });

  it('keeps unique names unchanged', () => {
    const original = seedSetlists()[0];
    const imported = prepareImportedSetlists([original], []);
    expect(imported[0].name).toBe(original.name);
  });
});
