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
export type VoicePackId = 'ENGLISH_NATURAL' | 'URDU_PK' | 'ARABIC_GCC' | 'BILINGUAL_UR_EN';

const VOICE_PACK_KEY = 'zillbill_voice_pack_v1';

export const VOICE_PACKS: Array<{ id: VoicePackId; label: string; lang: string; sample: string }> = [
  { id: 'ENGLISH_NATURAL', label: 'English (Natural)', lang: 'en-GB', sample: 'Kitchen voice pack ready.' },
  { id: 'URDU_PK', label: 'Urdu (اردو)', lang: 'ur-PK', sample: 'کچن وائس پیک آن ہے۔' },
  { id: 'ARABIC_GCC', label: 'Arabic (العربية)', lang: 'ar-SA', sample: 'حزمة الصوت العربية جاهزة.' },
  { id: 'BILINGUAL_UR_EN', label: 'Bilingual (Urdu + English)', lang: 'ur-PK', sample: 'Naya order kitchen mein aa gaya hai.' },
];

export function getVoicePackPreference(): VoicePackId {
  if (typeof window === 'undefined') return 'ENGLISH_NATURAL';
  try {
    const saved = window.localStorage.getItem(VOICE_PACK_KEY) as VoicePackId | null;
    if (saved && VOICE_PACKS.some((v) => v.id === saved)) return saved;
  } catch {
    // ignore
  }
  return 'ENGLISH_NATURAL';
}

export function setVoicePackPreference(pack: VoicePackId): VoicePackId {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(VOICE_PACK_KEY, pack);
    } catch {
      // ignore
    }
  }
  return pack;
}

function selectBestVoice(synth: SpeechSynthesis, targetLang: string): SpeechSynthesisVoice | null {
  const voices = synth.getVoices ? synth.getVoices() : [];
  if (!voices || voices.length === 0) return null;
  const prefix = targetLang.split('-')[0].toLowerCase();
  const candidates = voices.filter(
    (v) => v.lang.toLowerCase() === targetLang.toLowerCase() || v.lang.toLowerCase().startsWith(prefix)
  );
  if (candidates.length === 0) return null;
  const score = (v: SpeechSynthesisVoice) => {
    const name = v.name.toLowerCase();
    let pts = 0;
    if (v.lang.toLowerCase() === targetLang.toLowerCase()) pts += 4;
    if (name.includes('natural') || name.includes('neural') || name.includes('online')) pts += 6;
    if (name.includes('google') || name.includes('microsoft')) pts += 3;
    if (!v.localService) pts += 2;
    return pts;
  };
  candidates.sort((a, b) => score(b) - score(a));
  return candidates[0] || null;
}

export function speakAnnouncement(
  text: string,
  options: { lang?: string; rate?: number; pitch?: number; volume?: number; interrupt?: boolean; pack?: VoicePackId } = {}
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
    return false;
  }
  try {
    const synth = window.speechSynthesis;
    if (options.interrupt !== false) {
      synth.cancel();
    }
    const activePack = options.pack || getVoicePackPreference();
    const packMeta = VOICE_PACKS.find((v) => v.id === activePack);
    const targetLang = options.lang || packMeta?.lang || 'en-GB';
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.lang = targetLang;
    const bestVoice = selectBestVoice(synth, targetLang);
    if (bestVoice) {
      utterance.voice = bestVoice;
    }
    utterance.rate = options.rate ?? (activePack === 'URDU_PK' || activePack === 'ARABIC_GCC' ? 0.96 : 1.02);
    utterance.pitch = options.pitch ?? 1.0;
    utterance.volume = options.volume ?? 1.0;
    synth.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function speakLocalizedAnnouncement(
  kind: 'NEW_ORDER' | 'RUSH_ORDER' | 'ORDER_READY' | 'VOICE_ENABLED',
  params: { orderNumber?: string; destination?: string; itemCount?: number; pack?: VoicePackId } = {}
): boolean {
  const pack = params.pack || getVoicePackPreference();
  const num = params.orderNumber || '';
  const dest = params.destination || 'Counter';
  const count = params.itemCount ?? 1;

  if (kind === 'VOICE_ENABLED') {
    const packMeta = VOICE_PACKS.find((v) => v.id === pack);
    return speakAnnouncement(packMeta?.sample || 'Voice announcements enabled.', { pack, lang: packMeta?.lang });
  }

  if (pack === 'URDU_PK') {
    const msg =
      kind === 'RUSH_ORDER'
        ? `فوری آرڈر ${num}، ${dest} کے لیے، ${count} آئٹمز۔`
        : kind === 'ORDER_READY'
        ? `آرڈر نمبر ${num} تیار ہے، ${dest} پر پیش کریں۔`
        : `نیا آرڈر ${num}، ${dest} کے لیے، ${count} آئٹمز۔`;
    return speakAnnouncement(msg, { pack, lang: 'ur-PK' });
  }

  if (pack === 'ARABIC_GCC') {
    const msg =
      kind === 'RUSH_ORDER'
        ? `طلب عاجل رقم ${num}، ${dest}، ${count} أصناف.`
        : kind === 'ORDER_READY'
        ? `الطلب رقم ${num} جاهز للتقديم، ${dest}.`
        : `طلب جديد رقم ${num}، ${dest}، ${count} أصناف.`;
    return speakAnnouncement(msg, { pack, lang: 'ar-SA' });
  }

  if (pack === 'BILINGUAL_UR_EN') {
    const msg =
      kind === 'RUSH_ORDER'
        ? `Rush order ${num} for ${dest}. Fauri order ${num} tayyar karein.`
        : kind === 'ORDER_READY'
        ? `Order ${num} ready for ${dest}. Order ${num} tayyar hai.`
        : `New order ${num} for ${dest}, ${count} items.`;
    return speakAnnouncement(msg, { pack, lang: 'en-GB' });
  }

  const msg =
    kind === 'RUSH_ORDER'
      ? `Rush order ${num} for ${dest}, ${count} items.`
      : kind === 'ORDER_READY'
      ? `Order ${num} is ready for ${dest}.`
      : `New order ${num} for ${dest}, ${count} items.`;
  return speakAnnouncement(msg, { pack, lang: 'en-GB' });
}
