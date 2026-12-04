import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionConfig } from '../App';
import type { Transport } from '../core/sync/protocol';
import { defaultRelayUrl } from '../transport/websocket-transport';
import { createClientTransport } from './transports';

type StepStatus = 'pending' | 'running' | 'pass' | 'fail';

interface Step {
  id: string;
  label: string;
  status: StepStatus;
  detail?: string;
}

const STEP_DEFINITIONS: Array<Pick<Step, 'id' | 'label'>> = [
  { id: 'relay', label: 'Relay reachable' },
  { id: 'socket', label: 'Connected to the room' },
  { id: 'host', label: 'Host answered' },
  { id: 'clock', label: 'Clock round trip' },
  { id: 'state', label: 'Live state received' },
];

function initialSteps(): Step[] {
  return STEP_DEFINITIONS.map((step) => ({ ...step, status: 'pending' }));
}

interface Props {
  config: SessionConfig;
  onClose: () => void;
}

/**
 * Runs a hidden client against the host's own room, so one phone can verify
 * the relay, handshake, clock and live state without a second device.
 */
export function RelayTest({ config, onClose }: Props) {
  const [steps, setSteps] = useState<Step[]>(initialSteps);
  const [running, setRunning] = useState(true);
  const [summary, setSummary] = useState('Starting the test…');
  const cleanupRef = useRef<(() => void) | null>(null);

  const run = useCallback(async () => {
    cleanupRef.current?.();
    setSteps(initialSteps());
    setRunning(true);
    setSummary('Starting the test…');

    let cancelled = false;
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let transport: Transport | null = null;
    const subscriptions: Array<() => void> = [];

    const setStep = (id: string, status: StepStatus, detail?: string) => {
      setSteps((current) =>
        current.map((step) => (step.id === id ? { ...step, status, detail } : step)),
      );
    };

    cleanupRef.current = () => {
      cancelled = true;
      settled = true;
      if (timeout) clearTimeout(timeout);
      for (const off of subscriptions) off();
      transport?.close();
    };

    if (config.transport === 'lan') {
      setStep('relay', 'running');
      const base = (config.relayUrl || defaultRelayUrl()).replace(/^ws/, 'http').replace(/\/$/, '');
      try {
        const response = await fetch(`${base}/api/health`, {
          signal: AbortSignal.timeout(4_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as { ok?: boolean; addresses?: string[] };
        if (!data.ok) throw new Error('Relay reported not ok');

        const parsed = new URL(base);
        const lanAddress = data.addresses?.find((address) => !address.startsWith('169.254.'));
        if (!lanAddress) {
          setStep('relay', 'fail', 'No LAN address found');
          setRunning(false);
          setSummary('Join a Wi-Fi network or turn on the hotspot so bandmates have an address to open.');
          return;
        }

        if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
          const lanBase = `http://${lanAddress}:${parsed.port || '8787'}`;
          const lanResponse = await fetch(`${lanBase}/api/health`, {
            signal: AbortSignal.timeout(4_000),
          });
          if (!lanResponse.ok) throw new Error(`LAN HTTP ${lanResponse.status}`);
          setStep('relay', 'pass', `${lanAddress}:${parsed.port || '8787'} reachable`);
        } else {
          setStep('relay', 'pass', `${lanAddress}:${parsed.port || '8787'} reachable`);
        }
      } catch {
        if (cancelled) return;
        setStep('relay', 'fail', `Could not open ${base}/api/health`);
        setRunning(false);
        setSummary(
          'The relay address is not reachable. Check that both devices are on the same Wi-Fi or hotspot and the address is correct.',
        );
        return;
      }
    } else {
      setStep('relay', 'pass', 'Same-device BroadcastChannel');
    }

    if (cancelled) return;

    const client = createClientTransport({ ...config, name: 'Self test' });
    transport = client;

    const stop = (message: string) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      for (const off of subscriptions) off();
      try {
        client.send({ type: 'bye', clientId: client.localId });
      } catch {
        // The socket may already be gone.
      }
      setTimeout(() => client.close(), 150);
      setRunning(false);
      setSummary(message);
    };

    subscriptions.push(
      client.onStatus((status) => {
        if (status.state === 'connected') {
          setStep('socket', 'pass', config.transport === 'lan' ? 'WebSocket connected' : 'Channel open');
          client.send({ type: 'hello', clientId: client.localId, name: 'Self test' });
        } else if (status.state === 'error') {
          setStep('socket', 'fail', status.detail ?? 'Connection error');
          stop('The transport reported an error. Check the relay address and try again.');
        }
      }),
      client.onMessage((message) => {
        if (message.type === 'welcome') {
          setStep('host', 'pass', `Host ${message.hostName || 'bandleader'} answered`);
          setStep(
            'state',
            'pass',
            message.snapshot.song
              ? `${message.snapshot.song.bpm} BPM · ${message.snapshot.song.title}`
              : 'Host state received',
          );
          setStep('clock', 'running');
          client.send({ type: 'ping', seq: 1, t0: performance.now() });
        } else if (message.type === 'pong') {
          const rtt = Math.max(0, performance.now() - message.t0);
          setStep('clock', 'pass', `${rtt.toFixed(1)} ms round trip`);
          stop(
            rtt <= 80
              ? 'Room is working — sync looks good.'
              : 'Room is working, but latency is high. Check the Wi-Fi or hotspot.',
          );
        }
      }),
    );

    setStep('socket', 'running');
    timeout = setTimeout(() => {
      setStep('socket', 'fail', 'No response after 9 seconds');
      stop(
        'No host response. Keep the host stage open on this room, or check that the bandmate is on the same Wi-Fi or hotspot.',
      );
    }, 9_000);
  }, [config]);

  useEffect(() => {
    void run();
    return () => cleanupRef.current?.();
  }, [run]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const failed = steps.some((step) => step.status === 'fail');
  const passed = steps.every((step) => step.status === 'pass');

  return (
    <div
      className="pairing-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="relay-test-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="pairing-card test-card">
        <div className="pairing-head">
          <div>
            <p className="eyebrow">Diagnostics</p>
            <h2 id="relay-test-title">Test this room</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close test">
            ×
          </button>
        </div>

        <p className="field-help">
          Runs a hidden client against this same room, so you don’t need a second phone.
        </p>

        <ul className="test-steps">
          {steps.map((step) => (
            <li className={step.status} key={step.id}>
              <span className="test-dot" aria-hidden />
              <div>
                <strong>{step.label}</strong>
                {step.detail && <span>{step.detail}</span>}
              </div>
            </li>
          ))}
        </ul>

        <p className={`test-summary ${failed ? 'fail' : passed ? 'pass' : 'pending'}`}>{summary}</p>

        <div className="test-actions">
          <button className="primary-button" onClick={() => void run()} disabled={running}>
            {running ? 'Testing…' : 'Run again'}
          </button>
          <button className="secondary-button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
