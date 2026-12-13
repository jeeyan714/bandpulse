import {
  CLICK_SOUND_OPTIONS,
  type ClickSound,
  type Song,
  type Subdivision,
} from '../core/types';
import { Dropdown } from './Dropdown';
import { SoundIcon } from './icons';
import { subdivisionLabel } from './StageDisplay';

interface Props {
  song: Song;
  volume: number;
  clickSound: ClickSound;
  onCountIn: (bars: number) => void;
  onTimeSignature: (numerator: number, denominator: 4 | 8) => void;
  onSubdivision: (value: Subdivision) => void;
  onTone: (sound: ClickSound) => void;
  onVolume: (volume: number) => void;
}

/**
 * The host's live controls, kept in one compact deck under the transport so
 * the stage fits on one screen without a separate side panel.
 */
export function StageControls({
  song,
  volume,
  clickSound,
  onCountIn,
  onTimeSignature,
  onSubdivision,
  onTone,
  onVolume,
}: Props) {
  return (
    <section className="stage-console" aria-label="Live controls">
      <div className="console-field">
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
      </div>

      <div className="console-field">
        <span>Meter</span>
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

      <div className="console-field console-volume span-2">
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
          <b>{Math.round(volume * 100)}%</b>
        </div>
      </div>
    </section>
  );
}
