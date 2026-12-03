import type { Setlist } from './types';
import { loadSetlists, saveSetlists } from '../core/storage';

/**
 * Thin localStorage-backed store for the setlist library. The cloud adapter
 * (optional online mode) is intentionally behind the same interface so local
 * playback never waits on the network.
 */
export interface SetlistStore {
  get(): Setlist[];
  save(setlists: Setlist[]): void;
}

export function createLocalSetlistStore(): SetlistStore {
  return {
    get: loadSetlists,
    save: (setlists) => saveSetlists(setlists),
  };
}
