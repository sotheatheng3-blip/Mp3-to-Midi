import type { InstrumentFamily, MidiTrack, PlaybackSource, TranscriptionProject } from '../types/midi';
import { isTrackAudible, midiPitchToFreq } from './musicTheory';
import { clampMixBalance, getMixGainsFromSourceAndBalance } from './pianoRollMetrics';

export class StudioPlaybackEngine {
  private ctx: AudioContext | null = null;
  private audioGain: GainNode | null = null;
  private midiMasterGain: GainNode | null = null;
  private audioAnalyser: AnalyserNode | null = null;
  private midiAnalyser: AnalyserNode | null = null;
  private audioSampleBuf: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(256 * 4));
  private midiSampleBuf: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(256 * 4));
  private trackGains = new Map<string, GainNode>();
  private noiseBuffer: AudioBuffer | null = null;

  private audioBuffer: AudioBuffer | null = null;
  private project: TranscriptionProject | null = null;
  private playbackSource: PlaybackSource = 'midi';
  private mixBalance = 0.5;
  private loopEnabled = false;
  private baseBpm = 120;
  private targetBpm = 120;
  private tempoSyncToAudio = true;

  private isPlaying = false;
  private startCtxTime = 0;
  private offsetSeconds = 0;
  private scheduledUntil = 0;
  private audioSourceNode: AudioBufferSourceNode | null = null;
  private schedulerTimer: number | null = null;
  private rafId: number | null = null;
  private activeNodes = new Set<AudioNode>();

  private onTimeUpdate?: (time: number) => void;
  private onEnded?: () => void;

  constructor(callbacks?: { onTimeUpdate?: (time: number) => void; onEnded?: () => void }) {
    this.onTimeUpdate = callbacks?.onTimeUpdate;
    this.onEnded = callbacks?.onEnded;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.audioGain = this.ctx.createGain();
      this.midiMasterGain = this.ctx.createGain();
      this.audioAnalyser = this.ctx.createAnalyser();
      this.midiAnalyser = this.ctx.createAnalyser();
      this.audioAnalyser.fftSize = 256;
      this.midiAnalyser.fftSize = 256;
      this.audioGain.connect(this.audioAnalyser);
      this.audioAnalyser.connect(this.ctx.destination);
      this.midiMasterGain.connect(this.midiAnalyser);
      this.midiAnalyser.connect(this.ctx.destination);

      // Pre-generate 1s white noise buffer for percussion synthesis
      const len = this.ctx.sampleRate;
      const nb = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = nb.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = nb;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public setAudioBuffer(buffer: AudioBuffer | null) {
    this.audioBuffer = buffer;
  }

  public setProject(project: TranscriptionProject | null) {
    this.project = project;
    if (project) {
      this.baseBpm = project.tempoBpm || 120;
      this.targetBpm = project.tempoBpm || 120;
    }
    if (project && this.ctx && this.midiMasterGain) {
      this.syncTrackGains(project.tracks);
    }
  }

  public setTempoConfig(targetBpm: number, syncToAudio: boolean) {
    const wasPlaying = this.isPlaying;
    const currentPos = this.getCurrentTime();
    this.targetBpm = Math.max(40, Math.min(240, targetBpm || 120));
    this.tempoSyncToAudio = syncToAudio;

    if (wasPlaying) {
      this.play(currentPos);
    }
  }

  private getMidiSpeed(): number {
    const refBpm = this.tempoSyncToAudio
      ? this.project?.detectedAudioBpm || this.baseBpm
      : this.baseBpm;
    return Math.max(0.25, Math.min(3, this.targetBpm / Math.max(40, refBpm)));
  }

  private getAudioSpeed(): number {
    if (!this.tempoSyncToAudio) return 1;
    const songBpm = this.project?.detectedAudioBpm || this.baseBpm;
    return Math.max(0.25, Math.min(3, this.targetBpm / Math.max(40, songBpm)));
  }

  public setPlaybackSource(source: PlaybackSource) {
    this.playbackSource = source;
    this.updateMixGains();
  }

  public setMixBalance(balance: number) {
    this.mixBalance = clampMixBalance(balance);
    this.updateMixGains();
  }

  public getSignalLevels(): { audio: number; midi: number } {
    if (!this.isPlaying || !this.audioAnalyser || !this.midiAnalyser) {
      return { audio: 0, midi: 0 };
    }
    const readRms = (analyser: AnalyserNode, buf: Float32Array<ArrayBuffer>) => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        sum += buf[i] * buf[i];
      }
      const rms = Math.sqrt(sum / buf.length);
      return Math.min(1, rms * 2.8);
    };
    return {
      audio: readRms(this.audioAnalyser, this.audioSampleBuf),
      midi: readRms(this.midiAnalyser, this.midiSampleBuf),
    };
  }

  public setLoop(loop: boolean) {
    this.loopEnabled = loop;
    if (this.audioSourceNode) {
      this.audioSourceNode.loop = loop;
    }
  }

  public updateTracks(tracks: MidiTrack[]) {
    if (this.project) {
      this.project = { ...this.project, tracks };
    }
    this.syncTrackGains(tracks);
  }

  private updateMixGains() {
    if (!this.ctx || !this.audioGain || !this.midiMasterGain) return;
    const now = this.ctx.currentTime;
    const gains = getMixGainsFromSourceAndBalance(this.playbackSource, this.mixBalance);
    this.audioGain.gain.setTargetAtTime(gains.audio, now, 0.015);
    this.midiMasterGain.gain.setTargetAtTime(gains.midi, now, 0.015);
  }

  private syncTrackGains(tracks: MidiTrack[]) {
    if (!this.ctx || !this.midiMasterGain) return;
    const now = this.ctx.currentTime;
    for (const track of tracks) {
      let gainNode = this.trackGains.get(track.id);
      if (!gainNode) {
        gainNode = this.ctx.createGain();
        gainNode.connect(this.midiMasterGain);
        this.trackGains.set(track.id, gainNode);
      }
      const audible = isTrackAudible(track, tracks);
      const target = audible ? track.volume : 0;
      gainNode.gain.setTargetAtTime(target, now, 0.012);
    }
  }

  public getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx) {
      return this.offsetSeconds;
    }
    const speed = this.getMidiSpeed();
    const elapsed = (this.ctx.currentTime - this.startCtxTime) * speed;
    const total = this.project?.durationSeconds || this.audioBuffer?.duration || 0;
    if (this.loopEnabled && total > 0) {
      return elapsed % total;
    }
    return Math.min(total, Math.max(0, elapsed));
  }

  public play(fromSeconds?: number) {
    const ctx = this.ensureContext();
    if (!this.project) return;

    this.stopInternal(false);

    const duration = this.project.durationSeconds || this.audioBuffer?.duration || 0;
    const startAt =
      fromSeconds !== undefined
        ? Math.max(0, Math.min(duration, fromSeconds))
        : this.offsetSeconds >= duration - 0.05
          ? 0
          : this.offsetSeconds;

    const midiSpeed = this.getMidiSpeed();
    const audioSpeed = this.getAudioSpeed();

    this.offsetSeconds = startAt;
    this.syncTrackGains(this.project.tracks);
    this.updateMixGains();

    const startAudioTime = ctx.currentTime + 0.03;
    this.startCtxTime = startAudioTime - startAt / midiSpeed;
    this.scheduledUntil = startAt;
    this.isPlaying = true;

    if (this.audioBuffer && this.audioGain) {
      const src = ctx.createBufferSource();
      src.buffer = this.audioBuffer;
      src.playbackRate.setValueAtTime(audioSpeed, startAudioTime);
      src.loop = this.loopEnabled;
      src.connect(this.audioGain);
      if (startAt < this.audioBuffer.duration) {
        src.start(startAudioTime, startAt);
      }
      this.audioSourceNode = src;
    }

    this.scheduleUpcomingNotes();
    this.schedulerTimer = window.setInterval(() => {
      this.scheduleUpcomingNotes();
    }, 25);

    const tickFrame = () => {
      if (!this.isPlaying) return;
      const t = this.getCurrentTime();
      this.onTimeUpdate?.(t);
      const total = this.project?.durationSeconds || this.audioBuffer?.duration || 0;
      if (!this.loopEnabled && total > 0 && t >= total - 0.015) {
        this.pause(0);
        this.onEnded?.();
        return;
      }
      this.rafId = requestAnimationFrame(tickFrame);
    };
    this.rafId = requestAnimationFrame(tickFrame);
  }

  public pause(resetTo?: number) {
    const current = resetTo !== undefined ? resetTo : this.getCurrentTime();
    this.stopInternal(false);
    this.offsetSeconds = current;
    this.onTimeUpdate?.(current);
  }

  public seek(seconds: number) {
    const duration = this.project?.durationSeconds || this.audioBuffer?.duration || 0;
    const clamped = Math.max(0, Math.min(duration, seconds));
    if (this.isPlaying) {
      this.play(clamped);
    } else {
      this.offsetSeconds = clamped;
      this.onTimeUpdate?.(clamped);
    }
  }

  private stopInternal(resetOffset: boolean) {
    this.isPlaying = false;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audioSourceNode) {
      try {
        this.audioSourceNode.stop();
        this.audioSourceNode.disconnect();
      } catch {
        // ignore already stopped
      }
      this.audioSourceNode = null;
    }
    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeNodes.clear();
    if (resetOffset) {
      this.offsetSeconds = 0;
    }
  }

  public destroy() {
    this.stopInternal(true);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.trackGains.clear();
  }

  private scheduleUpcomingNotes() {
    if (!this.isPlaying || !this.ctx || !this.project) return;

    const midiSpeed = this.getMidiSpeed();
    const nowSongTime = (this.ctx.currentTime - this.startCtxTime) * midiSpeed;
    const lookaheadEnd = nowSongTime + 0.14 * midiSpeed;
    const total = this.project.durationSeconds || 1;

    // Handle loop wraparound cleanly
    if (this.loopEnabled && lookaheadEnd > total) {
      this.scheduleWindow(this.scheduledUntil, total);
      const overflow = lookaheadEnd - total;
      this.startCtxTime += total / midiSpeed;
      this.scheduledUntil = 0;
      this.scheduleWindow(0, overflow);
      this.scheduledUntil = overflow;
      return;
    }

    this.scheduleWindow(this.scheduledUntil, lookaheadEnd);
    this.scheduledUntil = lookaheadEnd;
  }

  private scheduleWindow(windowStart: number, windowEnd: number) {
    if (!this.ctx || !this.project) return;
    if (windowEnd <= windowStart) return;

    const midiSpeed = this.getMidiSpeed();

    for (const track of this.project.tracks) {
      let dest = this.trackGains.get(track.id);
      if (!dest && this.midiMasterGain) {
        dest = this.ctx.createGain();
        dest.connect(this.midiMasterGain);
        this.trackGains.set(track.id, dest);
      }
      if (!dest) continue;

      for (const note of track.notes) {
        if (note.start >= windowStart && note.start < windowEnd) {
          const when = this.startCtxTime + note.start / midiSpeed;
          const safeWhen = Math.max(this.ctx.currentTime, when);
          this.triggerVoice(
            track.instrumentFamily,
            note.pitch,
            safeWhen,
            note.duration / midiSpeed,
            note.velocity / 127,
            dest
          );
        }
      }
    }
  }

  public auditionNote(pitch: number, family: InstrumentFamily = 'piano') {
    const ctx = this.ensureContext();
    if (!this.midiMasterGain) return;
    const dest = ctx.createGain();
    dest.gain.value = 0.75;
    dest.connect(ctx.destination);
    this.triggerVoice(family, pitch, ctx.currentTime, 0.45, 0.85, dest);
  }

  private triggerVoice(
    family: InstrumentFamily,
    pitch: number,
    when: number,
    duration: number,
    velNorm: number,
    destination: AudioNode
  ) {
    if (!this.ctx) return;

    if (family === 'drums') {
      this.triggerDrum(pitch, when, velNorm, destination);
      return;
    }

    const ctx = this.ctx;
    const freq = midiPitchToFreq(pitch);
    const dur = Math.max(0.06, Math.min(6, duration));
    const peak = Math.max(0.04, Math.min(0.45, velNorm * 0.28));

    const env = ctx.createGain();
    env.connect(destination);

    if (family === 'piano') {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(freq, when);
      osc2.frequency.setValueAtTime(freq * 2, when);

      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.25, when);
      g2.gain.exponentialRampToValueAtTime(0.02, when + Math.min(dur, 0.4));

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.min(6000, freq * 6), when);
      filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 1.8), when + dur);

      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.008);
      env.gain.exponentialRampToValueAtTime(peak * 0.35, when + Math.min(dur, 0.35));
      env.gain.exponentialRampToValueAtTime(0.0008, when + dur + 0.08);

      osc1.connect(filter);
      osc2.connect(g2);
      g2.connect(filter);
      filter.connect(env);

      osc1.start(when);
      osc2.start(when);
      osc1.stop(when + dur + 0.1);
      osc2.stop(when + dur + 0.1);
      this.trackNodeLifecycle(osc1, env);
    } else if (family === 'bass') {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, when);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(750, when);
      filter.frequency.exponentialRampToValueAtTime(220, when + Math.min(dur, 0.35));

      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(peak * 1.25, when + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.06);

      osc.connect(filter);
      filter.connect(env);
      osc.start(when);
      osc.stop(when + dur + 0.08);
      this.trackNodeLifecycle(osc, env);
    } else if (family === 'guitar') {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, when);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3400, when);
      filter.frequency.exponentialRampToValueAtTime(650, when + Math.min(dur, 0.5));

      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.006);
      env.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.12);

      osc.connect(filter);
      filter.connect(env);
      osc.start(when);
      osc.stop(when + dur + 0.14);
      this.trackNodeLifecycle(osc, env);
    } else if (family === 'strings' || family === 'vocal') {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      osc1.type = family === 'strings' ? 'sawtooth' : 'triangle';
      osc2.type = family === 'strings' ? 'sawtooth' : 'sine';
      osc1.frequency.setValueAtTime(freq, when);
      osc2.frequency.setValueAtTime(freq * 1.004, when);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(family === 'strings' ? 2200 : 1800, when);

      const attack = Math.min(0.12, dur * 0.3);
      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(peak * 0.78, when + attack);
      env.gain.setValueAtTime(peak * 0.7, when + Math.max(attack, dur - 0.06));
      env.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.12);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(env);
      osc1.start(when);
      osc2.start(when);
      osc1.stop(when + dur + 0.14);
      osc2.stop(when + dur + 0.14);
      this.trackNodeLifecycle(osc1, env);
    } else {
      // Brass, woodwind, synth
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      osc.type = family === 'woodwind' ? 'sine' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, when);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(family === 'brass' ? 2600 : 3000, when);

      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(peak * 0.85, when + 0.025);
      env.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.08);

      osc.connect(filter);
      filter.connect(env);
      osc.start(when);
      osc.stop(when + dur + 0.1);
      this.trackNodeLifecycle(osc, env);
    }
  }

  private triggerDrum(pitch: number, when: number, velNorm: number, destination: AudioNode) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const amp = Math.max(0.08, Math.min(0.65, velNorm * 0.5));

    if (pitch === 35 || pitch === 36) {
      // Kick drum
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, when);
      osc.frequency.exponentialRampToValueAtTime(42, when + 0.12);
      env.gain.setValueAtTime(amp * 1.2, when);
      env.gain.exponentialRampToValueAtTime(0.001, when + 0.22);
      osc.connect(env);
      env.connect(destination);
      osc.start(when);
      osc.stop(when + 0.24);
      this.trackNodeLifecycle(osc, env);
    } else if (pitch === 38 || pitch === 40) {
      // Snare
      if (this.noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(1100, when);
        const env = ctx.createGain();
        env.gain.setValueAtTime(amp * 0.85, when);
        env.gain.exponentialRampToValueAtTime(0.001, when + 0.16);
        noise.connect(hp);
        hp.connect(env);
        env.connect(destination);
        noise.start(when);
        noise.stop(when + 0.18);
        this.trackNodeLifecycle(noise, env);
      }
      const body = ctx.createOscillator();
      const bodyEnv = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(185, when);
      body.frequency.exponentialRampToValueAtTime(95, when + 0.08);
      bodyEnv.gain.setValueAtTime(amp * 0.65, when);
      bodyEnv.gain.exponentialRampToValueAtTime(0.001, when + 0.1);
      body.connect(bodyEnv);
      bodyEnv.connect(destination);
      body.start(when);
      body.stop(when + 0.12);
      this.trackNodeLifecycle(body, bodyEnv);
    } else if (pitch === 42 || pitch === 44 || pitch === 46 || pitch >= 49) {
      // Hi-hat or cymbal
      if (this.noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(pitch >= 49 ? 4500 : 6500, when);
        const env = ctx.createGain();
        const decay = pitch === 46 ? 0.28 : pitch >= 49 ? 0.55 : 0.06;
        env.gain.setValueAtTime(amp * 0.45, when);
        env.gain.exponentialRampToValueAtTime(0.001, when + decay);
        noise.connect(hp);
        hp.connect(env);
        env.connect(destination);
        noise.start(when);
        noise.stop(when + decay + 0.02);
        this.trackNodeLifecycle(noise, env);
      }
    } else {
      // Toms / percussion
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      const baseFreq = 90 + (pitch % 12) * 14;
      osc.frequency.setValueAtTime(baseFreq * 1.4, when);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.7, when + 0.14);
      env.gain.setValueAtTime(amp * 0.85, when);
      env.gain.exponentialRampToValueAtTime(0.001, when + 0.18);
      osc.connect(env);
      env.connect(destination);
      osc.start(when);
      osc.stop(when + 0.2);
      this.trackNodeLifecycle(osc, env);
    }
  }

  private trackNodeLifecycle(source: AudioScheduledSourceNode, env: GainNode) {
    this.activeNodes.add(env);
    source.onended = () => {
      this.activeNodes.delete(env);
      try {
        env.disconnect();
      } catch {
        // ignore
      }
    };
  }
}
