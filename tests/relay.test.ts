import { describe, expect, it } from 'vitest';
import { defaultRelayUrl } from '../src/transport/websocket-transport';
import { isLoopbackRelay, isRelayUsable, relayUrlProblem } from '../src/ui/relay';

function location(overrides: Partial<Location>): Location {
  return {
    protocol: 'http:',
    hostname: '192.168.1.5',
    host: '192.168.1.5:8787',
    port: '8787',
    ...overrides,
  } as Location;
}

describe('relay URL validation', () => {
  it('accepts ws:// from an http page', () => {
    expect(relayUrlProblem('ws://192.168.1.5:8787', 'http:')).toBeNull();
    expect(isRelayUsable('ws://192.168.1.5:8787', 'http:')).toBe(true);
  });

  it('blocks mixed content from an https page', () => {
    const problem = relayUrlProblem('ws://192.168.1.5:8787', 'https:');
    expect(problem).toContain('HTTPS');
    expect(isRelayUsable('ws://192.168.1.5:8787', 'https:')).toBe(false);
  });

  it('accepts a trusted wss:// relay from an https page', () => {
    expect(relayUrlProblem('wss://relay.local:8787', 'https:')).toBeNull();
    expect(isRelayUsable('wss://relay.local:8787', 'https:')).toBe(true);
  });

  it('rejects empty and non-websocket addresses', () => {
    expect(relayUrlProblem('', 'http:')).toContain('Enter');
    expect(relayUrlProblem('http://192.168.1.5:8787', 'http:')).toContain('ws://');
  });

  it('recognises addresses that only point back at this device', () => {
    expect(isLoopbackRelay('ws://localhost:8787')).toBe(true);
    expect(isLoopbackRelay('ws://127.0.0.1:8787')).toBe(true);
    expect(isLoopbackRelay('ws://[::1]:8787')).toBe(true);
    expect(isLoopbackRelay('ws://192.168.1.9:8787')).toBe(false);
    expect(isLoopbackRelay('wss://relay.example')).toBe(false);
    expect(isLoopbackRelay('')).toBe(false);
    expect(isLoopbackRelay('not a url')).toBe(false);
  });
});

describe('default relay address', () => {
  it('uses the current origin when the relay serves the app on a custom port', () => {
    expect(defaultRelayUrl(location({ host: '192.168.1.5:8790', port: '8790' }))).toBe(
      'ws://192.168.1.5:8790',
    );
  });

  it('guesses 8787 from the Vite dev server', () => {
    expect(defaultRelayUrl(location({ host: 'localhost:5173', port: '5173', hostname: 'localhost' }))).toBe(
      'ws://localhost:8787',
    );
    expect(defaultRelayUrl(location({ host: 'localhost:4173', port: '4173', hostname: 'localhost' }))).toBe(
      'ws://localhost:8787',
    );
  });

  it('asks for a relay address on an HTTPS page', () => {
    expect(defaultRelayUrl(location({ protocol: 'https:', host: 'bandpulse.example', port: '' }))).toBe('');
  });

  it('falls back to localhost without a host', () => {
    expect(defaultRelayUrl(location({ host: '', port: '' }))).toBe('ws://localhost:8787');
  });
});
