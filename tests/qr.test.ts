import { describe, expect, it } from 'vitest';
import { buildJoinUrl, parsePairingPayload } from '../src/ui/qr';

describe('buildJoinUrl', () => {
  it('keeps the page origin and strips unrelated query parameters', () => {
    const url = buildJoinUrl('http://192.168.1.20:8787/?debug=1', {
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: 'ws://192.168.1.20:8787',
    });

    expect(url).toBe(
      'http://192.168.1.20:8787/?join=K7QP&transport=lan&relay=ws%3A%2F%2F192.168.1.20%3A8787',
    );
  });

  it('swaps a localhost page origin for the relay LAN address', () => {
    const url = buildJoinUrl('http://localhost:8787/', {
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: 'ws://192.168.1.20:8787',
    });

    expect(new URL(url).host).toBe('192.168.1.20:8787');
    expect(new URL(url).protocol).toBe('http:');
  });

  it('uses https when the relay is wss', () => {
    const url = buildJoinUrl('http://localhost:8787/', {
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: 'wss://band.local:8787',
    });

    expect(new URL(url).protocol).toBe('https:');
    expect(new URL(url).host).toBe('band.local:8787');
  });

  it('does not add relay details for same-device rooms', () => {
    const url = buildJoinUrl('http://localhost:5173/', {
      roomCode: 'ABCD',
      transport: 'local',
      relayUrl: 'ws://192.168.1.20:8787',
    });

    expect(url).toBe('http://localhost:5173/?join=ABCD&transport=local');
  });
});

describe('parsePairingPayload', () => {
  it('round-trips a generated join link', () => {
    const url = buildJoinUrl('http://192.168.1.20:8787/', {
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: 'ws://192.168.1.20:8787',
    });

    expect(parsePairingPayload(url)).toEqual({
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: 'ws://192.168.1.20:8787',
    });
  });

  it('derives a ws relay from an http join link', () => {
    expect(
      parsePairingPayload('http://192.168.1.20:8787/?join=k7qp&transport=lan'),
    ).toEqual({
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: 'ws://192.168.1.20:8787',
    });
  });

  it('derives a wss relay from an https join link', () => {
    expect(
      parsePairingPayload('https://bandpulse.example/?join=K7QP&transport=lan'),
    ).toEqual({
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: 'wss://bandpulse.example',
    });
  });

  it('accepts a bare room code', () => {
    expect(parsePairingPayload(' k7qp ')).toEqual({
      roomCode: 'K7QP',
      transport: 'lan',
      relayUrl: '',
    });
  });

  it('rejects unrelated text and incomplete links', () => {
    expect(parsePairingPayload('not a room')).toBeNull();
    expect(parsePairingPayload('http://192.168.1.20:8787/?transport=lan')).toBeNull();
    expect(parsePairingPayload('http://192.168.1.20:8787/?join=AB')).toBeNull();
    expect(parsePairingPayload('')).toBeNull();
  });
});
