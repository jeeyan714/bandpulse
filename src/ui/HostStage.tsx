import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { HostPlaybackSummary, SessionConfig } from '../App';
import { MetronomeEngine } from '../core/audio/metronome-engine';
import type { ClickPlayer } from '../core/audio/click-player';
import { HostEngine } from '../core/host/engine';
import { HostSession } from '../core/session/host-session';
import {
  CLICK_SOUND_OPTIONS,
  type ClickSound,
  type Setlist,
  type Subdivision,
} from '../core/types';
import type { ConnectionState } from '../core/sync/protocol';
import { countInTicks, tickAt, tickDurationMs, tickTime } from '../core/timing';
import {
  startNativeMetronome,
  stopNativeMetronome,
  updateNativeMetronome,
} from '../native/background-metronome';
import { isNativeHost } from '../native/lan-relay';
import { createHostTransport } from './transports';
import { useStageClock } from './useStageClock';
import { BpmReadout, BeatGrid, PhaseChip, SongMeta, subdivisionLabel } from './StageDisplay';
import { NumberField } from './NumberField';
import { Dropdown } from './Dropdown';
import { QrCode } from './QrCode';
import { isLocalhostUrl } from './qr';
import { RelayTest } from './RelayTest';
import {
  ArrowLeftIcon,
  CopyIcon,
  NextIcon,
  PlayIcon,
  PrevIcon,
  QrIcon,
  SoundIcon,
  StopIcon,
  TapIcon,
  UsersIcon,
  WifiIcon,
} from './icons';

const hostPerfNow = () => performance.now();

interface Props {
  config: SessionConfig;
  setlist: Setlist | null;
  player: ClickPlayer;
  audioReady: boolean;
  onEnableAudio: () => Promise<boolean>;
  onExit: () => void;
  onPlaybackState: (summary: HostPlaybackSummary) => void;
  clientUrl: string;
  volume: number;
  onVolume: (volume: number) => void;
  clickSound: ClickSound;
  onClickSound: (sound: ClickSound) => void;
}

