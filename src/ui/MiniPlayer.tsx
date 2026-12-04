import type { HostPlaybackSummary } from '../App';
import { ChevronIcon, StopIcon } from './icons';

interface Props {
  summary: HostPlaybackSummary;
  onOpen: () => void;
  onStop: () => void;
}

/** Spotify-style docked host player; the click keeps running while this is shown. */
export function MiniPlayer({ summary, onOpen, onStop }: Props) {
  const status = summary.playing ? `${summary.bpm} BPM · Room ${summary.roomCode}` : 'Paused';
  return (
    <div className={`mini-player ${summary.playing ? 'is-playing' : ''}`}>
      <button className="mini-player-main" onClick={onOpen} aria-label="Open host stage">
        <span className={`mini-dot ${summary.playing ? 'live' : ''}`} aria-hidden />
        <div>
          <strong>{summary.songTitle}</strong>
          <span>{status}</span>
        </div>
        <ChevronIcon size={18} />
      </button>
      <button className="mini-stop" onClick={onStop} aria-label="Stop metronome session">
        <StopIcon size={18} />
      </button>
    </div>
  );
}
