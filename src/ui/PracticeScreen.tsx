import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ClickPlayer } from '../core/audio/click-player';
import { MetronomeEngine } from '../core/audio/metronome-engine';
import { HostEngine } from '../core/host/engine';
import type { ClickSound, Setlist, Song, Subdivision, TimeSignature } from '../core/types';
import { BpmReadout, BeatGrid, PhaseChip, SongMeta } from './StageDisplay';
import { StageControls } from './StageControls';
import { SongSearchDialog } from './SongSearchDialog';
import { Dropdown } from './Dropdown';
import { useStageClock } from './useStageClock';
import {
  ArrowLeftIcon,
  NextIcon,
  PlayIcon,
  PrevIcon,
  SearchIcon,
  SoundIcon,
  StopIcon,
  TapIcon,
} from './icons';

interface Props {
  setlists: Setlist[];
  initialSetlistId: string | null;
  player: ClickPlayer;
  audioReady: boolean;
  onEnableAudio: () => Promise<boolean>;
  onExit: () => void;
  volume: number;
  onVolume: (volume: number) => void;
  clickSound: ClickSound;
  onClickSound: (sound: ClickSound) => void;
  hostActive: boolean;
  onSetlistChange: (setlistId: string | null) => void;
}

const DEFAULT_FREE = {
  bpm: 120,
  timeSignature: { numerator: 4, denominator: 4 } as TimeSignature,
  subdivision: 1 as Subdivision,
  countInBars: 1,
};

const practiceNow = () => performance.now();

/**
 * Solo practice: a local HostEngine/click with no room, transport or network.
 * It shares the compact stage controls and the on-device song search.
 */
