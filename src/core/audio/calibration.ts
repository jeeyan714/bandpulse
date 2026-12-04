export interface ClickOnset {
  /** Milliseconds from the start of the recording. */
  timeMs: number;
  /** Envelope peak; used to ignore quieter subdivision pips. */
  strength: number;
}

export interface CalibrationMeasurement {
  /** Correction to add to the current offset: positive delays this device. */
  offsetMs: number;
  hostResidualMs: number;
  clientResidualMs: number;
  hostOnsets: number;
  clientOnsets: number;
  confidence: number;
}

export interface CalibrationOptions {
  /** Quarter-note interval in ms. */
  beatPeriodMs: number;
  /** A beat time relative to the start of the recording. */
  beatPhaseMs: number;
  /** When this device's click was muted (host-only reference section). */
  muteAtMs: number;
}

/**
 * Finds sharp transients in mono PCM. The detector is deliberately simple:
 * pre-emphasise, smooth a 1 ms envelope, then take local maxima above an
 * adaptive floor. It is tuned for click attacks, not for music.
 */
export function detectClickOnsets(samples: Float32Array, sampleRate: number): ClickOnset[] {
  const count = samples.length;
  if (count < 8 || sampleRate <= 0) return [];

  const envelope = new Float32Array(count);
  let previous = 0;
  let filtered = 0;
  for (let i = 0; i < count; i += 1) {
    const sample = samples[i];
    // First difference plus a slow leak: sharp attacks stand out from room hum.
    filtered = sample - previous + 0.98 * filtered;
    previous = sample;
    envelope[i] = Math.abs(filtered);
  }

  const window = Math.max(1, Math.round(sampleRate * 0.001));
  const smooth = new Float32Array(count);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += envelope[i];
    if (i >= window) sum -= envelope[i - window];
    smooth[i] = sum / window;
  }

  // Median works as a noise floor even when clicks occupy a few percent of
  // the recording.
  const stride = Math.max(1, Math.floor(count / 20000));
  const values: number[] = [];
  for (let i = 0; i < count; i += stride) values.push(smooth[i]);
  values.sort((a, b) => a - b);
  const noise = values[Math.floor(values.length * 0.5)] ?? 0;

  let maximum = 0;
  for (let i = 0; i < count; i += 1) {
    if (smooth[i] > maximum) maximum = smooth[i];
  }
  const threshold = Math.max(noise * 5, maximum * 0.04, 0.0001);
  if (maximum <= threshold) return [];

  const minGap = Math.max(1, Math.round(sampleRate * 0.06));
  const onsets: ClickOnset[] = [];
  let lastPeak = -minGap;

  for (let i = 1; i < count - 1; i += 1) {
    const value = smooth[i];
    if (value < threshold) continue;
    if (value < smooth[i - 1] || value < smooth[i + 1]) continue;
    if (i - lastPeak < minGap) {
      // Keep the stronger of two nearby peaks (a click can have a two-lobed
      // envelope, especially with reverb).
      const previousOnset = onsets[onsets.length - 1];
      if (previousOnset && value > previousOnset.strength) {
        previousOnset.timeMs = (findAttack(smooth, i, threshold) / sampleRate) * 1000;
        previousOnset.strength = value;
        lastPeak = i;
      }
      continue;
    }
    const attack = findAttack(smooth, i, Math.max(threshold, value * 0.2));
    onsets.push({ timeMs: (attack / sampleRate) * 1000, strength: value });
    lastPeak = i;
  }

  return onsets;
}

function findAttack(envelope: Float32Array, peak: number, floor: number): number {
  let index = peak;
  const limit = Math.max(0, peak - 2000);
  while (index > limit && envelope[index] > floor) index -= 1;
  return index;
}

/**
 * Compares the host-only section with the mixed section. Both sections use
 * the same capture clock, so the microphone's input latency cancels out; the
 * remaining difference is the two audio output paths.
 */
export function measureCalibration(
  samples: Float32Array,
  sampleRate: number,
  options: CalibrationOptions,
): CalibrationMeasurement | null {
  if (!(options.beatPeriodMs > 0)) return null;

  const onsets = detectClickOnsets(samples, sampleRate);
  if (onsets.length === 0) return null;

  // Use the host-only section's loudest click as the reference. Using the
  // global maximum fails when the already-aligned client doubles the accent.
  let hostStrongest = 0;
  for (const onset of onsets) {
    if (onset.timeMs < options.muteAtMs - 40) {
      hostStrongest = Math.max(hostStrongest, onset.strength);
    }
  }
  if (hostStrongest <= 0) return null;

  // Beat/accent clicks are much louder than subdivision pips. This keeps the
  // beat grid unambiguous and avoids aliasing with fast subdivisions.
  const beats = onsets.filter((onset) => onset.strength >= hostStrongest * 0.4);
  if (beats.length === 0) return null;

  const residual = (timeMs: number): number => {
    const beat = Math.round((timeMs - options.beatPhaseMs) / options.beatPeriodMs);
    return timeMs - (options.beatPhaseMs + beat * options.beatPeriodMs);
  };

  const hostResiduals = beats
    .filter((onset) => onset.timeMs < options.muteAtMs - 40)
    .map((onset) => residual(onset.timeMs))
    .filter((value) => Math.abs(value) <= 250);

  const mixed = beats.filter((onset) => onset.timeMs > options.muteAtMs + 40);
  const mixedResiduals = mixed
    .map((onset) => residual(onset.timeMs))
    .filter((value) => Math.abs(value) <= 250);

  if (hostResiduals.length < 2 || mixedResiduals.length < 2) return null;

  const hostResidual = median(hostResiduals);
  const clientResiduals = mixedResiduals.filter(
    (value) => Math.abs(value - hostResidual) > 10,
  );
  if (clientResiduals.length === 0) {
    // Both clicks land on the same beat phase; there is nothing left to fix.
    return {
      offsetMs: 0,
      hostResidualMs: hostResidual,
      clientResidualMs: hostResidual,
      hostOnsets: hostResiduals.length,
      clientOnsets: 0,
      confidence: 0.5,
    };
  }

  const clientResidual = median(clientResiduals);
  const correction = Math.max(-300, Math.min(300, hostResidual - clientResidual));
  const confidence = Math.min(1, Math.min(hostResiduals.length, clientResiduals.length) / 4);

  return {
    offsetMs: correction,
    hostResidualMs: hostResidual,
    clientResidualMs: clientResidual,
    hostOnsets: hostResiduals.length,
    clientOnsets: clientResiduals.length,
    confidence,
  };
}

/** The current beat phase in the same clock as hostNow(). */
export function beatPhase(
  hostNowMs: number,
  anchorHostTime: number,
  anchorTick: number,
  tickMs: number,
  subdivision: number,
): { periodMs: number; phaseMs: number } | null {
  const beatMs = tickMs * subdivision;
  if (!(beatMs > 0)) return null;
  const beats = (hostNowMs - anchorHostTime) / beatMs + anchorTick / subdivision;
  const beatIndex = Math.round(beats);
  const beatHost = anchorHostTime + (beatIndex * subdivision - anchorTick) * tickMs;
  return { periodMs: beatMs, phaseMs: beatHost - hostNowMs };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}
