import { Volume2, VolumeX } from "lucide-react";
import { useCallback, useState } from "react";

/**
 * Warnings for the class countdown timer: amber and red colours, beeps for the last five seconds,
 * and a time-up tone. Sounds are made in the browser (Web Audio): no sound files, no requests.
 *
 * Browsers only allow sound after the person has clicked or pressed a key on the page. Until then
 * every sound is skipped quietly; nothing here ever throws.
 */

/** Amber from 30 s left, red from 10 s left. */
const WARNING_SECONDS = 30;
const DANGER_SECONDS = 10;
/** Beep once a second for this many final seconds. */
export const BEEP_SECONDS = 5;

export type ClassTimerLevel = "calm" | "warning" | "danger";

export function classTimerLevel(secondsLeft: number): ClassTimerLevel {
  if (secondsLeft <= DANGER_SECONDS) return "danger";
  if (secondsLeft <= WARNING_SECONDS) return "warning";
  return "calm";
}

let context: AudioContext | null = null;
let unlockInstalled = false;

type AudioContextClass = typeof AudioContext;

function createContext(): AudioContext | null {
  if (context) return context;
  if (typeof window === "undefined") return null;
  const legacy = (window as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
  const AudioContextType = window.AudioContext ?? legacy;
  if (!AudioContextType) return null;
  try {
    context = new AudioContextType();
  } catch {
    context = null;
  }
  return context;
}

/** True once the page has been clicked or typed in (where the browser can tell us). */
function pageWasActivated(): boolean {
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  return activation?.hasBeenActive === true;
}

/** Get sound ready: the next click or key press anywhere on the page switches audio on. Safe to call often. */
export function prepareClassTimerSound(): void {
  if (unlockInstalled || typeof document === "undefined") return;
  unlockInstalled = true;
  const unlock = () => {
    try {
      const ready = createContext();
      if (ready?.state === "suspended") void ready.resume().catch(() => undefined);
      if (ready?.state === "running") {
        document.removeEventListener("pointerdown", unlock, true);
        document.removeEventListener("keydown", unlock, true);
      }
    } catch {
      // No sound on this device: the colours and messages still work.
    }
  };
  document.addEventListener("pointerdown", unlock, true);
  document.addEventListener("keydown", unlock, true);
}

/** A running audio context, or null when the browser does not allow sound yet. */
function readyContext(): AudioContext | null {
  // Creating audio before the page was clicked makes browsers complain: wait for the click instead.
  if (!context && !pageWasActivated()) return null;
  const ready = createContext();
  if (!ready) return null;
  if (ready.state === "suspended") {
    void ready.resume().catch(() => undefined);
    return null;
  }
  return ready.state === "running" ? ready : null;
}

function tone(audio: AudioContext, frequency: number, startsIn: number, seconds: number, volume: number) {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const start = audio.currentTime + startsIn;
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, start);
  // Fade in and out quickly so the tone does not click.
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
  gain.gain.setValueAtTime(volume, start + Math.max(0.02, seconds - 0.05));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(start + seconds + 0.02);
}

/** A short, high beep: one of the last five seconds. */
export function playClassTimerBeep(): void {
  try {
    const audio = readyContext();
    if (audio) tone(audio, 880, 0, 0.09, 0.15);
  } catch {
    // Sound is a nice-to-have: never let it break the class.
  }
}

/** A longer, lower two-note tone: time is up. */
export function playClassTimeUpTone(): void {
  try {
    const audio = readyContext();
    if (!audio) return;
    tone(audio, 660, 0, 0.22, 0.2);
    tone(audio, 440, 0.24, 0.6, 0.2);
  } catch {
    // As above.
  }
}

const MUTED_KEY = "tuteria-class-timer-muted";

/** Whether the class timer's sounds are muted, remembered for this tab. */
export function useClassTimerMuted(): [boolean, () => void] {
  const [muted, setMuted] = useState(() => {
    try {
      return window.sessionStorage.getItem(MUTED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggle = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      try {
        window.sessionStorage.setItem(MUTED_KEY, next ? "1" : "0");
      } catch {
        // Storage can be blocked; the choice then lasts until the page reloads.
      }
      return next;
    });
  }, []);
  return [muted, toggle];
}

/** Mute or unmute the timer sounds. The colours and the "Time's up" message still show when muted. */
export function ClassTimerMuteButton({ muted, onToggle, className = "" }: {
  muted: boolean;
  onToggle(): void;
  className?: string;
}) {
  const label = muted ? "Turn timer sounds on" : "Mute timer sounds";
  return (
    <button
      aria-label={label}
      aria-pressed={muted}
      className={`classroom-timer-mute${muted ? " muted" : ""}${className ? ` ${className}` : ""}`}
      onClick={onToggle}
      title={label}
      type="button"
    >
      {muted ? <VolumeX aria-hidden="true" size={15} /> : <Volume2 aria-hidden="true" size={15} />}
    </button>
  );
}
