let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  return audioCtx;
}

function withUnlockedAudio(fn: (ctx: AudioContext) => void): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx
      .resume()
      .then(() => fn(ctx))
      .catch(() => {});
  } else {
    fn(ctx);
  }
}

export function playBeep(freq = 880, durationMs = 110) {
  withUnlockedAudio((ctx) => {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.01);
  });
}

/**
 * Crisp two-tone Web Audio API confirmation beep for KDS ticket bumps.
 * Uses a fast attack/decay envelope tuned to cut cleanly through kitchen noise.
 */
export function playKdsBumpBeep() {
  withUnlockedAudio((ctx) => {
    const now = ctx.currentTime;
    const notes: Array<{ freq: number; offset: number; duration: number; peak: number; type: OscillatorType }> = [
      { freq: 1046.5, offset: 0, duration: 0.085, peak: 0.16, type: 'triangle' },
      { freq: 1567.98, offset: 0.075, duration: 0.145, peak: 0.18, type: 'sine' },
    ];

    for (const n of notes) {
      const start = now + n.offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type;
      osc.frequency.setValueAtTime(n.freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(n.peak, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, start + n.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + n.duration + 0.015);
    }
  });
}

/**
 * Distinct descending double-beep when recalling a recently bumped KDS ticket.
 */
export function playKdsRecallBeep() {
  withUnlockedAudio((ctx) => {
    const now = ctx.currentTime;
    const notes = [
      { freq: 880, offset: 0, duration: 0.09 },
      { freq: 622.25, offset: 0.085, duration: 0.13 },
    ];
    for (const n of notes) {
      const start = now + n.offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.13, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, start + n.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + n.duration + 0.015);
    }
  });
}

export function playKdsChime(kind: 'new' | 'rush' | 'diff' | 'void' | 'bump' | 'recall') {
  if (kind === 'bump') {
    playKdsBumpBeep();
    return;
  }
  if (kind === 'recall') {
    playKdsRecallBeep();
    return;
  }

  withUnlockedAudio((ctx) => {
    const tones =
      kind === 'new'
        ? [587.33, 880]
        : kind === 'rush'
        ? [880, 1046.5, 1318.5]
        : kind === 'diff'
        ? [659.25, 523.25, 659.25]
        : [330, 246.94];

    tones.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'void' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.1, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  });
}

export function playClickTone() {
  playBeep(760, 55);
}

export function playOrderBell() {
  playKdsChime('new');
}

/**
 * Distinct mechanical solenoid + spring latch sound for cash drawer kick confirmation.
 */
export function playDrawerKickSound() {
  withUnlockedAudio((ctx) => {
    const now = ctx.currentTime;
    // Low solenoid thump + crisp metallic latch ring
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sawtooth';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(52, now + 0.065);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.18, now + 0.006);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    thump.connect(thumpGain);
    thumpGain.connect(ctx.destination);
    thump.start(now);
    thump.stop(now + 0.08);

    const ring = ctx.createOscillator();
    const ringGain = ctx.createGain();
    ring.type = 'triangle';
    ring.frequency.setValueAtTime(2093, now + 0.045);
    ringGain.gain.setValueAtTime(0.001, now + 0.045);
    ringGain.gain.linearRampToValueAtTime(0.11, now + 0.052);
    ringGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    ring.connect(ringGain);
    ringGain.connect(ctx.destination);
    ring.start(now + 0.045);
    ring.stop(now + 0.26);
  });
}

/**
 * Sharp high-frequency laser scanner confirmation chirp.
 */
export function playBarcodeScanBeep() {
  withUnlockedAudio((ctx) => {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2489, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  });
}


/**
 * Bright, pleasant 3-tone dining-room notification chime for Waiter Handheld
 * when kitchen bumps an order to Expo Ready.
 */
export function playWaiterReadyAlert() {
  withUnlockedAudio((ctx) => {
    const now = ctx.currentTime;
    const notes = [
      { freq: 783.99, offset: 0, duration: 0.11 },     // G5
      { freq: 987.77, offset: 0.10, duration: 0.11 },  // B5
      { freq: 1318.51, offset: 0.20, duration: 0.20 }, // E6
    ];
    for (const n of notes) {
      const start = now + n.offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + n.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + n.duration + 0.02);
    }
  });
}

/**
 * Browser Web Speech API voice announcer for Kitchen KDS (new orders)
 * and Waiter Handheld (Expo Ready orders for assigned tables).
 * Gracefully no-ops in headless / unsupported browsers.
 */
export function speakAnnouncement(
  text: string,
  options: { lang?: string; rate?: number; pitch?: number; volume?: number; interrupt?: boolean } = {}
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
    return false;
  }
  try {
    const synth = window.speechSynthesis;
    if (options.interrupt === true) synth.cancel();
    if (synth.paused) synth.resume();
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.lang = options.lang || 'en-US';
    utterance.rate = options.rate ?? 1.05;
    utterance.pitch = options.pitch ?? 1.0;
    utterance.volume = options.volume ?? 1.0;
    const voices = synth.getVoices();
    const voice = voices.find((v) => v.lang.toLowerCase().startsWith('en') && v.default) || voices.find((v) => v.lang.toLowerCase().startsWith('en'));
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
    return true;
  } catch {
    return false;
  }
}
