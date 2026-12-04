import type { RoomSnapshot } from '../types';
import { tickDurationMs } from '../timing';
import type { ClickPlayer } from './click-player';
import type { ClientSession } from '../session/client-session';
import { beatPhase, measureCalibration } from './calibration';

const HOST_ONLY_MS = 2_200;
const MIXED_MS = 2_600;
const MIN_BPM = 55;
const MAX_BPM = 200;

export interface AutoCalibrationResult {
  /** Correction measured now, before adding the current manual offset. */
  correctionMs: number;
  /** The offset to store on this device. */
  totalMs: number;
  hostOnsets: number;
  clientOnsets: number;
  confidence: number;
}

export interface AutoCalibrationOptions {
  player: ClickPlayer;
  session: ClientSession;
  snapshot: RoomSnapshot;
  currentDelayMs: number;
  volume: number;
  onStatus?: (message: string) => void;
}

/**
 * Acoustic alignment:
 *   1. Mute this device and record the host's click alone.
 *   2. Unmute and record both clicks on the same microphone timeline.
 *   3. Compare each click with the host's beat grid.
 *
 * The microphone's input latency and the air path to the microphone are
 * common to both sections, so only the difference between the two audio
 * output paths remains — exactly what the sync offset corrects.
 */
export async function runAutoCalibration(
  options: AutoCalibrationOptions,
): Promise<AutoCalibrationResult> {
  const { player, session, snapshot, currentDelayMs, volume, onStatus } = options;
  const song = snapshot.song;
  const anchor = snapshot.anchor;
  if (!song || !anchor) {
    throw new Error('Start the host click before calibrating.');
  }
  if (snapshot.transport !== 'playing' || snapshot.phase !== 'playing') {
    throw new Error('Wait for the host to play, then try again.');
  }
  if (!session.getState().metrics.synced) {
    throw new Error('Wait for “Clock locked to host”, then try again.');
  }
  if (song.bpm > MAX_BPM) {
    throw new Error(`Set the host below ${MAX_BPM} BPM for automatic calibration.`);
  }
  if (song.bpm < MIN_BPM) {
    throw new Error(`Set the host above ${MIN_BPM} BPM for automatic calibration.`);
  }
  if (volume <= 0.05) {
    throw new Error('Turn up this device’s click volume first.');
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This device cannot use the microphone. Type the offset instead.');
  }

  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;

  try {
    onStatus?.('Waiting for microphone permission…');
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
    } catch {
      throw new Error(
        'Microphone permission is needed for auto calibration. You can type the offset instead.',
      );
    }

    // Mute before capture starts so the host-only section contains no client
    // click from the setup window.
    player.setMuted(true);

    context = new AudioContext({ latencyHint: 'interactive' });
    await context.resume();
    if (!session.getState().metrics.synced) {
      throw new Error('The host clock was lost. Wait for “Clock locked”, then try again.');
    }
    const sampleRate = context.sampleRate;

    const source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(2048, 1, 1);
    const sink = context.createGain();
    sink.gain.value = 0;
    source.connect(processor);
    processor.connect(sink);
    sink.connect(context.destination);

    const chunks: Float32Array[] = [];
    processor.onaudioprocess = (event) => {
      chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    };

    // Record the reference while this device stays silent.
    const hostAtStart = session.hostNow();
    const tickMs = tickDurationMs(
      song.bpm,
      song.timeSignature.denominator,
      song.subdivision,
    );
    const grid = beatPhase(
      hostAtStart,
      anchor.hostTime,
      anchor.tick,
      tickMs,
      song.subdivision,
    );
    if (!grid) throw new Error('Could not resolve the host beat grid.');

    onStatus?.('Listening for the host click…');
    await wait(HOST_ONLY_MS);
    onStatus?.('Blending in this device…');
    player.setMuted(false);
    await wait(MIXED_MS);

    processor.onaudioprocess = null;
    processor.disconnect();
    source.disconnect();
    sink.disconnect();

    const totalSamples = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    if (totalSamples === 0) {
      throw new Error('The microphone returned no audio. Try again.');
    }
    const samples = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }

    const after = session.getState().snapshot;
    const sameSong =
      after?.song?.id === song.id &&
      after?.song?.bpm === song.bpm &&
      after?.song?.subdivision === song.subdivision &&
      after?.anchor?.hostTime === anchor.hostTime &&
      after?.anchor?.tick === anchor.tick &&
      after.transport === 'playing';
    if (!sameSong) {
      throw new Error('The host changed song or tempo during calibration. Try again.');
    }

    onStatus?.('Measuring the two clicks…');
    const measurement = measureCalibration(samples, sampleRate, {
      beatPeriodMs: grid.periodMs,
      beatPhaseMs: grid.phaseMs,
      muteAtMs: HOST_ONLY_MS,
    });
    if (!measurement || measurement.hostOnsets < 2) {
      throw new Error(
        'Could not hear the host clearly. Turn up the host speaker and try again.',
      );
    }

    const correctionMs = Math.round(measurement.offsetMs);
    const totalMs = Math.max(-400, Math.min(400, Math.round(currentDelayMs + correctionMs)));
    return {
      correctionMs,
      totalMs,
      hostOnsets: measurement.hostOnsets,
      clientOnsets: measurement.clientOnsets,
      confidence: measurement.confidence,
    };
  } finally {
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    player.setMuted(false);
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    if (context && context.state !== 'closed') {
      try {
        await context.close();
      } catch {
        /* already closed */
      }
    }
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
