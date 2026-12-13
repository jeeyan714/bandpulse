import { useEffect, useRef, useState } from 'react';
import { makeRoomCode } from '../core/sync/protocol';
import type { AppSettings, Setlist } from '../core/types';
import { defaultRelayUrl } from '../transport/websocket-transport';
import { isHttpsPage, isLoopbackRelay, relayUrlProblem } from './relay';
import { parsePairingPayload } from './qr';
import { QrScanner } from './QrScanner';
import { Dropdown } from './Dropdown';
import { discoverNativeRelays, type RelayStatus } from '../native/lan-relay';
import {
  ChevronIcon,
  CopyIcon,
  LockIcon,
  MusicIcon,
  PlayIcon,
  PlusIcon,
  QrIcon,
  SettingsIcon,
  SoundIcon,
  UsersIcon,
  WifiIcon,
} from './icons';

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

interface JoinableRoom {
  code: string;
  clients: number;
  relayUrl: string;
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
  onPractice: () => void;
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
  onPractice,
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
  const pageRelay = defaultRelayUrl();
  const embeddedRelay = 'ws://localhost:8787';
  // Hosting uses the relay on this device. Joining must use the *host's*
  // address; a loopback address would only reach this device's own relay.
  const savedJoinRelay =
    settings.relayUrl.trim() &&
    !(nativeApp && isLoopbackRelay(settings.relayUrl))
      ? settings.relayUrl.trim()
      : '';
  const pageJoinRelay = nativeApp && isLoopbackRelay(pageRelay) ? '' : pageRelay;
  const [hostRelayUrl, setHostRelayUrl] = useState(
    nativeApp ? embeddedRelay : pageJoinRelay || settings.relayUrl || pageRelay,
  );
  const [joinRelayUrl, setJoinRelayUrl] = useState(
    prefillRelay || savedJoinRelay || pageJoinRelay,
  );
  // Start in free play: a fresh host gets one continuous tempo instead of
  // immediately inheriting the demo setlist's auto-advance gaps.
  const [setlistId, setSetlistId] = useState<string>('');
  // Stable per band: persisted in settings and rotated only by New code.
  const [roomCode, setRoomCode] = useState(() => settings.roomCode || makeRoomCode(4));
  const [joinCode, setJoinCode] = useState(prefillCode);
  const [joinName, setJoinName] = useState('Bandmate');
  const [joinTransport, setJoinTransport] = useState<'local' | 'lan'>(
    prefillCode ? prefillTransport : autoLan ? 'lan' : 'local',
  );
  const [error, setError] = useState('');
  const [rooms, setRooms] = useState<JoinableRoom[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [joining, setJoining] = useState(false);
  const autoScanned = useRef(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const httpsPage = isHttpsPage();

  const commitSettings = (next: Partial<AppSettings>) => onSettings({ ...settings, ...next });

  useEffect(() => {
    if (settings.roomCode !== roomCode) {
      onSettings({ ...settings, roomCode });
    }
    // Only the code itself should trigger this write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomCode, settings.roomCode]);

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
      const value = hostRelayUrl.trim();
      const problem = relayUrlProblem(value);
      if (problem) {
        setError(problem);
        return;
      }
      // Keep the join address separate from the host address on Android, so
      // hosting on localhost does not wipe the last host phone we joined.
      commitSettings(nativeApp ? { transport: 'lan' } : { relayUrl: value, transport: 'lan' });
    } else {
      commitSettings({ transport: 'local' });
    }
    onHost({
      roomCode,
      transport: hostTransport,
      relayUrl: hostRelayUrl.trim() || defaultRelayUrl(),
      hostName: hostName.trim(),
      setlistId: setlistId || null,
    });
  };

  /**
   * Resolves a typed room code to a host relay. A saved host is trusted when
   * it has no rooms yet (the host has not opened the stage); otherwise the
   * code must actually exist on one of the relays we can see.
   */
  const resolveJoinRelay = async (code: string): Promise<string> => {
    const known = joinRelayUrl.trim();
    if (known && !(nativeApp && isLoopbackRelay(known))) {
      try {
        const knownRooms = await queryRelayRooms(known);
        if (knownRooms.length === 0 || knownRooms.some((room) => room.code === code)) {
          return known;
        }
      } catch {
        // Saved host is down; discover another one below.
      }
    }

    const listed = rooms.find((room) => room.code === code);
    if (listed) {
      setJoinRelayUrl(listed.relayUrl);
      return listed.relayUrl;
    }

    setDiscovering(true);
    try {
      const candidates: string[] = [];
      if (known && !(nativeApp && isLoopbackRelay(known))) candidates.push(known);
      if (nativeApp) {
        candidates.push(...(await discoverNativeRelays()));
      } else if (pageJoinRelay) {
        candidates.push(pageJoinRelay);
      }
      const relays = [...new Set(candidates)];
      if (relays.length === 0) return '';

      const settled = await Promise.allSettled(
        relays.map(async (relay) => ({ relay, rooms: await queryRelayRooms(relay) })),
      );
      const answered: Array<{ relay: string; rooms: JoinableRoom[] }> = [];
      for (const result of settled) {
        if (result.status === 'fulfilled') answered.push(result.value);
      }

      const match = answered
        .flatMap((entry) => entry.rooms)
        .find((room) => room.code === code);
      if (match) {
        setJoinRelayUrl(match.relayUrl);
        return match.relayUrl;
      }

      // A single relay with no rooms is probably the host, still on Home.
      const idle = answered.filter((entry) => entry.rooms.length === 0);
      if (answered.length === 1 && idle.length === 1) {
        setJoinRelayUrl(idle[0].relay);
        return idle[0].relay;
      }
      return '';
    } finally {
      setDiscovering(false);
    }
  };

  const launchJoin = async (override?: { code?: string; relay?: string }) => {
    if (joining) return;
    const code = (override?.code ?? joinCode).trim().toUpperCase();
    if (code.length < 3) {
      setError('Enter the room code shown on the host device.');
      return;
    }
    if (!joinName.trim()) {
      setError('Enter your name so the bandleader can see you.');
      return;
    }

    setJoining(true);
    try {
      let relay = (override?.relay ?? joinRelayUrl).trim();
      if (joinTransport === 'lan') {
        if (!relay || (nativeApp && isLoopbackRelay(relay))) {
          relay = await resolveJoinRelay(code);
        }
        if (nativeApp && isLoopbackRelay(relay)) relay = '';

        if (!relay) {
          setError(
            `No host answered for room ${code}. Check the code, or ask the host to open the host stage.`,
          );
          return;
        }

        const problem = relayUrlProblem(relay);
        if (problem) {
          setError(problem);
          return;
        }
        setJoinRelayUrl(relay);
        commitSettings({ relayUrl: relay, transport: 'lan' });
      }

      onJoin({
        roomCode: code,
        transport: joinTransport,
        relayUrl: relay || defaultRelayUrl(),
        name: joinName.trim(),
      });
    } finally {
      setJoining(false);
    }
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
    if (target.relayUrl) setJoinRelayUrl(target.relayUrl);
    setError('');
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
    } catch {
      /* clipboard can be blocked; the code is visible anyway */
    }
  };

  const newRoomCode = () => {
    let next = makeRoomCode(4);
    while (next === roomCode) next = makeRoomCode(4);
    setRoomCode(next);
    onSettings({ ...settings, roomCode: next });
  };

  const queryRelayRooms = async (relay: string): Promise<JoinableRoom[]> => {
    const base = relay.replace(/^ws/, 'http').replace(/\/$/, '');
    const response = await fetch(`${base}/api/rooms`, {
      signal: AbortSignal.timeout(2_500),
    });
    if (!response.ok) throw new Error(`Relay returned ${response.status}`);
    const data = (await response.json()) as {
      rooms?: Array<{ code: string; hostOnline: boolean; clients: number }>;
    };
    return (data.rooms ?? [])
      .filter((room) => room.hostOnline)
      .map((room) => ({
        code: room.code,
        clients: room.clients,
        relayUrl: relay,
      }));
  };

  const discoverRooms = async () => {
    if (joinTransport !== 'lan') {
      setError('Choose Wi-Fi / hotspot to find a host.');
      return;
    }
    setDiscovering(true);
    setError('');
    try {
      const currentRelay = joinRelayUrl.trim();
      const relays: string[] = [];
      if (currentRelay && !(nativeApp && isLoopbackRelay(currentRelay))) {
        relays.push(currentRelay);
      }

      let answered = '';
      let found: JoinableRoom[] = [];

      // Fast path: a saved host usually answers immediately.
      if (relays.length > 0) {
        try {
          found = await queryRelayRooms(relays[0]);
          answered = relays[0];
        } catch {
          // Fall through to native discovery.
        }
      }

      // No saved relay, or it is down: scan this Wi-Fi/hotspot.
      if (nativeApp && found.length === 0) {
        const scanned = await discoverNativeRelays();
        for (const relay of scanned) {
          if (!relays.includes(relay)) relays.push(relay);
        }
        const settled = await Promise.allSettled(
          relays.map(async (relay) => ({ relay, rooms: await queryRelayRooms(relay) })),
        );
        for (const result of settled) {
          if (result.status !== 'fulfilled') continue;
          if (!answered) answered = result.value.relay;
          if (result.value.rooms.length > 0) {
            answered = result.value.relay;
            found = result.value.rooms;
            break;
          }
        }
      }

      // The relay can answer a moment before the host session announces its
      // room. Give it one short retry before showing "no room yet".
      if (answered && found.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        try {
          const retry = await queryRelayRooms(answered);
          if (retry.length > 0) found = retry;
        } catch {
          // Keep the no-room message below.
        }
      }

      if (answered) setJoinRelayUrl(answered);
      setRooms(found);
      if (found.length === 1) {
        setJoinCode(found[0].code);
        setJoinRelayUrl(found[0].relayUrl);
      } else if (found.length > 1) {
        // Leave the code alone; the user taps the room they want.
      } else if (!answered) {
        setError(
          nativeApp
            ? 'No host found on this Wi-Fi yet. Start hosting on the other device, then tap Find rooms.'
            : 'Could not reach the relay. Check the address and that both devices are on the same Wi-Fi.',
        );
      } else {
        setError(
          'Host relay found, but no room is open yet. Open the host stage on the other device.',
        );
      }
    } catch {
      setError(
        'Could not reach the relay. Check that both devices are on the same Wi-Fi or hotspot.',
      );
    } finally {
      setDiscovering(false);
    }
  };

  // Pairing should not require typing an IP. When the Join tab opens on
  // Android, look for the host automatically. Browsers only auto-query when
  // the page origin already gives them a relay.
  useEffect(() => {
    if (role !== 'join' || autoScanned.current) return;
    if (joinTransport !== 'lan') return;
    if (!nativeApp && !joinRelayUrl.trim()) return;
    autoScanned.current = true;
    void discoverRooms();
    // The scan runs once per mounted Join tab; Find rooms is the refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, nativeApp, joinTransport, joinRelayUrl]);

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
          <button className="ghost-button nav-practice" onClick={onPractice}>
            <PlayIcon size={18} />
            Practice
          </button>
          <button
            className="icon-button nav-settings"
            onClick={onOpenSettings}
            aria-label="Settings"
          >
            <SettingsIcon size={19} />
          </button>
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

                <div className="field">
                  <span>Start with</span>
                  <Dropdown
                    value={setlistId}
                    ariaLabel="Start with"
                    onChange={setSetlistId}
                    options={[
                      { value: '', label: 'Free play (no setlist)' },
                      ...setlists.map((setlist) => ({
                        value: setlist.id,
                        label: `${setlist.name} · ${setlist.songs.length} songs`,
                      })),
                    ]}
                  />
                </div>

                <TransportPicker
                  mode="host"
                  value={hostTransport}
                  onChange={setHostTransport}
                  relayUrl={hostRelayUrl}
                  onRelayUrl={setHostRelayUrl}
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
                    <button className="text-button" onClick={newRoomCode}>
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
                    {joinTransport === 'lan' &&
                      (nativeApp ||
                        (joinRelayUrl.trim() && !isLoopbackRelay(joinRelayUrl))) && (
                        <button
                          className="text-button"
                          onClick={() => void discoverRooms()}
                          disabled={
                            discovering ||
                            (!nativeApp && Boolean(relayUrlProblem(joinRelayUrl)))
                          }
                          title={
                            !nativeApp ? (relayUrlProblem(joinRelayUrl) ?? undefined) : undefined
                          }
                        >
                          Find rooms
                        </button>
                      )}
                  </div>
                  {rooms.length > 0 && (
                    <div className="room-results">
                      {rooms.map((room) => (
                        <button
                          key={`${room.relayUrl}-${room.code}`}
                          className={room.code === joinCode ? 'active' : ''}
                          onClick={() => {
                            setJoinCode(room.code);
                            setJoinRelayUrl(room.relayUrl);
                            void launchJoin({ code: room.code, relay: room.relayUrl });
                          }}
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
                  mode="join"
                  searching={discovering}
                  value={joinTransport}
                  onChange={setJoinTransport}
                  relayUrl={joinRelayUrl}
                  onRelayUrl={setJoinRelayUrl}
                  httpsPage={httpsPage}
                  nativeRelay={nativeRelay}
                  nativeApp={nativeApp}
                  compact
                />

                {error && <p className="form-error">{error}</p>}

                <button
                  className="primary-button wide"
                  onClick={() => void launchJoin()}
                  disabled={joining}
                >
                  {joining ? 'Finding room…' : 'Join the band'}
                  <ChevronIcon size={18} />
                </button>
                <p className="console-hint">
                  The host is found automatically on this Wi-Fi. You can also scan its QR or
                  enter the room code.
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

      {scannerOpen && (
        <QrScanner onResult={handleScan} onClose={() => setScannerOpen(false)} />
      )}
    </div>
  );
}

function TransportPicker({
  mode = 'host',
  searching = false,
  value,
  onChange,
  relayUrl,
  onRelayUrl,
  compact = false,
  httpsPage,
  nativeRelay,
  nativeApp,
}: {
  mode?: 'host' | 'join';
  searching?: boolean;
  value: 'local' | 'lan';
  onChange: (value: 'local' | 'lan') => void;
  relayUrl: string;
  onRelayUrl: (value: string) => void;
  compact?: boolean;
  httpsPage: boolean;
  nativeRelay?: RelayStatus | null;
  nativeApp?: boolean;
}) {
  const isJoin = mode === 'join';
  const problem = value === 'lan' ? relayUrlProblem(relayUrl) : null;
  const loopback = value === 'lan' && isLoopbackRelay(relayUrl);
  // On a client, localhost is this device's own relay. Make that state say so
  // instead of presenting the phone's embedded relay as if it were the host.
  const needsHostAddress =
    isJoin &&
    Boolean(nativeApp) &&
    value === 'lan' &&
    !searching &&
    (!relayUrl.trim() || loopback);
  // The embedded relay is started when hosting; the phone is still the host
  // even while it is not bound yet.
  const embedded = !isJoin && value === 'lan' && Boolean(nativeApp);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [relayState, setRelayState] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle');

  useEffect(() => {
    if (value !== 'lan') {
      setRelayState('idle');
      return;
    }
    if (searching) {
      setRelayState('checking');
      return;
    }
    // The host's own relay starts on the host stage.
    if (!isJoin && nativeApp) {
      setRelayState('ok');
      return;
    }
    // Joining with an empty or loopback address would just probe this device.
    if (needsHostAddress) {
      setRelayState('idle');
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
  }, [value, relayUrl, problem, isJoin, needsHostAddress, searching, nativeApp]);

  const statusClass = searching
    ? 'checking'
    : embedded
      ? 'ready'
      : value === 'local'
        ? 'idle'
        : needsHostAddress
          ? 'fail'
          : relayState;
  const title = searching
    ? 'Looking for hosts…'
    : embedded
      ? 'Host on this phone'
      : value === 'local'
        ? 'Same device'
        : needsHostAddress
          ? loopback
            ? 'This device’s own relay'
            : 'Host address needed'
          : relayState === 'ok'
            ? 'Wi-Fi / hotspot ready'
            : relayState === 'checking'
              ? 'Checking relay…'
              : relayState === 'fail'
                ? 'Wi-Fi / hotspot needs attention'
                : 'Wi-Fi / hotspot';
  const detail = searching
    ? 'Searching this Wi-Fi for a BandPulse host…'
    : embedded
      ? nativeRelay?.addresses[0]
        ? nativeRelay.running
          ? `Ready · ${nativeRelay.addresses[0]}:${nativeRelay.port ?? 8787}`
          : `Starts when hosting · ${nativeRelay.addresses[0]}`
        : 'Join Wi-Fi or turn on the hotspot.'
    : value === 'local'
      ? 'Host and client tabs in this browser.'
      : needsHostAddress
        ? 'Enter the host phone’s address.'
        : relayState === 'ok'
          ? isJoin
            ? 'Host relay reachable'
            : 'Ready for bandmates'
          : relayState === 'checking'
            ? 'Checking connection…'
            : relayState === 'fail'
              ? (problem ??
                (isJoin
                  ? 'No answer from the host relay. Check the address and Wi-Fi.'
                  : 'Connection needs attention.'))
              : 'Same Wi-Fi or hotspot.';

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

      {needsHostAddress && !showAdvanced && (
        <p className="field-help warn">
          No host found yet. Start hosting on the other device, then tap Find rooms. You can
          also enter its address under Change.
        </p>
      )}

      {value === 'lan' && !problem && !needsHostAddress && !searching && !showAdvanced && (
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
              <label className="field">
                <span>{isJoin ? 'Host address' : 'Relay address'}</span>
                <input
                  className="relay-input"
                  value={relayUrl}
                  onChange={(event) => onRelayUrl(event.target.value)}
                  placeholder={httpsPage ? 'wss://192.168.1.20:8787' : 'ws://192.168.1.20:8787'}
                  spellCheck={false}
                />
              </label>
              {httpsPage ? (
                <p className="field-help warn">
                  This page is served over HTTPS. Browsers block plain <code>ws://</code> LAN
                  sockets from HTTPS pages. For fully offline band rooms, open the relay’s{' '}
                  <strong>http://&lt;host-ip&gt;:8787</strong> URL on every device — or run the
                  relay with a trusted certificate and use <code>wss://</code>.
                </p>
              ) : problem ? (
                <p className="field-help warn">{problem}</p>
              ) : isJoin && nativeApp && loopback ? (
                <p className="field-help warn">
                  This is this device’s own relay. Enter the host phone’s Wi-Fi address instead —
                  it is shown on the host’s Invite screen.
                </p>
              ) : isJoin ? (
                <p className="field-help">
                  Keep both devices on the same Wi-Fi or hotspot. The host’s Invite screen shows
                  this address.
                </p>
              ) : embedded ? (
                <p className="field-help">
                  Hosting uses this phone’s local relay on port {nativeRelay?.port ?? 8787}.
                  Bandmates scan the QR or open the Wi-Fi address in Invite — not localhost.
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
