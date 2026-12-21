import { useEffect, useRef, useState } from "react";
import { getGraphingKey } from "../../api/client";
import { MAX_GRAPH_STATE_LENGTH } from "../model/schema";
import "./graphing.css";

// Desmos API v1.12 is the current stable version (v1.13 is not stable until spring 2027).
const DESMOS_VERSION = "v1.12";
const SEND_DELAY_MS = 700;
const LOAD_TIMEOUT_MS = 25_000;

type DesmosCalculator = {
  getState(): unknown;
  setState(state: unknown, options?: { allowUndo?: boolean }): void;
  observeEvent(event: "change", handler: () => void): void;
  unobserveEvent(event: "change"): void;
  resize(): void;
  destroy(): void;
};
type DesmosApi = {
  GraphingCalculator(element: HTMLElement, options?: Record<string, unknown>): DesmosCalculator;
};

declare global {
  interface Window {
    Desmos?: DesmosApi;
  }
}

let desmosPromise: Promise<DesmosApi> | null = null;

/** Loads Desmos once, only when someone opens the graph, never with the page. */
function loadDesmos(apiKey: string): Promise<DesmosApi> {
  if (window.Desmos) return Promise.resolve(window.Desmos);
  if (desmosPromise) return desmosPromise;
  desmosPromise = new Promise<DesmosApi>((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(() => fail(), LOAD_TIMEOUT_MS);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      desmosPromise = null;
      reject(new Error("load"));
    }
    script.src = `https://www.desmos.com/api/${DESMOS_VERSION}/calculator.js?apiKey=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.Desmos) resolve(window.Desmos);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return desmosPromise;
}

type Phase = "idle" | "loading" | "ready" | "not-configured" | "error";

type Props = {
  /** This graph is the tab being shown. */
  active: boolean;
  /** Tutors and admins drive the graph; everyone else watches. */
  canControl: boolean;
  /** The saved graph (JSON text) from the shared board, or null before anyone has drawn. */
  state: string | null;
  onChange: (json: string) => void;
  onBackToMainRoom?: () => void;
  sessionId: string;
};

/**
 * The shared graphing calculator. The tutor's edits are saved to the board's locked layer, which only
 * tutors and admins can write, so everyone else's copy simply follows it and cannot change it.
 */
export function GraphingApp({ active, canControl, state, onChange, onBackToMainRoom, sessionId }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const calculatorRef = useRef<DesmosCalculator | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const apiRef = useRef<DesmosApi | null>(null);
  // The last graph text we sent or applied, so our own edits coming back are not re-applied.
  const syncedRef = useRef<string | null>(null);
  const appliedNormalizedRef = useRef<string | null>(null);
  const sendTimerRef = useRef<number | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Load Desmos the first time this tab is shown.
  const wasActiveRef = useRef(false);
  if (active) wasActiveRef.current = true;
  const wanted = wasActiveRef.current;
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    setPhase("loading");
    void (async () => {
      try {
        const key = await getGraphingKey(sessionId);
        if (cancelled) return;
        if (!key.configured || !key.apiKey) {
          setPhase("not-configured");
          return;
        }
        apiRef.current = await loadDesmos(key.apiKey);
        if (!cancelled) setPhase("ready");
      } catch {
        if (!cancelled) setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wanted, sessionId, attempt]);

  // Create the calculator once Desmos is loaded.
  useEffect(() => {
    const api = apiRef.current;
    const element = containerRef.current;
    if (phase !== "ready" || !api || !element) return;

    const viewerOptions = canControl
      ? {}
      : { keypad: false, settingsMenu: false, zoomButtons: false, expressionsTopbar: false, lockViewport: true };
    let calculator: DesmosCalculator;
    try {
      // Images are off: they would make the saved state very large.
      calculator = api.GraphingCalculator(element, { images: false, pasteGraphLink: false, ...viewerOptions });
    } catch {
      setPhase("error");
      return;
    }
    calculatorRef.current = calculator;

    const applyShared = (json: string) => {
      try {
        calculator.setState(JSON.parse(json) as unknown);
        syncedRef.current = json;
        appliedNormalizedRef.current = JSON.stringify(calculator.getState());
      } catch {
        // An unreadable saved graph is ignored; the next change from the tutor replaces it.
      }
    };
    if (stateRef.current) applyShared(stateRef.current); // late joiners get the current graph

    const flush = () => {
      sendTimerRef.current = null;
      let json: string;
      try {
        json = JSON.stringify(calculator.getState());
      } catch {
        return;
      }
      if (json === syncedRef.current || json === appliedNormalizedRef.current) return;
      if (json.length > MAX_GRAPH_STATE_LENGTH) {
        setNotice("This graph is too large to share. Remove some expressions.");
        return;
      }
      setNotice("");
      syncedRef.current = json;
      onChangeRef.current(json);
    };
    if (canControl) {
      calculator.observeEvent("change", () => {
        if (sendTimerRef.current === null) sendTimerRef.current = window.setTimeout(flush, SEND_DELAY_MS);
      });
    }

    return () => {
      if (sendTimerRef.current !== null) {
        window.clearTimeout(sendTimerRef.current);
        flush(); // do not lose the tutor's last edit
      }
      calculator.unobserveEvent("change");
      calculator.destroy();
      calculatorRef.current = null;
      syncedRef.current = null;
      appliedNormalizedRef.current = null;
    };
  }, [phase, canControl]);

  // Follow changes made by the tutor (or another tutor).
  useEffect(() => {
    const calculator = calculatorRef.current;
    if (!calculator || phase !== "ready" || !state || state === syncedRef.current) return;
    // Never overwrite what a tutor is in the middle of editing.
    if (canControl && sendTimerRef.current !== null) return;
    try {
      calculator.setState(JSON.parse(state) as unknown);
      syncedRef.current = state;
      appliedNormalizedRef.current = JSON.stringify(calculator.getState());
    } catch {
      // Ignore an unreadable graph.
    }
  }, [state, phase, canControl]);

  // Desmos measures its container, which is hidden while another tab is shown.
  useEffect(() => {
    if (!active || phase !== "ready") return;
    const timer = window.setTimeout(() => calculatorRef.current?.resize(), 50);
    return () => window.clearTimeout(timer);
  }, [active, phase]);

  return (
    <div className="tb-graphing">
      {onBackToMainRoom && (
        <div className="tb-graphing-header">
          <button className="tb-calculator-back" onClick={onBackToMainRoom} type="button">
            ‹ Back to Main room
          </button>
        </div>
      )}
      <div className="tb-graphing-body">
        {phase === "loading" && (
          <div className="tb-graphing-status" role="status">
            <span aria-hidden="true" className="tb-graphing-spinner" />
            Loading graphing calculator…
          </div>
        )}
        {phase === "not-configured" && (
          <div className="tb-graphing-status" role="status">Graphing calculator is not set up</div>
        )}
        {phase === "error" && (
          <div className="tb-graphing-status" role="alert">
            <p>The graphing calculator could not be loaded. Check your connection and try again.</p>
            <button onClick={() => setAttempt((count) => count + 1)} type="button">Try again</button>
          </div>
        )}
        <div className="tb-graphing-calculator" hidden={phase !== "ready"} ref={containerRef} />
        {phase === "ready" && !canControl && (
          // Viewers watch only: this transparent cover stops clicks, typing and panning from reaching the graph.
          <div aria-hidden="true" className="tb-graphing-cover" />
        )}
        {notice && <p className="tb-graphing-notice" role="status">{notice}</p>}
      </div>
    </div>
  );
}
