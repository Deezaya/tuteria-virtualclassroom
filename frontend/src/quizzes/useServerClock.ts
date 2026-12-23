import { useCallback, useEffect, useRef, useState } from "react";

const TICK_MS = 250;

/**
 * The server's clock, as seen from this device. Quiz deadlines come from the server, so countdowns
 * use its time: a device whose clock is wrong still shows the right time left.
 */
export function useServerClock(ticking: boolean) {
  const offsetRef = useRef(0);
  const [now, setNow] = useState(() => Date.now());

  /**
   * Line up with the server. It stamps its time just before answering, and an answer's trip back is
   * short, so that stamp is close to when the answer arrived here. (The request's whole round trip is
   * not: most of it is the server's own database work, which can take seconds.)
   */
  const sync = useCallback((serverNow: number, receivedAt: number) => {
    offsetRef.current = serverNow - receivedAt;
    setNow(Date.now() + offsetRef.current);
  }, []);

  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now() + offsetRef.current), TICK_MS);
    return () => window.clearInterval(timer);
  }, [ticking]);

  /** Milliseconds from now until a moment on the server's clock. */
  const msUntil = useCallback((serverTime: number) => serverTime - (Date.now() + offsetRef.current), []);

  return { now, sync, msUntil };
}

/** "0:23" or "12:05". */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/** "45 s", "5 min" or "2 min 30 s". */
export function formatDuration(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
}