export function HostStage({
  config,
  setlist,
  player,
  audioReady,
  onEnableAudio,
  onExit,
  onPlaybackState,
  clientUrl,
  volume,
  onVolume,
  clickSound,
  onClickSound,
}: Props) {
  const [engine] = useState(() => {
    const instance = new HostEngine({
      roomCode: config.roomCode,
      hostName: config.hostName,
      now: hostPerfNow,
    });
    // Seed before the first paint so the stage never flashes an empty state.
    if (setlist && setlist.songs.length > 0) {
      instance.setSetlists([setlist]);
      instance.startSetlist(setlist.id, 0);
    } else {
      instance.startFree({
        bpm: 120,
        timeSignature: { numerator: 4, denominator: 4 },
        subdivision: 1,
        countInBars: 1,
      });
    }
    instance.stop();
    return instance;
  });
  const [transport] = useState(() => createHostTransport(config));
  const [session] = useState(() => new HostSession(engine, transport));
  const scheduler = useMemo(
    () => new MetronomeEngine({ player, hostNow: hostPerfNow }),
    [player],
  );
  const snapshot = useSyncExternalStore(
    useCallback((listener) => engine.subscribe(listener), [engine]),
    useCallback(() => engine.getSnapshot(), [engine]),
  );
  const hostState = useSyncExternalStore(
    useCallback((listener) => session.subscribe(listener), [session]),
    useCallback(() => session.getState(), [session]),
  );
  const clock = useStageClock(snapshot, hostPerfNow);
  const nativeHost = isNativeHost();
  const nativeKeyRef = useRef('');
  const nativeConfigRef = useRef('');
  const [stageMode, setStageMode] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [showTest, setShowTest] = useState(false);
  const [toast, setToast] = useState('');
  const [tapPulse, setTapPulse] = useState(0);
  const tapsRef = useRef<number[]>([]);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    session.start();
    // Android hosts use the foreground native engine so the click survives
    // screen-off; the Web Audio scheduler is only for browsers.
    const flushTimer = nativeHost ? null : setInterval(() => scheduler.flush(), 25);
    return () => {
      if (flushTimer) clearInterval(flushTimer);
      scheduler.dispose();
      session.stop();
    };
  }, [scheduler, session, nativeHost]);

  useEffect(() => {
    if (!nativeHost) scheduler.setSnapshot(snapshot);
  }, [scheduler, snapshot, nativeHost]);

  useEffect(() => {
    onPlaybackState({
      roomCode: config.roomCode,
      songTitle: snapshot.song?.title ?? 'Free play',
      bpm: snapshot.song?.bpm ?? 0,
      playing: snapshot.transport === 'playing',
      phase: snapshot.phase,
    });
  }, [
    config.roomCode,
    onPlaybackState,
    snapshot.song?.id,
    snapshot.song?.title,
    snapshot.song?.bpm,
    snapshot.transport,
    snapshot.phase,
  ]);

  useEffect(() => {
    if (!nativeHost) return;

    const song = snapshot.song;
    if (snapshot.transport !== 'playing' || !song) {
      nativeKeyRef.current = '';
      nativeConfigRef.current = '';
      void stopNativeMetronome();
      return;
    }

    const tickMs = tickDurationMs(song.bpm, song.timeSignature.denominator, song.subdivision);
    const now = hostPerfNow();
    const preRoll = countInTicks(
      song.countInBars,
      song.timeSignature.numerator,
      song.subdivision,
    );
    const firstTick = -preRoll;
    const anchor = snapshot.anchor;
    let startTick = firstTick;
    let startDelayMs = 0;
    if (anchor) {
      const current = tickAt(anchor, tickMs, now);
      startTick = Math.max(firstTick, Math.ceil(current - 0.001));
      // Allow a tick that just passed to play immediately instead of losing
      // the downbeat to a few milliseconds of plugin latency.
      if (startTick > firstTick) {
        const previousAt = tickTime(anchor, tickMs, startTick - 1);
        if (previousAt >= now - 60) startTick -= 1;
      }
      startDelayMs = Math.max(0, tickTime(anchor, tickMs, startTick) - now);
    }

    const baseConfig = {
      bpm: song.bpm,
      beatsPerBar: song.timeSignature.numerator,
      subdivision: song.subdivision,
      denominator: song.timeSignature.denominator,
      // Background playback keeps the current tempo until the host engine
      // advances (which happens when the app is foreground again).
      totalTicks: -1,
      volume,
      sound: clickSound,
      title: song.title,
    };
    // An anchor change is a live BPM/meter/subdivision re-anchor. Restart the
    // native engine at the new grid so the host speaker cannot drift from the
    // snapshot that clients are following.
    const sessionKey = `${song.id}:${snapshot.startedAt ?? 0}:${snapshot.anchor?.hostTime ?? 0}:${snapshot.anchor?.tick ?? 0}`;

    if (sessionKey !== nativeKeyRef.current) {
      nativeKeyRef.current = sessionKey;
      nativeConfigRef.current = JSON.stringify(baseConfig);
      void startNativeMetronome({ ...baseConfig, startTick, startDelayMs });
    } else {
      const configKey = JSON.stringify(baseConfig);
      if (configKey !== nativeConfigRef.current) {
        nativeConfigRef.current = configKey;
        void updateNativeMetronome({ ...baseConfig, startTick: 0, startDelayMs: 0 });
      }
    }
  }, [nativeHost, snapshot, volume, clickSound]);

  useEffect(() => {
    return () => {
      void stopNativeMetronome();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 1800);
  }, []);

  const copy = useCallback(
    async (text: string, message: string) => {
      try {
        await navigator.clipboard.writeText(text);
        notify(message);
      } catch {
        notify('Copy failed — select the code manually');
      }
    },
    [notify],
  );

  const ensureAudio = useCallback(async () => {
    if (player.ready) return true;
    return onEnableAudio();
  }, [onEnableAudio, player]);

  const toggleTransport = useCallback(async () => {
    if (snapshot.transport === 'playing') {
      engine.stop();
      return;
    }
    await ensureAudio();
    engine.restart();
  }, [engine, ensureAudio, snapshot.transport]);

  const tapTempo = useCallback(() => {
    const now = performance.now();
    const taps = [...tapsRef.current.filter((time) => now - time < 3000), now].slice(-7);
    tapsRef.current = taps;
    setTapPulse((value) => value + 1);
    if (taps.length < 2) return;
    const intervals = taps.slice(1).map((time, index) => time - taps[index]);
    const sorted = [...intervals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median > 0) engine.setBpm(60000 / median);
  }, [engine]);

  const goNext = useCallback(() => {
    void ensureAudio().then(() => engine.next());
  }, [engine, ensureAudio]);

  const goPrev = useCallback(() => {
    void ensureAudio().then(() => engine.previous());
  }, [engine, ensureAudio]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.code === 'Space') {
        event.preventDefault();
        void toggleTransport();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key.toLowerCase() === 't') {
        event.preventDefault();
        tapTempo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev, tapTempo, toggleTransport]);

  const song = snapshot.song;
  if (!song) {
    return (
      <div className="stage stage-empty">
        <button className="ghost-button" onClick={onExit}>
          <ArrowLeftIcon size={18} /> Back
        </button>
        <p>Add at least one song to this setlist before hosting.</p>
      </div>
    );
  }

  const isPlaying = snapshot.transport === 'playing';
  const nextSong =
    setlist && snapshot.songIndex + 1 < setlist.songs.length
      ? setlist.songs[snapshot.songIndex + 1]
      : null;

  return (
    <div className={`stage ${stageMode ? 'stage-mode' : ''}`}>
      <header className="stage-top">
        <div className="stage-top-left">
          <button
            className="icon-button"
            onClick={onExit}
            aria-label="Minimise host stage"
            title="Back — the click keeps playing"
          >
            <ArrowLeftIcon size={20} />
          </button>
          <div className="room-badge">
            <span className="room-label">ROOM</span>
            <button
              className="room-value"
              onClick={() => void copy(config.roomCode, 'Room code copied')}
              title="Copy room code"
            >
              {config.roomCode}
            </button>
            <button
              className="mini-copy"
              onClick={() => void copy(config.roomCode, 'Room code copied')}
              aria-label="Copy room code"
            >
              <CopyIcon size={14} />
            </button>
          </div>
          <StatusPill state={hostState.connection} kind={config.transport} />
        </div>
        <div className="stage-top-right">
          <span className="client-count" title={`${hostState.clients.length} bandmates connected`}>
            <UsersIcon size={16} />
            {hostState.clients.length}
          </span>
          <button
            className="ghost-button compact invite-button"
            onClick={() => setShowQr(true)}
            aria-label="Invite bandmates"
          >
            <QrIcon size={16} />
            <span className="invite-label">Invite</span>
          </button>
          <button
            className={`stage-toggle ${stageMode ? 'active' : ''}`}
            onClick={() => setStageMode((value) => !value)}
            aria-pressed={stageMode}
          >
            {stageMode ? 'Exit stage' : 'Stage mode'}
          </button>
        </div>
      </header>

      {!audioReady && !nativeHost && (
        <div className="audio-banner">
          <SoundIcon size={18} />
          <span>Click audio is blocked by the browser until you enable it.</span>
          <button className="text-button strong" onClick={() => void onEnableAudio()}>
            Enable audio
          </button>
        </div>
      )}

      {hostState.clients.length === 0 && (
        <div className="host-setup-strip">
          <span className="setup-dot" aria-hidden />
          <span>No bandmates connected yet.</span>
          <button className="text-button strong" onClick={() => setShowQr(true)}>
            Invite
          </button>
          <button className="text-button" onClick={() => setShowTest(true)}>
            Test this room
          </button>
        </div>
      )}

      <div className="stage-body">
        <main className="stage-main">
          {snapshot.phase === 'resting' && (
            <div className="phase-banner resting">
              <div>
                <span className="banner-kicker">Rest — auto advance</span>
                <strong className="banner-count">{clock.restSeconds ?? 0}s</strong>
                {nextSong && <p>Up next: {nextSong.title} · {nextSong.bpm} BPM</p>}
              </div>
              <div className="banner-actions">
                <button className="secondary-button" onClick={goNext}>
                  Start next now
                </button>
                <button className="text-button" onClick={() => engine.setTransitionMode('hold')}>
                  Hold for cue
                </button>
              </div>
            </div>
          )}

          {snapshot.phase === 'finished' && (
            <div className="phase-banner finished">
              <div>
                <span className="banner-kicker">Set complete</span>
                <strong className="banner-count">That's a wrap</strong>
                <p>Restart the set, or stay on this song for an encore.</p>
              </div>
              <div className="banner-actions">
                <button className="secondary-button" onClick={() => engine.jumpTo(0)}>
                  Restart set
                </button>
                <button className="text-button" onClick={onExit}>
                  Leave stage
                </button>
              </div>
            </div>
          )}

          {snapshot.phase === 'countin' && (
            <div className="countin-strip" aria-live="polite">
              <span className="countin-label">Count in</span>
              <span className="countin-number" key={clock.countInBeat}>
                {clock.countInBeat}
              </span>
              <span className="countin-tail">
                {clock.countInBeat <= 1 ? 'downbeat next' : 'beats to downbeat'}
              </span>
              <span className="countin-pips" aria-hidden="true">
                {Array.from({ length: song.timeSignature.numerator }, (_, index) => (
                  <i
                    key={index}
                    className={
                      index <
                      ((clock.countInBeat - 1) % song.timeSignature.numerator) + 1
                        ? 'lit'
                        : ''
                    }
                  />
                ))}
              </span>
            </div>
          )}

          <div className="song-header">
            <div className="song-header-main">
              <p className="kicker">
                {snapshot.mode === 'setlist'
                  ? `Song ${snapshot.songIndex + 1} of ${snapshot.setlistLength} · ${snapshot.setlistName}`
                  : 'Free play · no setlist'}
              </p>
              <h1>{song.title}</h1>
              {song.artist && <p className="song-artist">{song.artist}</p>}
            </div>
            <div className="song-header-side">
              {snapshot.mode === 'setlist' && (
                <div className="song-position">
                  <span>{String(snapshot.songIndex + 1).padStart(2, '0')}</span>
                  <small>/ {String(snapshot.setlistLength).padStart(2, '0')}</small>
                </div>
              )}
              <PhaseChip snapshot={snapshot} clock={clock} />
            </div>
          </div>

          <SongMeta song={song} />

          <section className="tempo-stage" aria-label="Tempo">
            <div className="nudge-column">
              <button className="nudge" onClick={() => engine.nudgeBpm(-1)} aria-label="Decrease tempo by 1 BPM">
                −1
              </button>
              <button className="nudge" onClick={() => engine.nudgeBpm(-5)} aria-label="Decrease tempo by 5 BPM">
                −5
              </button>
            </div>
            <BpmReadout bpm={song.bpm} progress={clock.progress} running={isPlaying} />
            <div className="nudge-column">
              <button className="nudge" onClick={() => engine.nudgeBpm(1)} aria-label="Increase tempo by 1 BPM">
                +1
              </button>
              <button className="nudge" onClick={() => engine.nudgeBpm(5)} aria-label="Increase tempo by 5 BPM">
                +5
              </button>
            </div>
          </section>

          <div className="readout-row">
            <BeatGrid song={song} clock={clock} />
            <div className="readout-meta">
              {clock.barsLeft !== null && <span className="readout-chip">{clock.barsLeft} bars left</span>}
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
                onClick={goPrev}
                aria-label="Previous song"
                disabled={snapshot.mode !== 'setlist'}
              >
                <PrevIcon size={22} />
                <span>Prev</span>
              </button>
            </div>
            <button
              className={`transport-primary ${isPlaying ? 'playing' : ''}`}
              onClick={() => void toggleTransport()}
            >
              {isPlaying ? <StopIcon size={26} /> : <PlayIcon size={26} />}
              <span>{isPlaying ? 'Stop' : 'Start click'}</span>
            </button>
            <div className="transport-group">
              <button
                className="transport-button"
                onClick={goNext}
                aria-label="Next song"
                disabled={snapshot.mode !== 'setlist'}
              >
                <NextIcon size={22} />
                <span>Next</span>
              </button>
              <button className="transport-button tap" onClick={tapTempo} aria-label="Tap tempo">
                <TapIcon size={22} />
                <span>Tap</span>
                <i key={tapPulse} className="tap-flash" aria-hidden="true" />
              </button>
              {song.lengthBars !== null && (
                <button className="transport-button extend" onClick={() => engine.extendBars(4)}>
                  <span className="extend-value">+4</span>
                  <span>bars</span>
                </button>
              )}
            </div>
          </div>

          <p className="keyboard-hint">
            <kbd>Space</kbd> start / stop · <kbd>←</kbd><kbd>→</kbd> songs · <kbd>T</kbd> tap
          </p>
        </main>

        {!stageMode && (
          <aside className="stage-side">
            {setlist && (
              <section className="side-section rail-section">
                <div className="side-heading">
                  <h2>Setlist</h2>
                  <span>{setlist.name}</span>
                </div>
                <ol className="setlist-rail">
                  {setlist.songs.map((item, index) => {
                    const active = index === snapshot.songIndex;
                    return (
                      <li key={item.id} className={active ? 'active' : ''}>
                        <button onClick={() => void ensureAudio().then(() => engine.jumpTo(index))}>
                          <span className="rail-index">{String(index + 1).padStart(2, '0')}</span>
                          <span className="rail-main">
                            <strong>{item.title}</strong>
                            <em>
                              {item.bpm} BPM · {item.timeSignature.numerator}/{item.timeSignature.denominator}
                            </em>
                          </span>
                          {active && <span className="rail-now">NOW</span>}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}

            <section className="side-section">
              <div className="side-heading">
                <h2>Tempo & meter</h2>
              </div>
              <div className="control-grid">
                <label>
                  <span>BPM</span>
                  <NumberField
                    value={song.bpm}
                    min={30}
                    max={300}
                    onCommit={(value) => value !== null && engine.setBpm(value)}
                  />
                </label>
                <div className="control-field">
                  <span>Count-in</span>
                  <Dropdown
                    value={String(song.countInBars)}
                    ariaLabel="Count-in bars"
                    onChange={(value) => engine.setCountInBars(Number(value))}
                    options={[0, 1, 2, 3, 4].map((bars) => ({
                      value: String(bars),
                      label: bars === 0 ? 'None' : `${bars} bar${bars > 1 ? 's' : ''}`,
                    }))}
                  />
                </div>
              </div>

              <span className="field-label small">Time signature</span>
              <div className="signature-row">
                <Dropdown
                  value={String(song.timeSignature.numerator)}
                  ariaLabel="Time signature numerator"
                  onChange={(value) =>
                    engine.setTimeSignature({
                      numerator: Number(value),
                      denominator: song.timeSignature.denominator,
                    })
                  }
                  options={Array.from({ length: 16 }, (_, index) => ({
                    value: String(index + 1),
                    label: String(index + 1),
                  }))}
                />
                <span className="slash">/</span>
                <Dropdown
                  value={String(song.timeSignature.denominator)}
                  ariaLabel="Time signature denominator"
                  onChange={(value) =>
                    engine.setTimeSignature({
                      numerator: song.timeSignature.numerator,
                      denominator: Number(value) === 8 ? 8 : 4,
                    })
                  }
                  options={[
                    { value: '4', label: '4' },
                    { value: '8', label: '8' },
                  ]}
                />
                <div className="preset-row">
                  {[
                    { numerator: 4, denominator: 4 },
                    { numerator: 3, denominator: 4 },
                    { numerator: 6, denominator: 8 },
                    { numerator: 7, denominator: 8 },
                  ].map((preset) => (
                    <button
                      key={`${preset.numerator}/${preset.denominator}`}
                      className={
                        song.timeSignature.numerator === preset.numerator &&
                        song.timeSignature.denominator === preset.denominator
                          ? 'active'
                          : ''
                      }
                      onClick={() =>
                        engine.setTimeSignature({
                          numerator: preset.numerator,
                          denominator: preset.denominator === 8 ? 8 : 4,
                        })
                      }
                    >
                      {preset.numerator}/{preset.denominator}
                    </button>
                  ))}
                </div>
              </div>

              <span className="field-label small">Subdivision</span>
              <div className="segmented subdivision">
                {([1, 2, 3, 4] as Subdivision[]).map((value) => (
                  <button
                    key={value}
                    className={song.subdivision === value ? 'active' : ''}
                    onClick={() => engine.setSubdivision(value)}
                    title={subdivisionLabel(value)}
                  >
                    {value === 1 ? '¼' : value === 2 ? '⅛' : value === 3 ? '⅛T' : '1/16'}
                  </button>
                ))}
              </div>
            </section>

            {setlist && (
              <section className="side-section">
                <div className="side-heading">
                  <h2>Transition</h2>
                </div>
                <div className="segmented">
                  <button
                    className={snapshot.transition?.mode === 'hold' ? 'active' : ''}
                    onClick={() => engine.setTransitionMode('hold')}
                  >
                    Hold for cue
                  </button>
                  <button
                    className={snapshot.transition?.mode === 'auto' ? 'active' : ''}
                    onClick={() => engine.setTransitionMode('auto')}
                  >
                    Auto advance
                  </button>
                </div>
                <div className="control-grid">
                  <label>
                    <span>Gap (s)</span>
                    <NumberField
                      value={snapshot.transition?.gapSeconds ?? 0}
                      min={0}
                      max={60}
                      step={0.5}
                      onCommit={(value) => engine.setGapSeconds(value ?? 0)}
                    />
                  </label>
                  <label className="check-field">
                    <input
                      type="checkbox"
                      checked={snapshot.transition?.countInOnAdvance ?? false}
                      onChange={(event) => engine.setCountInOnAdvance(event.target.checked)}
                    />
                    <span>Count-in on advance</span>
                  </label>
                </div>
                <p className="field-help">Live changes don't overwrite the saved setlist.</p>
              </section>
            )}

            <section className="side-section">
              <div className="side-heading">
                <h2>Output</h2>
              </div>
              <div className="tone-field">
                <span>Click tone · this device</span>
                <Dropdown
                  value={clickSound}
                  ariaLabel="Click tone"
                  compact
                  onChange={(value) => onClickSound(value as ClickSound)}
                  options={CLICK_SOUND_OPTIONS.map((option) => ({
                    value: option.id,
                    label: option.label,
                  }))}
                />
              </div>
              <label className="volume-field">
                <SoundIcon size={18} />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(event) => onVolume(Number(event.target.value))}
                  aria-label="Click volume"
                />
              </label>
              <div className="side-actions">
                <button className="secondary-button" onClick={() => void copy(clientUrl, 'Join link copied')}>
                  <CopyIcon size={16} />
                  Copy join link
                </button>
                <button className="secondary-button" onClick={() => setShowQr(true)}>
                  <QrIcon size={16} />
                  Show QR
                </button>
                <button className="secondary-button" onClick={() => setShowTest(true)}>
                  <WifiIcon size={16} />
                  Test connection
                </button>
              </div>
              <p className="field-help">
                {config.transport === 'lan'
                  ? `Relay: ${config.relayUrl || 'auto'}`
                  : 'Same-device demo channel. Switch to LAN to invite other phones.'}
              </p>
              <div className="client-list">
                {hostState.clients.length === 0 ? (
                  <p className="empty-clients">No bandmates connected yet.</p>
                ) : (
                  hostState.clients.map((client) => (
                    <span className="client-chip" key={client.id}>
                      <span className="client-avatar">{client.name.slice(0, 1).toUpperCase()}</span>
                      {client.name}
                    </span>
                  ))
                )}
              </div>
            </section>
          </aside>
        )}
      </div>

      {showQr && (
        <div
          className="pairing-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pairing-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) setShowQr(false);
          }}
        >
          <div className="pairing-card">
            <div className="pairing-head">
              <div>
                <p className="eyebrow">Join the room</p>
                <h2 id="pairing-title">Point a phone camera here</h2>
              </div>
              <button className="icon-button" onClick={() => setShowQr(false)} aria-label="Close QR code">
                ×
              </button>
            </div>
            <div className="qr-frame">
              <QrCode value={clientUrl} size={240} label={`Join room ${config.roomCode}`} />
            </div>
            <p className="pairing-code">
              Room <strong>{config.roomCode}</strong>
            </p>
            <code className="pairing-link">{decodeURIComponent(clientUrl)}</code>
            {config.transport === 'lan' ? (
              <>
                <p className="field-help">
                  Everyone on the same Wi-Fi or hotspot scans this with their phone camera — no internet needed.
                </p>
                {isLocalhostUrl(clientUrl) && (
                  <p className="field-help warn">
                    This link points at localhost, so phones can’t open it. Enter the relay’s LAN
                    address (ws://&lt;host-ip&gt;:8787) on the home screen before sharing.
                  </p>
                )}
              </>
            ) : (
              <p className="field-help warn">
                This room uses the same-device channel. Switch the host to Wi-Fi / hotspot to invite other
                phones.
              </p>
            )}
            <div className="pairing-actions">
              <button
                className="secondary-button"
                onClick={() => void copy(clientUrl, 'Join link copied')}
              >
                <CopyIcon size={16} />
                Copy join link
              </button>
              <button
                className="secondary-button"
                onClick={() => {
                  setShowQr(false);
                  setShowTest(true);
                }}
              >
                <WifiIcon size={16} />
                Test connection
              </button>
            </div>
          </div>
        </div>
      )}

      {showTest && <RelayTest config={config} onClose={() => setShowTest(false)} />}

      <div className={`toast ${toast ? 'show' : ''}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  );
}

function StatusPill({ state, kind }: { state: ConnectionState; kind: 'local' | 'lan' }) {
  const label: Record<ConnectionState, string> = {
    idle: 'Offline',
    connecting: 'Connecting',
    connected: kind === 'lan' ? 'LAN live' : 'Local live',
    reconnecting: 'Reconnecting',
    error: 'Connection error',
  };
  return (
    <span className={`status-pill ${state}`}>
      <span className="status-dot" />
      {label[state]}
    </span>
  );
}
