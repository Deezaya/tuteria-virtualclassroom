import { useCallback, useEffect, useState } from "react";
import { getRemoteBrowser, type RemoteBrowserStatus } from "../api/client";

/**
 * Keeps the shared browser's status current. `refreshVersion` is bumped when the server sends a
 * browser-changed event; the hook also re-checks when the browser's time limit passes.
 */
export function useRemoteBrowser(sessionId: string, refreshVersion: number) {
  const [status, setStatus] = useState<RemoteBrowserStatus | null>(null);

  const reload = useCallback(async () => {
    try {
      setStatus(await getRemoteBrowser(sessionId));
    } catch {
      // Keep the last known state; the next event or reload corrects it.
    }
  }, [sessionId]);

  useEffect(() => {
    void reload();
  }, [reload, refreshVersion]);

  const expiresAt = status?.expiresAt ?? null;
  useEffect(() => {
    if (!expiresAt) return;
    const wait = Math.max(0, Date.parse(expiresAt) - Date.now()) + 2000;
    const timer = window.setTimeout(() => void reload(), wait);
    return () => window.clearTimeout(timer);
  }, [expiresAt, reload]);

  return { status, reload };
}
