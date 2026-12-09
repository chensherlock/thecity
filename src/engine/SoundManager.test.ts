import { afterEach, describe, expect, it } from 'vitest';
import { SoundManager, type SoundEffectId } from './SoundManager';

function makeAudioParam(initial = 0) {
  const param = {
    value: initial,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
    setTargetAtTime: (val: number) => {
      param.value = val;
    },
  };
  return param;
}

function makeGainNode() {
  const gain = {
    value: 1,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
    setTargetAtTime: (val: number) => {
      gain.value = val;
    },
  };
  return {
    gain,
    connect: () => {},
  };
}

describe('SoundManager', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('degrades gracefully without throwing in headless Node environment', () => {
    delete (globalThis as { window?: unknown }).window;
    const sm = new SoundManager();

    expect(sm.isMuted()).toBe(false);
    expect(sm.getVolume()).toBeCloseTo(0.7, 2);

    sm.setVolume(1.5);
    expect(sm.getVolume()).toBe(1);
    sm.setVolume(-0.4);
    expect(sm.getVolume()).toBe(0);
    sm.setVolume(0.65);

    expect(sm.toggleMute()).toBe(true);
    expect(sm.isMuted()).toBe(true);
    expect(sm.toggleMute()).toBe(false);

    expect(sm.unlock()).toBe(false);
    expect(() => {
      sm.play('road_build');
      sm.play('service_landmark');
      sm.updateAmbience({
        dt: 0.1,
        paused: false,
        cameraHeight: 60,
        nightFactor: 0.2,
        vehicleCount: 12,
        boatCount: 2,
        aircraftCount: 2,
        population: 120,
      });
      sm.dispose();
    }).not.toThrow();
  });

  it('synthesizes Web Audio nodes on play() when unlocked and suppresses playback when muted', () => {
    let oscCount = 0;
    let bufSrcCount = 0;
    let closed = false;

    class MockAudioContext {
      public state: AudioContextState = 'running';
      public currentTime = 1.0;
      public sampleRate = 44100;
      public destination = {};

      public createDynamicsCompressor() {
        return {
          threshold: makeAudioParam(-16),
          knee: makeAudioParam(18),
          ratio: makeAudioParam(4),
          attack: makeAudioParam(0.005),
          release: makeAudioParam(0.16),
          connect: () => {},
        };
      }

      public createGain() {
        return makeGainNode();
      }

      public createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: makeAudioParam(520),
          Q: makeAudioParam(0.5),
          connect: () => {},
        };
      }

      public createBuffer(_ch: number, len: number) {
        const arr = new Float32Array(len);
        return { getChannelData: () => arr };
      }

      public createBufferSource() {
        bufSrcCount += 1;
        return {
          buffer: null,
          loop: false,
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }

      public createOscillator() {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: makeAudioParam(440),
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }

      public resume() {
        return Promise.resolve();
      }

      public close() {
        closed = true;
        this.state = 'closed';
        return Promise.resolve();
      }
    }

    (globalThis as { window?: unknown }).window = {
      AudioContext: MockAudioContext,
    };

    const sm = new SoundManager();
    expect(sm.unlock()).toBe(true);
    expect(bufSrcCount).toBe(1); // continuous ambient bed started

    const effects: SoundEffectId[] = [
      'ui_click',
      'road_build',
      'bridge_build',
      'zone_paint',
      'service_landmark',
      'bulldoze',
      'select_boat',
      'select_aircraft',
      'cash_chime',
    ];
    for (const id of effects) {
      sm.play(id);
    }
    expect(oscCount).toBeGreaterThan(8);
    expect(bufSrcCount).toBeGreaterThan(1);

    // Muted suppresses new oscillator/sfx creation
    const prevOsc = oscCount;
    sm.setMuted(true);
    sm.play('service_water');
    expect(oscCount).toBe(prevOsc);

    // Setting volume > 0 auto-unmutes
    sm.setVolume(0.5);
    expect(sm.isMuted()).toBe(false);
    expect(sm.getVolume()).toBe(0.5);

    sm.dispose();
    expect(closed).toBe(true);
  });
});
