import {
  Bookmark,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  FilePlus2,
  ImagePlus,
  Maximize,
  Navigation,
  Search,
  SlidersHorizontal,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { EngineSnapshot, StylePatch } from "../engine/BoardEngine";
import { MAIN_ROOM_ID, type BoardRoom } from "../model/schema";
import type { BoardConnectionStatus } from "../sync/useBoardConnection";
import type { ToolId } from "../tools/types";
import {
  COLOR_NAMES,
  FILL_COLORS,
  HIGHLIGHTER_WIDTHS,
  LINE_COLORS,
  LINE_WIDTHS,
  TEXT_SIZES,
  TOOLBAR,
  type ToolbarEntry,
} from "./toolbarConfig";
import { IMAGE_TYPES } from "./useBoardImport";

type PanelId = "style" | "shapes" | "zoom" | "size" | "pen" | "highlighter" | "upload";
type UploadOptions = { pdf: boolean; image: boolean };

type ToolbarProps = {
  snapshot: EngineSnapshot;
  /** The person's permission, before the board's own checks. */
  canEdit: boolean;
  connection: BoardConnectionStatus;
  /** The board element; panels are positioned inside it. */
  rootRef: RefObject<HTMLDivElement | null>;
  onTool(id: ToolId): void;
  onStyle(patch: StylePatch): void;
  onUndo(): void;
  onRedo(): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onZoomReset(): void;
  onZoomFit(): void;
  /** What the Upload button offers this person. */
  addOptions: UploadOptions;
  onAddPdf(file: File): void;
  onAddImage(file: File): void;
  /** Leading Mode is following someone: shown as a label. */
  followingName?: string | null;
  activeRoomId: string;
  rooms: readonly BoardRoom[];
  canManageRooms: boolean;
  roomSwitchLocked: boolean;
  onSelectRoom(id: string): void;
  onCloseRoom(id: string): void;
  onAddWhiteboardRoom(): string | null | undefined;
  onAddCalculatorRoom(): string | null | undefined;
};

/** Keeps focus where it is (e.g. in a text box being typed in). */
const keepFocus = (event: ReactMouseEvent) => event.preventDefault();

function entryEdits(entry: ToolbarEntry): boolean {
  if (entry.kind === "tool") return entry.edits;
  return entry.kind !== "zoom";
}

function colorName(color: string | null): string {
  if (color === null) return "No fill";
  return COLOR_NAMES[color] ?? color;
}

export function Toolbar(props: ToolbarProps) {
  const { snapshot, canEdit, connection, rootRef } = props;
  const [open, setOpen] = useState<{ id: PanelId; left: number; top: number } | null>(null);
  const anchors = useRef(new Map<PanelId, HTMLButtonElement>());
  const panelRef = useRef<HTMLDivElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const roomMenuRef = useRef<HTMLDivElement>(null);
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [newRoomOpen, setNewRoomOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if ([...anchors.current.values()].some((anchor) => anchor.contains(target))) return;
      setOpen(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    const onResize = () => setOpen(null);
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useEffect(() => {
    if (!roomMenuOpen) return;
    const close = (event: Event) => {
      if (!roomMenuRef.current?.contains(event.target as Node)) {
        setRoomMenuOpen(false);
        setNewRoomOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setRoomMenuOpen(false);
        setNewRoomOpen(false);
      }
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [roomMenuOpen]);

  // Close panels that no longer apply, e.g. after editing is turned off.
  useEffect(() => {
    if (!snapshot.editable && open && open.id !== "zoom") setOpen(null);
    if (snapshot.following && open?.id === "zoom") setOpen(null);
  }, [snapshot.editable, snapshot.following, open]);

  function toggle(id: PanelId) {
    if (open?.id === id) {
      setOpen(null);
      return;
    }
    const anchor = anchors.current.get(id);
    const root = rootRef.current;
    if (!anchor || !root) return;
    const a = anchor.getBoundingClientRect();
    const r = root.getBoundingClientRect();
    const panelWidth = id === "style" ? 290 : 220;
    const left = Math.max(8, Math.min(a.left - r.left, r.width - panelWidth - 8));
    setOpen({ id, left, top: a.bottom - r.top + 8 });
  }

  const anchorRef = (id: PanelId) => (element: HTMLButtonElement | null) => {
    if (element) anchors.current.set(id, element);
    else anchors.current.delete(id);
  };

  const groups = TOOLBAR.map((group) => group.filter((entry) => canEdit || !entryEdits(entry))).filter(
    (group) => group.length > 0,
  );
  const following = snapshot.following;
  const highlighter = snapshot.tool === "highlighter";
  const shapesEntry = TOOLBAR.flat().find((entry) => entry.kind === "shapes");
  const shapeTools = shapesEntry?.kind === "shapes" ? shapesEntry.sections.flatMap((section) => section.tools) : [];
  const activeShape = shapeTools.find((tool) => tool.id === snapshot.tool);
  const activeRoomName = props.rooms.find((room) => room.id === props.activeRoomId)?.name ?? "Main room";
  const calculatorExists = props.rooms.some((room) => room.kind === "app" && room.app === "calculator");

  function chooseRoom(id: string) {
    props.onSelectRoom(id);
    setRoomMenuOpen(false);
    setNewRoomOpen(false);
  }

  function createRoom(kind: "whiteboard" | "calculator") {
    if (kind === "whiteboard") props.onAddWhiteboardRoom();
    else props.onAddCalculatorRoom();
    setRoomMenuOpen(false);
    setNewRoomOpen(false);
  }

  function closeRoom(room: BoardRoom) {
    if (
      room.kind === "whiteboard" &&
      !window.confirm(`Delete "${room.name}" and all of its pages? Everyone will return to Main room.`)
    ) {
      return;
    }
    props.onCloseRoom(room.id);
  }

  function renderEntry(entry: ToolbarEntry, key: string): ReactNode {
    switch (entry.kind) {
      case "style":
        return (
          <button
            aria-expanded={open?.id === "style"}
            aria-label={`Colour: ${colorName(snapshot.strokeColor)}`}
            className={`tb-button tb-color-button${open?.id === "style" ? " is-active" : ""}`}
            disabled={!snapshot.editable}
            key={key}
            onClick={() => toggle("style")}
            ref={anchorRef("style")}
            title="Colour"
            type="button"
          >
            <span className="tb-color-ring" style={{ borderColor: snapshot.strokeColor }} />
          </button>
        );
      case "tool": {
        const Icon = entry.icon;
        const active = snapshot.tool === entry.id;
        const panel: PanelId | null = entry.widths
          ? entry.id === "highlighter"
            ? "highlighter"
            : "pen"
          : null;
        return (
          <button
            aria-expanded={panel ? open?.id === panel : undefined}
            aria-label={entry.label}
            aria-pressed={active}
            className={`tb-button${active ? " is-active" : ""}`}
            disabled={entry.edits ? !snapshot.editable : following}
            key={key}
            onClick={() => {
              props.onTool(entry.id);
              // Pen and highlighter: choosing the tool also opens Thin / Normal / Thick.
              if (panel) toggle(panel);
            }}
            ref={panel ? anchorRef(panel) : undefined}
            title={`${entry.label} (${entry.shortcut})`}
            type="button"
          >
            <Icon aria-hidden="true" size={19} />
          </button>
        );
      }
      case "shapes": {
        const Icon = activeShape?.icon ?? entry.icon;
        return (
          <button
            aria-expanded={open?.id === "shapes"}
            aria-label={entry.label}
            aria-pressed={activeShape !== undefined}
            className={`tb-button${activeShape || open?.id === "shapes" ? " is-active" : ""}`}
            disabled={!snapshot.editable}
            key={key}
            onClick={() => toggle("shapes")}
            ref={anchorRef("shapes")}
            title={entry.label}
            type="button"
          >
            <Icon aria-hidden="true" size={19} />
          </button>
        );
      }
      case "action": {
        const Icon = entry.icon;
        const disabled = entry.id === "undo" ? !snapshot.canUndo : !snapshot.canRedo;
        const onClick = entry.id === "undo" ? props.onUndo : props.onRedo;
        return (
          <button
            aria-label={entry.label}
            className="tb-button"
            disabled={disabled}
            key={key}
            onClick={onClick}
            title={entry.shortcut ? `${entry.label} (${entry.shortcut})` : entry.label}
            type="button"
          >
            <Icon aria-hidden="true" size={19} />
          </button>
        );
      }
      case "zoom":
        return (
          <button
            aria-expanded={open?.id === "zoom"}
            aria-label={`Zoom ${Math.round(snapshot.zoom * 100)}%`}
            className={`tb-button tb-zoom${open?.id === "zoom" ? " is-active" : ""}`}
            disabled={following}
            key={key}
            onClick={() => toggle("zoom")}
            ref={anchorRef("zoom")}
            title="Zoom"
            type="button"
          >
            <Search aria-hidden="true" size={17} />
            <span>{Math.round(snapshot.zoom * 100)}%</span>
          </button>
        );
      case "upload": {
        const { pdf, image } = props.addOptions;
        if (!pdf && !image) return null;
        return (
          <button
            aria-expanded={open?.id === "upload"}
            aria-label="Upload"
            className={`tb-button${open?.id === "upload" ? " is-active" : ""}`}
            disabled={!snapshot.editable}
            key={key}
            onClick={() => {
              if (pdf && image) toggle("upload");
              else if (pdf) pdfInputRef.current?.click();
              else imageInputRef.current?.click();
            }}
            ref={anchorRef("upload")}
            title={pdf ? "Upload a PDF or an image" : "Upload an image"}
            type="button"
          >
            <Upload aria-hidden="true" size={19} />
          </button>
        );
      }
      case "size":
        return (
          <button
            aria-expanded={open?.id === "size"}
            aria-label="Line width and text size"
            className={`tb-button${open?.id === "size" ? " is-active" : ""}`}
            disabled={!snapshot.editable}
            key={key}
            onClick={() => toggle("size")}
            ref={anchorRef("size")}
            title="Line width and text size"
            type="button"
          >
            <SlidersHorizontal aria-hidden="true" size={19} />
          </button>
        );
    }
  }

  function renderPanel(id: PanelId): ReactNode {
    if (id === "style") {
      return (
        <>
          <p className="tb-panel-label">Line colour</p>
          <div className="tb-swatches">
            {LINE_COLORS.map((color) => (
              <button
                aria-label={colorName(color)}
                aria-pressed={snapshot.strokeColor === color}
                className={`tb-swatch is-ring${snapshot.strokeColor === color ? " is-selected" : ""}`}
                key={color}
                onClick={() => props.onStyle({ stroke: color })}
                style={{ borderColor: color }}
                title={colorName(color)}
                type="button"
              />
            ))}
          </div>
          {!highlighter && (
            <>
              <p className="tb-panel-label">Fill colour</p>
              <div className="tb-swatches">
                {FILL_COLORS.map((color) => (
                  <button
                    aria-label={colorName(color)}
                    aria-pressed={snapshot.fillColor === color}
                    className={`tb-swatch${color === null ? " is-none" : ""}${snapshot.fillColor === color ? " is-selected" : ""}`}
                    key={color ?? "none"}
                    onClick={() => props.onStyle({ fill: color })}
                    style={color ? { background: color } : undefined}
                    title={colorName(color)}
                    type="button"
                  >
                    {color === null && <Ban aria-hidden="true" size={20} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      );
    }
    if (id === "pen" || id === "highlighter") {
      const entry = TOOLBAR.flat().find((candidate) => candidate.kind === "tool" && candidate.id === id);
      const widths = entry?.kind === "tool" ? entry.widths : undefined;
      if (!widths) return null;
      const largest = widths.choices[widths.choices.length - 1].width;
      return (
        <>
          <p className="tb-panel-label">{widths.title}</p>
          <div className="tb-menu">
            {widths.choices.map(({ label, width }) => (
              <button
                aria-pressed={snapshot.strokeWidth === width}
                className={`tb-menu-item${snapshot.strokeWidth === width ? " is-active" : ""}`}
                key={label}
                onClick={() => {
                  props.onStyle({ strokeWidth: width });
                  setOpen(null);
                }}
                type="button"
              >
                <span className="tb-width-preview" aria-hidden="true">
                  <span style={{ height: Math.max(2, Math.round((width / largest) * 10)) }} />
                </span>
                <span>{label}</span>
              </button>
            ))}
          </div>
        </>
      );
    }
    if (id === "shapes" && shapesEntry?.kind === "shapes") {
      return (
        <>
          {shapesEntry.sections.map((section) => (
            <div className="tb-menu-section" key={section.title}>
              <p className="tb-panel-label">{section.title}</p>
              <div className="tb-menu">
                {section.tools.map(({ id: toolId, label, shortcut, icon: Icon }) => (
                  <button
                    aria-pressed={snapshot.tool === toolId}
                    className={`tb-menu-item${snapshot.tool === toolId ? " is-active" : ""}`}
                    key={toolId}
                    onClick={() => {
                      props.onTool(toolId);
                      setOpen(null);
                    }}
                    type="button"
                  >
                    <Icon aria-hidden="true" size={18} />
                    <span>{label}</span>
                    {shortcut && <kbd>{shortcut}</kbd>}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      );
    }
    if (id === "upload") {
      return (
        <div className="tb-menu">
          {props.addOptions.pdf && (
            <button
              className="tb-menu-item"
              onClick={() => {
                setOpen(null);
                pdfInputRef.current?.click();
              }}
              type="button"
            >
              <FilePlus2 aria-hidden="true" size={18} />
              <span>Upload PDF</span>
            </button>
          )}
          {props.addOptions.image && (
            <button
              className="tb-menu-item"
              onClick={() => {
                setOpen(null);
                imageInputRef.current?.click();
              }}
              type="button"
            >
              <ImagePlus aria-hidden="true" size={18} />
              <span>Upload image</span>
            </button>
          )}
        </div>
      );
    }
    if (id === "zoom") {
      return (
        <div className="tb-menu">
          <button className="tb-menu-item" onClick={props.onZoomIn} type="button">
            <ZoomIn aria-hidden="true" size={18} />
            <span>Zoom in</span>
            <kbd>Ctrl +</kbd>
          </button>
          <button className="tb-menu-item" onClick={props.onZoomOut} type="button">
            <ZoomOut aria-hidden="true" size={18} />
            <span>Zoom out</span>
            <kbd>Ctrl −</kbd>
          </button>
          <button className="tb-menu-item" onClick={props.onZoomReset} type="button">
            <Search aria-hidden="true" size={18} />
            <span>Zoom to 100%</span>
            <kbd>Ctrl 0</kbd>
          </button>
          <button
            className="tb-menu-item"
            onClick={() => {
              props.onZoomFit();
              setOpen(null);
            }}
            type="button"
          >
            <Maximize aria-hidden="true" size={18} />
            <span>Show everything</span>
          </button>
        </div>
      );
    }
    if (id === "size") {
      const widths = highlighter ? HIGHLIGHTER_WIDTHS : LINE_WIDTHS;
      return (
        <>
          <p className="tb-panel-label">Line width</p>
          <div className="tb-options">
            {widths.map((width, index) => (
              <button
                aria-label={`Line width ${index + 1}`}
                aria-pressed={snapshot.strokeWidth === width}
                className={`tb-option${snapshot.strokeWidth === width ? " is-selected" : ""}`}
                key={width}
                onClick={() => props.onStyle({ strokeWidth: width })}
                type="button"
              >
                <span
                  className="tb-width-sample"
                  style={{ height: Math.max(2, Math.min(16, (width / widths[widths.length - 1]) * 16)) }}
                />
              </button>
            ))}
          </div>
          {!highlighter && (
            <>
              <p className="tb-panel-label">Text size</p>
              <div className="tb-options">
                {TEXT_SIZES.map(({ label, size }) => (
                  <button
                    aria-label={`Text size ${label}`}
                    aria-pressed={snapshot.fontSize === size}
                    className={`tb-option${snapshot.fontSize === size ? " is-selected" : ""}`}
                    key={size}
                    onClick={() => props.onStyle({ fontSize: size })}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      );
    }
    return null;
  }

  return (
    <>
      <div aria-label="Whiteboard tools" className="tb-toolbar" onMouseDown={keepFocus} role="toolbar">
        <span aria-label="Tuteria" className="tb-phone-brand">
          <Bookmark aria-hidden="true" size={20} />
        </span>
        <div className="tb-phone-room-switcher" ref={roomMenuRef}>
          <button
            aria-expanded={roomMenuOpen}
            aria-haspopup="menu"
            className="tb-phone-room-trigger"
            onClick={() => {
              setRoomMenuOpen((isOpen) => !isOpen);
              setNewRoomOpen(false);
            }}
            type="button"
          >
            <span>{activeRoomName}</span>
            <ChevronDown aria-hidden="true" size={14} />
          </button>
          {roomMenuOpen && (
            <div aria-label="Rooms" className="tb-phone-room-menu" role="menu">
              {props.rooms.map((room) => (
                <div className="tb-phone-room-row" key={room.id}>
                  <button
                    aria-current={room.id === props.activeRoomId ? "page" : undefined}
                    className="tb-phone-room-item"
                    disabled={
                      props.roomSwitchLocked ||
                      (room.id === props.activeRoomId &&
                        (room.kind !== "app" || snapshot.tab === room.id))
                    }
                    onClick={() => chooseRoom(room.id)}
                    role="menuitem"
                    type="button"
                  >
                    <span>{room.name}</span>
                    {room.id === props.activeRoomId && <Check aria-hidden="true" size={15} />}
                  </button>
                  {props.canManageRooms && room.id !== MAIN_ROOM_ID && (
                    <button
                      aria-label={`Close ${room.name}`}
                      className="tb-phone-room-close"
                      onClick={() => closeRoom(room)}
                      type="button"
                    >
                      <X aria-hidden="true" size={13} />
                    </button>
                  )}
                </div>
              ))}
              {props.canManageRooms && (
                <>
                  <div className="tb-phone-room-divider" />
                  <button
                    aria-expanded={newRoomOpen}
                    className="tb-phone-room-item"
                    disabled={props.roomSwitchLocked}
                    onClick={() => setNewRoomOpen((isOpen) => !isOpen)}
                    role="menuitem"
                    type="button"
                  >
                    <span>New room</span>
                    <ChevronRight aria-hidden="true" size={15} />
                  </button>
                  {newRoomOpen && (
                    <div className="tb-phone-room-submenu">
                      <button onClick={() => createRoom("whiteboard")} role="menuitem" type="button">
                        New whiteboard
                      </button>
                      <button
                        disabled={calculatorExists}
                        onClick={() => createRoom("calculator")}
                        role="menuitem"
                        type="button"
                      >
                        Calculator{calculatorExists ? " · Already open" : ""}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <div className="tb-tools-scroll">
          {groups.map((group, index) => (
            <div className="tb-group" key={index}>
              {group.map((entry, entryIndex) => renderEntry(entry, `${index}-${entryIndex}`))}
            </div>
          ))}

          <div className="tb-spacer" />

          {props.followingName && (
            <span className="tb-chip is-following">
              <Navigation aria-hidden="true" size={14} />
              Following {props.followingName}
            </span>
          )}
          {!canEdit && (
            <span className="tb-chip">
              <Eye aria-hidden="true" size={14} />
              View only
            </span>
          )}
          {connection !== "Connected" && (
            <span
              aria-live="polite"
              className={`tb-chip ${connection === "Offline" ? "is-offline" : "is-reconnecting"}`}
            >
              {connection}
            </span>
          )}
        </div>
      </div>
      <input
        accept="application/pdf"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) props.onAddPdf(file);
        }}
        ref={pdfInputRef}
        tabIndex={-1}
        type="file"
      />
      <input
        accept={IMAGE_TYPES.join(",")}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) props.onAddImage(file);
        }}
        ref={imageInputRef}
        tabIndex={-1}
        type="file"
      />
      {open && (
        <div
          className={`tb-panel tb-panel-${open.id}`}
          onMouseDown={keepFocus}
          ref={panelRef}
          role="dialog"
          aria-label={
            open.id === "style"
              ? "Colours"
              : open.id === "size"
                ? "Sizes"
                : open.id === "zoom"
                  ? "Zoom"
                  : open.id === "shapes"
                    ? "Shapes"
                    : "Line width"
          }
          style={{ left: open.left, top: open.top }}
        >
          {renderPanel(open.id)}
        </div>
      )}
    </>
  );
}