export function PracticeScreen({
  setlists,
  initialSetlistId,
  player,
  audioReady,
  onEnableAudio,
  onExit,
  volume,
  onVolume,
  clickSound,
  onClickSound,
  hostActive,
  onSetlistChange,
}: Props) {
  const [engine] = useState(() => {
    const instance = new HostEngine({ roomCode: 'PRACTICE', hostName: 'Practice' });
    instance.setSetlists(setlists);
    const initial = setlists.find(
      (setlist) => setlist.id === initialSetlistId && setlist.songs.length > 0,
    );
    if (initial) instance.startSetlist(initial.id, 0);
    else instance.startFree(DEFAULT_FREE);
    instance.stop();
    return instance;
  });
  const scheduler = useMemo(
    () => new MetronomeEngine({ player, hostNow: practiceNow }),
    [player],
  );
  const snapshot = useSyncExternalStore(
    useCallback((listener) => engine.subscribe(listener), [engine]),
    useCallback(() => engine.getSnapshot(), [engine]),
  );
  const clock = useStageClock(snapshot, practiceNow);
  const [mode, setMode] = useState<'free' | 'setlist'>(() =>
    setlists.some((setlist) => setlist.id === initialSetlistId && setlist.songs.length > 0)
      ? 'setlist'
      : 'free',
  );
  const [selectedSetlistId, setSelectedSetlistId] = useState(() =>
    setlists.some((setlist) => setlist.id === initialSetlistId && setlist.songs.length > 0)
      ? initialSetlistId ?? ''
      : '',
  );
  const [showSearch, setShowSearch] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const findButtonRef = useRef<HTMLButtonElement | null>(null);
  const tapsRef = useRef<number[]>([]);
  const lastInitialRef = useRef(initialSetlistId);
  const hostActiveRef = useRef(hostActive);
  hostActiveRef.current = hostActive;

  useEffect(() => {
    const timer = setInterval(() => {
      engine.tick();
      scheduler.flush();
    }, 25);
    return () => {
      clearInterval(timer);
      // A shared player must not stop the host's own scheduled clicks.
      if (!hostActiveRef.current) scheduler.dispose();
      engine.stop();
    };
  }, [engine, scheduler]);

  useEffect(() => {
    scheduler.setSnapshot(snapshot);
  }, [scheduler, snapshot]);

  useEffect(() => {
    engine.setSetlists(setlists);
  }, [engine, setlists]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2000);
  }, []);

  const closeSearch = useCallback(() => {
    setShowSearch(false);
    window.setTimeout(() => findButtonRef.current?.focus(), 0);
  }, []);

  const ensureAudio = useCallback(async () => {
    if (player.ready) return true;
    return onEnableAudio();
  }, [onEnableAudio, player]);

  const loadFree = useCallback(
    (song?: Song) => {
      const source = song ?? snapshot.song;
      engine.startFree({
        bpm: source?.bpm ?? DEFAULT_FREE.bpm,
        timeSignature: source?.timeSignature ?? DEFAULT_FREE.timeSignature,
        subdivision: source?.subdivision ?? DEFAULT_FREE.subdivision,
        countInBars: source?.countInBars ?? DEFAULT_FREE.countInBars,
        title: 'Free play',
      });
      engine.stop();
      setMode('free');
      setSelectedSetlistId('');
      lastInitialRef.current = null;
      onSetlistChange(null);
    },
    [engine, onSetlistChange, snapshot.song],
  );

  const loadSetlist = useCallback(
    (id: string) => {
      const setlist = setlists.find((item) => item.id === id && item.songs.length > 0);
      if (!setlist) return;
      engine.setSetlists(setlists);
      engine.startSetlist(setlist.id, 0);
      engine.stop();
      setMode('setlist');
      setSelectedSetlistId(setlist.id);
      lastInitialRef.current = setlist.id;
      onSetlistChange(setlist.id);
    },
    [engine, onSetlistChange, setlists],
  );

  useEffect(() => {
    if (initialSetlistId === lastInitialRef.current) return;
    lastInitialRef.current = initialSetlistId;
    if (!initialSetlistId) return;
    if (setlists.some((setlist) => setlist.id === initialSetlistId && setlist.songs.length > 0)) {
      loadSetlist(initialSetlistId);
    }
  }, [initialSetlistId, loadSetlist, setlists]);

  useEffect(() => {
    if (mode !== 'setlist') return;
    if (setlists.some((setlist) => setlist.id === selectedSetlistId && setlist.songs.length > 0)) {
      return;
    }
    loadFree();
  }, [loadFree, mode, selectedSetlistId, setlists]);

  const toggleTransport = useCallback(async () => {
    if (hostActive) return;
    await ensureAudio();
    if (snapshot.transport === 'playing') engine.stop();
    else engine.restart();
  }, [engine, ensureAudio, hostActive, snapshot.transport]);

  const goNext = useCallback(async () => {
    if (hostActive) return;
    await ensureAudio();
    engine.next();
  }, [engine, ensureAudio, hostActive]);

  const goPrev = useCallback(async () => {
    if (hostActive) return;
    await ensureAudio();
    engine.previous();
  }, [engine, ensureAudio, hostActive]);

  const tapTempo = useCallback(() => {
    const now = performance.now();
    const taps = [...tapsRef.current.filter((time) => now - time < 3000), now].slice(-7);
    tapsRef.current = taps;
    if (taps.length < 2) return;
    const intervals = taps.slice(1).map((time, index) => time - taps[index]);
    const sorted = [...intervals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median > 0) engine.setBpm(60000 / median);
  }, [engine]);

  const applySearchedSong = (song: Song, info: { bpmFound: boolean }) => {
    if (snapshot.mode === 'free') engine.setSongMeta(song.title, song.artist);
    engine.setBpm(song.bpm);
    engine.setTimeSignature(song.timeSignature);
    engine.setSubdivision(song.subdivision);
    engine.setCountInBars(song.countInBars);
    const tempo = info.bpmFound ? `${song.bpm} BPM` : 'no catalog BPM';
    notify(
      snapshot.mode === 'free'
        ? `Loaded ${song.title} · ${tempo}`
        : `Loaded ${tempo} · live only`,
    );
  };

  const song = snapshot.song;
  const selectedSetlist =
    mode === 'setlist'
      ? setlists.find((setlist) => setlist.id === selectedSetlistId) ?? null
      : null;
  const nextSong =
    selectedSetlist && snapshot.songIndex + 1 < selectedSetlist.songs.length
      ? selectedSetlist.songs[snapshot.songIndex + 1]
      : null;
  const modeOptions = [
    { value: 'free', label: 'Free play' },
    ...setlists
      .filter((setlist) => setlist.songs.length > 0)
      .map((setlist) => ({
        value: setlist.id,
        label: `${setlist.name} · ${setlist.songs.length}`,
      })),
  ];

  return (
    <div className="stage practice">
      <header className="stage-top">
        <div className="stage-top-left">
          <button className="icon-button" onClick={onExit} aria-label="Back to home">
            <ArrowLeftIcon size={20} />
          </button>
          <div className="practice-heading">
            <h1>Practice</h1>
            <span>Local click · this device</span>
          </div>
        </div>
        <div className="stage-top-right">
          {!audioReady && (
            <button
              className="icon-button"
              onClick={() => void onEnableAudio()}
              aria-label="Enable practice audio"
              title="Enable practice audio"
            >
              <SoundIcon size={17} />
            </button>
          )}
          <button
            ref={findButtonRef}
            className="ghost-button compact"
            onClick={() => setShowSearch(true)}
            aria-label="Search and load a song"
          >
            <SearchIcon size={16} />
            <span>Find song</span>
          </button>
        </div>
      </header>

      <div className="practice-toolbar">
        <Dropdown
          value={mode === 'setlist' ? selectedSetlistId : 'free'}
          ariaLabel="Practice setlist"
          onChange={(value) => {
            if (value === 'free') loadFree();
            else loadSetlist(value);
          }}
          options={modeOptions}
        />
        <span className="practice-toolbar-hint">
          {mode === 'setlist'
            ? `${selectedSetlist?.name ?? 'Setlist'} · tap Start to practise`
            : 'Free play · search a song to load its tempo'}
        </span>
      </div>

      {hostActive && (
        <div className="audio-banner warn">
          <span>A host stage is open on this device. Stop it before starting a practice click.</span>
        </div>
      )}

      <div className="stage-body">
        <main className="stage-main">
          {song ? (
            <>
              <div className="song-header">
                <div className="song-header-main">
                  <p className="kicker">
                    {mode === 'setlist' && selectedSetlist
                      ? `Song ${snapshot.songIndex + 1} of ${selectedSetlist.songs.length} · ${selectedSetlist.name}`
                      : 'Free practice'}
                  </p>
                  <h1>{song.title}</h1>
                  {song.artist && <p className="song-artist">{song.artist}</p>}
                </div>
                <div className="song-header-side">
                  <PhaseChip snapshot={snapshot} clock={clock} />
                </div>
              </div>

              <SongMeta song={song} />

              <BeatGrid song={song} clock={clock} />

              <section className="tempo-stage" aria-label="Tempo">
                <div className="nudge-column">
                  <button
                    className="nudge"
                    onClick={() => engine.nudgeBpm(-1)}
                    aria-label="Decrease tempo by 1 BPM"
                  >
                    −1
                  </button>
                  <button
                    className="nudge"
                    onClick={() => engine.nudgeBpm(-5)}
                    aria-label="Decrease tempo by 5 BPM"
                  >
                    −5
                  </button>
                </div>
                <BpmReadout
                  bpm={song.bpm}
                  progress={clock.progress}
                  running={snapshot.transport === 'playing'}
                />
                <div className="nudge-column">
                  <button
                    className="nudge"
                    onClick={() => engine.nudgeBpm(1)}
                    aria-label="Increase tempo by 1 BPM"
                  >
                    +1
                  </button>
                  <button
                    className="nudge"
                    onClick={() => engine.nudgeBpm(5)}
                    aria-label="Increase tempo by 5 BPM"
                  >
                    +5
                  </button>
                </div>
              </section>

              <div className="readout-row">
                <div className="readout-meta">
                  {clock.barsLeft !== null && (
                    <span className="readout-chip">{clock.barsLeft} bars left</span>
                  )}
                  {nextSong && (
                    <span className="readout-next">
                      NEXT <strong>{nextSong.title}</strong> {nextSong.bpm}
                    </span>
                  )}
                </div>
              </div>

              <div className="transport-bar">
                <div className="transport-group">
                  <button
                    className="transport-button"
                    onClick={() => void goPrev()}
                    aria-label="Previous song"
                    disabled={mode !== 'setlist' || hostActive}
                  >
                    <PrevIcon size={22} />
                    <span>Prev</span>
                  </button>
                </div>
                <button
                  className={`transport-primary ${snapshot.transport === 'playing' ? 'playing' : ''}`}
                  onClick={() => void toggleTransport()}
                  disabled={hostActive}
                >
                  {snapshot.transport === 'playing' ? (
                    <StopIcon size={26} />
                  ) : (
                    <PlayIcon size={26} />
                  )}
                  <span>{snapshot.transport === 'playing' ? 'Stop' : 'Start'}</span>
                </button>
                <div className="transport-group">
                  <button
                    className="transport-button"
                    onClick={() => void goNext()}
                    aria-label="Next song"
                    disabled={mode !== 'setlist' || hostActive}
                  >
                    <NextIcon size={22} />
                    <span>Next</span>
                  </button>
                  <button className="transport-button tap" onClick={tapTempo} aria-label="Tap tempo">
                    <TapIcon size={22} />
                    <span>Tap</span>
                  </button>
                  {song.lengthBars !== null && (
                    <button
                      className="transport-button extend"
                      onClick={() => engine.extendBars(4)}
                    >
                      <span className="extend-value">+4</span>
                      <span>bars</span>
                    </button>
                  )}
                </div>
              </div>

              <StageControls
                song={song}
                setlist={selectedSetlist}
                songIndex={snapshot.songIndex}
                transition={snapshot.transition}
                volume={volume}
                clickSound={clickSound}
                hideSetlist
                onBpm={(value) => engine.setBpm(value)}
                onCountIn={(bars) => engine.setCountInBars(bars)}
                onTimeSignature={(numerator, denominator) =>
                  engine.setTimeSignature({ numerator, denominator })
                }
                onSubdivision={(value) => engine.setSubdivision(value)}
                onTransitionMode={(value) => engine.setTransitionMode(value)}
                onGap={(seconds) => engine.setGapSeconds(seconds)}
                onCountInOnAdvance={(value) => engine.setCountInOnAdvance(value)}
                onTone={onClickSound}
                onVolume={onVolume}
                onJump={(index) => engine.jumpTo(index)}
              />
            </>
          ) : (
            <div className="practice-empty">
              <p>Choose a setlist or start free practice.</p>
            </div>
          )}
        </main>
      </div>

      {showSearch && (
        <SongSearchDialog
          songs={selectedSetlist?.songs ?? []}
          previous={song ?? undefined}
          action="load"
          closeOnAdd
          onAdd={applySearchedSong}
          onClose={closeSearch}
        />
      )}

      <div className={`toast ${toast ? 'show' : ''}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  );
}
