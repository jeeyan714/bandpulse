import { describe, expect, it } from 'vitest';
import {
  beatPhase,
  detectClickOnsets,
  measureCalibration,
} from '../src/core/audio/calibration';

const SAMPLE_RATE = 48_000;

function addClick(samples: Float32Array, startMs: number, amplitude: number, freq = 1600) {
  const start = Math.round((startMs / 1000) * SAMPLE_RATE);
  const length = Math.round(0.03 * SAMPLE_RATE);
  for (let i = 0; i < length && start + i < samples.length; i += 1) {
    const t = i / SAMPLE_RATE;
    samples[start + i] += amplitude * Math.exp(-t / 0.008) * Math.sin(2 * Math.PI * freq * t);
  }
}

function makeRecording(options: {
  clientOffsetMs?: number | null;
  muteAtMs?: number;
  withSubdivision?: boolean;
}) {
  const durationMs = 5_200;
  const samples = new Float32Array(Math.round((durationMs / 1000) * SAMPLE_RATE));
  const muteAt = options.muteAtMs ?? 2_100;

  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = (Math.random() - 0.5) * 0.001;
  }

  // Host: a click on every beat, accented every fourth beat.
  for (let beat = 0; beat < 10; beat += 1) {
    const time = 500 + beat * 500;
    addClick(samples, time, beat % 4 === 0 ? 0.7 : 0.35);
    if (options.withSubdivision) {
      addClick(samples, time + 125, 0.07, 2100);
      addClick(samples, time + 250, 0.07, 2100);
      addClick(samples, time + 375, 0.07, 2100);
    }
  }

  // Client: same beats, but only after the mute point.
  if (options.clientOffsetMs !== null && options.clientOffsetMs !== undefined) {
    for (let beat = 0; beat < 10; beat += 1) {
      const time = 500 + beat * 500 + options.clientOffsetMs;
      if (time <= muteAt) continue;
      addClick(samples, time, beat % 4 === 0 ? 0.7 : 0.35, 1200);
    }
  }

  return { samples, muteAtMs: muteAt };
}

describe('click calibration', () => {
  it('detects click attacks and ignores quiet subdivision pips', () => {
    const { samples } = makeRecording({ clientOffsetMs: null, withSubdivision: true });
    const onsets = detectClickOnsets(samples, SAMPLE_RATE);
    expect(onsets.length).toBeGreaterThanOrEqual(8);
  });

  it('measures a client that is late as a negative correction', () => {
    const { samples, muteAtMs } = makeRecording({
      clientOffsetMs: 37,
      withSubdivision: true,
    });
    const result = measureCalibration(samples, SAMPLE_RATE, {
      beatPeriodMs: 500,
      beatPhaseMs: 500,
      muteAtMs,
    });
    expect(result).not.toBeNull();
    expect(result!.clientOnsets).toBeGreaterThanOrEqual(3);
    expect(result!.offsetMs).toBeGreaterThan(-50);
    expect(result!.offsetMs).toBeLessThan(-25);
  });

  it('measures a client that is early as a positive correction', () => {
    const { samples, muteAtMs } = makeRecording({ clientOffsetMs: -25 });
    const result = measureCalibration(samples, SAMPLE_RATE, {
      beatPeriodMs: 500,
      beatPhaseMs: 500,
      muteAtMs,
    });
    expect(result).not.toBeNull();
    expect(result!.offsetMs).toBeGreaterThan(15);
    expect(result!.offsetMs).toBeLessThan(40);
  });

  it('returns zero when the client is already aligned', () => {
    const { samples, muteAtMs } = makeRecording({ clientOffsetMs: 0 });
    const result = measureCalibration(samples, SAMPLE_RATE, {
      beatPeriodMs: 500,
      beatPhaseMs: 500,
      muteAtMs,
    });
    expect(result).not.toBeNull();
    expect(Math.abs(result!.offsetMs)).toBeLessThan(10);
  });

  it('refuses to guess when the host is not audible', () => {
    const samples = new Float32Array(SAMPLE_RATE * 3);
    const result = measureCalibration(samples, SAMPLE_RATE, {
      beatPeriodMs: 500,
      beatPhaseMs: 0,
      muteAtMs: 2_100,
    });
    expect(result).toBeNull();
  });

  it('computes a beat phase from an arbitrary anchor', () => {
    const grid = beatPhase(2_340, 1_000, 3, 125, 4);
    expect(grid).not.toBeNull();
    expect(grid!.periodMs).toBe(500);
    // Beats sit at 625, 1125, 1625, 2125, ...; 2125 is nearest to 2340.
    expect(grid!.phaseMs).toBeCloseTo(-215, 6);
  });
});
