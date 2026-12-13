import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  buildSongFromSearchResult,
  createSongFromQuery,
  isSameSong,
  lookupBpm,
  normaliseMatchValue,
  searchSongs,
  SongSearchError,
  type SongSearchErrorReason,
  type SongSearchResult,
} from '../core/song-search';
import { rememberSong, rememberSongFromSong, searchLocalSongs } from '../core/song-library';
import type { Song } from '../core/types';
import { CheckIcon, CloseIcon, MusicIcon, PlayIcon, PlusIcon, SearchIcon } from './icons';

interface Props {
  songs: Song[];
  previous?: Song;
  onAdd: (song: Song, info: { bpmFound: boolean }) => void;
  onClose: () => void;
  /** add = save to a setlist; load = apply to the live/practice click. */
  action?: 'add' | 'load';
  closeOnAdd?: boolean;
}

type SearchSource = 'local' | 'deezer';

const ERROR_TEXT: Record<SongSearchErrorReason, string> = {
  offline:
    'Song search needs an internet connection. Add the typed title as a new song, or try again when you are online.',
  busy: 'The song catalog is busy right now. Try again in a moment.',
  unavailable: 'Could not reach the song catalog. Check your connection and try again.',
};

const SEARCH_DELAY_MS = 420;

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function SongSearchDialog({
  songs,
  previous,
  onAdd,
  onClose,
  action = 'add',
  closeOnAdd = false,
}: Props) {
  const [query, setQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [results, setResults] = useState<SongSearchResult[]>([]);
  const [bpms, setBpms] = useState<Record<string, number | null>>({});
  const [bpmFailed, setBpmFailed] = useState<Record<string, boolean>>({});
  const [source, setSource] = useState<SearchSource | null>(null);
  const [status, setStatus] = useState<'idle' | 'searching' | 'done' | 'error'>('idle');
  const [errorReason, setErrorReason] = useState<SongSearchErrorReason | null>(null);
  const [notice, setNotice] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const addRequestRef = useRef<AbortController | null>(null);
  const retryRequestRef = useRef<AbortController | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchedQueryRef = useRef('');
  const pendingRef = useRef<string | null>(null);
  const aliveRef = useRef(true);
  const bpmIndexRef = useRef(0);
  const loadMode = action === 'load';

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      requestRef.current?.abort();
      addRequestRef.current?.abort();
      retryRequestRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const update = () =>
      setOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const seedBpms = (found: SongSearchResult[]) => {
    const next: Record<string, number | null> = {};
    for (const result of found) {
      if (result.bpm !== undefined) next[result.id] = result.bpm;
    }
    setBpms(next);
    setBpmFailed({});
  };

  const loadBpms = (found: SongSearchResult[], signal: AbortSignal) => {
    const queue = found.filter(
      (result) => result.source === 'deezer' && result.bpm === undefined,
    );
    if (queue.length === 0) return;

    bpmIndexRef.current = 0;
    const worker = async () => {
      while (bpmIndexRef.current < queue.length) {
        const result = queue[bpmIndexRef.current];
        bpmIndexRef.current += 1;
        try {
          const lookup = await lookupBpm(result.id, signal);
          if (!aliveRef.current || signal.aborted) return;
          setBpms((current) => ({ ...current, [result.id]: lookup.bpm }));
          if (lookup.failed) {
            setBpmFailed((current) => ({ ...current, [result.id]: true }));
          }
        } catch {
          if (!aliveRef.current || signal.aborted) return;
          setBpms((current) => ({ ...current, [result.id]: null }));
          setBpmFailed((current) => ({ ...current, [result.id]: true }));
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  };

  const performSearch = async (rawQuery: string, forceOnline = false) => {
    const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 2) return;
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }

    if (!forceOnline) {
      const local = searchLocalSongs(cleaned);
      if (local.length > 0) {
        requestRef.current?.abort();
        searchedQueryRef.current = cleaned;
        setSearchedQuery(cleaned);
        setResults(local);
        setSource('local');
        setStatus('done');
        setErrorReason(null);
        setNotice('');
        seedBpms(local);
        return;
      }
    }

    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    searchedQueryRef.current = cleaned;
    setSearchedQuery(cleaned);
    setStatus('searching');
    setErrorReason(null);
    setNotice('');

    try {
      const outcome = await searchSongs(cleaned, { signal: controller.signal });
      if (!aliveRef.current || controller.signal.aborted) return;
      setResults(outcome.results);
      setSource(outcome.source);
      setStatus('done');
      seedBpms(outcome.results);
      loadBpms(outcome.results, controller.signal);
    } catch (error) {
      if (!aliveRef.current || controller.signal.aborted) return;
      if (error instanceof SongSearchError) setErrorReason(error.reason);
      else setErrorReason('unavailable');
      setStatus('error');
    }
  };

  // Live search: local matches appear immediately; remote results are
  // debounced while typing instead of requiring a second search tap.
  useEffect(() => {
    const cleaned = query.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 2) {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
      requestRef.current?.abort();
      searchedQueryRef.current = '';
      setSearchedQuery('');
      setResults([]);
      setBpms({});
      setBpmFailed({});
      setSource(null);
      setStatus('idle');
      setErrorReason(null);
      return;
    }
    if (cleaned === searchedQueryRef.current) return;

    requestRef.current?.abort();
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);

    const local = searchLocalSongs(cleaned);
    if (local.length > 0) {
      searchedQueryRef.current = cleaned;
      setSearchedQuery(cleaned);
      setResults(local);
      setSource('local');
      setStatus('done');
      setErrorReason(null);
      seedBpms(local);
      return;
    }

    setStatus('searching');
    setErrorReason(null);
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null;
      void performSearch(cleaned);
    }, SEARCH_DELAY_MS);

    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
    };
    // performSearch is intentionally called from the debounce timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void performSearch(query);
  };

  const updateQuery = (value: string) => {
    setQuery(value);
    setNotice('');
  };

  const retryBpm = async (result: SongSearchResult) => {
    retryRequestRef.current?.abort();
    const controller = new AbortController();
    retryRequestRef.current = controller;
    setBpmFailed((current) => ({ ...current, [result.id]: false }));
    setBpms((current) => {
      const next = { ...current };
      delete next[result.id];
      return next;
    });
    try {
      const lookup = await lookupBpm(result.id, controller.signal);
      if (!aliveRef.current || controller.signal.aborted) return;
      setBpms((current) => ({ ...current, [result.id]: lookup.bpm }));
      if (lookup.failed) {
        setBpmFailed((current) => ({ ...current, [result.id]: true }));
      }
    } catch {
      if (!aliveRef.current || controller.signal.aborted) return;
      setBpms((current) => ({ ...current, [result.id]: null }));
      setBpmFailed((current) => ({ ...current, [result.id]: true }));
    }
  };

  const addResult = async (result: SongSearchResult) => {
    if (pendingRef.current || pendingId) return;
    pendingRef.current = result.id;
    setPendingId(result.id);
    setNotice('');

    let bpm = result.bpm !== undefined ? result.bpm : bpms[result.id];
    if (bpm === undefined && result.source === 'deezer') {
      addRequestRef.current?.abort();
      const controller = new AbortController();
      addRequestRef.current = controller;
      try {
        const lookup = await lookupBpm(result.id, controller.signal);
        bpm = lookup.bpm;
      } catch {
        if (controller.signal.aborted) {
          pendingRef.current = null;
          if (aliveRef.current) setPendingId(null);
          return;
        }
        bpm = null;
      }
    }
    if (!aliveRef.current) {
      pendingRef.current = null;
      return;
    }

    const song = buildSongFromSearchResult(result, previous, bpm ?? undefined);
    rememberSong({
      ...result,
      bpm: song.bpm,
      timeSignature: song.timeSignature,
    });
    onAdd(song, { bpmFound: bpm !== null && bpm !== undefined });
    pendingRef.current = null;
    setPendingId(null);

    if (loadMode) {
      setNotice(
        bpm
          ? `Loaded “${result.title}” · ${song.bpm} BPM.`
          : `Loaded “${result.title}” — no catalog tempo, so it kept the current BPM.`,
      );
    } else if (song.bpm) {
      setNotice(`Added “${result.title}”.`);
    } else {
      setNotice(
        previous
          ? `Added “${result.title}” — no catalog tempo, so it copied the last song’s BPM.`
          : `Added “${result.title}” — no catalog tempo, so it starts at 120 BPM.`,
      );
    }
    if (closeOnAdd) onClose();
  };

  const addNewSong = () => {
    const cleaned = query.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 2 || pendingRef.current) return;

    const song = createSongFromQuery(cleaned, previous);
    rememberSongFromSong(song);
    onAdd(song, { bpmFound: false });
    setNotice(
      loadMode
        ? `Using “${cleaned}” · ${song.bpm} BPM.`
        : `Added “${cleaned}”. Set the tempo on its card.`,
    );
    if (closeOnAdd) {
      onClose();
      return;
    }
    setQuery('');
    setSearchedQuery('');
    searchedQueryRef.current = '';
    setResults([]);
    setBpms({});
    setBpmFailed({});
    setSource(null);
    setStatus('idle');
    setErrorReason(null);
    inputRef.current?.focus();
  };

  const cleanedQuery = query.trim().replace(/\s+/g, ' ');
  const normalisedQuery = normaliseMatchValue(cleanedQuery);
  const closeMatch =
    normalisedQuery.length > 0 &&
    results.some((result) => normaliseMatchValue(result.title).includes(normalisedQuery));
  const canAddNew =
    cleanedQuery.length >= 2 &&
    status !== 'searching' &&
    (!online || status === 'error' || (status === 'done' && !closeMatch));
  const busy = pendingId !== null;

  const trapFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusable = Array.from(
      panel.querySelectorAll<HTMLElement>('button:not(:disabled), input, a[href]'),
    ).filter((element) => element.offsetParent !== null);
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!panel.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="song-search-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="song-search-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="song-search-panel" ref={panelRef} onKeyDown={trapFocus}>
        <header className="song-search-head">
          <div>
            <h2 id="song-search-title">{loadMode ? 'Find a song' : 'Add a song'}</h2>
            <p>
              {loadMode
                ? 'Search your saved songs or Deezer, then load the tempo into the click.'
                : 'Search your saved songs or Deezer.'}
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close song search"
          >
            <CloseIcon size={18} />
          </button>
        </header>

        <form className="song-search-form" onSubmit={submit}>
          <div className="song-search-input">
            <SearchIcon size={18} />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => updateQuery(event.target.value)}
              placeholder="Song or artist"
              aria-label="Song or artist"
              autoFocus
              autoComplete="off"
              maxLength={80}
              spellCheck={false}
            />
          </div>
          <button
            type="submit"
            className="primary-button"
            disabled={cleanedQuery.length < 2}
          >
            Search
          </button>
        </form>

        {!online && status !== 'error' && (
          <p className="song-search-offline" role="status">
            {ERROR_TEXT.offline}
          </p>
        )}

        {notice && (
          <p className="song-search-notice" role="status">
            {notice}
          </p>
        )}

        <div className="song-search-body" aria-busy={status === 'searching'}>
          {status === 'idle' && !cleanedQuery && (
            <div className="song-search-empty">
              <MusicIcon size={26} />
              <p>
                {online
                  ? 'Saved songs are searched instantly. New songs come from Deezer.'
                  : 'Type a title and add it as a new song, or reconnect to search Deezer.'}
              </p>
            </div>
          )}

          {status === 'idle' && cleanedQuery.length === 1 && (
            <p className="song-search-hint">Type at least 2 characters to search.</p>
          )}

          {status === 'searching' && results.length === 0 && (
            <div className="song-search-empty" role="status">
              <span className="song-search-spinner" aria-hidden />
              <p>Searching Deezer…</p>
            </div>
          )}

          {status === 'error' && (
            <div className="song-search-empty error" role="alert">
              <p>{errorReason ? ERROR_TEXT[errorReason] : ERROR_TEXT.unavailable}</p>
              {errorReason !== 'offline' && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void performSearch(cleanedQuery, true)}
                >
                  Try again
                </button>
              )}
            </div>
          )}

          {status === 'done' && results.length === 0 && (
            <div className="song-search-empty" role="status">
              <p>
                No matches for “{searchedQuery}”. Try a shorter title or artist, or use the
                title below.
              </p>
            </div>
          )}

          {status === 'searching' && results.length > 0 && (
            <p className="song-search-hint" role="status">
              Updating results…
            </p>
          )}

          {status === 'done' && results.length > 0 && (
            <div className="song-search-source">
              <span>
                {source === 'local' ? 'From your saved library' : 'Tempos from Deezer'}
              </span>
              <span className="song-search-source-actions">
                <em role="status" aria-atomic="true">
                  {results.length} {results.length === 1 ? 'match' : 'matches'}
                </em>
                {source === 'local' && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void performSearch(cleanedQuery, true)}
                  >
                    Search online
                  </button>
                )}
              </span>
            </div>
          )}

          {results.length > 0 && (
            <ul className="song-search-results" aria-label="Song results">
              {results.map((result) => {
                const already = songs.some((song) => isSameSong(song, result));
                const bpm = result.bpm !== undefined ? result.bpm : bpms[result.id];
                const failed = bpmFailed[result.id] === true;
                const duration = formatDuration(result.durationSec);
                const meta = [result.artist, result.album].filter(Boolean).join(' · ');
                return (
                  <li className="song-search-result" key={result.id}>
                    <div className="song-search-result-copy">
                      <strong>{result.title}</strong>
                      <span className="song-search-result-meta">
                        {meta}
                        {duration ? `${meta ? ' · ' : ''}${duration}` : ''}
                      </span>
                    </div>
                    <div className="song-search-result-side">
                      {failed ? (
                        <button
                          type="button"
                          className="song-search-bpm missing retry"
                          onClick={() => void retryBpm(result)}
                          title="Tempo lookup failed — tap to retry"
                          aria-label={`Retry tempo lookup for ${result.title}`}
                        >
                          BPM ?
                        </button>
                      ) : (
                        <span
                          className={`song-search-bpm ${
                            bpm === null ? 'missing' : bpm === undefined ? 'loading' : ''
                          }`.trim()}
                          title={
                            bpm
                              ? 'Tempo from the song catalog'
                              : bpm === null
                                ? 'Tempo not available'
                                : 'Loading tempo'
                          }
                        >
                          {bpm === undefined ? 'BPM …' : bpm === null ? 'BPM —' : `BPM ${bpm}`}
                          {result.timeSignature
                            ? ` · ${result.timeSignature.numerator}/${result.timeSignature.denominator}`
                            : ''}
                        </span>
                      )}
                      {loadMode ? (
                        <button
                          type="button"
                          className="secondary-button song-search-add"
                          onClick={() => void addResult(result)}
                          disabled={busy}
                          aria-label={`Load ${result.title}`}
                        >
                          {pendingId === result.id ? (
                            'Loading…'
                          ) : (
                            <>
                              <PlayIcon size={14} />
                              Load
                            </>
                          )}
                        </button>
                      ) : already ? (
                        <div className="song-search-in-set">
                          <span className="song-search-badge">
                            <CheckIcon size={13} />
                            In set
                          </span>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => void addResult(result)}
                            disabled={busy}
                            aria-label={`Add ${result.title} again`}
                          >
                            Add again
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="secondary-button song-search-add"
                          onClick={() => void addResult(result)}
                          disabled={busy}
                          aria-label={`Add ${result.title}`}
                        >
                          {pendingId === result.id ? (
                            'Adding…'
                          ) : (
                            <>
                              <PlusIcon size={15} />
                              Add
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {canAddNew && (
            <button type="button" className="song-search-new" onClick={addNewSong}>
              <PlusIcon size={16} />
              <span>
                {loadMode
                  ? `Use “${cleanedQuery}” as a new song`
                  : `Add “${cleanedQuery}” as a new song`}
              </span>
            </button>
          )}
        </div>

        <footer className="song-search-foot">
          <span>Tempos and search by Deezer</span>
          <button type="button" className="secondary-button" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
