import { useEffect, useRef, useState } from "react";
import { Highlighter, Lock, LockOpen, MousePointer2, Pen, Trash2, Undo2 } from "lucide-react";
import {
  registerRemoteBrowserViewer,
  setRemoteBrowserUnlocked,
  stopRemoteBrowser,
  type RemoteBrowserStatus,
} from "../api/client";
import { ANNOTATION_COLORS, BrowserAnnotations, type AnnotationTool } from "./BrowserAnnotations";
import "./browser.css";

type Props = {
  sessionId: string;
  status: RemoteBrowserStatus;
  isPhone: boolean;
  onEnded: () => void;
};

/**
 * Shows the shared browser to everyone, with no way for students to hide it. Tutors and admins can
 * lock or unlock it for students, draw over it, or close it for everyone. Only the "embed" kind
 * of viewing link is handled today; a LiveKit viewer will be added here when the provider changes,
 * with no change to the callers.
 */
export function RemoteBrowserView({ sessionId, status, isPhone, onEnded }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<{ userId: string; destroy(): void } | null>(null);
  const [watching, setWatching] = useState(!isPhone);
  const [connection, setConnection] = useState("connecting");
  const [loadError, setLoadError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [clientReady, setClientReady] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [tool, setTool] = useState<AnnotationTool>("pen");
  const [color, setColor] = useState<string>(ANNOTATION_COLORS[0]);
  const [command, setCommand] = useState<{ id: number; kind: "undo" | "clear" } | null>(null);
  const embedUrl = status.link?.kind === "embed" ? status.link.url : null;
  const isHost = status.canControl;

  useEffect(() => {
    if (!embedUrl || !watching || !stageRef.current) return;
    let cancelled = false;
    setLoadError("");
    setConnection("connecting");
    // The viewer library is large, so it loads only when someone actually watches.
    void import("@hyperbeam/web")
      .then(async ({ default: Hyperbeam }) => {
        if (cancelled || !stageRef.current) return;
        const client = await Hyperbeam(stageRef.current, embedUrl, {
          onConnectionStateChange: (event) => setConnection(event.state),
          onDisconnect: () => {
            setConnection("disconnected");
            onEnded();
          },
        });
        if (cancelled) {
          client.destroy();
          return;
        }
        clientRef.current = client;
        setClientReady(true);
      })
      .catch(() => {
        if (!cancelled) setLoadError("The shared browser could not be loaded.");
      });
    return () => {
      cancelled = true;
      clientRef.current?.destroy();
      clientRef.current = null;
      setClientReady(false);
    };
  }, [embedUrl, watching, onEnded]);

  // Tell the server who we are, so it can allow or deny our clicks and typing. Repeated whenever the
  // lock changes, which is harmless and also repairs the state after a server restart.
  const unlocked = status.studentsUnlocked;
  useEffect(() => {
    const viewerRef = clientRef.current?.userId;
    if (!clientReady || !viewerRef) return;
    void registerRemoteBrowserViewer(sessionId, viewerRef).catch(() => {
      setNote("Control could not be set up for you. Reload if you can't use the browser.");
    });
  }, [clientReady, unlocked, sessionId]);

  async function toggleLock() {
    setBusy(true);
    setNote("");
    try {
      await setRemoteBrowserUnlocked(sessionId, !unlocked);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The lock could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  async function closeBrowser() {
    if (!window.confirm("Close the browser for everyone? Anything open in it will be lost.")) return;
    setBusy(true);
    try {
      await stopRemoteBrowser(sessionId);
      onEnded();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The browser could not be closed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Shared browser" className="classroom-screen-share classroom-remote-browser">
      {watching ? (
        <div className="classroom-remote-browser-stage" ref={stageRef} />
      ) : (
        <div className="classroom-remote-browser-gate">
          <p>The teacher is showing a web page. It uses mobile data while you watch.</p>
          <button onClick={() => setWatching(true)} type="button">Watch the browser</button>
        </div>
      )}
      {watching && (
        <BrowserAnnotations
          canDraw={isHost}
          color={color}
          command={command}
          drawing={isHost && drawing}
          stageRef={stageRef}
          tool={tool}
        />
      )}
      {loadError && <p className="classroom-remote-browser-note" role="alert">{loadError}</p>}
      {watching && connection === "reconnecting" && (
        <p className="classroom-remote-browser-note" role="status">Reconnecting to the browser…</p>
      )}

      {isHost && (
        <div className="classroom-remote-browser-bar">
          <button disabled={busy} onClick={() => void toggleLock()} type="button">
            {unlocked ? <Lock aria-hidden="true" size={14} /> : <LockOpen aria-hidden="true" size={14} />}
            {unlocked ? "Lock for students" : "Unlock for students"}
          </button>
          <div aria-label="Mouse mode" className="classroom-remote-browser-switch" role="group">
            <button aria-pressed={!drawing} onClick={() => setDrawing(false)} type="button">
              <MousePointer2 aria-hidden="true" size={14} /> Interact
            </button>
            <button aria-pressed={drawing} onClick={() => setDrawing(true)} type="button">
              <Pen aria-hidden="true" size={14} /> Draw
            </button>
          </div>
          <button className="is-danger" disabled={busy} onClick={() => void closeBrowser()} type="button">
            Close browser
          </button>
        </div>
      )}

      {isHost && drawing && (
        <div aria-label="Drawing tools" className="classroom-remote-browser-tools" role="toolbar">
          <button aria-label="Pen" aria-pressed={tool === "pen"} onClick={() => setTool("pen")} type="button">
            <Pen aria-hidden="true" size={16} />
          </button>
          <button aria-label="Highlighter" aria-pressed={tool === "highlighter"} onClick={() => setTool("highlighter")} type="button">
            <Highlighter aria-hidden="true" size={16} />
          </button>
          {ANNOTATION_COLORS.map((swatch) => (
            <button
              aria-label={`Colour ${swatch}`}
              aria-pressed={color === swatch}
              className="classroom-remote-browser-swatch"
              key={swatch}
              onClick={() => setColor(swatch)}
              style={{ background: swatch }}
              type="button"
            />
          ))}
          <button aria-label="Undo" onClick={() => setCommand({ id: Date.now(), kind: "undo" })} type="button">
            <Undo2 aria-hidden="true" size={16} />
          </button>
          <button aria-label="Clear drawing" onClick={() => setCommand({ id: Date.now(), kind: "clear" })} type="button">
            <Trash2 aria-hidden="true" size={16} />
          </button>
        </div>
      )}
      {note && <p className="classroom-remote-browser-note classroom-remote-browser-control-note" role="status">{note}</p>}
    </section>
  );
}

