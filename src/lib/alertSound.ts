/**
 * Zero-asset Web Audio API alert synthesizer for incoming restaurant orders.
 * No external audio files or Cloud Storage required.
 * Browsers block autoplay until a user gesture calls `unlock()`.
 */

const MUTE_STORAGE_KEY = 'op_restaurant_sound_muted_v1';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export function loadSoundMutedPreference(): boolean {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveSoundMutedPreference(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export async function unlockAlertAudio(): Promise<boolean> {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return false;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      await sharedAudioCtx.resume();
    }
    return sharedAudioCtx.state === 'running';
  } catch {
    return false;
  }
}

/**
 * Plays a short two-tone kitchen chime. Silently no-ops if audio is locked
 * or unsupported in the current browser.
 */
export function playOrderAlertChime(): boolean {
  if (!sharedAudioCtx || sharedAudioCtx.state !== 'running') {
    return false;
  }
  try {
    const now = sharedAudioCtx.currentTime;
    const notes = [880, 1174.66]; // A5 -> D6
    notes.forEach((freq, idx) => {
      if (!sharedAudioCtx) return;
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.36);

      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.4);
    });
    return true;
  } catch {
    return false;
  }
}
