import { makeId } from './sync/protocol';
import { sanitiseSetlist } from './storage';
import type { Setlist } from './types';

/**
 * Setlist file format used by import/export. A single export stays readable by
 * older app versions; a bundle wraps several setlists for "Export all".
 */
export const SETLIST_FILE_VERSION = 1;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

const SINGLE_FORMAT = 'bandpulse-setlist';
const BUNDLE_FORMAT = 'bandpulse-setlists';
const MAX_SETLISTS = 100;
const MAX_SONGS = 5000;

export interface SetlistBundle {
  format: typeof BUNDLE_FORMAT;
  version: number;
  exportedAt: string;
  setlists: Setlist[];
}

export type ParsedSetlistFile =
  | { ok: true; setlists: Setlist[]; kind: 'single' | 'bundle' | 'array' }
  | { ok: false; error: string };

export function serialiseSetlistFile(setlist: Setlist): string {
  return JSON.stringify(
    {
      format: SINGLE_FORMAT,
      version: SETLIST_FILE_VERSION,
      exportedAt: new Date().toISOString(),
      ...setlist,
    },
    null,
    2,
  );
}

export function serialiseSetlistBundle(setlists: Setlist[]): string {
  const bundle: SetlistBundle = {
    format: BUNDLE_FORMAT,
    version: SETLIST_FILE_VERSION,
    exportedAt: new Date().toISOString(),
    setlists,
  };
  return JSON.stringify(bundle, null, 2);
}

function validate(setlists: Setlist[]): string | null {
  if (setlists.length === 0) return 'This file contains no valid setlists.';
  if (setlists.length > MAX_SETLISTS) {
    return `This file has too many setlists (${setlists.length}).`;
  }
  const songs = setlists.reduce((total, setlist) => total + setlist.songs.length, 0);
  if (songs > MAX_SONGS) return `This file has too many songs (${songs}).`;
  return null;
}

function readVersion(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

export function parseSetlistFile(text: string): ParsedSetlistFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, error: 'That file is not valid JSON.' };
  }

  if (Array.isArray(parsed)) {
    const setlists = parsed
      .map(sanitiseSetlist)
      .filter((setlist): setlist is Setlist => setlist !== null);
    const problem = validate(setlists);
    if (problem) return { ok: false, error: problem };
    return { ok: true, setlists, kind: 'array' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'That file is not a BandPulse setlist.' };
  }

  const record = parsed as Record<string, unknown>;

  if (Array.isArray(record.setlists)) {
    const version = readVersion(record.version);
    if (version !== null && version > SETLIST_FILE_VERSION) {
      return { ok: false, error: 'This file was made by a newer BandPulse version.' };
    }
    const setlists = record.setlists
      .map(sanitiseSetlist)
      .filter((setlist): setlist is Setlist => setlist !== null);
    const problem = validate(setlists);
    if (problem) return { ok: false, error: problem };
    return { ok: true, setlists, kind: 'bundle' };
  }

  const single = sanitiseSetlist(record);
  if (!single) {
    return { ok: false, error: 'That file is not a BandPulse setlist.' };
  }
  const problem = validate([single]);
  if (problem) return { ok: false, error: problem };
  return { ok: true, setlists: [single], kind: 'single' };
}

/**
 * Imports always get fresh IDs and unique names, so a file can be imported
 * repeatedly without overwriting or colliding with local sets.
 */
export function prepareImportedSetlists(
  imported: Setlist[],
  existing: Setlist[],
): Setlist[] {
  const names = new Set(existing.map((setlist) => setlist.name.trim().toLowerCase()));

  return imported.map((setlist) => {
    let name = setlist.name.trim() || 'Imported set';
    if (names.has(name.toLowerCase())) {
      const base = `${name} (imported)`;
      name = base;
      let index = 2;
      while (names.has(name.toLowerCase())) {
        name = `${base} ${index}`;
        index += 1;
      }
    }
    names.add(name.toLowerCase());

    return {
      ...setlist,
      id: makeId('set'),
      name,
      songs: setlist.songs.map((song) => ({ ...song, id: makeId('song') })),
    };
  });
}
