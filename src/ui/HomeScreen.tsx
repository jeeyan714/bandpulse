import { useEffect, useMemo, useState } from 'react';
import { makeRoomCode } from '../core/sync/protocol';
import type { AppSettings, Setlist } from '../core/types';
import { defaultRelayUrl } from '../transport/websocket-transport';
import { isHttpsPage, relayUrlProblem } from './relay';
import { parsePairingPayload } from './qr';
import { QrScanner } from './QrScanner';
import type { RelayStatus } from '../native/lan-relay';
import {
  ChevronIcon,
  CopyIcon,
  LockIcon,
  MusicIcon,
  PlusIcon,
  QrIcon,
  SettingsIcon,
  SoundIcon,
  UsersIcon,
  WifiIcon,
} from './icons';
import { ThemeToggle } from './ThemeToggle';

export interface HostLaunch {
  roomCode: string;
  transport: 'local' | 'lan';
  relayUrl: string;
  hostName: string;
  setlistId: string | null;
}

export interface JoinLaunch {
  roomCode: string;
  transport: 'local' | 'lan';
  relayUrl: string;
  name: string;
}

interface Props {
  settings: AppSettings;
  onSettings: (settings: AppSettings) => void;
  setlists: Setlist[];
  audioReady: boolean;
  onEnableAudio: () => Promise<boolean>;
  prefillCode: string;
  prefillTransport: 'local' | 'lan';
  prefillRelay: string;
  nativeRelay: RelayStatus | null;
  nativeApp: boolean;
  onHost: (launch: HostLaunch) => void;
  onJoin: (launch: JoinLaunch) => void;
  onEditSetlists: () => void;
  onOpenSettings: () => void;
  onHostSetlist: (setlistId: string) => void;
}

