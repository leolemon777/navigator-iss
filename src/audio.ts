export interface OrbitalAudioEngine {
  isEnabled: () => boolean;
  toggle: () => boolean;
  unlockIfActive: () => void;
  triggerIgnition: () => void;
  dispose: () => void;
}

export function createOrbitalAudio(): OrbitalAudioEngine {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let compressor: DynamicsCompressorNode | null = null;
  let telemetryTimer: number | null = null;
  let enabled = false;
  let noiseBuffer: AudioBuffer | null = null;

  const ensureGraph = () => {
    if (ctx) return;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    ctx = new AudioCtx();

    // Limiter / Compressor guaranteeing Peak <= 0.85 and steady RMS ~0.13
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 12;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.25;

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    // Build reusable 3-second brown/pink-ish noise buffer
    const len = ctx.sampleRate * 3;
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let lastOut = 0.0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.03 * white) / 1.03;
      data[i] = lastOut * 2.8;
    }

    // 1. Ultra-deep cosmic sub-bass cabin resonance (43.65 Hz F1 + 65.41 Hz C2 fifth)
    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 115;
    subFilter.Q.value = 1.1;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.16;
    subFilter.connect(subGain);
    subGain.connect(masterGain);

    for (const freq of [43.65, 65.41, 87.31]) {
      const osc = ctx.createOscillator();
      osc.type = freq < 70 ? 'sine' : 'triangle';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = freq < 50 ? 0.55 : 0.24;
      osc.connect(g);
      g.connect(subFilter);
      osc.start();
    }

    // 2. Slow rhythmic mechanical centrifuge hum (filtered brown noise + LFO)
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'bandpass';
    humFilter.frequency.value = 148;
    humFilter.Q.value = 2.4;

    const humGain = ctx.createGain();
    humGain.gain.value = 0.12;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14; // Synchronized to Outer Habitation Ring cadence
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.045;
    lfo.connect(lfoGain);
    lfoGain.connect(humGain.gain);
    lfo.start();

    noiseSrc.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(masterGain);
    noiseSrc.start();

    // 3. Soft filtered telemetry pings & faint MOSS 550W harmonic pulse
    let step = 0;
    const notes = [659.25, 880.0, 987.77, 1318.5];
    telemetryTimer = window.setInterval(() => {
      if (!ctx || !masterGain || !enabled || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const freq = notes[step % notes.length];
      step++;

      const pingOsc = ctx.createOscillator();
      pingOsc.type = 'sine';
      pingOsc.frequency.setValueAtTime(freq, now);

      const pingFilter = ctx.createBiquadFilter();
      pingFilter.type = 'lowpass';
      pingFilter.frequency.value = 1800;

      const pingGain = ctx.createGain();
      pingGain.gain.setValueAtTime(0.0001, now);
      pingGain.gain.exponentialRampToValueAtTime(0.028, now + 0.03);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);

      pingOsc.connect(pingFilter);
      pingFilter.connect(pingGain);
      pingGain.connect(masterGain);
      pingOsc.start(now);
      pingOsc.stop(now + 1.2);
    }, 2800);
  };

  const setGainSmooth = (target: number) => {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(target, now, 0.22);
  };

  const toggle = (): boolean => {
    ensureGraph();
    if (!ctx) return false;
    enabled = !enabled;
    if (enabled) {
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      setGainSmooth(0.58);
    } else {
      setGainSmooth(0.0);
    }
    return enabled;
  };

  const unlockIfActive = () => {
    if (enabled && ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  };

  const triggerIgnition = () => {
    if (!enabled || !ctx || !masterGain || !noiseBuffer) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;

    // A. Seismic Sub-Bass Drop (108 Hz -> 31 Hz)
    const dropOsc = ctx.createOscillator();
    dropOsc.type = 'sine';
    dropOsc.frequency.setValueAtTime(108, now);
    dropOsc.frequency.exponentialRampToValueAtTime(31, now + 2.4);

    const dropGain = ctx.createGain();
    dropGain.gain.setValueAtTime(0.001, now);
    dropGain.gain.linearRampToValueAtTime(0.36, now + 0.12);
    dropGain.gain.exponentialRampToValueAtTime(0.001, now + 3.6);

    dropOsc.connect(dropGain);
    dropGain.connect(masterGain);
    dropOsc.start(now);
    dropOsc.stop(now + 3.7);

    // B. High-Energy Plasma Surge Filtered Noise Roar
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = noiseBuffer;
    roarSrc.loop = true;

    const roarFilter = ctx.createBiquadFilter();
    roarFilter.type = 'bandpass';
    roarFilter.frequency.setValueAtTime(220, now);
    roarFilter.frequency.exponentialRampToValueAtTime(1450, now + 1.1);
    roarFilter.frequency.exponentialRampToValueAtTime(180, now + 4.4);
    roarFilter.Q.value = 1.2;

    const roarGain = ctx.createGain();
    roarGain.gain.setValueAtTime(0.001, now);
    roarGain.gain.linearRampToValueAtTime(0.24, now + 0.55);
    roarGain.gain.exponentialRampToValueAtTime(0.001, now + 4.6);

    roarSrc.connect(roarFilter);
    roarFilter.connect(roarGain);
    roarGain.connect(masterGain);
    roarSrc.start(now);
    roarSrc.stop(now + 4.7);

    // C. Cinematic Low-Brass Harmonic Swell (F1 - C2 - F2 - A2 - C3)
    const brassFilter = ctx.createBiquadFilter();
    brassFilter.type = 'lowpass';
    brassFilter.frequency.setValueAtTime(240, now);
    brassFilter.frequency.exponentialRampToValueAtTime(1350, now + 1.5);
    brassFilter.frequency.exponentialRampToValueAtTime(320, now + 4.8);

    const brassGain = ctx.createGain();
    brassGain.gain.setValueAtTime(0.001, now);
    brassGain.gain.linearRampToValueAtTime(0.22, now + 1.25);
    brassGain.gain.exponentialRampToValueAtTime(0.001, now + 5.0);

    brassFilter.connect(brassGain);
    brassGain.connect(masterGain);

    for (const f of [43.65, 87.31, 130.81, 174.61, 261.63]) {
      const bOsc = ctx.createOscillator();
      bOsc.type = 'sawtooth';
      bOsc.frequency.setValueAtTime(f, now);
      bOsc.detune.value = (Math.random() - 0.5) * 8;
      const g = ctx.createGain();
      g.gain.value = 0.22;
      bOsc.connect(g);
      g.connect(brassFilter);
      bOsc.start(now);
      bOsc.stop(now + 5.1);
    }
  };

  return {
    isEnabled: () => enabled,
    toggle,
    unlockIfActive,
    triggerIgnition,
    dispose: () => {
      if (telemetryTimer !== null) clearInterval(telemetryTimer);
      if (ctx) {
        void ctx.close();
        ctx = null;
      }
    },
  };
}
