import { registerPlugin } from '@capacitor/core';
import { isNativeHost } from './lan-relay';

export interface NativeMetronomeConfig {
  bpm: number;
  beatsPerBar: number;
  subdivision: number;
  denominator: number;
  startTick: number;
  startDelayMs: number;
  totalTicks: number;
  volume: number;
  sound: string;
  title: string;
}

interface BackgroundMetronomePlugin {
  start(options: NativeMetronomeConfig): Promise<void>;
  update(options: NativeMetronomeConfig): Promise<void>;
  stop(): Promise<void>;
}

const BackgroundMetronome = registerPlugin<BackgroundMetronomePlugin>('BackgroundMetronome');

export async function startNativeMetronome(config: NativeMetronomeConfig): Promise<void> {
  if (!isNativeHost()) return;
  try {
    await BackgroundMetronome.start(config);
  } catch (error) {
    console.warn('Native background metronome could not start', error);
  }
}

export async function updateNativeMetronome(config: NativeMetronomeConfig): Promise<void> {
  if (!isNativeHost()) return;
  try {
    await BackgroundMetronome.update(config);
  } catch (error) {
    console.warn('Native background metronome could not update', error);
  }
}

export async function stopNativeMetronome(): Promise<void> {
  if (!isNativeHost()) return;
  try {
    await BackgroundMetronome.stop();
  } catch (error) {
    console.warn('Native background metronome could not stop', error);
  }
}
