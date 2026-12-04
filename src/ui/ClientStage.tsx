import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { SessionConfig } from '../App';
import type { ClickPlayer } from '../core/audio/click-player';
import { ClientSession } from '../core/session/client-session';
import type { ConnectionState } from '../core/sync/protocol';
import {
  CLICK_SOUND_OPTIONS,
  type ClickSound,
  type ThemeMode,
} from '../core/types';
import { createClientTransport } from './transports';
import { useStageClock } from './useStageClock';
import { BpmReadout, BeatGrid, PhaseChip, SongMeta } from './StageDisplay';
import { ThemeToggle } from './ThemeToggle';
import {
  ArrowLeftIcon,
  SoundIcon,
  UsersIcon,
  WifiIcon,
} from './icons';

interface Props {
  config: SessionConfig;
  player: ClickPlayer;
  audioReady: boolean;
  onEnableAudio: () => Promise<boolean>;
  onExit: () => void;
  clickSound: ClickSound;
  onClickSound: (sound: ClickSound) => void;
  volume: number;
  onVolume: (volume: number) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function ClientStage({
  config,
  player,
  audioReady,
  onEnableAudio,
  onExit,
  clickSound,
  onClickSound,
  volume,
  onVolume,
  theme,
  onToggleTheme,
}: Props) {
  const [transport] = useState(() => createClientTransport(config));
  const [session] = useState(() => new ClientSession(transport, player, config.name));
  const state = useSyncExternalStore(
    useCallback((listener) => session.subscribe(listener), [session]),
    useCallback(() => session.getState(), [session]),
  );
  const hostNow = useCallback(() => session.hostNow(), [session]);
  const clock = useStageClock(state.snapshot, hostNow);
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    session.start();
    return () => session.stop();
  }, [session]);

  const enable = async () => {
    setEnabling(true);
    await onEnableAudio();
    setEnabling(false);
  };

  const snapshot = state.snapshot;
  const song = snapshot?.song ?? null;
  const connection = state.connection;

  return (
    <div className="stage client-stage">
      <header className="stage-top">
        <div className="stage-top-left">
          <button className="icon-button" onClick={onExit} aria-label="Leave room">
            <ArrowLeftIcon size={20} />
          </button>
          <div className="room-badge">
            <span className="room-label">ROOM</span>
            <span className="room-value static">{config.roomCode}</span>
          </div>
          <span className={`status-pill ${connection}`}>
            <span className="status-dot" />
            {connectionLabel(connection, config.transport)}
          </span>
        </div>
        <div className="stage-top-right">
          <span className="host-name">
            <UsersIcon size={16} />
            {state.hostName || config.hostName || 'Host'}
          </span>
          <span className={`sync-pill ${state.metrics.quality > 0.7 ? 'good' : state.metrics.quality > 0.35 ? 'ok' : 'weak'}`}>
            <WifiIcon size={15} />
            {state.metrics.synced ? `${state.metrics.rttMs.toFixed(1)} ms` : 'Syncing'}
          </span>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </header>

      {!audioReady && (
        <div className="audio-banner client">
          <SoundIcon size={18} />
          <span>Tap enable audio to hear the click on this device.</span>
          <button className="primary-button small" onClick={() => void enable()} disabled={enabling}>
            {enabling ? 'Starting…' : 'Enable audio'}
          </button>
        </div>
      )}

      {state.stale && (
        <div className="audio-banner warn">
          <WifiIcon size={18} />
          <span>Host connection lost. Trying to reconnect — click playback is paused.</span>
        </div>
      )}

      {!snapshot ? (
        <main className="client-joining">
          <div className="joining-card">
            <span className="live-dot" />
            <p className="eyebrow">Joining room {config.roomCode}</p>
            <h1>Waiting for the host<span className="accent">…</span></h1>
            <p>
              Keep this tab open. Make sure this device is on the same Wi-Fi or hotspot as the host,
              and the room code matches.
            </p>
            <div className="joining-meta">
              <span>{config.transport === 'lan' ? 'LAN WebSocket' : 'Same-device channel'}</span>
              <span>{state.detail ?? 'Connecting'}</span>
            </div>
            <button className="secondary-button" onClick={onExit}>
              Back to join screen
            </button>
          </div>
        </main>
      ) : (
        <div className="stage-body client-body">
          <main className="stage-main">
            <div className="song-header">
              <div className="song-header-main">
                <p className="kicker">
                  {snapshot.mode === 'setlist'
                    ? `Song ${snapshot.songIndex + 1} of ${snapshot.setlistLength} · ${snapshot.setlistName}`
                    : 'Free play'}
                </p>
                <h1>{song?.title ?? 'Waiting for song'}</h1>
                {song?.artist && <p className="song-artist">{song.artist}</p>}
              </div>
              <div className="song-header-side">
                <PhaseChip snapshot={snapshot} clock={clock} />
              </div>
            </div>

            {song && <SongMeta song={song} />}

            {song && (
              <>
                <section className="tempo-stage readonly" aria-label="Tempo">
                  <BpmReadout
                    bpm={song.bpm}
                    progress={clock.progress}
                    running={snapshot.transport === 'playing'}
                    compact={false}
                  />
                </section>

                {snapshot.phase === 'countin' && (
                  <div className="countin-strip" aria-live="polite">
                    <span className="countin-label">Count in</span>
                    <span className="countin-number" key={clock.countInBeat}>
                      {clock.countInBeat}
                    </span>
                    <span className="countin-tail">beats to downbeat</span>
                  </div>
                )}

                <div className="readout-row">
                  <BeatGrid song={song} clock={clock} />
                  <div className="readout-meta">
                    {clock.barsLeft !== null && (
                      <span className="readout-chip">{clock.barsLeft} bars left</span>
                    )}
                    {snapshot.phase === 'resting' && (
                      <span className="readout-chip rest">
                        Next song in {clock.restSeconds ?? 0}s
                      </span>
                    )}
                    {snapshot.phase === 'finished' && (
                      <span className="readout-chip done">Set complete</span>
                    )}
                  </div>
                </div>

                <div className="client-lock">
                  <span className={`sync-state ${state.awaitingSync ? 'waiting' : 'locked'}`}>
                    <span className="status-dot" />
                    {state.awaitingSync ? 'Locking clock to host…' : 'Clock locked to host'}
                  </span>
                  <span
                    className="client-metrics"
                    title={`Estimated clock offset ${state.metrics.offsetMs >= 0 ? '+' : ''}${state.metrics.offsetMs.toFixed(1)} ms`}
                  >
                    RTT {state.metrics.rttMs.toFixed(1)} ms
                    {state.metrics.samples > 0 ? ` · ${state.metrics.samples} samples` : ''}
                  </span>
                </div>
              </>
            )}
          </main>
        </div>
      )}

      <footer className="client-footer">
        <span>Controls are locked to the host.</span>
        <div className="client-footer-actions">
          <label className="footer-tone">
            <span>Tone</span>
            <select
              value={clickSound}
              onChange={(event) => onClickSound(event.target.value as ClickSound)}
            >
              {CLICK_SOUND_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="footer-volume">
            <SoundIcon size={16} />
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
          <button className="text-button" onClick={onExit}>
            Leave room
          </button>
        </div>
      </footer>
    </div>
  );
}

function connectionLabel(state: ConnectionState, kind: 'local' | 'lan'): string {
  switch (state) {
    case 'connected':
      return kind === 'lan' ? 'LAN live' : 'Local live';
    case 'connecting':
      return 'Connecting';
    case 'reconnecting':
      return 'Reconnecting';
    case 'error':
      return 'Error';
    default:
      return 'Offline';
  }
}
