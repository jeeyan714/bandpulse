import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { ClickPlayer } from './core/audio/click-player';
import { prepareImportedSetlists } from './core/setlist-file';
import { rememberSongsFromSetlists } from './core/song-library';
import { makeRoomCode } from './core/sync/protocol';
import {
  loadSetlists,
  loadSettings,
  saveSetlists,
  saveSettings,
} from './core/storage';
import type { AppSettings, Setlist } from './core/types';
import { BottomNav, type AppTab } from './ui/BottomNav';
import { HomeScreen, type HostLaunch, type JoinLaunch } from './ui/HomeScreen';
import { HostStage } from './ui/HostStage';
import { ClientStage } from './ui/ClientStage';
import { PracticeScreen } from './ui/PracticeScreen';
import { SetlistEditor } from './ui/SetlistEditor';
import { SettingsScreen } from './ui/SettingsScreen';
import { MiniPlayer } from './ui/MiniPlayer';
import { buildJoinUrl, isLocalhostUrl } from './ui/qr';
import { isRelayUsable } from './ui/relay';
import {
  ensureNativeRelay,
  isNativeHost,
  nativeRelayStatus,
  stopNativeRelay,
  type RelayStatus,
} from './native/lan-relay';
import { requestNotificationPermission } from './native/permissions';

type View = 'home' | 'host' | 'client' | 'editor' | 'practice' | 'settings';

export interface SessionConfig {
  roomCode: string;
  transport: 'local' | 'lan';
  relayUrl: string;
  hostName: string;
  name: string;
  setlistId: string | null;
}

