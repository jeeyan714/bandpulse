import { describe, expect, it } from 'vitest';
import { isRelayUsable, relayUrlProblem } from '../src/ui/relay';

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
});