export function HomeScreen({
  settings,
  onSettings,
  setlists,
  audioReady,
  onEnableAudio,
  prefillCode,
  prefillTransport,
  prefillRelay,
  nativeRelay,
  nativeApp,
  onHost,
  onJoin,
  onEditSetlists,
  onOpenSettings,
  onHostSetlist,
}: Props) {
  const [role, setRole] = useState<'host' | 'join'>(prefillCode ? 'join' : 'host');
  const [hostName, setHostName] = useState(settings.hostName);
  // A relay-served app (any http port other than the Vite dev/preview ports)
  // should host on the LAN by default. HTTPS pages still need an explicit wss
  // relay, so they keep the saved/default choice.
  const servedByRelay =
    window.location.protocol !== 'https:' &&
    window.location.port !== '5173' &&
    window.location.port !== '4173';
  const autoLan = settings.transport === 'lan' || nativeApp || servedByRelay;
  const [hostTransport, setHostTransport] = useState<'local' | 'lan'>(autoLan ? 'lan' : 'local');
  const [relayUrl, setRelayUrl] = useState(prefillRelay || settings.relayUrl || defaultRelayUrl());
  const [setlistId, setSetlistId] = useState<string>(setlists[0]?.id ?? '');
  const [roomKey, setRoomKey] = useState(0);
  const roomCode = useMemo(() => makeRoomCode(4), [roomKey]);
  const [joinCode, setJoinCode] = useState(prefillCode);
  const [joinName, setJoinName] = useState('Bandmate');
  const [joinTransport, setJoinTransport] = useState<'local' | 'lan'>(
    prefillCode ? prefillTransport : autoLan ? 'lan' : 'local',
  );
  const [error, setError] = useState('');
  const [rooms, setRooms] = useState<Array<{ code: string; clients: number }>>([]);
  const [discovering, setDiscovering] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const httpsPage = isHttpsPage();

  const commitSettings = (next: Partial<AppSettings>) => onSettings({ ...settings, ...next });

  const handleEnableAudio = async () => {
    const ok = await onEnableAudio();
    if (!ok) setError('Audio could not start. Check that this browser allows audio playback.');
    else setError('');
  };

  const launchHost = () => {
    if (!hostName.trim()) {
      setError('Give the bandleader a name first.');
      return;
    }
    if (hostTransport === 'lan') {
      const problem = relayUrlProblem(relayUrl);
      if (problem) {
        setError(problem);
        return;
      }
      commitSettings({ relayUrl, transport: 'lan' });
    } else {
      commitSettings({ transport: 'local' });
    }
    onHost({
      roomCode,
      transport: hostTransport,
      relayUrl: relayUrl || defaultRelayUrl(),
      hostName: hostName.trim(),
      setlistId: setlistId || null,
    });
  };

  const launchJoin = () => {
    if (joinCode.trim().length < 3) {
      setError('Enter the room code shown on the host device.');
      return;
    }
    if (!joinName.trim()) {
      setError('Enter your name so the bandleader can see you.');
      return;
    }
    if (joinTransport === 'lan') {
      const problem = relayUrlProblem(relayUrl);
      if (problem) {
        setError(problem);
        return;
      }
      commitSettings({ relayUrl, transport: 'lan' });
    }
    onJoin({
      roomCode: joinCode.trim().toUpperCase(),
      transport: joinTransport,
      relayUrl: relayUrl || defaultRelayUrl(),
      name: joinName.trim(),
    });
  };

  const handleScan = (payload: string) => {
    setScannerOpen(false);
    const target = parsePairingPayload(payload);
    if (!target) {
      setError('That QR code is not a BandPulse room. Try the host’s code again.');
      return;
    }
    setJoinCode(target.roomCode);
    setJoinTransport(target.transport);
    if (target.relayUrl) setRelayUrl(target.relayUrl);
    setError('');
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
    } catch {
      /* clipboard can be blocked; the code is visible anyway */
    }
  };

  const discoverRooms = async () => {
    setDiscovering(true);
    setError('');
    try {
      const base = (relayUrl || defaultRelayUrl()).replace(/^ws/, 'http').replace(/\/$/, '');
      const response = await fetch(`${base}/api/rooms`, {
        signal: AbortSignal.timeout(4_000),
      });
      if (!response.ok) throw new Error(`Relay returned ${response.status}`);
      const data = (await response.json()) as {
        rooms?: Array<{ code: string; hostOnline: boolean; clients: number }>;
      };
      const open = (data.rooms ?? []).filter((room) => room.hostOnline);
      setRooms(open);
      if (open.length === 0) {
        setError('No open rooms on this relay yet. Ask the host to open the stage first.');
      }
    } catch {
      setError(
        'Could not reach the relay. Check the LAN address and that both devices are on the same Wi-Fi or hotspot.',
      );
    } finally {
      setDiscovering(false);
    }
  };

  return (
    <div className="home">
      <header className="home-nav">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="brand-name">BAND<strong>PULSE</strong></span>
        </div>
        <nav className="home-nav-actions">
          <button className="ghost-button nav-setlists" onClick={onEditSetlists}>
            <MusicIcon size={18} />
            Setlists
          </button>
          <button
            className="icon-button nav-settings"
            onClick={onOpenSettings}
            aria-label="Settings"
          >
            <SettingsIcon size={19} />
          </button>
          <ThemeToggle
            className="nav-theme"
            theme={settings.theme}
            onToggle={() =>
              onSettings({
                ...settings,
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
          />
          <button
            className={`ghost-button nav-audio ${audioReady ? 'is-live' : ''}`}
            onClick={handleEnableAudio}
            aria-label={audioReady ? 'Audio ready' : 'Enable audio'}
          >
            <SoundIcon size={18} />
            <span className="nav-audio-label">{audioReady ? 'Audio ready' : 'Enable audio'}</span>
          </button>
        </nav>
      </header>

      <main className="home-main">
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="live-dot" /> Band metronome
            </p>
            <h1>
              Click &amp;
              <br />
              setlists<span className="accent">.</span>
            </h1>
            <p className="hero-lede">
              Run the click from one device. Bandmates join with the room code over your
              Wi-Fi or hotspot.
            </p>
            <ul className="hero-facts">
              <li>
                <WifiIcon size={18} /> Works offline
              </li>
              <li>
                <UsersIcon size={18} /> Join by room code
              </li>
              <li>
                <LockIcon size={18} /> Setlists saved locally
              </li>
            </ul>
          </div>

          <div className="console-panel">
            <div className="role-tabs" role="tablist" aria-label="Session role">
              <button
                role="tab"
                aria-selected={role === 'host'}
                className={role === 'host' ? 'active' : ''}
                onClick={() => setRole('host')}
              >
                Host a room
              </button>
              <button
                role="tab"
                aria-selected={role === 'join'}
                className={role === 'join' ? 'active' : ''}
                onClick={() => setRole('join')}
              >
                Join a room
              </button>
            </div>

            {role === 'host' ? (
              <div className="console-body" role="tabpanel">
                <label className="field">
                  <span>Your name</span>
                  <input
                    value={hostName}
                    maxLength={24}
                    onChange={(event) => setHostName(event.target.value)}
                    placeholder="Bandleader"
                  />
                </label>

                <label className="field">
                  <span>Start with</span>
                  <select value={setlistId} onChange={(event) => setSetlistId(event.target.value)}>
                    <option value="">Free play (no setlist)</option>
                    {setlists.map((setlist) => (
                      <option key={setlist.id} value={setlist.id}>
                        {setlist.name} · {setlist.songs.length} songs
                      </option>
                    ))}
                  </select>
                </label>

                <TransportPicker
                  value={hostTransport}
                  onChange={setHostTransport}
                  relayUrl={relayUrl}
                  onRelayUrl={setRelayUrl}
                  httpsPage={httpsPage}
                  nativeRelay={nativeRelay}
                  nativeApp={nativeApp}
                />

                {error && <p className="form-error">{error}</p>}

                <button className="primary-button wide" onClick={launchHost}>
                  Open host stage
                  <ChevronIcon size={18} />
                </button>

                <div className="field room-code-field">
                  <span>Room code</span>
                  <div className="room-code-row">
                    <strong className="room-code">{roomCode}</strong>
                    <button className="icon-button" onClick={copyCode} aria-label="Copy room code">
                      <CopyIcon size={18} />
                    </button>
                    <button className="text-button" onClick={() => setRoomKey((k) => k + 1)}>
                      New code
                    </button>
                  </div>
                </div>
                <p className="console-hint">
                  Tap Start click on stage, then invite the band with the QR on stage.
                </p>
              </div>
            ) : (
              <div className="console-body" role="tabpanel">
                <button className="primary-button wide scan-cta" onClick={() => setScannerOpen(true)}>
                  <QrIcon size={18} />
                  Scan the host’s QR
                </button>
                <div className="join-divider">
                  <span>or enter the room code</span>
                </div>
                <div className="field">
                  <span>Room code</span>
                  <div className="room-code-row">
                    <input
                      className="code-input"
                      value={joinCode}
                      maxLength={6}
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                      placeholder="ABCD"
                    />
                    {joinTransport === 'lan' && (
                      <button
                        className="text-button"
                        onClick={() => void discoverRooms()}
                        disabled={discovering || Boolean(relayUrlProblem(relayUrl))}
                        title={relayUrlProblem(relayUrl) ?? undefined}
                      >
                        {discovering ? 'Scanning…' : 'Find rooms'}
                      </button>
                    )}
                  </div>
                  {rooms.length > 0 && (
                    <div className="room-results">
                      {rooms.map((room) => (
                        <button
                          key={room.code}
                          className={room.code === joinCode ? 'active' : ''}
                          onClick={() => setJoinCode(room.code)}
                        >
                          <strong>{room.code}</strong>
                          <span>
                            {room.clients} {room.clients === 1 ? 'bandmate' : 'bandmates'}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <label className="field">
                  <span>Your name</span>
                  <input
                    value={joinName}
                    maxLength={24}
                    onChange={(event) => setJoinName(event.target.value)}
                    placeholder="Bandmate"
                  />
                </label>

                <TransportPicker
                  value={joinTransport}
                  onChange={setJoinTransport}
                  relayUrl={relayUrl}
                  onRelayUrl={setRelayUrl}
                  httpsPage={httpsPage}
                  nativeRelay={nativeRelay}
                  nativeApp={nativeApp}
                  compact
                />

                {error && <p className="form-error">{error}</p>}

                <button className="primary-button wide" onClick={launchJoin}>
                  Join the band
                  <ChevronIcon size={18} />
                </button>
                <p className="console-hint">
                  Use the room code shown on the host device. Keep this tab in the foreground.
                </p>
              </div>
            )}
          </div>
        </section>

        <section className="library home-library" aria-label="Setlists">
          <div className="section-heading">
            <div>
              <p className="eyebrow">On this device</p>
              <h2>Setlist library</h2>
            </div>
            <button className="secondary-button" onClick={onEditSetlists}>
              <PlusIcon size={18} />
              Edit setlists
            </button>
          </div>

          <div className="library-grid">
            {setlists.map((setlist) => (
              <article className="setlist-card" key={setlist.id}>
                <div className="setlist-card-top">
                  <span className={`mode-chip ${setlist.transition.mode}`}>
                    {setlist.transition.mode === 'auto' ? 'Auto advance' : 'Hold for cue'}
                  </span>
                  <span className="song-count">{setlist.songs.length} songs</span>
                </div>
                <h3>{setlist.name}</h3>
                <ol className="mini-setlist">
                  {setlist.songs.slice(0, 4).map((song) => (
                    <li key={song.id}>
                      <span>{song.title}</span>
                      <em>{song.bpm} BPM · {song.timeSignature.numerator}/{song.timeSignature.denominator}</em>
                    </li>
                  ))}
                  {setlist.songs.length > 4 && <li className="more">+{setlist.songs.length - 4} more</li>}
                  {setlist.songs.length === 0 && <li className="more">No songs yet</li>}
                </ol>
                <div className="setlist-card-actions">
                  <button className="secondary-button" onClick={() => onHostSetlist(setlist.id)} disabled={!setlist.songs.length}>
                    Host this set
                  </button>
                  <button className="text-button" onClick={onEditSetlists}>
                    Edit
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>

      <footer className="home-footer">
        <span>BandPulse</span>
        <span>Setlists are saved on this device.</span>
      </footer>

      {scannerOpen && (
        <QrScanner onResult={handleScan} onClose={() => setScannerOpen(false)} />
      )}
    </div>
  );
}

function TransportPicker({
  value,
  onChange,
  relayUrl,
  onRelayUrl,
  compact = false,
  httpsPage,
  nativeRelay,
  nativeApp,
}: {
  value: 'local' | 'lan';
  onChange: (value: 'local' | 'lan') => void;
  relayUrl: string;
  onRelayUrl: (value: string) => void;
  compact?: boolean;
  httpsPage: boolean;
  nativeRelay?: RelayStatus | null;
  nativeApp?: boolean;
}) {
  const problem = value === 'lan' ? relayUrlProblem(relayUrl) : null;
  const embedded = value === 'lan' && Boolean(nativeRelay?.running);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [relayState, setRelayState] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle');

  useEffect(() => {
    if (value !== 'lan') {
      setRelayState('idle');
      return;
    }
    if (nativeRelay?.running) {
      setRelayState('ok');
      return;
    }
    if (problem) {
      setRelayState('fail');
      return;
    }
    const base = relayUrl.trim().replace(/^ws/, 'http').replace(/\/$/, '');
    if (!base) {
      setRelayState('idle');
      return;
    }
    let cancelled = false;
    setRelayState('checking');
    fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { ok?: boolean } | null) => {
        if (!cancelled) setRelayState(data?.ok ? 'ok' : 'fail');
      })
      .catch(() => {
        if (!cancelled) setRelayState('fail');
      });
    return () => {
      cancelled = true;
    };
  }, [value, relayUrl, problem, nativeRelay?.running]);

  const statusClass = embedded ? 'ready' : value === 'local' ? 'idle' : relayState;
  const title = embedded
    ? 'Hosting on this phone'
    : value === 'local'
      ? 'Same device'
      : relayState === 'ok'
        ? 'Wi-Fi / hotspot ready'
        : relayState === 'checking'
          ? 'Checking relay…'
          : relayState === 'fail'
            ? 'Wi-Fi / hotspot needs attention'
            : 'Wi-Fi / hotspot';
  const detail = embedded
    ? nativeRelay?.addresses[0]
      ? `http://${nativeRelay.addresses[0]}:${nativeRelay.port}`
      : 'Join a Wi-Fi network or turn on the hotspot to get a LAN address.'
    : value === 'local'
      ? 'Host and client tabs in this browser.'
      : relayState === 'fail'
        ? (problem ?? 'Relay unreachable — check the address.')
        : relayUrl;

  return (
    <div className={`transport-picker ${compact ? 'compact' : ''}`}>
      <span className="field-label">Connection</span>
      <div className={`connection-card ${statusClass}`}>
        <span className="connection-dot" aria-hidden />
        <div className="connection-copy">
          <strong>{title}</strong>
          <span>{detail}</span>
        </div>
        <button className="text-button" onClick={() => setShowAdvanced((current) => !current)}>
          {showAdvanced ? 'Done' : 'Change'}
        </button>
      </div>

      {value === 'lan' && problem && !showAdvanced && (
        <p className="field-help warn">{problem}</p>
      )}

      {value === 'lan' && !problem && !showAdvanced && (
        <p className="field-help">
          Join the same Wi-Fi network, or use the phone’s hotspot. Both work.
        </p>
      )}

      {showAdvanced && (
        <div className="transport-advanced">
          <div className="segmented">
            <button
              className={value === 'local' ? 'active' : ''}
              onClick={() => onChange('local')}
            >
              Same device
            </button>
            <button className={value === 'lan' ? 'active' : ''} onClick={() => onChange('lan')}>
              Wi-Fi / hotspot
            </button>
          </div>
          {value === 'lan' ? (
            <>
              <input
                className="relay-input"
                value={relayUrl}
                onChange={(event) => onRelayUrl(event.target.value)}
                placeholder={httpsPage ? 'wss://192.168.1.20:8787' : 'ws://192.168.1.20:8787'}
                spellCheck={false}
              />
              {httpsPage ? (
                <p className="field-help warn">
                  This page is served over HTTPS. Browsers block plain <code>ws://</code> LAN
                  sockets from HTTPS pages. For fully offline band rooms, open the relay’s{' '}
                  <strong>http://&lt;host-ip&gt;:8787</strong> URL on every device — or run the
                  relay with a trusted certificate and use <code>wss://</code>.
                </p>
              ) : problem ? (
                <p className="field-help warn">{problem}</p>
              ) : embedded ? (
                <p className="field-help">
                  Embedded relay on port {nativeRelay?.port}. Bandmates open the address above.
                </p>
              ) : nativeApp ? (
                <p className="field-help">
                  Starting the embedded relay… If this persists, reinstall the app build.
                </p>
              ) : (
                <p className="field-help">
                  Run <code>npm run host</code> on the host device (laptop, or phone via{' '}
                  <code>scripts/termux-host.sh</code>). It prints a QR for each LAN address.
                </p>
              )}
            </>
          ) : (
            <p className="field-help">
              Opens a private channel between tabs in this browser. Works fully offline.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
