import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { RoomEvent } from "livekit-client";
import { useRoomContext } from "@livekit/components-react";

// A transparent drawing layer over the shared browser. Strokes are shared with the room over LiveKit
// data messages and are never saved. Coordinates are fractions (0 to 1) of the browser picture, so
// they line up on any screen size. Only tutors and admins can draw; everyone sees the drawing.

const TOPIC = "browser-draw";
const COLORS = ["#e11d48", "#2563eb", "#16a34a", "#f59e0b", "#111827"] as const;
const FLUSH_MS = 80;
const MAX_STROKES = 300;

type Tool = "pen" | "highlighter";
type Stroke = { id: string; color: string; width: number; highlight: boolean; points: number[] };
type Message =
  | { k: "pts"; id: string; c: string; w: number; h: boolean; p: number[] }
  | { k: "undo"; id: string }
  | { k: "clear" };

type Box = { left: number; top: number; width: number; height: number };

function isHostRole(metadata: string | undefined): boolean {
  if (!metadata) return false;
  try {
    const role = (JSON.parse(metadata) as { role?: unknown }).role;
    return role === "admin" || role === "tutor";
  } catch {
    return false;
  }
}

/** Where the browser picture really is inside the stage, so drawings line up with it. */
function measurePicture(stage: HTMLElement, fallbackAspect: number): Box {
  const stageRect = stage.getBoundingClientRect();
  const media = stage.querySelector("video, canvas") as HTMLElement | null;
  if (media) {
    const rect = media.getBoundingClientRect();
    if (rect.width > 20 && rect.height > 20) {
      return { left: rect.left - stageRect.left, top: rect.top - stageRect.top, width: rect.width, height: rect.height };
    }
  }
  const width = Math.min(stageRect.width, stageRect.height * fallbackAspect);
  const height = width / fallbackAspect;
  return { left: (stageRect.width - width) / 2, top: (stageRect.height - height) / 2, width, height };
}

type Props = {
  stageRef: RefObject<HTMLDivElement | null>;
  /** Tutors and admins. */
  canDraw: boolean;
  /** Draw mode: the layer catches the pointer. Interact mode: clicks pass through to the browser. */
  drawing: boolean;
  tool: Tool;
  color: string;
  /** Bumped by the toolbar to undo or clear. */
  command: { id: number; kind: "undo" | "clear" } | null;
};

