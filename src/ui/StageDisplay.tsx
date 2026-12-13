import type { CSSProperties } from 'react';
import type { RoomSnapshot, Song } from '../core/types';
import { formatBpm } from '../core/timing';
import type { StageClock } from './useStageClock';

export function subdivisionLabel(subdivision: Song['subdivision']): string {
  switch (subdivision) {
    case 2:
      return 'Eighths';
    case 3:
      return 'Eighth triplets';
    case 4:
      return 'Sixteenths';
    default:
      return 'Quarters';
  }
}

export function signatureLabel(song: Song | null): string {
  return song ? `${song.timeSignature.numerator}/${song.timeSignature.denominator}` : '—';
}

export function tempoName(bpm: number): string {
  if (bpm < 40) return 'Largo';
  if (bpm < 60) return 'Larghetto';
  if (bpm < 76) return 'Adagio';
  if (bpm < 108) return 'Andante';
  if (bpm < 120) return 'Moderato';
  if (bpm < 156) return 'Allegro';
  if (bpm < 176) return 'Vivace';
  return 'Presto';
}

export function BpmReadout({
  bpm,
  progress,
  running,
  compact = false,
}: {
  bpm: number;
  progress: number;
  running: boolean;
  compact?: boolean;
}) {
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  return (
    <div
      className={`bpm-readout bpm-dial-readout ${compact ? 'compact' : ''}`}
      aria-label={`${formatBpm(bpm)} beats per minute`}
    >
      <div className="bpm-dial-shell">
        <svg className="bpm-dial-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="bpm-dial-track" cx="50" cy="50" r={radius} />
          <circle
            className="bpm-dial-progress"
            cx="50"
            cy="50"
            r={radius}
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - (running ? progress : 0))}
          />
        </svg>
        <span className="bpm-dial-ticks" aria-hidden="true" />
        <span className="bpm-dial-marker" aria-hidden="true" />
        <div className="bpm-dial-inner">
          <div className="bpm-value">
            <span className="bpm-number">{formatBpm(bpm)}</span>
          </div>
          <span className="bpm-dial-label">
            <span className="bpm-unit">BPM</span>
            <span className="bpm-tempo-name">{tempoName(bpm)}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

export function BeatGrid({ song, clock }: { song: Song; clock: StageClock }) {
  const beats = Array.from({ length: song.timeSignature.numerator }, (_, index) => index);
  const activeBeat = clock.beatInBar;
  return (
    <div
      className={`beat-grid ${clock.phase === 'resting' || !clock.running ? 'is-muted' : ''}`}
      style={{ '--beat-count': beats.length } as CSSProperties}
      aria-hidden="true"
    >
      {beats.map((beat) => {
        const active = clock.running && beat === activeBeat;
        return (
          <div
            key={beat}
            className={`beat-cell ${beat === 0 ? 'downbeat' : ''} ${active ? 'active' : ''}`}
          >
            <span className="beat-dot" />
            {active && song.subdivision > 1 && (
              <span className="sub-dots">
                {Array.from({ length: song.subdivision }, (_, index) => (
                  <i
                    key={index}
                    className={index === clock.subdivisionOffset ? 'on' : ''}
                  />
                ))}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PhaseChip({ snapshot, clock }: { snapshot: RoomSnapshot; clock: StageClock }) {
  const label =
    snapshot.transport === 'stopped' && snapshot.phase === 'idle'
      ? 'Ready'
      : snapshot.phase === 'countin'
        ? 'Count in'
        : snapshot.phase === 'playing'
          ? 'Live'
          : snapshot.phase === 'resting'
            ? 'Rest'
            : snapshot.phase === 'finished'
              ? 'Set complete'
              : 'Idle';
  return (
    <span className={`phase-chip phase-${snapshot.phase}`}>
      <span className="phase-dot" />
      {label}
      {snapshot.phase === 'countin' && (
        <strong className="phase-count">{clock.countInBeat}</strong>
      )}
    </span>
  );
}

export function SongMeta({ song }: { song: Song }) {
  return (
    <p className="song-meta">
      <span>{signatureLabel(song)}</span>
      <span className="dot-sep" />
      <span>{subdivisionLabel(song.subdivision)}</span>
      <span className="dot-sep" />
      <span>{song.lengthBars === null ? 'Open length' : `${song.lengthBars} bars`}</span>
      {song.countInBars > 0 && (
        <>
          <span className="dot-sep" />
          <span>{song.countInBars}-bar count-in</span>
        </>
      )}
    </p>
  );
}
