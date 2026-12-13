import type { AppSettings, ClickSound } from '../core/types';
import { ACCENT_OPTIONS, CLICK_SOUND_OPTIONS } from '../core/types';
import { Dropdown } from './Dropdown';
import {
  ArrowLeftIcon,
  MoonIcon,
  PaletteIcon,
  PlayIcon,
  SoundIcon,
  SunIcon,
  UsersIcon,
} from './icons';

interface Props {
  settings: AppSettings;
  onSettings: (settings: AppSettings) => void;
  audioReady: boolean;
  onEnableAudio: () => Promise<boolean>;
  onExit: () => void;
  onPractice: () => void;
}

export function SettingsScreen({
  settings,
  onSettings,
  audioReady,
  onEnableAudio,
  onExit,
  onPractice,
}: Props) {
  const update = (patch: Partial<AppSettings>) => onSettings({ ...settings, ...patch });

  return (
    <div className="settings-screen">
      <header className="app-header">
        <div className="app-header-title">
          <button
            className="icon-button settings-back"
            onClick={onExit}
            aria-label="Back to home"
          >
            <ArrowLeftIcon size={20} />
          </button>
          <div>
            <h1>Settings</h1>
          </div>
        </div>
      </header>

      <main className="settings-body">
        <section className="settings-card">
          <div className="settings-card-head">
            <SoundIcon size={20} />
            <h2>Audio</h2>
          </div>

          <div className={`settings-row static ${audioReady ? 'is-ready' : ''}`}>
            <span className="settings-row-dot" aria-hidden />
            <div>
              <strong>{audioReady ? 'Audio ready' : 'Audio not enabled'}</strong>
            </div>
          </div>

          {!audioReady && (
            <button className="secondary-button wide" onClick={() => void onEnableAudio()}>
              Enable audio
            </button>
          )}

          <div className="settings-field">
            <span>Click tone</span>
            <Dropdown
              value={settings.clickSound}
              ariaLabel="Click tone"
              onChange={(value) => update({ clickSound: value as ClickSound })}
              options={CLICK_SOUND_OPTIONS.map((option) => ({
                value: option.id,
                label: option.label,
              }))}
            />
          </div>

          <label className="settings-field">
            <span>Volume</span>
            <div className="settings-slider">
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={settings.volume}
                onChange={(event) => update({ volume: Number(event.target.value) })}
                aria-label="Click volume"
              />
              <strong>{Math.round(settings.volume * 100)}%</strong>
            </div>
          </label>

          <p className="settings-help">
            Used by the host stage, Practice and this device.
          </p>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <UsersIcon size={20} />
            <h2>Room</h2>
          </div>

          <label className="settings-field">
            <span>Your name</span>
            <input
              value={settings.hostName}
              maxLength={24}
              onChange={(event) => update({ hostName: event.target.value })}
              placeholder="Bandleader"
            />
          </label>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <PaletteIcon size={20} />
            <h2>Appearance</h2>
          </div>

          <div className="theme-choices">
            <button
              className={`theme-choice ${settings.theme === 'dark' ? 'active' : ''}`}
              aria-pressed={settings.theme === 'dark'}
              onClick={() => update({ theme: 'dark' })}
            >
              <MoonIcon size={22} />
              <strong>Dark</strong>
            </button>
            <button
              className={`theme-choice ${settings.theme === 'light' ? 'active' : ''}`}
              aria-pressed={settings.theme === 'light'}
              onClick={() => update({ theme: 'light' })}
            >
              <SunIcon size={22} />
              <strong>Light</strong>
            </button>
          </div>

          <div className="settings-field">
            <span>Accent</span>
            <div className="accent-choices" role="group" aria-label="Accent color">
              {ACCENT_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  className={`accent-choice ${settings.accent === option.id ? 'active' : ''}`}
                  aria-pressed={settings.accent === option.id}
                  aria-label={option.label}
                  onClick={() => update({ accent: option.id })}
                >
                  <span className="accent-swatch" style={{ background: option.swatch }} />
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <PlayIcon size={20} />
            <h2>Practice</h2>
          </div>
          <p className="settings-help">
            Rehearse alone with the same click, tempo dial and setlists.
          </p>
          <button className="secondary-button wide" onClick={onPractice}>
            <PlayIcon size={16} />
            Open Practice
          </button>
        </section>

        <p className="settings-footnote">BandPulse v{__APP_VERSION__}</p>
      </main>
    </div>
  );
}