export function BrowserAnnotations({ stageRef, canDraw, drawing, tool, color, command }: Props) {
  const room = useRoomContext();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const [box, setBox] = useState<Box>({ left: 0, top: 0, width: 0, height: 0 });
  const activeRef = useRef<{ stroke: Stroke; unsent: number[]; timer: number | null } | null>(null);
  const myStrokeIds = useRef<string[]>([]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const stroke of strokesRef.current) {
      if (stroke.points.length < 2) continue;
      ctx.save();
      ctx.globalAlpha = stroke.highlight ? 0.35 : 1;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width * canvas.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(stroke.points[0] * canvas.width, stroke.points[1] * canvas.height);
      if (stroke.points.length === 2) ctx.lineTo(stroke.points[0] * canvas.width + 0.1, stroke.points[1] * canvas.height);
      for (let i = 2; i < stroke.points.length; i += 2) {
        ctx.lineTo(stroke.points[i] * canvas.width, stroke.points[i + 1] * canvas.height);
      }
      ctx.stroke();
      ctx.restore();
    }
  }, []);

  // Keep the layer exactly over the browser picture.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => {
      const next = measurePicture(stage, 854 / 480);
      setBox((current) =>
        Math.abs(current.left - next.left) < 1 && Math.abs(current.top - next.top) < 1 &&
        Math.abs(current.width - next.width) < 1 && Math.abs(current.height - next.height) < 1
          ? current
          : next,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    const interval = window.setInterval(update, 1000); // the picture appears after the stage does
    return () => {
      observer.disconnect();
      window.clearInterval(interval);
    };
  }, [stageRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || box.width < 1) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(box.width * dpr);
    canvas.height = Math.round(box.height * dpr);
    redraw();
  }, [box.width, box.height, redraw]);

  const apply = useCallback((message: Message) => {
    const strokes = strokesRef.current;
    if (message.k === "clear") {
      strokesRef.current = [];
    } else if (message.k === "undo") {
      strokesRef.current = strokes.filter((stroke) => stroke.id !== message.id);
    } else {
      const existing = strokes.find((stroke) => stroke.id === message.id);
      if (existing) existing.points.push(...message.p);
      else strokes.push({ id: message.id, color: message.c, width: message.w, highlight: message.h, points: [...message.p] });
      if (strokes.length > MAX_STROKES) strokes.splice(0, strokes.length - MAX_STROKES);
    }
    redraw();
  }, [redraw]);

  const send = useCallback((message: Message) => {
    void room.localParticipant
      .publishData(new TextEncoder().encode(JSON.stringify(message)), { reliable: true, topic: TOPIC })
      .catch(() => undefined);
  }, [room]);

  // Receive drawings, but only from tutors and admins (their role comes from the signed room token).
  useEffect(() => {
    const onData = (payload: Uint8Array, participant?: { metadata?: string }, _kind?: unknown, topic?: string) => {
      if (topic !== TOPIC || !participant || !isHostRole(participant.metadata)) return;
      try {
        const message = JSON.parse(new TextDecoder().decode(payload)) as Message;
        if (message.k === "clear" || message.k === "undo" || (message.k === "pts" && Array.isArray(message.p))) {
          apply(message);
        }
      } catch {
        // Ignore unreadable drawings.
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, apply]);

  // Undo and clear from the toolbar.
  const handledCommand = useRef(0);
  useEffect(() => {
    if (!command || command.id === handledCommand.current || !canDraw) return;
    handledCommand.current = command.id;
    if (command.kind === "clear") {
      myStrokeIds.current = [];
      apply({ k: "clear" });
      send({ k: "clear" });
    } else {
      const id = myStrokeIds.current.pop();
      if (!id) return;
      apply({ k: "undo", id });
      send({ k: "undo", id });
    }
  }, [command, canDraw, apply, send]);

  function flush() {
    const active = activeRef.current;
    if (!active) return;
    if (active.timer !== null) window.clearTimeout(active.timer);
    active.timer = null;
    if (active.unsent.length === 0) return;
    const { stroke } = active;
    send({ k: "pts", id: stroke.id, c: stroke.color, w: stroke.width, h: stroke.highlight, p: active.unsent });
    active.unsent = [];
  }

  function point(event: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000];
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!canDraw || !drawing || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const [x, y] = point(event);
    const highlight = tool === "highlighter";
    const stroke: Stroke = {
      id: crypto.randomUUID(),
      color,
      width: highlight ? 0.028 : 0.005,
      highlight,
      points: [x, y],
    };
    strokesRef.current.push(stroke);
    myStrokeIds.current.push(stroke.id);
    activeRef.current = { stroke, unsent: [x, y], timer: null };
    redraw();
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const active = activeRef.current;
    if (!active) return;
    const [x, y] = point(event);
    active.stroke.points.push(x, y);
    active.unsent.push(x, y);
    redraw();
    if (active.timer === null) active.timer = window.setTimeout(flush, FLUSH_MS);
  }

  function onPointerEnd() {
    if (!activeRef.current) return;
    flush();
    activeRef.current = null;
  }

  return (
    <canvas
      aria-label="Drawing over the shared browser"
      className={`classroom-browser-annotations${canDraw && drawing ? " is-drawing" : ""}`}
      onPointerCancel={onPointerEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      ref={canvasRef}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
    />
  );
}

export { COLORS as ANNOTATION_COLORS };
export type { Tool as AnnotationTool };
