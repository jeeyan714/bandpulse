import { useEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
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

const MIN_BPM = 30;
const MAX_BPM = 300;
const ARC_START = 225;
const ARC_SWEEP = 270;

function clampAngleToArc(angle: number): number {
  let value = ((angle % 360) + 360) % 360;
  if (value < ARC_START) value += 360;
  if (value > ARC_START + ARC_SWEEP) {
    const toEnd = value - (ARC_START + ARC_SWEEP);
    const toStart = ARC_START + 360 - value;
    value = toStart < toEnd ? ARC_START : ARC_START + ARC_SWEEP;
  }
  return value;
}

function bpmFromAngle(angle: number): number {
  const clamped = clampAngleToArc(angle);
  const fraction = (clamped - ARC_START) / ARC_SWEEP;
  return Math.round(MIN_BPM + Math.min(1, Math.max(0, fraction)) * (MAX_BPM - MIN_BPM));
}

function angleForBpm(bpm: number): number {
  const fraction = (bpm - MIN_BPM) / (MAX_BPM - MIN_BPM);
  return ARC_START + Math.min(1, Math.max(0, fraction)) * ARC_SWEEP;
}

function polar(angle: number, radius = 46) {
  const radians = (angle * Math.PI) / 180;
  return {
    x: 50 + radius * Math.sin(radians),
    y: 50 - radius * Math.cos(radians),
  };
}

function arcPath(startAngle: number, endAngle: number, radius = 46): string {
  const start = polar(startAngle, radius);
  const end = polar(endAngle, radius);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function BpmReadout({
  bpm,
  progress,
  running,
  compact = false,
  subdivision = 1,
  subdivisionOffset = 0,
  onBpmChange,
}: {
  bpm: number;
  progress: number;
  running: boolean;
  compact?: boolean;
  subdivision?: number;
  subdivisionOffset?: number;
  onBpmChange?: (bpm: number) => void;
}) {
  const editable = Boolean(onBpmChange);
  const [draft, setDraft] = useState<number | null>(null);
  const draftRef = useRef<number | null>(null);
  const shownBpm = draft ?? bpm;
  const beatProgress = running
    ? Math.min(1, (subdivisionOffset + progress) / Math.max(1, subdivision))
    : 0;
  const pulse = running ? Math.max(0, 1 - beatProgress * 2.4) : 0;
  const knob = polar(angleForBpm(shownBpm));
  const ticks = Array.from({ length: 10 }, (_, index) => polar(ARC_START + index * 30, 43));

  useEffect(() => {
    return () => {
      draftRef.current = null;
    };
  }, []);

  const updateFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!editable) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
    const next = bpmFromAngle(angle);
    draftRef.current = next;
    setDraft(next);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!editable) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    updateFromPointer(event);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!editable || draftRef.current === null) return;
    event.preventDefault();
    updateFromPointer(event);
  };

  const commitDraft = () => {
    const value = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (value !== null && value !== bpm) onBpmChange?.(value);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    commitDraft();
    // Touch and mouse adjustment should not leave a permanent focus ring on
    // the dial; keyboard users still get :focus-visible.
    event.currentTarget.blur();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!editable) return;
    const step = event.shiftKey ? 5 : 1;
    let next: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') next = bpm + step;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') next = bpm - step;
    else if (event.key === 'PageUp') next = bpm + 5;
    else if (event.key === 'PageDown') next = bpm - 5;
    else if (event.key === 'Home') next = MIN_BPM;
    else if (event.key === 'End') next = MAX_BPM;
    if (next === null) return;
    event.preventDefault();
    onBpmChange?.(Math.min(MAX_BPM, Math.max(MIN_BPM, next)));
  };

  return (
    <div
      className={`bpm-readout bpm-dial-readout ${compact ? 'compact' : ''} ${editable ? 'editable' : 'readonly'}`}
      aria-label={`${formatBpm(shownBpm)} beats per minute`}
    >
      <div
        className="bpm-dial-shell"
        role={editable ? 'slider' : 'img'}
        tabIndex={editable ? 0 : undefined}
        aria-valuemin={editable ? MIN_BPM : undefined}
        aria-valuemax={editable ? MAX_BPM : undefined}
        aria-valuenow={editable ? shownBpm : undefined}
        aria-valuetext={editable ? `${formatBpm(shownBpm)} BPM, ${tempoName(shownBpm)}` : undefined}
        aria-label={editable ? 'Tempo dial' : `${formatBpm(shownBpm)} beats per minute`}
        title={editable ? 'Drag the dial to set tempo' : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={commitDraft}
        onKeyDown={handleKeyDown}
      >
        <svg className="bpm-dial-ring" viewBox="0 0 100 100" aria-hidden="true">
          <path className="bpm-dial-track" d={arcPath(ARC_START, ARC_START + ARC_SWEEP)} />
          {ticks.map((tick, index) => (
            <circle
              className={`bpm-dial-tick ${index % 3 === 0 ? 'major' : ''}`}
              key={index}
              cx={tick.x}
              cy={tick.y}
              r={index % 3 === 0 ? 0.9 : 0.5}
            />
          ))}
          <circle
            className="bpm-dial-knob-halo"
            cx={knob.x}
            cy={knob.y}
            r={5 + pulse * 10}
            style={{ opacity: 0.18 + pulse * 0.55 }}
          />
          <circle
            className="bpm-dial-knob"
            cx={knob.x}
            cy={knob.y}
            r={4.4}
            style={{ opacity: running ? 0.7 + pulse * 0.3 : 0.9 }}
          />
        </svg>
        <div className="bpm-dial-inner">
          <div className="bpm-value">
            <span className="bpm-number">{formatBpm(shownBpm)}</span>
          </div>
          <span className="bpm-dial-label">
            <span className="bpm-unit">BPM</span>
            <span className="bpm-tempo-name">{tempoName(shownBpm)}</span>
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
