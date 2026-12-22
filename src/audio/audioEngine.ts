import { useSyncExternalStore } from 'react';
import { TAPES } from '../data/tapes';
import type { TapeTrack } from '../types/journal';

export interface AudioEngineState {
  isUnlocked: boolean;
  isPlaying: boolean;
  isDucked: boolean;
  isEjecting: boolean;
  isSwapping: boolean;
  currentTapeIndex: number;
  currentTape: TapeTrack;
  tapes: TapeTrack[];
  elapsedSeconds: number;
  durationSeconds: number;
  elapsed: string;
  progress: number;
  sourceMode: 'file' | 'synth';
}

function parseDurationToSeconds(duration: string): number {
  const parts = duration.split(':').map((part) => Number.parseInt(part, 10));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return Math.max(1, parts[0] * 60 + parts[1]);
  }
  return 180;
}

export function formatTime(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Four warm, nostalgic harmonic chord progressions (frequencies in Hz)
 * used by the built-in Rhodes + music-box synthesizer fallback.
 */
const CHORD_PRESETS: readonly number[][][] = [
  // Preset 0 — Late October Demo (Fmaj7 -> Dm9 -> Bbmaj7 -> C6)
  [
    [174.61, 220.0, 261.63, 329.63, 440.0],
    [146.83, 220.0, 261.63, 329.63, 392.0],
    [116.54, 174.61, 220.0, 293.66, 349.23],
    [130.81, 196.0, 220.0, 293.66, 329.63],
  ],
  // Preset 1 — Voice Note Interlude (Cmaj9 -> Am7 -> Fmaj7 -> G6)
  [
    [130.81, 196.0, 246.94, 293.66, 329.63],
    [110.0, 164.81, 220.0, 261.63, 392.0],
    [174.61, 220.0, 261.63, 329.63, 392.0],
    [196.0, 246.94, 293.66, 329.63, 440.0],
  ],
  // Preset 2 — Miles Between Cities (Ebmaj7 -> Cm9 -> Abmaj7 -> Bb6)
  [
    [155.56, 233.08, 293.66, 349.23, 392.0],
    [130.81, 196.0, 233.08, 293.66, 349.23],
    [103.83, 155.56, 207.65, 246.94, 311.13],
    [116.54, 174.61, 233.08, 293.66, 349.23],
  ],
  // Preset 3 — Year Four Waltz (Dmaj7 -> Bm7 -> Gmaj7 -> A6)
  [
    [146.83, 220.0, 277.18, 329.63, 369.99],
    [123.47, 185.0, 220.0, 293.66, 369.99],
    [196.0, 246.94, 293.66, 369.99, 440.0],
    [110.0, 164.81, 220.0, 277.18, 329.63],
  ],
];

const INITIAL_TAPE = TAPES[0];

class PersistentAudioEngine {
  private ctx: AudioContext | null = null;
  private duckGain: GainNode | null = null;
  private synthGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private printerMasterGain: GainNode | null = null;

  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private audioLoadToken = 0;

  private synthIntervalId: number | null = null;
  private progressIntervalId: number | null = null;
  private ejectTimeoutId: number | null = null;
  private swapFallbackTimerId: number | null = null;
  private pendingAutoPlay = false;
  private stepCounter = 0;

  private state: AudioEngineState = {
    isUnlocked: false,
    isPlaying: false,
    isDucked: false,
    isEjecting: false,
    isSwapping: false,
    currentTapeIndex: 0,
    currentTape: INITIAL_TAPE,
    tapes: TAPES,
    elapsedSeconds: 0,
    durationSeconds: parseDurationToSeconds(INITIAL_TAPE.duration),
    elapsed: '00:00',
    progress: 0,
    sourceMode: 'synth',
  };

  private listeners = new Set<() => void>();

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): AudioEngineState => this.state;

  private emit(partial: Partial<AudioEngineState>): void {
    const nextTape = partial.currentTape ?? this.state.currentTape;
    const durationSeconds = partial.durationSeconds ?? this.state.durationSeconds;
    const elapsedSeconds = Math.min(
      durationSeconds,
      Math.max(0, partial.elapsedSeconds ?? this.state.elapsedSeconds)
    );
    const progress = durationSeconds > 0 ? Math.min(1, elapsedSeconds / durationSeconds) : 0;

    this.state = {
      ...this.state,
      ...partial,
      currentTape: nextTape,
      durationSeconds,
      elapsedSeconds,
      elapsed: formatTime(elapsedSeconds),
      progress,
    };

    for (const listener of this.listeners) {
      listener();
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.value = 0.85;
      masterGain.connect(ctx.destination);

      const duckGain = ctx.createGain();
      duckGain.gain.value = this.state.isDucked ? 0.16 : 1.0;
      duckGain.connect(masterGain);

      const synthFilter = ctx.createBiquadFilter();
      synthFilter.type = 'lowpass';
      synthFilter.frequency.value = 1450;
      synthFilter.Q.value = 0.7;
      synthFilter.connect(duckGain);

      const synthGain = ctx.createGain();
      synthGain.gain.value = 0.0;
      synthGain.connect(synthFilter);

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.35;
      sfxGain.connect(masterGain);

      this.ctx = ctx;
      this.duckGain = duckGain;
      this.synthGain = synthGain;
      this.sfxGain = sfxGain;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private unlock(): boolean {
    const ctx = this.ensureContext();
    if (!this.state.isUnlocked) {
      this.emit({ isUnlocked: true });
    }
    return ctx !== null;
  }

  /**
   * Unlocks Web Audio on the Cover's primary user gesture and begins Tape 01.
   */
  public enterWithSound = (): void => {
    this.unlock();
    void this.play();
  };

  public play = async (): Promise<void> => {
    if (this.state.isSwapping || this.state.isEjecting) return;
    this.unlock();
    this.playMechanicalClick(1.06);
    const tape = this.state.currentTape;
    const token = ++this.audioLoadToken;

    this.emit({ isPlaying: true });
    this.startProgressTicker();

    const hasPlayableFile = await this.probeAudioUrl(tape.audioUrl);
    if (token !== this.audioLoadToken || !this.state.isPlaying) return;

    if (hasPlayableFile && tape.audioUrl) {
      const started = await this.startFilePlayback(tape.audioUrl, token);
      if (started) {
        this.stopSynthLoop();
        this.emit({ sourceMode: 'file' });
        return;
      }
    }

    if (token !== this.audioLoadToken || !this.state.isPlaying) return;
    this.stopFilePlayback();
    this.emit({ sourceMode: 'synth' });
    this.startSynthLoop();
  };

  public pause = (): void => {
    this.audioLoadToken++;
    this.stopProgressTicker();
    this.stopSynthLoop();
    this.pauseFilePlayback();
    this.playMechanicalClick(0.8);
    this.emit({ isPlaying: false });
  };

  public toggle = (): void => {
    if (this.state.isSwapping || this.state.isEjecting) return;
    if (this.state.isPlaying) {
      this.pause();
    } else {
      void this.play();
    }
  };

  private clearSwapTimers(): void {
    if (this.ejectTimeoutId !== null) {
      window.clearTimeout(this.ejectTimeoutId);
      this.ejectTimeoutId = null;
    }
    if (this.swapFallbackTimerId !== null) {
      window.clearTimeout(this.swapFallbackTimerId);
      this.swapFallbackTimerId = null;
    }
  }

  /**
   * Begins a synchronized cassette swap: pauses current playback, plays the
   * mechanical eject SFX, flags swapping/ejecting state, and updates `currentTape`
   * so `CassetteDeck3D` runs its 5-phase choreography before `completeSwap`.
   */
  private beginTapeSwap(targetIndex: number, autoPlay: boolean): void {
    if (this.state.isSwapping || this.state.isEjecting) return;

    const safeIdx = ((targetIndex % TAPES.length) + TAPES.length) % TAPES.length;
    const nextTape = TAPES[safeIdx];

    this.clearSwapTimers();
    this.pendingAutoPlay = autoPlay;
    this.audioLoadToken++;
    this.stopProgressTicker();
    this.stopSynthLoop();
    this.stopFilePlayback();
    this.stepCounter = 0;

    this.unlock();
    this.playEjectSfx();

    this.emit({
      isPlaying: false,
      isSwapping: true,
      isEjecting: true,
      currentTapeIndex: safeIdx,
      currentTape: nextTape,
      durationSeconds: parseDurationToSeconds(nextTape.duration),
      elapsedSeconds: 0,
      sourceMode: 'synth',
    });

    // Brief eject pulse so the Walkman door opens without holding phase transitions
    this.ejectTimeoutId = window.setTimeout(() => {
      this.ejectTimeoutId = null;
      if (this.state.isEjecting) {
        this.emit({ isEjecting: false });
      }
    }, 320);

    // Safety fallback timer in case WebGL is unavailable or unmounted mid-swap
    this.swapFallbackTimerId = window.setTimeout(() => {
      this.swapFallbackTimerId = null;
      this.completeSwap();
    }, 3400);
  }

  /**
   * Finalizes an active cassette swap when `CassetteDeck3D` finishes closing
   * its door (or when the non-WebGL fallback timer fires) and resumes playback
   * if requested.
   */
  public completeSwap = (): void => {
    if (!this.state.isSwapping && !this.state.isEjecting) return;

    this.clearSwapTimers();
    const shouldPlay = this.pendingAutoPlay;
    this.pendingAutoPlay = false;

    this.emit({ isSwapping: false, isEjecting: false });

    if (shouldPlay) {
      void this.play();
    }
  };

  public selectTape = (index: number, autoPlay = true): void => {
    if (this.state.isSwapping || this.state.isEjecting) return;

    const safeIdx = ((index % TAPES.length) + TAPES.length) % TAPES.length;
    if (safeIdx === this.state.currentTapeIndex) {
      if (autoPlay && !this.state.isPlaying) {
        void this.play();
      }
      return;
    }

    this.beginTapeSwap(safeIdx, autoPlay);
  };

  public nextTape = (): void => {
    if (this.state.isSwapping || this.state.isEjecting || TAPES.length <= 1) return;
    this.beginTapeSwap(this.state.currentTapeIndex + 1, this.state.isPlaying);
  };

  public prevTape = (): void => {
    if (this.state.isSwapping || this.state.isEjecting || TAPES.length <= 1) return;
    this.beginTapeSwap(this.state.currentTapeIndex - 1, this.state.isPlaying);
  };

  /**
   * Tactile cassette eject / swap sequence: plays mechanical eject SFX,
   * triggers the 5-phase cassette swap choreography, and loads the next tape.
   */
  public eject = (): void => {
    if (this.state.isSwapping || this.state.isEjecting) return;
    this.beginTapeSwap(this.state.currentTapeIndex + 1, this.state.isPlaying);
  };

  /**
   * Smoothly ducks background tape volume when a Memory video plays with sound.
   */
  public setDucked = (ducked: boolean): void => {
    if (this.state.isDucked === ducked) return;
    this.emit({ isDucked: ducked });

    const targetGain = ducked ? 0.16 : 1.0;
    if (this.ctx && this.duckGain) {
      const now = this.ctx.currentTime;
      this.duckGain.gain.cancelScheduledValues(now);
      this.duckGain.gain.setTargetAtTime(targetGain, now, 0.18);
    } else if (this.audioEl) {
      try {
        this.audioEl.volume = ducked ? 0.18 : 0.85;
      } catch {
        // Ignore read-only volume on iOS
      }
    }
  };

  public seek = (ratio: number): void => {
    if (this.state.isSwapping || this.state.isEjecting) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const targetSec = clamped * this.state.durationSeconds;
    if (this.audioEl && this.state.sourceMode === 'file' && Number.isFinite(this.audioEl.duration)) {
      this.audioEl.currentTime = clamped * this.audioEl.duration;
    }
    this.emit({ elapsedSeconds: targetSec });
  };

  private async probeAudioUrl(url?: string): Promise<boolean> {
    if (!url) return false;
    try {
      const response = await fetch(url, { method: 'HEAD' });
      if (!response.ok) return false;
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      return (
        contentType.startsWith('audio/') ||
        contentType.startsWith('application/ogg') ||
        contentType.startsWith('video/mp4') ||
        contentType.startsWith('application/mp4')
      );
    } catch {
      return false;
    }
  }

  private async startFilePlayback(url: string, token: number): Promise<boolean> {
    try {
      if (!this.audioEl) {
        const el = new Audio();
        el.loop = true;
        el.preload = 'auto';
        el.crossOrigin = 'anonymous';

        const syncRealDuration = () => {
          const activeUrl = this.state.currentTape.audioUrl;
          const expectedSrc = activeUrl
            ? new URL(activeUrl, window.location.origin).href
            : null;
          if (
            this.audioEl === el &&
            !this.state.isSwapping &&
            expectedSrc &&
            el.src === expectedSrc &&
            Number.isFinite(el.duration) &&
            el.duration > 0
          ) {
            this.emit({ durationSeconds: el.duration });
          }
        };
        el.addEventListener('loadedmetadata', syncRealDuration);
        el.addEventListener('durationchange', syncRealDuration);
        this.audioEl = el;
      }

      if (this.audioEl.src !== new URL(url, window.location.origin).href) {
        this.audioEl.src = url;
      }
      if (this.state.elapsedSeconds > 0) {
        try {
          this.audioEl.currentTime = this.state.elapsedSeconds;
        } catch {
          // Ignore seek before metadata is ready
        }
      }

      if (this.ctx && this.duckGain && !this.mediaSource) {
        try {
          this.mediaSource = this.ctx.createMediaElementSource(this.audioEl);
          this.mediaSource.connect(this.duckGain);
        } catch {
          // Fallback to native element output if already connected
        }
      }

      await this.audioEl.play();
      if (token !== this.audioLoadToken) {
        this.audioEl.pause();
        return false;
      }

      if (Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
        this.emit({ durationSeconds: this.audioEl.duration });
      }
      return true;
    } catch {
      return false;
    }
  }

  private pauseFilePlayback(): void {
    if (this.audioEl) {
      this.audioEl.pause();
    }
  }

  private stopFilePlayback(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      try {
        this.audioEl.currentTime = 0;
      } catch {
        // Ignore unready audio element
      }
    }
  }

  private startProgressTicker(): void {
    this.stopProgressTicker();
    this.progressIntervalId = window.setInterval(() => {
      if (!this.state.isPlaying) return;

      if (
        this.audioEl &&
        this.state.sourceMode === 'file' &&
        !this.audioEl.paused &&
        Number.isFinite(this.audioEl.duration) &&
        this.audioEl.duration > 0
      ) {
        this.emit({
          elapsedSeconds: this.audioEl.currentTime,
          durationSeconds: this.audioEl.duration,
        });
        return;
      }

      const nextElapsed = this.state.elapsedSeconds + 0.5;
      if (nextElapsed >= this.state.durationSeconds) {
        this.emit({ elapsedSeconds: 0 });
      } else {
        this.emit({ elapsedSeconds: nextElapsed });
      }
    }, 500);
  }

  private stopProgressTicker(): void {
    if (this.progressIntervalId !== null) {
      window.clearInterval(this.progressIntervalId);
      this.progressIntervalId = null;
    }
  }

  private startSynthLoop(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.synthGain) return;

    const now = ctx.currentTime;
    this.synthGain.gain.cancelScheduledValues(now);
    this.synthGain.gain.setTargetAtTime(0.24, now, 0.25);

    this.stopSynthLoop(false);
    this.triggerSynthStep();

    this.synthIntervalId = window.setInterval(() => {
      if (!this.state.isPlaying || this.state.sourceMode !== 'synth') return;
      this.triggerSynthStep();
    }, 850);
  }

  private stopSynthLoop(fadeOut = true): void {
    if (this.synthIntervalId !== null) {
      window.clearInterval(this.synthIntervalId);
      this.synthIntervalId = null;
    }
    if (fadeOut && this.ctx && this.synthGain) {
      const now = this.ctx.currentTime;
      this.synthGain.gain.cancelScheduledValues(now);
      this.synthGain.gain.setTargetAtTime(0.0, now, 0.14);
    }
  }

  private triggerSynthStep(): void {
    const ctx = this.ctx;
    const target = this.synthGain;
    if (!ctx || !target) return;

    const presetIdx =
      Math.abs(this.state.currentTape.chordPreset) % CHORD_PRESETS.length;
    const progression = CHORD_PRESETS[presetIdx];
    const chordIndex = Math.floor(this.stepCounter / 4) % progression.length;
    const beatInBar = this.stepCounter % 4;
    const chord = progression[chordIndex];
    const now = ctx.currentTime;

    // On downbeat of each 4-step bar, swell a warm Rhodes-like chord pad
    if (beatInBar === 0) {
      chord.slice(0, 4).forEach((freq, i) => {
        this.scheduleTone(freq, now + i * 0.035, 3.3, 'triangle', 0.075);
        this.scheduleTone(freq * 1.002, now + i * 0.035, 3.2, 'sine', 0.045);
      });
    }

    // Gentle music-box arpeggio voice per beat
    const notePool = [chord[1], chord[2], chord[3], chord[4] ?? chord[2] * 2];
    const bellFreq = notePool[(beatInBar + chordIndex) % notePool.length] * 2;
    this.scheduleTone(bellFreq, now + 0.02, 1.35, 'sine', 0.055);

    this.stepCounter += 1;
  }

  private scheduleTone(
    freq: number,
    startTime: number,
    duration: number,
    type: OscillatorType,
    peakGain: number
  ): void {
    const ctx = this.ctx;
    const dest = this.synthGain;
    if (!ctx || !dest) return;

    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(env);
    env.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.04);
  }

  /**
   * Subtle tactile cassette mechanical switch click.
   */
  public playMechanicalClick = (pitchScale = 1): void => {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190 * pitchScale, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.045);

    env.gain.setValueAtTime(0.22, now);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

    osc.connect(env);
    env.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 0.06);
  };

  /**
   * Tactile two-stage cassette lid eject & spring release SFX.
   */
  public playEjectSfx = (): void => {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime;

    // Latch release click
    const latchOsc = ctx.createOscillator();
    const latchEnv = ctx.createGain();
    latchOsc.type = 'square';
    latchOsc.frequency.setValueAtTime(340, now);
    latchOsc.frequency.exponentialRampToValueAtTime(110, now + 0.05);
    latchEnv.gain.setValueAtTime(0.12, now);
    latchEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    latchOsc.connect(latchEnv);
    latchEnv.connect(this.sfxGain);
    latchOsc.start(now);
    latchOsc.stop(now + 0.06);

    // Soft spring thunk 95ms later
    const springOsc = ctx.createOscillator();
    const springEnv = ctx.createGain();
    springOsc.type = 'sine';
    springOsc.frequency.setValueAtTime(135, now + 0.095);
    springOsc.frequency.exponentialRampToValueAtTime(52, now + 0.21);
    springEnv.gain.setValueAtTime(0.0001, now + 0.095);
    springEnv.gain.linearRampToValueAtTime(0.24, now + 0.11);
    springEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    springOsc.connect(springEnv);
    springEnv.connect(this.sfxGain);
    springOsc.start(now + 0.095);
    springOsc.stop(now + 0.24);
  };

  /**
   * Crisp tactile cassette-on-hub seat click + soft spring detent.
   */
  public playTapeInsertSfx = (): void => {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime;

    // Hub spline alignment click
    const hubOsc = ctx.createOscillator();
    const hubEnv = ctx.createGain();
    hubOsc.type = 'triangle';
    hubOsc.frequency.setValueAtTime(280, now);
    hubOsc.frequency.exponentialRampToValueAtTime(84, now + 0.04);
    hubEnv.gain.setValueAtTime(0.22, now);
    hubEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    hubOsc.connect(hubEnv);
    hubEnv.connect(this.sfxGain);
    hubOsc.start(now);
    hubOsc.stop(now + 0.055);

    // Subtle crisp plastic detent transient
    const tickOsc = ctx.createOscillator();
    const tickEnv = ctx.createGain();
    tickOsc.type = 'sine';
    tickOsc.frequency.setValueAtTime(760, now);
    tickOsc.frequency.exponentialRampToValueAtTime(240, now + 0.022);
    tickEnv.gain.setValueAtTime(0.09, now);
    tickEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
    tickOsc.connect(tickEnv);
    tickEnv.connect(this.sfxGain);
    tickOsc.start(now);
    tickOsc.stop(now + 0.032);

    // Soft spring detent seat 45ms later
    const detentOsc = ctx.createOscillator();
    const detentEnv = ctx.createGain();
    detentOsc.type = 'sine';
    detentOsc.frequency.setValueAtTime(148, now + 0.045);
    detentOsc.frequency.exponentialRampToValueAtTime(60, now + 0.135);
    detentEnv.gain.setValueAtTime(0.0001, now + 0.045);
    detentEnv.gain.linearRampToValueAtTime(0.18, now + 0.055);
    detentEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);
    detentOsc.connect(detentEnv);
    detentEnv.connect(this.sfxGain);
    detentOsc.start(now + 0.045);
    detentOsc.stop(now + 0.16);
  };

  /**
   * Tactile metallic alloy latch-shut snap + damped low housing thud.
   */
  public playDoorCloseSfx = (): void => {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime;

    // Metallic alloy latch snap
    const snapOsc = ctx.createOscillator();
    const snapEnv = ctx.createGain();
    snapOsc.type = 'square';
    snapOsc.frequency.setValueAtTime(520, now);
    snapOsc.frequency.exponentialRampToValueAtTime(155, now + 0.038);
    snapEnv.gain.setValueAtTime(0.11, now);
    snapEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
    snapOsc.connect(snapEnv);
    snapEnv.connect(this.sfxGain);
    snapOsc.start(now);
    snapOsc.stop(now + 0.05);

    // High alloy rim ping
    const pingOsc = ctx.createOscillator();
    const pingEnv = ctx.createGain();
    pingOsc.type = 'sine';
    pingOsc.frequency.setValueAtTime(1320, now);
    pingOsc.frequency.exponentialRampToValueAtTime(640, now + 0.028);
    pingEnv.gain.setValueAtTime(0.075, now);
    pingEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    pingOsc.connect(pingEnv);
    pingEnv.connect(this.sfxGain);
    pingOsc.start(now);
    pingOsc.stop(now + 0.038);

    // Damped low housing thud
    const thudOsc = ctx.createOscillator();
    const thudEnv = ctx.createGain();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(118, now + 0.016);
    thudOsc.frequency.exponentialRampToValueAtTime(44, now + 0.13);
    thudEnv.gain.setValueAtTime(0.0001, now + 0.016);
    thudEnv.gain.linearRampToValueAtTime(0.25, now + 0.026);
    thudEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    thudOsc.connect(thudEnv);
    thudEnv.connect(this.sfxGain);
    thudOsc.start(now + 0.016);
    thudOsc.stop(now + 0.155);
  };

  private createShapedNoiseBuffer(
    ctx: AudioContext,
    duration: number,
    warmth = 0.62
  ): AudioBuffer {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = buffer.getChannelData(0);

    let prev = 0;
    const drive = 1 - warmth;
    for (let i = 0; i < sampleCount; i++) {
      const white = Math.random() * 2 - 1;
      prev = prev * warmth + white * drive;
      channel[i] = prev;
    }
    return buffer;
  }

  /**
   * Realistic multi-layer cotton-paper page flip (crisp edge flick, warm
   * sweeping rustle, and soft settle pat). Unlocks audio on Page 1 immediately.
   */
  public playPaperTurn = (intensity = 1): void => {
    if (!this.unlock() || !this.ctx || !this.sfxGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime + (ctx.state === 'suspended' ? 0.015 : 0);
    const scale = Math.min(1.35, Math.max(0.65, intensity));

    // Layer 1: Crisp textured paper-lift / page-edge flick (~65ms)
    const flickDur = 0.065;
    const flickNoise = ctx.createBufferSource();
    flickNoise.buffer = this.createShapedNoiseBuffer(ctx, flickDur, 0.35);

    const flickFilter = ctx.createBiquadFilter();
    flickFilter.type = 'bandpass';
    flickFilter.Q.value = 2.4;
    flickFilter.frequency.setValueAtTime(1800, now);
    flickFilter.frequency.exponentialRampToValueAtTime(950, now + flickDur);

    const flickEnv = ctx.createGain();
    flickEnv.gain.setValueAtTime(0.0001, now);
    flickEnv.gain.linearRampToValueAtTime(0.26 * scale, now + 0.008);
    flickEnv.gain.exponentialRampToValueAtTime(0.0001, now + flickDur);

    flickNoise.connect(flickFilter);
    flickFilter.connect(flickEnv);
    flickEnv.connect(this.sfxGain);
    flickNoise.start(now);
    flickNoise.stop(now + flickDur + 0.015);

    // Layer 2: Warm sweeping cotton-paper turn rustle (~260ms)
    const sweepStart = now + 0.022;
    const sweepDur = 0.26;
    const sweepNoise = ctx.createBufferSource();
    sweepNoise.buffer = this.createShapedNoiseBuffer(ctx, sweepDur, 0.68);

    const sweepFilter = ctx.createBiquadFilter();
    sweepFilter.type = 'bandpass';
    sweepFilter.Q.value = 1.15;
    sweepFilter.frequency.setValueAtTime(1200, sweepStart);
    sweepFilter.frequency.exponentialRampToValueAtTime(520, sweepStart + 0.13);
    sweepFilter.frequency.exponentialRampToValueAtTime(820, sweepStart + sweepDur);

    const sweepEnv = ctx.createGain();
    sweepEnv.gain.setValueAtTime(0.0001, sweepStart);
    sweepEnv.gain.linearRampToValueAtTime(0.34 * scale, sweepStart + 0.065);
    sweepEnv.gain.exponentialRampToValueAtTime(0.0001, sweepStart + sweepDur);

    sweepNoise.connect(sweepFilter);
    sweepFilter.connect(sweepEnv);
    sweepEnv.connect(this.sfxGain);
    sweepNoise.start(sweepStart);
    sweepNoise.stop(sweepStart + sweepDur + 0.02);

    // Subtle soft page-settle pat (~185ms)
    const settleStart = now + 0.185;
    const settleDur = 0.065;
    const settleNoise = ctx.createBufferSource();
    settleNoise.buffer = this.createShapedNoiseBuffer(ctx, settleDur, 0.72);

    const settleFilter = ctx.createBiquadFilter();
    settleFilter.type = 'lowpass';
    settleFilter.frequency.setValueAtTime(480, settleStart);
    settleFilter.frequency.exponentialRampToValueAtTime(210, settleStart + settleDur);

    const settleEnv = ctx.createGain();
    settleEnv.gain.setValueAtTime(0.0001, settleStart);
    settleEnv.gain.linearRampToValueAtTime(0.15 * scale, settleStart + 0.01);
    settleEnv.gain.exponentialRampToValueAtTime(0.0001, settleStart + settleDur);

    settleNoise.connect(settleFilter);
    settleFilter.connect(settleEnv);
    settleEnv.connect(this.sfxGain);
    settleNoise.start(settleStart);
    settleNoise.stop(settleStart + settleDur + 0.015);
  };

  /**
   * Hardcover leather journal opening SFX: soft cover-lift thump, subtle
   * leather spine creak, and gentle paper air-rustle as pages breathe open.
   */
  public playCoverOpenSfx = (): void => {
    if (!this.unlock() || !this.ctx || !this.sfxGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime + (ctx.state === 'suspended' ? 0.015 : 0);

    // Gentle soft cover-lift thump
    const liftOsc = ctx.createOscillator();
    const liftEnv = ctx.createGain();
    liftOsc.type = 'sine';
    liftOsc.frequency.setValueAtTime(112, now);
    liftOsc.frequency.exponentialRampToValueAtTime(52, now + 0.095);
    liftEnv.gain.setValueAtTime(0.0001, now);
    liftEnv.gain.linearRampToValueAtTime(0.19, now + 0.012);
    liftEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    liftOsc.connect(liftEnv);
    liftEnv.connect(this.sfxGain);
    liftOsc.start(now);
    liftOsc.stop(now + 0.115);

    // Subtle leather spine/board creak (low-mid filtered noise + warm pitched resonance)
    const creakStart = now + 0.025;
    const creakDur = 0.22;
    const creakNoise = ctx.createBufferSource();
    creakNoise.buffer = this.createShapedNoiseBuffer(ctx, creakDur, 0.74);

    const creakFilter = ctx.createBiquadFilter();
    creakFilter.type = 'bandpass';
    creakFilter.Q.value = 2.6;
    creakFilter.frequency.setValueAtTime(410, creakStart);
    creakFilter.frequency.linearRampToValueAtTime(680, creakStart + 0.11);
    creakFilter.frequency.exponentialRampToValueAtTime(340, creakStart + creakDur);

    const creakEnv = ctx.createGain();
    creakEnv.gain.setValueAtTime(0.0001, creakStart);
    creakEnv.gain.linearRampToValueAtTime(0.17, creakStart + 0.055);
    creakEnv.gain.exponentialRampToValueAtTime(0.0001, creakStart + creakDur);

    creakNoise.connect(creakFilter);
    creakFilter.connect(creakEnv);
    creakEnv.connect(this.sfxGain);
    creakNoise.start(creakStart);
    creakNoise.stop(creakStart + creakDur + 0.02);

    const spineOsc = ctx.createOscillator();
    const spineFilter = ctx.createBiquadFilter();
    const spineEnv = ctx.createGain();
    spineOsc.type = 'triangle';
    spineOsc.frequency.setValueAtTime(192, creakStart);
    spineOsc.frequency.linearRampToValueAtTime(272, creakStart + 0.1);
    spineOsc.frequency.exponentialRampToValueAtTime(160, creakStart + 0.2);
    spineFilter.type = 'bandpass';
    spineFilter.Q.value = 1.8;
    spineFilter.frequency.setValueAtTime(460, creakStart);
    spineEnv.gain.setValueAtTime(0.0001, creakStart);
    spineEnv.gain.linearRampToValueAtTime(0.08, creakStart + 0.05);
    spineEnv.gain.exponentialRampToValueAtTime(0.0001, creakStart + 0.21);
    spineOsc.connect(spineFilter);
    spineFilter.connect(spineEnv);
    spineEnv.connect(this.sfxGain);
    spineOsc.start(creakStart);
    spineOsc.stop(creakStart + 0.22);

    // Soft paper air-rustle as pages breathe open
    const airStart = now + 0.085;
    const airDur = 0.24;
    const airNoise = ctx.createBufferSource();
    airNoise.buffer = this.createShapedNoiseBuffer(ctx, airDur, 0.66);

    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.Q.value = 0.95;
    airFilter.frequency.setValueAtTime(960, airStart);
    airFilter.frequency.exponentialRampToValueAtTime(480, airStart + airDur);

    const airEnv = ctx.createGain();
    airEnv.gain.setValueAtTime(0.0001, airStart);
    airEnv.gain.linearRampToValueAtTime(0.22, airStart + 0.06);
    airEnv.gain.exponentialRampToValueAtTime(0.0001, airStart + airDur);

    airNoise.connect(airFilter);
    airFilter.connect(airEnv);
    airEnv.connect(this.sfxGain);
    airNoise.start(airStart);
    airNoise.stop(airStart + airDur + 0.02);
  };

  /**
   * Hardcover leather journal closing SFX: brief page-air whoosh followed by
   * a warm, damped leather-on-wood-table thud and paper-compression puff.
   */
  public playCoverCloseSfx = (): void => {
    if (!this.unlock() || !this.ctx || !this.sfxGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime + (ctx.state === 'suspended' ? 0.015 : 0);

    // Brief page-air whoosh
    const whooshDur = 0.145;
    const whooshNoise = ctx.createBufferSource();
    whooshNoise.buffer = this.createShapedNoiseBuffer(ctx, whooshDur, 0.65);

    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.Q.value = 0.95;
    whooshFilter.frequency.setValueAtTime(1060, now);
    whooshFilter.frequency.exponentialRampToValueAtTime(360, now + whooshDur);

    const whooshEnv = ctx.createGain();
    whooshEnv.gain.setValueAtTime(0.0001, now);
    whooshEnv.gain.linearRampToValueAtTime(0.24, now + 0.045);
    whooshEnv.gain.exponentialRampToValueAtTime(0.0001, now + whooshDur);

    whooshNoise.connect(whooshFilter);
    whooshFilter.connect(whooshEnv);
    whooshEnv.connect(this.sfxGain);
    whooshNoise.start(now);
    whooshNoise.stop(now + whooshDur + 0.015);

    // Warm damped leather-on-table hardcover thud (~120ms later)
    const thudStart = now + 0.12;
    const thudOsc = ctx.createOscillator();
    const thudEnv = ctx.createGain();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(115, thudStart);
    thudOsc.frequency.exponentialRampToValueAtTime(42, thudStart + 0.14);
    thudEnv.gain.setValueAtTime(0.0001, thudStart);
    thudEnv.gain.linearRampToValueAtTime(0.38, thudStart + 0.008);
    thudEnv.gain.exponentialRampToValueAtTime(0.0001, thudStart + 0.15);
    thudOsc.connect(thudEnv);
    thudEnv.connect(this.sfxGain);
    thudOsc.start(thudStart);
    thudOsc.stop(thudStart + 0.165);

    const boardOsc = ctx.createOscillator();
    const boardEnv = ctx.createGain();
    boardOsc.type = 'triangle';
    boardOsc.frequency.setValueAtTime(168, thudStart);
    boardOsc.frequency.exponentialRampToValueAtTime(64, thudStart + 0.085);
    boardEnv.gain.setValueAtTime(0.0001, thudStart);
    boardEnv.gain.linearRampToValueAtTime(0.14, thudStart + 0.006);
    boardEnv.gain.exponentialRampToValueAtTime(0.0001, thudStart + 0.09);
    boardOsc.connect(boardEnv);
    boardEnv.connect(this.sfxGain);
    boardOsc.start(thudStart);
    boardOsc.stop(thudStart + 0.105);

    // Soft low-passed paper-compression puff
    const puffDur = 0.11;
    const puffNoise = ctx.createBufferSource();
    puffNoise.buffer = this.createShapedNoiseBuffer(ctx, puffDur, 0.75);

    const puffFilter = ctx.createBiquadFilter();
    puffFilter.type = 'lowpass';
    puffFilter.frequency.setValueAtTime(520, thudStart);
    puffFilter.frequency.exponentialRampToValueAtTime(185, thudStart + puffDur);

    const puffEnv = ctx.createGain();
    puffEnv.gain.setValueAtTime(0.0001, thudStart);
    puffEnv.gain.linearRampToValueAtTime(0.22, thudStart + 0.012);
    puffEnv.gain.exponentialRampToValueAtTime(0.0001, thudStart + puffDur);

    puffNoise.connect(puffFilter);
    puffFilter.connect(puffEnv);
    puffEnv.connect(this.sfxGain);
    puffNoise.start(thudStart);
    puffNoise.stop(thudStart + puffDur + 0.015);
  };

  /**
   * Cascading 5-leaf cotton-paper riffle/fan flutter across 0ms-220ms.
   * Unlocks Page 1 audio on user gesture immediately.
   */
  public playPaperFanSfx = (): void => {
    if (!this.unlock() || !this.ctx || !this.sfxGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime + (ctx.state === 'suspended' ? 0.015 : 0);
    const leafOffsets = [0, 0.048, 0.096, 0.148, 0.2];
    const leafDuration = 0.085;

    leafOffsets.forEach((offset, idx) => {
      const start = now + offset;
      const noise = ctx.createBufferSource();
      noise.buffer = this.createShapedNoiseBuffer(ctx, leafDuration, 0.62);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.65;
      const startFreq = 1360 - idx * 80;
      const endFreq = 640 - idx * 35;
      filter.frequency.setValueAtTime(startFreq, start);
      filter.frequency.exponentialRampToValueAtTime(endFreq, start + leafDuration);

      const env = ctx.createGain();
      const peak = idx === 2 ? 0.22 : 0.17 + (idx % 2) * 0.02;
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(peak, start + 0.014);
      env.gain.exponentialRampToValueAtTime(0.0001, start + leafDuration);

      noise.connect(filter);
      filter.connect(env);
      env.connect(this.sfxGain!);
      noise.start(start);
      noise.stop(start + leafDuration + 0.015);
    });
  };

  /**
   * Stops any active photobooth printer motor/feed SFX cleanly.
   */
  public stopPhotoPrinterSfx = (): void => {
    const gain = this.printerMasterGain;
    const ctx = this.ctx;
    this.printerMasterGain = null;
    if (!gain || !ctx) return;
    try {
      const now = ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    } catch {
      // Ignore audio teardown errors
    }
  };

  /**
   * Synthesized thermal/dye-sub photobooth printer SFX:
   * subtle stepper-motor whir + stepped matte-paper roller ticks + auto-cutter snip.
   */
  public playPhotoPrinterSfx = (durationSec = 2.75): void => {
    this.stopPhotoPrinterSfx();
    if (!this.unlock() || !this.ctx || !this.sfxGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime + (ctx.state === 'suspended' ? 0.015 : 0);
    const total = Math.max(1.2, durationSec);
    const feedEnd = total - 0.22;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(1.0, now + 0.04);
    master.gain.setValueAtTime(1.0, now + total + 0.05);
    master.connect(this.sfxGain);
    this.printerMasterGain = master;

    // Layer 1: Stepper motor whir (bandpassed sawtooth + subtle 13 Hz pulse)
    const motorOsc = ctx.createOscillator();
    motorOsc.type = 'sawtooth';
    motorOsc.frequency.setValueAtTime(148, now);
    motorOsc.frequency.linearRampToValueAtTime(162, now + feedEnd);

    const motorFilter = ctx.createBiquadFilter();
    motorFilter.type = 'bandpass';
    motorFilter.frequency.setValueAtTime(430, now);
    motorFilter.Q.value = 3.0;

    const motorGain = ctx.createGain();
    motorGain.gain.setValueAtTime(0.0001, now);
    motorGain.gain.linearRampToValueAtTime(0.045, now + 0.08);
    motorGain.gain.setValueAtTime(0.045, now + feedEnd - 0.08);
    motorGain.gain.exponentialRampToValueAtTime(0.0001, now + feedEnd);

    const lfoOsc = ctx.createOscillator();
    lfoOsc.type = 'sine';
    lfoOsc.frequency.value = 13;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.012;

    lfoOsc.connect(lfoDepth);
    lfoDepth.connect(motorGain.gain);
    motorOsc.connect(motorFilter);
    motorFilter.connect(motorGain);
    motorGain.connect(master);

    motorOsc.start(now);
    lfoOsc.start(now);
    motorOsc.stop(now + feedEnd + 0.04);
    lfoOsc.stop(now + feedEnd + 0.04);

    // Layer 2: Stepped matte photo stock roller friction (9 gentle feed pulses)
    const paperNoise = ctx.createBufferSource();
    paperNoise.buffer = this.createShapedNoiseBuffer(ctx, feedEnd, 0.45);

    const paperFilter = ctx.createBiquadFilter();
    paperFilter.type = 'bandpass';
    paperFilter.frequency.value = 1150;
    paperFilter.Q.value = 1.6;

    const paperGain = ctx.createGain();
    paperGain.gain.setValueAtTime(0.0001, now);
    const pulseCount = 9;
    const pulseSpan = feedEnd / pulseCount;
    for (let i = 0; i < pulseCount; i++) {
      const pStart = now + i * pulseSpan;
      const pPeak = pStart + pulseSpan * 0.28;
      const pHold = pStart + pulseSpan * 0.72;
      const pEnd = pStart + pulseSpan * 0.96;
      const level = 0.095 + (i % 2) * 0.015;
      paperGain.gain.linearRampToValueAtTime(level, pPeak);
      paperGain.gain.setValueAtTime(level * 0.85, pHold);
      paperGain.gain.linearRampToValueAtTime(0.025, pEnd);
    }
    paperGain.gain.exponentialRampToValueAtTime(0.0001, now + feedEnd + 0.02);

    paperNoise.connect(paperFilter);
    paperFilter.connect(paperGain);
    paperGain.connect(master);
    paperNoise.start(now);
    paperNoise.stop(now + feedEnd + 0.04);

    // Layer 3: Crisp auto-cutter snip + soft paper-release settle thud
    const cutStart = now + total - 0.14;

    const snipOsc = ctx.createOscillator();
    snipOsc.type = 'square';
    snipOsc.frequency.setValueAtTime(720, cutStart);
    snipOsc.frequency.exponentialRampToValueAtTime(180, cutStart + 0.036);

    const snipEnv = ctx.createGain();
    snipEnv.gain.setValueAtTime(0.0001, cutStart);
    snipEnv.gain.linearRampToValueAtTime(0.1, cutStart + 0.004);
    snipEnv.gain.exponentialRampToValueAtTime(0.0001, cutStart + 0.038);

    snipOsc.connect(snipEnv);
    snipEnv.connect(master);
    snipOsc.start(cutStart);
    snipOsc.stop(cutStart + 0.05);

    const thudOsc = ctx.createOscillator();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(128, cutStart + 0.025);
    thudOsc.frequency.exponentialRampToValueAtTime(52, cutStart + 0.115);

    const thudEnv = ctx.createGain();
    thudEnv.gain.setValueAtTime(0.0001, cutStart + 0.025);
    thudEnv.gain.linearRampToValueAtTime(0.18, cutStart + 0.038);
    thudEnv.gain.exponentialRampToValueAtTime(0.0001, cutStart + 0.125);

    thudOsc.connect(thudEnv);
    thudEnv.connect(master);
    thudOsc.start(cutStart + 0.025);
    thudOsc.stop(cutStart + 0.14);

    thudOsc.onended = () => {
      if (this.printerMasterGain === master) {
        this.printerMasterGain = null;
      }
      try {
        master.disconnect();
      } catch {
        // Ignore
      }
    };
  };
}

export const audioEngine = new PersistentAudioEngine();

export function useAudioEngine() {
  const state = useSyncExternalStore(audioEngine.subscribe, audioEngine.getSnapshot);

  return {
    ...state,
    enterWithSound: audioEngine.enterWithSound,
    play: audioEngine.play,
    pause: audioEngine.pause,
    toggle: audioEngine.toggle,
    selectTape: audioEngine.selectTape,
    nextTape: audioEngine.nextTape,
    prevTape: audioEngine.prevTape,
    eject: audioEngine.eject,
    completeSwap: audioEngine.completeSwap,
    setDucked: audioEngine.setDucked,
    seek: audioEngine.seek,
    playMechanicalClick: audioEngine.playMechanicalClick,
    playEjectSfx: audioEngine.playEjectSfx,
    playTapeInsertSfx: audioEngine.playTapeInsertSfx,
    playDoorCloseSfx: audioEngine.playDoorCloseSfx,
    playPaperTurn: audioEngine.playPaperTurn,
    playPaperFanSfx: audioEngine.playPaperFanSfx,
    playCoverOpenSfx: audioEngine.playCoverOpenSfx,
    playCoverCloseSfx: audioEngine.playCoverCloseSfx,
    playPhotoPrinterSfx: audioEngine.playPhotoPrinterSfx,
    stopPhotoPrinterSfx: audioEngine.stopPhotoPrinterSfx,
  };
}
