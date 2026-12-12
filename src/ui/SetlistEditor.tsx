import { useEffect, useRef, useState } from 'react';
import { makeId } from '../core/sync/protocol';
import {
  createSetlist,
  createSong,
  parseSetlistJson,
  serialiseSetlist,
} from '../core/storage';
import type { Setlist, Song, Subdivision } from '../core/types';
import { Dropdown } from './Dropdown';
import { NumberField } from './NumberField';
import { SongSearchDialog } from './SongSearchDialog';
import {
  ArrowLeftIcon,
  ChevronIcon,
  DownloadIcon,
  GripIcon,
  MusicIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from './icons';

interface Props {
  setlists: Setlist[];
  onChange: (setlists: Setlist[]) => void;
  onExit: () => void;
  onHost: (setlistId: string) => void;
}

export function SetlistEditor({ setlists, onChange, onExit, onHost }: Props) {
  const [selectedId, setSelectedId] = useState(setlists[0]?.id ?? '');
  const [importError, setImportError] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const importRef = useRef<HTMLInputElement | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!setlists.some((setlist) => setlist.id === selectedId)) {
      setSelectedId(setlists[0]?.id ?? '');
    }
  }, [selectedId, setlists]);

  const selected = setlists.find((setlist) => setlist.id === selectedId) ?? null;

  useEffect(() => {
    if (!selected) setSearchOpen(false);
  }, [selected]);

  const updateSetlist = (id: string, patch: Partial<Setlist>) => {
    onChange(setlists.map((setlist) => (setlist.id === id ? { ...setlist, ...patch } : setlist)));
  };

  const updateSong = (id: string, songId: string, patch: Partial<Song>) => {
    onChange(
      setlists.map((setlist) =>
        setlist.id === id
          ? {
              ...setlist,
              songs: setlist.songs.map((song) =>
                song.id === songId ? { ...song, ...patch } : song,
              ),
            }
          : setlist,
      ),
    );
  };

  const addSong = (setlistId: string) => {
    const setlist = setlists.find((item) => item.id === setlistId);
    if (!setlist) return;
    const previous = setlist.songs[setlist.songs.length - 1];
    const song = createSong({
      title: `Song ${setlist.songs.length + 1}`,
      bpm: previous?.bpm ?? 120,
      timeSignature: previous?.timeSignature ?? { numerator: 4, denominator: 4 },
      subdivision: previous?.subdivision ?? 1,
      countInBars: previous?.countInBars ?? 1,
    });
    updateSetlist(setlistId, { songs: [...setlist.songs, song] });
  };

  const removeSong = (setlistId: string, songId: string) => {
    const setlist = setlists.find((item) => item.id === setlistId);
    if (!setlist) return;
    updateSetlist(setlistId, { songs: setlist.songs.filter((song) => song.id !== songId) });
  };

  const moveSong = (setlistId: string, index: number, direction: -1 | 1) => {
    const setlist = setlists.find((item) => item.id === setlistId);
    if (!setlist) return;
    const next = index + direction;
    if (next < 0 || next >= setlist.songs.length) return;
    const songs = [...setlist.songs];
    [songs[index], songs[next]] = [songs[next], songs[index]];
    updateSetlist(setlistId, { songs });
  };

  const addSetlist = () => {
    const setlist = createSetlist(`Set ${setlists.length + 1}`);
    onChange([...setlists, setlist]);
    setSelectedId(setlist.id);
  };

  const removeSetlist = (id: string) => {
    if (!window.confirm('Delete this setlist and all of its songs?')) return;
    onChange(setlists.filter((setlist) => setlist.id !== id));
  };

  const exportSelected = () => {
    if (!selected) return;
    const slug =
      selected.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'bandpulse-setlist';
    const blob = new Blob([serialiseSetlist(selected)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${slug}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseSetlistJson(await file.text());
    if (!parsed) {
      setImportError('That file is not a valid BandPulse setlist.');
      return;
    }
    const imported: Setlist = {
      ...parsed,
      id: makeId('set'),
      name: `${parsed.name} (imported)`,
      songs: parsed.songs.map((song) => ({ ...song, id: makeId('song') })),
    };
    onChange([...setlists, imported]);
    setSelectedId(imported.id);
    setImportError('');
  };

  return (
    <div className="editor">
      <header className="stage-top editor-top">
        <div className="stage-top-left">
          <button className="icon-button editor-back" onClick={onExit} aria-label="Back to home">
            <ArrowLeftIcon size={20} />
          </button>
          <div className="editor-title">
            <h1>Setlists</h1>
          </div>
        </div>
        <div className="stage-top-right">
          <button className="secondary-button" onClick={exportSelected} disabled={!selected}>
            <DownloadIcon size={16} />
            Export
          </button>
          <label className="secondary-button file-button">
            <UploadIcon size={16} />
            Import
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              onChange={(event) => {
                void importFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </label>
          <button
            className="primary-button"
            disabled={!selected || selected.songs.length === 0}
            onClick={() => selected && onHost(selected.id)}
          >
            <PlayIcon size={18} />
            Host this set
          </button>
        </div>
      </header>

      <div className="editor-mobile-actions">
        <button className="secondary-button" onClick={exportSelected} disabled={!selected}>
          <DownloadIcon size={16} />
          Export
        </button>
        <label className="secondary-button file-button">
          <UploadIcon size={16} />
          Import
          <input
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              void importFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </label>
        <button
          className="primary-button"
          disabled={!selected || selected.songs.length === 0}
          onClick={() => selected && onHost(selected.id)}
        >
          <PlayIcon size={18} />
          Host this set
        </button>
      </div>

      {importError && (
        <div className="editor-error" role="alert">
          {importError}
        </div>
      )}

      <div className="editor-body">
        <aside className="editor-sidebar">
          <div className="sidebar-heading">
            <span>Your sets</span>
            <button className="icon-button small" onClick={addSetlist} aria-label="New setlist">
              <PlusIcon size={18} />
            </button>
          </div>
          <ul>
            {setlists.map((setlist) => (
              <li key={setlist.id}>
                <button
                  className={setlist.id === selectedId ? 'active' : ''}
                  onClick={() => setSelectedId(setlist.id)}
                >
                  <MusicIcon size={18} />
                  <span>
                    <strong>{setlist.name || 'Untitled set'}</strong>
                    <em>{setlist.songs.length} songs · {setlist.transition.mode === 'auto' ? 'auto' : 'hold'}</em>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button className="secondary-button wide" onClick={addSetlist}>
            <PlusIcon size={18} />
            New setlist
          </button>
        </aside>

        {selected ? (
          <main className="editor-main">
            <section className="editor-card setlist-head">
              <label className="field">
                <span>Setlist name</span>
                <input
                  value={selected.name}
                  onChange={(event) => updateSetlist(selected.id, { name: event.target.value })}
                  placeholder="Saturday night"
                />
              </label>
              <div className="setlist-head-actions">
                <button className="text-button danger" onClick={() => removeSetlist(selected.id)}>
                  <TrashIcon size={16} />
                  Delete set
                </button>
              </div>
            </section>

            <section className="editor-card">
              <div className="card-heading">
                <div>
                  <h2>Transitions</h2>
                </div>
              </div>
              <div className="transition-grid">
                <div className="segmented">
                  <button
                    className={selected.transition.mode === 'hold' ? 'active' : ''}
                    onClick={() =>
                      updateSetlist(selected.id, {
                        transition: { ...selected.transition, mode: 'hold' },
                      })
                    }
                  >
                    Hold for cue
                  </button>
                  <button
                    className={selected.transition.mode === 'auto' ? 'active' : ''}
                    onClick={() =>
                      updateSetlist(selected.id, {
                        transition: { ...selected.transition, mode: 'auto' },
                      })
                    }
                  >
                    Auto advance
                  </button>
                </div>
                <label className="field">
                  <span>Silent gap (seconds)</span>
                  <NumberField
                    value={selected.transition.gapSeconds}
                    min={0}
                    max={60}
                    step={0.5}
                    onCommit={(value) =>
                      updateSetlist(selected.id, {
                        transition: { ...selected.transition, gapSeconds: value ?? 0 },
                      })
                    }
                  />
                </label>
                <label className="check-field inline">
                  <input
                    type="checkbox"
                    checked={selected.transition.countInOnAdvance}
                    onChange={(event) =>
                      updateSetlist(selected.id, {
                        transition: {
                          ...selected.transition,
                          countInOnAdvance: event.target.checked,
                        },
                      })
                    }
                  />
                  <span>Count-in on automatic advance</span>
                </label>
              </div>
              <p className="field-help">
                Auto advance starts after the gap. Open-ended songs always wait for your cue.
              </p>
            </section>

            <div className="song-list-heading">
              <div>
                <h2>Songs</h2>
                <p>{selected.songs.length} in order. Drag-free reordering with the arrows.</p>
              </div>
              <div className="song-list-actions">
                <button
                  ref={searchButtonRef}
                  className="secondary-button"
                  onClick={() => setSearchOpen(true)}
                >
                  <SearchIcon size={18} />
                  Search songs
                </button>
                <button className="secondary-button" onClick={() => addSong(selected.id)}>
                  <PlusIcon size={18} />
                  Add song
                </button>
              </div>
            </div>

            <ol className="song-editor-list">
              {selected.songs.map((song, index) => (
                <li className="song-editor-card" key={song.id}>
                  <div className="song-editor-top">
                    <div className="song-editor-index">
                      <GripIcon size={18} />
                      <span>{String(index + 1).padStart(2, '0')}</span>
                    </div>
                    <div className="song-editor-title">
                      <input
                        className="title-input"
                        value={song.title}
                        onChange={(event) =>
                          updateSong(selected.id, song.id, { title: event.target.value })
                        }
                        placeholder="Song title"
                        aria-label={`Song ${index + 1} title`}
                      />
                      <input
                        className="artist-input"
                        value={song.artist ?? ''}
                        onChange={(event) =>
                          updateSong(selected.id, song.id, { artist: event.target.value })
                        }
                        placeholder="Artist / notes"
                        aria-label={`Song ${index + 1} artist`}
                      />
                    </div>
                    <div className="song-editor-move">
                      <button
                        className="icon-button small"
                        onClick={() => moveSong(selected.id, index, -1)}
                        disabled={index === 0}
                        aria-label="Move song up"
                      >
                        <ChevronIcon size={16} className="rot-up" />
                      </button>
                      <button
                        className="icon-button small"
                        onClick={() => moveSong(selected.id, index, 1)}
                        disabled={index === selected.songs.length - 1}
                        aria-label="Move song down"
                      >
                        <ChevronIcon size={16} className="rot-down" />
                      </button>
                      <button
                        className="icon-button small danger"
                        onClick={() => removeSong(selected.id, song.id)}
                        aria-label="Delete song"
                      >
                        <TrashIcon size={16} />
                      </button>
                    </div>
                  </div>

                  <div className="song-editor-fields">
                    <label>
                      <span>BPM</span>
                      <NumberField
                        value={song.bpm}
                        min={30}
                        max={300}
                        onCommit={(value) =>
                          updateSong(selected.id, song.id, { bpm: value ?? song.bpm })
                        }
                      />
                    </label>
                    <div className="editor-control-field">
                      <span>Count-in bars</span>
                      <Dropdown
                        value={String(song.countInBars)}
                        ariaLabel="Count-in bars"
                        onChange={(value) =>
                          updateSong(selected.id, song.id, {
                            countInBars: Number(value),
                          })
                        }
                        options={[0, 1, 2, 3, 4].map((bars) => ({
                          value: String(bars),
                          label: bars === 0 ? 'None' : String(bars),
                        }))}
                      />
                    </div>
                    <label>
                      <span>Length (bars)</span>
                      <NumberField
                        value={song.lengthBars}
                        min={1}
                        max={512}
                        allowEmpty
                        placeholder="Hold"
                        onCommit={(value) =>
                          updateSong(selected.id, song.id, { lengthBars: value })
                        }
                      />
                    </label>
                    <div className="editor-control-field">
                      <span>Time signature</span>
                      <div className="signature-inline">
                        <Dropdown
                          value={String(song.timeSignature.numerator)}
                          ariaLabel="Time signature numerator"
                          onChange={(value) =>
                            updateSong(selected.id, song.id, {
                              timeSignature: {
                                numerator: Number(value),
                                denominator: song.timeSignature.denominator,
                              },
                            })
                          }
                          options={Array.from({ length: 16 }, (_, index) => ({
                            value: String(index + 1),
                            label: String(index + 1),
                          }))}
                        />
                        <span>/</span>
                        <Dropdown
                          value={String(song.timeSignature.denominator)}
                          ariaLabel="Time signature denominator"
                          onChange={(value) =>
                            updateSong(selected.id, song.id, {
                              timeSignature: {
                                numerator: song.timeSignature.numerator,
                                denominator: Number(value) === 8 ? 8 : 4,
                              },
                            })
                          }
                          options={[
                            { value: '4', label: '4' },
                            { value: '8', label: '8' },
                          ]}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="song-editor-subdivision">
                    <span>Subdivision</span>
                    <div className="segmented subdivision">
                      {([1, 2, 3, 4] as Subdivision[]).map((value) => (
                        <button
                          key={value}
                          className={song.subdivision === value ? 'active' : ''}
                          onClick={() => updateSong(selected.id, song.id, { subdivision: value })}
                        >
                          {value === 1 ? '¼' : value === 2 ? '⅛' : value === 3 ? '⅛T' : '1/16'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <textarea
                    className="song-notes"
                    value={song.notes ?? ''}
                    onChange={(event) =>
                      updateSong(selected.id, song.id, { notes: event.target.value })
                    }
                    placeholder="Stage note — feel, cue, who counts in…"
                    rows={2}
                  />
                </li>
              ))}
              {selected.songs.length === 0 && (
                <li className="empty-songs">
                  <MusicIcon size={28} />
                  <p>No songs yet. Search the catalog or add the first one yourself.</p>
                  <div className="empty-songs-actions">
                    <button className="primary-button" onClick={() => setSearchOpen(true)}>
                      <SearchIcon size={18} />
                      Search songs
                    </button>
                    <button className="secondary-button" onClick={() => addSong(selected.id)}>
                      <PlusIcon size={18} />
                      Add song
                    </button>
                  </div>
                </li>
              )}
            </ol>
          </main>
        ) : (
          <main className="editor-empty">
            <MusicIcon size={32} />
            <h2>No setlists yet</h2>
            <p>Create a setlist to arrange tempos, meters and transitions.</p>
            <button className="primary-button" onClick={addSetlist}>
              <PlusIcon size={18} />
              New setlist
            </button>
          </main>
        )}
      </div>

      {searchOpen && selected && (
        <SongSearchDialog
          songs={selected.songs}
          previous={selected.songs[selected.songs.length - 1]}
          onAdd={(song) => updateSetlist(selected.id, { songs: [...selected.songs, song] })}
          onClose={() => {
            setSearchOpen(false);
            window.setTimeout(() => searchButtonRef.current?.focus(), 0);
          }}
        />
      )}
    </div>
  );
}