export interface HostPlaybackSummary {
  roomCode: string;
  songTitle: string;
  bpm: number;
  playing: boolean;
  phase: string;
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const loaded = loadSettings();
    // The Android shell embeds the relay, so LAN is the sensible default, but
    // keep a saved host address: a client app needs it to rejoin next launch.
    return isNativeHost() ? { ...loaded, transport: 'lan' } : loaded;
  });
  const [setlists, setSetlists] = useState<Setlist[]>(() => loadSetlists());
  const [view, setView] = useState<View>('home');
  const [hostConfig, setHostConfig] = useState<SessionConfig | null>(null);
  const [hostPlayback, setHostPlayback] = useState<HostPlaybackSummary | null>(null);
  const [lanOrigin, setLanOrigin] = useState('');
  const [nativeRelay, setNativeRelay] = useState<RelayStatus | null>(null);
  const [joinConfig, setJoinConfig] = useState<SessionConfig | null>(null);
  const [practiceSetlistId, setPracticeSetlistId] = useState<string | null>(null);
  const [audioReady, setAudioReady] = useState(false);
  const handleHostPlayback = useCallback(
    (summary: HostPlaybackSummary) => setHostPlayback(summary),
    [],
  );
  const stopHost = useCallback(() => {
    setHostConfig(null);
    setHostPlayback(null);
    setView('home');
    if (isNativeHost()) {
      void stopNativeRelay().then((status) => setNativeRelay(status));
    }
  }, []);
  const playerRef = useRef<ClickPlayer | null>(null);
  if (!playerRef.current) playerRef.current = new ClickPlayer();
  const player = playerRef.current;

  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const prefillCode = (params.get('join') ?? '').toUpperCase();
  const prefillTransport = params.get('transport') === 'lan' ? 'lan' : 'local';

  useEffect(() => {
    saveSettings(settings);
    player.setVolume(settings.volume);
    player.setSound(settings.clickSound);
  }, [settings, player]);

  // Keep the local song library warm so songs already in any setlist are
  // searchable without touching Deezer.
  useEffect(() => {
    rememberSongsFromSetlists(setlists);
  }, [setlists]);

  useEffect(() => {
    if (!isNativeHost()) return;
    void requestNotificationPermission();
    let cancelled = false;
    // Read the addresses without binding port 8787. A client must not take
    // the port before the host stage opens.
    void nativeRelayStatus().then((status) => {
      if (!cancelled) setNativeRelay(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = settings.reducedMotion ? 'true' : 'false';
  }, [settings.reducedMotion]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [view]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.dataset.accent = settings.accent;
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', settings.theme === 'light' ? '#ffffff' : '#121212');
    if (isNativeHost()) {
      void StatusBar.setStyle({
        style: settings.theme === 'light' ? Style.Light : Style.Dark,
      }).catch(() => {
        // The status-bar plugin is Android-only in this build.
      });
    }
  }, [settings.theme, settings.accent]);

  useEffect(() => {
    if (!isNativeHost()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    void CapacitorApp.addListener('backButton', () => {
      if (view === 'home') {
        void CapacitorApp.exitApp();
      } else {
        setView('home');
      }
    }).then((listener) => {
      handle = listener;
    });
    return () => {
      void handle?.remove();
    };
  }, [view]);

  const enableAudio = useCallback(async (): Promise<boolean> => {
    const ok = await player.init();
    player.setVolume(settings.volume);
    setAudioReady(ok);
    return ok;
  }, [player, settings.volume]);

  useEffect(() => {
    if (audioReady) return;
    const wake = () => {
      void enableAudio();
    };
    window.addEventListener('pointerdown', wake, { once: true });
    return () => window.removeEventListener('pointerdown', wake);
  }, [audioReady, enableAudio]);

  useEffect(() => {
    if (!audioReady) return;
    const resume = () => {
      if (document.visibilityState === 'visible') void player.init();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
    };
  }, [audioReady, player]);

  const updateSetlists = useCallback((next: Setlist[]) => {
    setSetlists(next);
    saveSetlists(next);
  }, []);

  const saveHostSetlist = useCallback(
    (hostSetlist: Setlist): Setlist => {
      const [imported] = prepareImportedSetlists([hostSetlist], setlists);
      if (!imported) return hostSetlist;
      updateSetlists([...setlists, imported]);
      return imported;
    },
    [setlists, updateSetlists],
  );

  const openPractice = (setlistId: string | null = null) => {
    setPracticeSetlistId(setlistId);
    setView('practice');
  };

  const launchHost = (launch: HostLaunch) => {
    const roomCode = launch.roomCode || settings.roomCode || makeRoomCode(4);
    if (roomCode !== settings.roomCode) {
      setSettings((current) => ({ ...current, roomCode }));
    }
    void enableAudio();
    if (isNativeHost() && launch.transport === 'lan') {
      // Start the relay only when this instance becomes a LAN host.
      void ensureNativeRelay().then((status) => {
        if (status) setNativeRelay(status);
      });
    }
    setHostConfig({
      roomCode,
      transport: launch.transport,
      relayUrl: launch.relayUrl,
      hostName: launch.hostName,
      name: launch.hostName,
      setlistId: launch.setlistId,
    });
    setView('host');
  };

  const launchJoin = async (launch: JoinLaunch) => {
    // One device should not run both host and client audio at once; that
    // produces the classic doubled-click "kick" chorus.
    if (hostConfig) {
      setHostConfig(null);
      setHostPlayback(null);
    }
    if (isNativeHost()) {
      // A client does not need its own relay. Free port 8787 so a parallel
      // host instance can bind it.
      void stopNativeRelay().then((status) => {
        if (status) setNativeRelay(status);
      });
    }
    // Start the WebSocket handshake and clock sync while the audio context is
    // still starting; the first click waits for audio readiness anyway.
    const audioReadyPromise = enableAudio();
    setJoinConfig({
      roomCode: launch.roomCode,
      transport: launch.transport,
      relayUrl: launch.relayUrl,
      hostName: '',
      name: launch.name,
      setlistId: null,
    });
    setView('client');
    await audioReadyPromise;
  };

  const hostSetlist = hostConfig?.setlistId
    ? setlists.find((s) => s.id === hostConfig.setlistId)
    : null;

  // Setlist shortcuts have no room form. Android always uses its embedded
  // relay; browsers fall back to the zero-setup local channel when the saved
  // LAN relay is missing or blocked.
  const shortcutRelayUrl = isNativeHost() ? 'ws://localhost:8787' : settings.relayUrl;
  const shortcutTransport: 'local' | 'lan' = isNativeHost()
    ? 'lan'
    : settings.transport === 'lan' && isRelayUsable(shortcutRelayUrl)
      ? 'lan'
      : 'local';

  // Termux/dev often opens the host page on localhost; ask the relay which LAN
  // address it is bound to so the shared QR/link is reachable from phones.
  useEffect(() => {
    setLanOrigin('');
    if (!hostConfig || hostConfig.transport !== 'lan') return;
    if (!isLocalhostUrl(window.location.href)) return;

    // Android: the relay plugin already enumerates the usable LAN IPv4
    // addresses. Use that directly so the QR never falls back to localhost if
    // /api/health is slow, blocked by a WebView quirk, or races app startup.
    if (isNativeHost() && nativeRelay?.running) {
      const address = nativeRelay.addresses.find((ip) => !ip.startsWith('169.254.'));
      if (address) {
        setLanOrigin(`http://${address}:${nativeRelay.port}`);
        return;
      }
    }

    const relayBase = (hostConfig.relayUrl || '').replace(/^ws/, 'http').replace(/\/$/, '');
    if (!relayBase) return;
    let cancelled = false;
    fetch(`${relayBase}/api/health`, { signal: AbortSignal.timeout(4_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { addresses?: string[] } | null) => {
        if (cancelled) return;
        const address = data?.addresses?.find((ip) => !ip.startsWith('169.254.'));
        if (!address) return;
        const base = new URL(relayBase);
        base.hostname = address;
        setLanOrigin(base.toString());
      })
      .catch(() => {
        // The host can still enter the LAN relay address manually.
      });
    return () => {
      cancelled = true;
    };
  }, [hostConfig, nativeRelay]);

  const shareConfig: SessionConfig | null = hostConfig
    ? lanOrigin
      ? { ...hostConfig, relayUrl: lanOrigin.replace(/^http/, 'ws').replace(/\/$/, '') }
      : hostConfig
    : null;
  const clientUrl = shareConfig
    ? buildJoinUrl(lanOrigin || window.location.href, shareConfig)
    : '';

  const tabView = view === 'home' || view === 'editor' || view === 'settings';
  const showBottomNav = tabView || view === 'practice';
  const showMiniPlayer = Boolean(
    hostConfig &&
      hostPlayback &&
      view !== 'host' &&
      view !== 'client' &&
      view !== 'practice',
  );

  return (
    <div className={`app-shell ${showMiniPlayer ? 'has-mini-player' : ''}`}>
      {tabView && (
        <div className="tab-panel" hidden={view !== 'home'}>
          <HomeScreen
          settings={settings}
          onSettings={setSettings}
          setlists={setlists}
          audioReady={audioReady}
          onEnableAudio={enableAudio}
          prefillCode={prefillCode}
          prefillTransport={prefillTransport}
          prefillRelay={params.get('relay') ?? ''}
          nativeRelay={nativeRelay}
          nativeApp={isNativeHost()}
          onHost={launchHost}
          onJoin={launchJoin}
          onEditSetlists={() => setView('editor')}
          onPractice={() => setView('practice')}
          onOpenSettings={() => setView('settings')}
          onHostSetlist={(setlistId) =>
            launchHost({
              roomCode: settings.roomCode || makeRoomCode(4),
              transport: shortcutTransport,
              relayUrl: shortcutRelayUrl,
              hostName: settings.hostName,
              setlistId,
            })
            }
          />
        </div>
      )}

      {hostConfig && (
        <div className="host-panel" hidden={view !== 'host'}>
          <HostStage
            key={`${hostConfig.roomCode}-${hostConfig.setlistId ?? 'free'}`}
            config={hostConfig}
            setlist={hostSetlist ?? null}
            player={player}
            audioReady={audioReady}
            onEnableAudio={enableAudio}
            onExit={() => setView('home')}
            onPlaybackState={handleHostPlayback}
            clientUrl={clientUrl}
            volume={settings.volume}
            onVolume={(volume) => setSettings((current) => ({ ...current, volume }))}
            clickSound={settings.clickSound}
            onClickSound={(clickSound) => setSettings((current) => ({ ...current, clickSound }))}
          />
        </div>
      )}

      {view === 'client' && joinConfig && (
        <ClientStage
          config={joinConfig}
          player={player}
          audioReady={audioReady}
          onEnableAudio={enableAudio}
          onExit={() => setView('home')}
          clickSound={settings.clickSound}
          onClickSound={(clickSound) => setSettings((current) => ({ ...current, clickSound }))}
          volume={settings.volume}
          onVolume={(volume) => setSettings((current) => ({ ...current, volume }))}
          delayMs={settings.clientDelayMs}
          onDelayMs={(clientDelayMs) =>
            setSettings((current) => ({
              ...current,
              clientDelayMs: Math.max(-400, Math.min(400, Math.round(clientDelayMs))),
            }))
          }
          onSaveSetlist={saveHostSetlist}
          onPracticeSetlist={(setlistId) => openPractice(setlistId)}
        />
      )}

      {view === 'practice' && (
        <PracticeScreen
          setlists={setlists}
          initialSetlistId={practiceSetlistId}
          player={player}
          audioReady={audioReady}
          onEnableAudio={enableAudio}
          onExit={() => setView('home')}
          volume={settings.volume}
          onVolume={(volume) => setSettings((current) => ({ ...current, volume }))}
          clickSound={settings.clickSound}
          onClickSound={(clickSound) => setSettings((current) => ({ ...current, clickSound }))}
          hostActive={Boolean(hostConfig)}
          onSetlistChange={setPracticeSetlistId}
        />
      )}

      {tabView && (
        <div className="tab-panel" hidden={view !== 'editor'}>
          <SetlistEditor
            setlists={setlists}
            onChange={updateSetlists}
            onExit={() => setView('home')}
            onHost={(setlistId) => {
              launchHost({
                roomCode: settings.roomCode || makeRoomCode(4),
                transport: shortcutTransport,
                relayUrl: shortcutRelayUrl,
                hostName: settings.hostName,
                setlistId,
              });
            }}
          />
        </div>
      )}

      {tabView && (
        <div className="tab-panel" hidden={view !== 'settings'}>
          <SettingsScreen
            settings={settings}
            onSettings={setSettings}
            audioReady={audioReady}
            onEnableAudio={enableAudio}
            onExit={() => setView('home')}
            onPractice={() => setView('practice')}
          />
        </div>
      )}

      {showMiniPlayer && hostPlayback && (
        <MiniPlayer
          summary={hostPlayback}
          onOpen={() => setView('host')}
          onStop={stopHost}
        />
      )}

      {showBottomNav && (
        <BottomNav
          active={
            (view === 'editor'
              ? 'setlists'
              : view === 'settings'
                ? 'settings'
                : view === 'practice'
                  ? 'practice'
                  : 'home') as AppTab
          }
          onChange={(tab) =>
            setView(
              tab === 'home'
                ? 'home'
                : tab === 'setlists'
                  ? 'editor'
                  : tab === 'practice'
                    ? 'practice'
                    : 'settings',
            )
          }
        />
      )}
    </div>
  );
}
