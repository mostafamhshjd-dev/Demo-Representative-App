import { Capacitor } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import type { Language } from '../types/courier';

let sharedAudioCtx: AudioContext | null = null;
let lastSpokenText = '';
let lastSpokenAt = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!sharedAudioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Safely unlock Web Audio API on first user gesture so pocket alerts play reliably.
 */
export function unlockAudioAlerts(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // Ignore autoplay restriction errors
  }
}

/**
 * Trigger a strong vibration pattern for new orders (works on Android WebView & mobile browsers).
 */
export function triggerStrongVibration(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([320, 110, 320, 110, 420]);
    }
  } catch {
    // Ignore vibration restrictions
  }
}

/**
 * Play a loud, attention-grabbing multi-tone alert chime that repeats across ~3 seconds
 * so couriers hear new orders clearly even while the phone is in a pocket or on the street.
 */
export function playLoudNewOrderAlert(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, ctx.currentTime);
    compressor.knee.setValueAtTime(12, ctx.currentTime);
    compressor.ratio.setValueAtTime(8, ctx.currentTime);
    compressor.attack.setValueAtTime(0.005, ctx.currentTime);
    compressor.release.setValueAtTime(0.15, ctx.currentTime);
    compressor.connect(ctx.destination);

    // 3 repeating high-contrast bursts (total ~3.0s)
    const burstOffsets = [0, 1.0, 2.0];
    const motif = [
      { freq: 880, offset: 0.0, dur: 0.16, type: 'triangle' as OscillatorType },
      { freq: 1174.66, offset: 0.18, dur: 0.16, type: 'triangle' as OscillatorType },
      { freq: 1567.98, offset: 0.36, dur: 0.28, type: 'sawtooth' as OscillatorType },
    ];

    burstOffsets.forEach((burstStart) => {
      motif.forEach(({ freq, offset, dur, type }) => {
        const start = ctx.currentTime + burstStart + offset;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);

        const peak = type === 'sawtooth' ? 0.26 : 0.42;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);

        osc.connect(gain);
        gain.connect(compressor);
        osc.start(start);
        osc.stop(start + dur + 0.03);
      });
    });
  } catch {
    // Ignore audio context errors
  }
}

/**
 * Stop any ongoing speech playback immediately (e.g., when user mutes sound).
 */
export function stopVoiceAlerts(): void {
  try {
    if (Capacitor.isNativePlatform()) {
      void TextToSpeech.stop().catch(() => {});
    }
  } catch {
    // Ignore
  }
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Ignore
  }
}

function speakViaWebSynthesis(text: string, preferredLang: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = preferredLang;
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;

    const voices = window.speechSynthesis.getVoices?.() || [];
    const arVoice =
      voices.find((v) => /^ar[-_]EG/i.test(v.lang)) ||
      voices.find((v) => /^ar/i.test(v.lang));
    if (arVoice) {
      utterance.voice = arVoice;
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore web speech errors
  }
}

/**
 * Speak Arabic (or English) text using @capacitor-community/text-to-speech on native devices
 * with automatic fallback to window.speechSynthesis (ar-EG / ar).
 */
export async function speakVoicePrompt(
  text: string,
  lang: Language = 'ar',
  options?: { dedupeMs?: number }
): Promise<void> {
  const clean = text.trim();
  if (!clean) return;

  const now = Date.now();
  const dedupeMs = options?.dedupeMs ?? 2500;
  if (clean === lastSpokenText && now - lastSpokenAt < dedupeMs) {
    return;
  }
  lastSpokenText = clean;
  lastSpokenAt = now;

  const preferredLang = lang === 'ar' ? 'ar-EG' : 'en-US';
  const isNative = (() => {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  })();

  if (isNative) {
    try {
      await TextToSpeech.stop().catch(() => {});
      await TextToSpeech.speak({
        text: clean,
        lang: preferredLang,
        rate: 1.0,
        pitch: 1.0,
        volume: 1.0,
        category: 'ambient',
      });
      return;
    } catch {
      // Retry generic Arabic code before falling back to speechSynthesis
      if (lang === 'ar') {
        try {
          await TextToSpeech.speak({
            text: clean,
            lang: 'ar',
            rate: 1.0,
            pitch: 1.0,
            volume: 1.0,
          });
          return;
        } catch {
          // Fall through to web speechSynthesis
        }
      }
    }
  }

  speakViaWebSynthesis(clean, preferredLang);
}

