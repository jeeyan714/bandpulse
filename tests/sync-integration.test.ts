import { describe, expect, it } from 'vitest';
import type { ClickPlayer } from '../src/core/audio/click-player';
import { HostEngine } from '../src/core/host/engine';
import { ClientSession } from '../src/core/session/client-session';
import { HostSession } from '../src/core/session/host-session';
import type { Setlist } from '../src/core/types';
import { BroadcastTransport } from '../src/transport/broadcast-transport';

const player = {
  ready: false,
  currentTime: 0,
  play: () => {},
  stopAll: () => {},
} as unknown as ClickPlayer;

const setlist: Setlist = {
  id: 'set',
  name: 'Integration Set',
  transition: { mode: 'hold', gapSeconds: 2, countInOnAdvance: true },
  songs: [
    {
      id: 'one',
      title: 'First',
      bpm: 128,
      timeSignature: { numerator: 4, denominator: 4 },
      subdivision: 2,
      countInBars: 1,
      lengthBars: 8,
    },
    {
      id: 'two',
      title: 'Second',
      bpm: 72,
      timeSignature: { numerator: 6, denominator: 8 },
      subdivision: 1,
      countInBars: 1,
      lengthBars: 4,
    },
  ],
};

async function waitFor(label: string, check: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('host/client sync over BroadcastChannel', () => {
  it('propagates song, tempo, meter, navigation and transport state', async () => {
    const room = `T${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const hostEngine = new HostEngine({
      roomCode: room,
      hostName: 'Host',
      now: () => performance.now(),
    });
    hostEngine.setSetlists([setlist]);

    const hostTransport = new BroadcastTransport(room, 'host', 'host_int');
    const hostSession = new HostSession(hostEngine, hostTransport);
    hostSession.start();
    hostEngine.startSetlist(setlist.id, 0);

    const clientTransport = new BroadcastTransport(room, 'client', 'client_int');
    const clientSession = new ClientSession(clientTransport, player, 'Bandmate');
    clientSession.start();

    try {
      await waitFor('client welcome', () => clientSession.getState().snapshot !== null);
      await waitFor('clock lock', () => clientSession.getState().metrics.synced);
      await waitFor('host presence', () => hostSession.getState().clients.length === 1);

      expect(clientSession.getState().snapshot?.song?.title).toBe('First');
      expect(clientSession.getState().snapshot?.song?.bpm).toBe(128);
      expect(clientSession.getState().hostName).toBe('Host');
      expect(hostSession.getState().clients[0].name).toBe('Bandmate');

      hostEngine.setBpm(145);
      await waitFor(
        'bpm update',
        () => clientSession.getState().snapshot?.song?.bpm === 145,
      );

      hostEngine.setTimeSignature({ numerator: 7, denominator: 8 });
      await waitFor(
        'meter update',
        () => clientSession.getState().snapshot?.song?.timeSignature.numerator === 7,
      );

      hostEngine.setSubdivision(3);
      await waitFor(
        'subdivision update',
        () => clientSession.getState().snapshot?.song?.subdivision === 3,
      );

      hostEngine.next();
      await waitFor(
        'song change',
        () => clientSession.getState().snapshot?.songIndex === 1,
      );
      expect(clientSession.getState().snapshot?.song?.title).toBe('Second');

      hostEngine.stop();
      await waitFor(
        'stop',
        () => clientSession.getState().snapshot?.transport === 'stopped',
      );
    } finally {
      clientSession.stop();
      hostSession.stop();
    }
  }, 10_000);
});
