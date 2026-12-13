import {
  CLICK_SOUND_OPTIONS,
  type ClickSound,
  type Setlist,
  type Song,
  type Subdivision,
  type TransitionConfig,
} from '../core/types';
import { Dropdown } from './Dropdown';
import { NumberField } from './NumberField';
import { SoundIcon } from './icons';
import { subdivisionLabel } from './StageDisplay';

interface Props {
  song: Song;
  setlist: Setlist | null;
  songIndex: number;
  transition: TransitionConfig | null;
  volume: number;
  clickSound: ClickSound;
  onBpm: (value: number) => void;
  onCountIn: (bars: number) => void;
  onTimeSignature: (numerator: number, denominator: 4 | 8) => void;
  onSubdivision: (value: Subdivision) => void;
  onTransitionMode: (mode: 'hold' | 'auto') => void;
  onGap: (seconds: number) => void;
  onCountInOnAdvance: (value: boolean) => void;
  onTone: (sound: ClickSound) => void;
  onVolume: (volume: number) => void;
  onJump: (index: number) => void;
  hideSetlist?: boolean;
}

/**
 * The host's live controls, kept in one compact deck under the transport so
 * the stage fits on one screen without a separate side panel.
 */
export function StageControls({
  song,
  setlist,
  songIndex,
  transition,
  volume,
  clickSound,
  onBpm,
  onCountIn,
  onTimeSignature,
  onSubdivision,
  onTransitionMode,
  onGap,
  onCountInOnAdvance,
  onTone,
  onVolume,
  onJump,
  hideSetlist = false,
}: Props) {
  return (
    <section className="stage-console" aria-label="Live controls">
      <div className="console-group console-tempo">
        <span className="console-label">Tempo</span>
        <div className="console-row">
          <label className="console-field">
            <span>BPM</span>
            <NumberField
              value={song.bpm}
              min={30}
              max={300}
              onCommit={(value) => value !== null && onBpm(value)}
            />
          </label>
          <label className="console-field">
            <span>Count-in</span>
            <Dropdown
              value={String(song.countInBars)}
              ariaLabel="Count-in bars"
              compact
              onChange={(value) => onCountIn(Number(value))}
              options={[0, 1, 2, 3, 4].map((bars) => ({
                value: String(bars),
                label: bars === 0 ? 'None' : `${bars} bar${bars > 1 ? 's' : ''}`,
              }))}
            />
          </label>
        </div>
      </div>

      <div className="console-group console-meter">
        <span className="console-label">Meter</span>
        <div className="console-row">
          <div className="console-field">
            <span>Time signature</span>
            <div className="signature-inline">
              <Dropdown
                value={String(song.timeSignature.numerator)}
                ariaLabel="Time signature numerator"
                compact
                onChange={(value) =>
                  onTimeSignature(Number(value), song.timeSignature.denominator)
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
                compact
                onChange={(value) =>
                  onTimeSignature(song.timeSignature.numerator, Number(value) === 8 ? 8 : 4)
                }
                options={[
                  { value: '4', label: '4' },
                  { value: '8', label: '8' },
                ]}
              />
            </div>
          </div>
          <div className="console-field">
            <span>Subdivision</span>
            <div className="segmented subdivision">
              {([1, 2, 3, 4] as Subdivision[]).map((value) => (
                <button
                  key={value}
                  className={song.subdivision === value ? 'active' : ''}
                  aria-pressed={song.subdivision === value}
                  onClick={() => onSubdivision(value)}
                  title={subdivisionLabel(value)}
                >
                  {value === 1 ? '¼' : value === 2 ? '⅛' : value === 3 ? '⅛T' : '1/16'}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="preset-row console-presets">
          {[
            { numerator: 4, denominator: 4 as const },
            { numerator: 3, denominator: 4 as const },
            { numerator: 6, denominator: 8 as const },
            { numerator: 7, denominator: 8 as const },
          ].map((preset) => (
            <button
              key={`${preset.numerator}/${preset.denominator}`}
              className={
                song.timeSignature.numerator === preset.numerator &&
                song.timeSignature.denominator === preset.denominator
                  ? 'active'
                  : ''
              }
              onClick={() => onTimeSignature(preset.numerator, preset.denominator)}
            >
              {preset.numerator}/{preset.denominator}
            </button>
          ))}
        </div>
      </div>

      {!hideSetlist && setlist && (
        <div className="console-group console-set">
          <span className="console-label">Set</span>
          <div className="console-field">
            <span>Jump to song</span>
            <Dropdown
              value={String(songIndex)}
              ariaLabel="Jump to song"
              onChange={(value) => onJump(Number(value))}
              options={setlist.songs.map((item, index) => ({
                value: String(index),
                label: `${String(index + 1).padStart(2, '0')} · ${item.title}`,
              }))}
            />
          </div>
        </div>
      )}

      {!hideSetlist && setlist && transition && (
        <div className="console-group console-transition">
          <span className="console-label">Transition</span>
          <div className="console-row">
            <div className="console-field">
              <span>Mode</span>
              <Dropdown
                value={transition.mode}
                ariaLabel="Transition mode"
                compact
                onChange={(value) => onTransitionMode(value === 'auto' ? 'auto' : 'hold')}
                options={[
                  { value: 'hold', label: 'Hold for cue' },
                  { value: 'auto', label: 'Auto advance' },
                ]}
              />
            </div>
            <label className="console-field">
              <span>Gap (s)</span>
              <NumberField
                value={transition.gapSeconds}
                min={0}
                max={60}
                step={0.5}
                onCommit={(value) => onGap(value ?? 0)}
              />
            </label>
          </div>
          <label className="check-field console-check">
            <input
              type="checkbox"
              checked={transition.countInOnAdvance}
              onChange={(event) => onCountInOnAdvance(event.target.checked)}
            />
            <span>Count-in on advance</span>
          </label>
        </div>
      )}

      <div className="console-group console-output">
        <span className="console-label">Output</span>
        <div className="console-row">
          <div className="console-field tone-field">
            <span>Click tone</span>
            <Dropdown
              value={clickSound}
              ariaLabel="Click tone"
              compact
              onChange={(value) => onTone(value as ClickSound)}
              options={CLICK_SOUND_OPTIONS.map((option) => ({
                value: option.id,
                label: option.label,
              }))}
            />
          </div>
          <label className="console-field console-volume">
            <span>Volume</span>
            <div className="volume-inline">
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
            </div>
          </label>
        </div>
      </div>
    </section>
  );
}