/**
 * Alert courier loudly for a brand-new order with chime + vibration + Arabic voice announcement.
 */
export function announceNewOrder(params: {
  merchantName?: string;
  area?: string;
  lang?: Language;
  soundEnabled?: boolean;
}): void {
  triggerStrongVibration();
  if (params.soundEnabled === false) return;

  playLoudNewOrderAlert();

  const lang = params.lang || 'ar';
  const merchant = (params.merchantName || '').trim();
  const area = (params.area || '').trim();

  let spokenText = '';
  if (lang === 'ar') {
    if (merchant && area) {
      spokenText = `لديك طلب جديد من ${merchant} إلى ${area}`;
    } else if (merchant) {
      spokenText = `لديك طلب جديد من ${merchant}`;
    } else if (area) {
      spokenText = `لديك طلب جديد إلى ${area}`;
    } else {
      spokenText = 'لديك طلب جديد';
    }
  } else {
    if (merchant && area) {
      spokenText = `New order from ${merchant} to ${area}`;
    } else if (merchant) {
      spokenText = `New order from ${merchant}`;
    } else {
      spokenText = 'You have a new delivery order';
    }
  }

  // Slight delay so the spoken prompt starts cleanly after the first chime burst
  window.setTimeout(() => {
    void speakVoicePrompt(spokenText, lang, { dedupeMs: 3500 });
  }, 650);
}

export interface OsrmVoiceStep {
  id: string;
  type: string;
  modifier: string;
  name: string;
  distanceMeters: number;
  lat: number;
  lng: number;
}

function roundDistanceMeters(meters: number): number {
  if (!Number.isFinite(meters) || meters <= 0) return 0;
  if (meters < 50) return Math.round(meters / 10) * 10;
  if (meters < 500) return Math.round(meters / 25) * 25;
  return Math.round(meters / 50) * 50;
}

/**
 * Translate an OSRM maneuver step into a short, clear Arabic (or English) voice prompt.
 */
export function formatOsrmStepPrompt(
  step: OsrmVoiceStep,
  remainingMeters: number,
  lang: Language = 'ar',
  targetKind: 'merchant' | 'customer' = 'customer'
): string {
  const rounded = roundDistanceMeters(remainingMeters);
  const type = (step.type || '').toLowerCase();
  const modifier = (step.modifier || '').toLowerCase();

  if (lang === 'ar') {
    if (type === 'arrive') {
      return targetKind === 'merchant' ? 'وصلت إلى موقع المتجر' : 'وصلت إلى موقع العميل';
    }

    let action = 'استمر للأمام';
    if (type === 'roundabout' || type === 'rotary') {
      action = 'ادخل الدوار ثم اتجه';
    } else if (modifier === 'right') {
      action = 'اتجه يميناً';
    } else if (modifier === 'sharp right') {
      action = 'اتجه يميناً بقوة';
    } else if (modifier === 'slight right') {
      action = 'انحرف يميناً قليلاً';
    } else if (modifier === 'left') {
      action = 'اتجه يساراً';
    } else if (modifier === 'sharp left') {
      action = 'اتجه يساراً بقوة';
    } else if (modifier === 'slight left') {
      action = 'انحرف يساراً قليلاً';
    } else if (modifier === 'uturn') {
      action = 'ارجع للخلف';
    } else if (type === 'depart') {
      action = 'ابدأ السير للأمام';
    }

    if (rounded >= 1000) {
      const km = (remainingMeters / 1000).toFixed(1);
      return `بعد ${km} كيلومتر، ${action}`;
    }
    if (rounded >= 25) {
      return `بعد ${rounded} متر، ${action}`;
    }
    return action;
  }

  if (type === 'arrive') {
    return targetKind === 'merchant' ? 'You have arrived at the merchant' : 'You have arrived at the customer';
  }
  const enAction = modifier.includes('right')
    ? 'turn right'
    : modifier.includes('left')
      ? 'turn left'
      : modifier === 'uturn'
        ? 'make a U-turn'
        : 'continue straight';
  return rounded >= 25 ? `In ${rounded} meters, ${enAction}` : enAction;
}
