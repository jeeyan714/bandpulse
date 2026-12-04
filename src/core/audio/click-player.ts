import type { ClickKind, ClickSound } from '../types';

type Wave = 'sine' | 'triangle' | 'square';

interface ClickSpec {
  freq: number;
  gain: number;
  decay: number;
  noise: number;
  wave?: Wave;
  overtone?: number;
}

type Profile = Record<ClickKind, ClickSpec>;

/**
 * Per-device click timbres. Each is synthesized offline; the band can pick
 * different tones (e.g. drummer gets a woodblock, guitarist a beep).
 */
const PROFILES: Record<ClickSound, Profile> = {
  mechanical: {
    accent: { freq: 2200, gain: 1.0, decay: 0.022, noise: 0.55, wave: 'triangle', overtone: 0.4 },
    beat: { freq: 1650, gain: 0.7, decay: 0.018, noise: 0.42, wave: 'triangle', overtone: 0.3 },
    sub: { freq: 1500, gain: 0.22, decay: 0.01, noise: 0.15, wave: 'triangle', overtone: 0.15 },
  },
  classic: {
    accent: { freq: 1568, gain: 1.0, decay: 0.032, noise: 0.35, overtone: 0.18 },
    beat: { freq: 1046, gain: 0.62, decay: 0.026, noise: 0.16, overtone: 0.18 },
    sub: { freq: 900, gain: 0.22, decay: 0.016, noise: 0.05, overtone: 0.18 },
  },
  beep: {
    accent: { freq: 1318, gain: 0.8, decay: 0.065, noise: 0.01, wave: 'sine', overtone: 0 },
    beat: { freq: 988, gain: 0.5, decay: 0.055, noise: 0.005, wave: 'sine', overtone: 0 },
    sub: { freq: 880, gain: 0.18, decay: 0.035, noise: 0, wave: 'sine', overtone: 0 },
  },
  wood: {
    accent: { freq: 1760, gain: 0.95, decay: 0.019, noise: 0.85, wave: 'sine', overtone: 0.35 },
    beat: { freq: 1400, gain: 0.55, decay: 0.014, noise: 0.55, wave: 'sine', overtone: 0.25 },
    sub: { freq: 1200, gain: 0.2, decay: 0.009, noise: 0.25, wave: 'sine', overtone: 0.15 },
  },
  tick: {
    accent: { freq: 2240, gain: 0.65, decay: 0.012, noise: 0.4, wave: 'triangle', overtone: 0 },
    beat: { freq: 1800, gain: 0.4, decay: 0.009, noise: 0.22, wave: 'triangle', overtone: 0 },
    sub: { freq: 1240, gain: 0.16, decay: 0.007, noise: 0.1, wave: 'triangle', overtone: 0 },
  },
};

/**
 * Low-latency click synthesis. Buffers are generated once per selected tone
 * and scheduled on the Web Audio clock. Nothing is fetched, so clicks work
 * fully offline.
 */
