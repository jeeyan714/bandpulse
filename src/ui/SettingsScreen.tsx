import type { AppSettings, ClickSound } from '../core/types';
import { CLICK_SOUND_OPTIONS } from '../core/types';
import type { RelayStatus } from '../native/lan-relay';
import { ThemeToggle } from './ThemeToggle';
import { ArrowLeftIcon, ChevronIcon, MusicIcon, SoundIcon, WifiIcon } from './icons';

interface Props {
  settings: AppSettings;
  onSettings: (settings: AppSettings) => void;
  audioReady: boolean;
  onEnableAudio: () => Promise<boolean>;
  nativeRelay: RelayStatus | null;
  onExit: () => void;
}

export function SettingsScreen({
  settings,
  onSettings,
  audioReady,
  onEnableAudio,
  nativeRelay,
  onExit,
}: Props) {
  const update = (patch: Partial<AppSettings>) => onSettings({ ...settings, ...patch });

  return (
    <div className="settings-screen">
      <header className="app-header">
        <div className="app-header-title">
          <button className="icon-button" onClick={onExit} aria-label="Back to home">
            <ArrowLeftIcon size={20} />
          </button>
          <div>
            <p className="eyebrow">BandPulse</p>
            <h1>Settings</h1>
          </div>
        </div>
        <ThemeToggle
          theme={settings.theme}
          onToggle={() =>
            update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
        />
      </header>

      <main className="settings-body">
        <section className="settings-card">
          <div className="settings-card-head">
            <SoundIcon size={20} />
            <h2>Audio</h2>
          </div>

          <button
            type="button"
            className={`settings-row ${audioReady ? 'is-ready' : ''}`}
            onClick={() => void onEnableAudio()}
          >
            <span className="settings-row-dot" aria-hidden />
            <div>
              <strong>{audioReady ? 'Audio ready' : 'Enable audio'}</strong>
              <span>
                {audioReady
                  ? 'The click will play on this device.'
                  : 'Required by mobile browsers before playback.'}
              </span>
            </div>
            <ChevronIcon size={18} />
          </button>

          <label className="settings-field">
            <span>Click tone</span>
            <select
              value={settings.clickSound}
              onChange={(event) => update({ clickSound: event.target.value as ClickSound })}
            >
              {CLICK_SOUND_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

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
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <MusicIcon size={20} />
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

          <div className="settings-info">
            <WifiIcon size={20} />
            <div>
              <strong>
                {nativeRelay?.running ? 'Hosting on this phone' : 'Offline LAN ready'}
              </strong>
              <span>
                {nativeRelay?.running
                  ? nativeRelay.addresses[0]
                    ? `http://${nativeRelay.addresses[0]}:${nativeRelay.port}`
                    : 'Join a Wi-Fi network or turn on the hotspot to get a LAN address.'
                  : 'Run npm run host, or use the Android app to host here.'}
              </span>
            </div>
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>Appearance</h2>
          </div>
          <div className="settings-row static">
            <div>
              <strong>{settings.theme === 'dark' ? 'Dark stage' : 'Light stage'}</strong>
              <span>Tap the sun/moon button to switch.</span>
            </div>
          </div>
        </section>

        <p className="settings-footnote">
          BandPulse · Offline-first band metronome · Setlists stay on this device.
        </p>
      </main>
    </div>
  );
}