export class ClickPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<ClickSound, Record<ClickKind, AudioBuffer>>();
  private active = new Set<AudioBufferSourceNode>();
  private sound: ClickSound = 'classic';
  private volumeLevel = 0.9;
  private muted = false;

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  get currentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /**
   * Maps a local performance.now() timestamp to the AudioContext timeline.
   * getOutputTimestamp includes the device's output latency, so the click is
   * scheduled for when it will actually be heard rather than when it is
   * rendered. Falls back to subtracting baseLatency/outputLatency.
   */
  audioTimeFor(localPerformanceMs: number): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    const stamp =
      typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    const contextTime = stamp?.contextTime;
    const performanceTime = stamp?.performanceTime;
    const now = performance.now();
    // Some WebViews return stale/zero timestamps after a suspend. Only trust
    // a timestamp that is close to the current clocks; otherwise fall back to
    // the stable currentTime + performance.now() mapping.
    if (
      contextTime !== undefined &&
      performanceTime !== undefined &&
      Number.isFinite(contextTime) &&
      performanceTime > 0 &&
      Math.abs(performanceTime - now) < 1_000 &&
      Math.abs(contextTime - ctx.currentTime) < 0.5
    ) {
      return contextTime + (localPerformanceMs - performanceTime) / 1000;
    }
    const latency = (ctx.baseLatency ?? 0) + (ctx.outputLatency ?? 0);
    return ctx.currentTime + (localPerformanceMs - now) / 1000 - latency;
  }

  get outputLatencyMs(): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    const base = (ctx.baseLatency ?? 0) + (ctx.outputLatency ?? 0);
    return Math.round(base * 1000);
  }

  get clickSound(): ClickSound {
    return this.sound;
  }

  setSound(sound: ClickSound): void {
    this.sound = sound;
  }

  async init(): Promise<boolean> {
    if (this.ctx) {
      if (this.ctx.state !== 'running') {
        try {
          await this.ctx.resume();
        } catch {
          return false;
        }
      }
      return this.ctx.state === 'running';
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return false;
    try {
      const ctx = new Ctor({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volumeLevel;
      this.master.connect(ctx.destination);
      this.buffers.clear();
      this.ensureBuffers(this.sound);
      if (ctx.state !== 'running') await ctx.resume();
      return ctx.state === 'running';
    } catch {
      return false;
    }
  }

  get volume(): number {
    return this.volumeLevel;
  }

  setVolume(value: number): void {
    this.volumeLevel = Math.max(0, Math.min(1, value));
    if (this.master) {
      this.master.gain.value = this.muted ? 0 : this.volumeLevel;
    }
  }

  /**
   * Temporarily silences this device while keeping its scheduler running.
   * Used by auto calibration for the host-only reference section.
   */
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) {
      this.master.gain.value = muted ? 0 : this.volumeLevel;
    }
  }

  /** `when` is an absolute AudioContext time in seconds. */
  play(kind: ClickKind, when: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const buffers = this.ensureBuffers(this.sound);
    const buffer = buffers[kind];
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.master);
    source.onended = () => this.active.delete(source);
    this.active.add(source);
    try {
      source.start(Math.max(when, ctx.currentTime - 0.001));
    } catch {
      this.active.delete(source);
    }
  }

  stopAll(): void {
    for (const source of this.active) {
      try {
        source.stop();
      } catch {
        /* already ended */
      }
    }
    this.active.clear();
  }

  async close(): Promise<void> {
    this.stopAll();
    const ctx = this.ctx;
    this.ctx = null;
    this.buffers.clear();
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        /* ignore */
      }
    }
  }

  private ensureBuffers(sound: ClickSound): Record<ClickKind, AudioBuffer> {
    const ctx = this.ctx;
    if (!ctx) throw new Error('AudioContext not initialised');
    const cached = this.buffers.get(sound);
    if (cached) return cached;
    const profile = PROFILES[sound];
    const generated: Record<ClickKind, AudioBuffer> = {
      accent: renderClick(ctx, profile.accent),
      beat: renderClick(ctx, profile.beat),
      sub: renderClick(ctx, profile.sub),
    };
    this.buffers.set(sound, generated);
    return generated;
  }
}

function renderClick(ctx: BaseAudioContext, spec: ClickSpec): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * spec.decay * 2.5));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x2f6e2b1;
  const overtoneGain = spec.overtone ?? 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / ctx.sampleRate;
    const envelope = Math.exp(-t / spec.decay);
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const noise = (seed / 0xffffffff) * 2 - 1;
    const attack = Math.min(1, t / 0.0015);
    const phase = Math.sin(2 * Math.PI * spec.freq * t);
    const tone =
      spec.wave === 'square'
        ? Math.sign(phase)
        : spec.wave === 'triangle'
          ? (2 / Math.PI) * Math.asin(phase)
          : phase;
    const overtone = Math.sin(2 * Math.PI * spec.freq * 2.02 * t) * overtoneGain;
    data[i] =
      (tone + overtone) * envelope * attack * spec.gain * 0.6 +
      noise * spec.noise * envelope * 0.35;
  }
  return buffer;
}
