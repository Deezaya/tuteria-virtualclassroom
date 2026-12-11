import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BoardEngine, type EngineSnapshot, type ViewRect } from "./engine/BoardEngine";
import { CalculatorApp } from "./apps/CalculatorApp";
import type { Point } from "./engine/geometry";
import { leadingControl } from "./leadingControl";
import {
  DEFAULT_CALCULATOR_STATE,
  DEFAULT_TAB_ID,
  MAIN_ROOM_ID,
  type BoardRoom,
  type BoardTab,
  type Leading,
  type VideoPlaybackState,
} from "./model/schema";
import type { AssetService } from "./sync/assetService";
import { findLeaderView, findTutorTab, readPresence } from "./sync/presence";
import type { BoardPair } from "./sync/useBoardPair";
import { TabBar } from "./ui/TabBar";
import { Toolbar } from "./ui/Toolbar";
import { ImportCard, isPdfFile, useBoardImport } from "./ui/useBoardImport";
import { SharedResourcePage } from "./ui/SharedResourcePage";

/** How often this person's cursor position is shared. */
const CURSOR_SEND_MS = 100;
/** How often a laser trail is shared while drawing. */
const LASER_SEND_MS = 50;
/** How often the leading tutor's view is shared while it moves. */
const VIEW_SEND_MS = 100;
const NOTICE_MS = 4000;
const TUTOR_AWARENESS_GRACE_MS = 750;

const INITIAL_SNAPSHOT: EngineSnapshot = {
  tool: "hand",
  editable: false,
  canUpload: false,
  canAddPdf: false,
  canUndo: false,
  canRedo: false,
  zoom: 1,
  selectionCount: 0,
  schema: null,
  strokeColor: "#1f2937",
  fillColor: null,
  strokeWidth: 4,
  fontSize: 24,
  editingText: false,
  roomId: MAIN_ROOM_ID,
  tab: DEFAULT_TAB_ID,
  rooms: [{ id: MAIN_ROOM_ID, name: "Main room", z: "", kind: "whiteboard", app: null }],
  tabs: [],
  canManageTabs: false,
  following: false,
};
const noSubscribe = () => () => undefined;
const initialSnapshot = () => INITIAL_SNAPSHOT;

const round = (value: number) => Math.round(value * 10) / 10;

type BoardSurfaceProps = {
  pair: BoardPair;
  assets: AssetService;
  /** May draw: the person's permission, and not a spy view. */
  canEdit: boolean;
  /** May add images (the File uploads permission). */
  canUpload: boolean;
  /** Tutor or admin. */
  isHost: boolean;
  displayName: string;
  /** Leading Mode on this board, or null. */
  leading: Leading | null;
  /** Whether this person may switch Leading Mode (tutors, not spying). */
  offerLead: boolean;
  /** Fires when view links for stored images arrive, to redraw. */
  subscribeUrls(listener: () => void): () => void;
  onResourceActionsReady?(actions: BoardResourceActions | null): void;
};

export type BoardResourceActions = {
  rooms: readonly BoardRoom[];
  roomId: string;
  tab: string;
  tabs: readonly BoardTab[];
  canManageRooms: boolean;
  following: boolean;
  setRoom(id: string): void;
  addWhiteboardRoom(): string | null;
  addCalculatorRoom(): string | null;
  closeRoom(id: string): void;
  importFile(file: File): void;
  addVideoPage(videoId: string): string | null;
  addLinkPage(url: string, siteName: string): string | null;
  updateVideoPlayback(id: string, playback: VideoPlaybackState): void;
  deleteResourcePage(id: string): void;
};

/** The board on screen: canvas, toolbar, tabs and file uploads. */
export function BoardSurface({
  pair,
  assets,
  canEdit,
  canUpload,
  isHost,
  displayName,
  leading,
  offerLead,
  subscribeUrls,
  onResourceActionsReady,
}: BoardSurfaceProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<BoardEngine | null>(null);
  const [engine, setEngine] = useState<BoardEngine | null>(null);
  const [notice, setNotice] = useState("");
  const joinedAtTutorViewRef = useRef(false);
  const tutorJoinTargetRef = useRef<string | null>(null);
  const tutorJoinTargetCapturedRef = useRef(false);
  /** Leading Mode as seen by a student: following, or waiting for the tutor. */
  const [follow, setFollow] = useState<"following" | "waiting" | null>(null);
  const editableRef = useRef(canEdit);
  editableRef.current = canEdit;
  const isLeader = leading !== null && pair.participantId !== null && leading.by === pair.participantId;
  const isLeaderRef = useRef(isLeader);
  isLeaderRef.current = isLeader;
  const { getProvider, subscribeAwareness, subscribeDetach } = pair;
  const importer = useBoardImport(engine, assets, setNotice);
  // A PDF dropped on the board is added straight away.
  const addPdfRef = useRef(importer.addPdf);
  addPdfRef.current = importer.addPdf;

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    let cursorTimer: number | null = null;
    let latestCursor: Point | null = null;
    let laserTimer: number | null = null;
    let latestLaser: Point[] | null = null;
    let viewTimer: number | null = null;
    let latestView: ViewRect | null = null;
    const awareness = () => getProvider()?.awareness;

    const instance = new BoardEngine(stage, canvas, {
      assets,
      onPdfDropped: (file) => void addPdfRef.current(file),
      onCursorMove(world) {
        latestCursor = world;
        if (cursorTimer !== null) return;
        cursorTimer = window.setTimeout(() => {
          cursorTimer = null;
          awareness()?.setLocalStateField("cursor", editableRef.current ? latestCursor : null);
        }, CURSOR_SEND_MS);
      },
      onLaser(points) {
        latestLaser = points;
        if (points === null) {
          // Send the end straight away so the trail starts fading for everyone.
          if (laserTimer !== null) window.clearTimeout(laserTimer);
          laserTimer = null;
          awareness()?.setLocalStateField("laser", null);
          return;
        }
        if (laserTimer !== null) return;
        laserTimer = window.setTimeout(() => {
          laserTimer = null;
          const trail = latestLaser;
          awareness()?.setLocalStateField(
            "laser",
            editableRef.current && trail ? trail.flatMap(({ x, y }) => [round(x), round(y)]) : null,
          );
        }, LASER_SEND_MS);
      },
      onView(view) {
        // Only the tutor leading shares their view.
        if (!isLeaderRef.current) return;
        latestView = view;
        if (viewTimer !== null) return;
        viewTimer = window.setTimeout(() => {
          viewTimer = null;
          const shared = latestView;
          if (!isLeaderRef.current || !shared) return;
          awareness()?.setLocalStateField("viewport", {
            tab: shared.tab,
            x: round(shared.x),
            y: round(shared.y),
            w: round(shared.w),
            h: round(shared.h),
          });
        }, VIEW_SEND_MS);
      },
      onNotice: setNotice,
    });
    engineRef.current = instance;
    setEngine(instance);
    return () => {
      if (cursorTimer !== null) window.clearTimeout(cursorTimer);
      if (laserTimer !== null) window.clearTimeout(laserTimer);
      if (viewTimer !== null) window.clearTimeout(viewTimer);
      // This board leaves the screen: stop showing a cursor or view on it.
      const state = awareness();
      state?.setLocalStateField("cursor", null);
      state?.setLocalStateField("laser", null);
      state?.setLocalStateField("viewport", null);
      instance.destroy();
      if (engineRef.current === instance) engineRef.current = null;
      setEngine(null);
    };
  }, [assets, getProvider]);

  // Attach the documents as they connect and reconnect.
  useEffect(() => {
    engine?.setModel(pair.main);
  }, [engine, pair.main]);
  useEffect(() => {
    engine?.setLockedModel(pair.locked);
  }, [engine, pair.locked]);

  // On join, start at a tutor's announced page once. Leading Mode continues to
  // use its existing viewport-following behavior and is not changed here.
  useEffect(() => {
    if (!engine || !pair.locked || isHost || joinedAtTutorViewRef.current) return;
    let missingTutorTimer: number | null = null;
    const clearMissingTutorTimer = () => {
      if (missingTutorTimer !== null) window.clearTimeout(missingTutorTimer);
      missingTutorTimer = null;
    };
    const tryJoinAtTutorView = () => {
      if (joinedAtTutorViewRef.current) return;
      if (leading !== null) {
        joinedAtTutorViewRef.current = true;
        clearMissingTutorTimer();
        return;
      }

      const tutorTab = tutorJoinTargetCapturedRef.current
        ? tutorJoinTargetRef.current
        : findTutorTab(getProvider());
      if (tutorTab) {
        tutorJoinTargetRef.current = tutorTab;
        tutorJoinTargetCapturedRef.current = true;
        clearMissingTutorTimer();
        const room = pair.locked?.getRoomForTarget(tutorTab);
        if (room && engine.setJoinTarget(room.id, tutorTab)) {
          joinedAtTutorViewRef.current = true;
        }
        return;
      }

      if (pair.connection === "Connected" && missingTutorTimer === null) {
        missingTutorTimer = window.setTimeout(() => {
          missingTutorTimer = null;
          if (findTutorTab(getProvider()) === null) {
            tutorJoinTargetCapturedRef.current = true;
            joinedAtTutorViewRef.current = true;
          } else {
            tryJoinAtTutorView();
          }
        }, TUTOR_AWARENESS_GRACE_MS);
      }
    };

    tryJoinAtTutorView();
    const unsubscribeAwareness = subscribeAwareness(tryJoinAtTutorView);
    const unsubscribeLocked = pair.locked.subscribe(tryJoinAtTutorView);
    return () => {
      clearMissingTutorTimer();
      unsubscribeAwareness();
      unsubscribeLocked();
    };
  }, [engine, getProvider, isHost, leading, pair.connection, pair.locked, subscribeAwareness]);

  useEffect(() => {
    if (!engine) return;
    // A document closing: let go of it while it's alive, so a stroke in
    // progress is saved.
    return subscribeDetach((model) => {
      if (model === pair.main) engine.setModel(null);
      if (model === pair.locked) engine.setLockedModel(null);
    });
  }, [engine, pair.locked, pair.main, subscribeDetach]);

  useEffect(() => {
    engine?.setEditable(canEdit);
    if (!canEdit) {
      getProvider()?.awareness?.setLocalStateField("cursor", null);
      getProvider()?.awareness?.setLocalStateField("laser", null);
    }
  }, [canEdit, engine, getProvider]);

  useEffect(() => {
    if (!engine) return;
    return subscribeUrls(() => engine.requestRender());
  }, [engine, subscribeUrls]);

  useEffect(() => {
    engine?.setCanUpload(canUpload);
  }, [canUpload, engine]);

  useEffect(() => {
    engine?.setHost(isHost);
  }, [engine, isHost]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const snapshot = useSyncExternalStore(
    engine?.subscribe ?? noSubscribe,
    engine?.getSnapshot ?? initialSnapshot,
  );
  const activeRoom = snapshot.rooms.find((room) => room.id === snapshot.roomId);
  const activeApp = activeRoom?.kind === "app" && snapshot.tab === activeRoom.id ? activeRoom.app : null;
  const calculatorRoom = snapshot.rooms.find((room) => room.kind === "app" && room.app === "calculator");
  const activeTab = snapshot.tabs.find((tab) => tab.id === snapshot.tab);
  const updateVideoPlayback = useCallback(
    (id: string, playback: VideoPlaybackState) => engine?.updateVideoPlayback(id, playback),
    [engine],
  );

  const resourceActions = useMemo<BoardResourceActions | null>(() => {
    if (!engine) return null;
    return {
      rooms: snapshot.rooms,
      roomId: snapshot.roomId,
      tab: snapshot.tab,
      tabs: snapshot.tabs,
      canManageRooms: snapshot.canManageTabs,
      following: snapshot.following,
      setRoom: (id) => engine.setRoom(id),
      addWhiteboardRoom: () => engine.addWhiteboardRoom(),
      addCalculatorRoom: () => engine.addCalculatorRoom(),
      closeRoom: (id) => engine.deleteRoom(id),
      importFile: (file) => {
        if (isPdfFile(file)) void importer.addPdf(file);
        else void importer.addImage(file);
      },
      addVideoPage: (videoId) => engine.addVideoPage(videoId),
      addLinkPage: (url, siteName) => engine.addLinkPage(url, siteName),
      updateVideoPlayback: (id, playback) => engine.updateVideoPlayback(id, playback),
      deleteResourcePage: (id) => engine.deleteResourcePage(id),
    };
  }, [engine, importer.addImage, importer.addPdf, snapshot.canManageTabs, snapshot.following, snapshot.roomId, snapshot.rooms, snapshot.tab, snapshot.tabs]);

  useEffect(() => {
    onResourceActionsReady?.(resourceActions);
  }, [onResourceActionsReady, resourceActions]);
  useEffect(() => () => onResourceActionsReady?.(null), [onResourceActionsReady]);

  // Others' cursors and lasers on the tab being shown.
  useEffect(() => {
    if (!engine) return;
    const sync = () => {
      const presence = pair.main
        ? readPresence(pair.main.doc.clientID, getProvider(), engine.getTab())
        : { cursors: [], lasers: [] };
      engine.setRemoteCursors(presence.cursors);
      engine.setRemoteLasers(presence.lasers);
    };
    sync();
    return subscribeAwareness(sync);
  }, [engine, getProvider, pair.main, snapshot.tab, subscribeAwareness]);

  // Tell others which tab this person is on, so cursors show only on the same tab.
  useEffect(() => {
    getProvider()?.awareness?.setLocalStateField("tab", snapshot.tab);
  }, [getProvider, pair.main, snapshot.tab]);

  // Leading Mode, tutor side: share the view while leading.
  useEffect(() => {
    const awareness = getProvider()?.awareness;
    if (!awareness || !engine) return;
    if (isLeader) {
      const view = engine.getView();
      awareness.setLocalStateField("viewport", {
        tab: view.tab,
        x: round(view.x),
        y: round(view.y),
        w: round(view.w),
        h: round(view.h),
      });
    } else {
      awareness.setLocalStateField("viewport", null);
    }
  }, [engine, getProvider, isLeader, pair.main]);

  // Leading Mode, student side: follow the leading tutor's view. If they
  // aren't here, the student can move around until they come back.
  const followsLeader = leading !== null && !isHost && !isLeader;
  const leaderId = leading?.by ?? null;
  useEffect(() => {
    if (!engine) return;
    if (!followsLeader || !leaderId) {
      engine.setFollow(null);
      setFollow(null);
      return;
    }
    const sync = () => {
      const view = findLeaderView(getProvider(), leaderId);
      engine.setFollow(view);
      setFollow(view ? "following" : "waiting");
    };
    sync();
    const unsubscribe = subscribeAwareness(sync);
    return () => {
      unsubscribe();
      engine.setFollow(null);
    };
  }, [engine, followsLeader, getProvider, leaderId, subscribeAwareness]);

  // Leading Mode is switched from the Host controls panel (App.tsx). The
  // board tells the panel its state and does the switching.
  const toggleLeadRef = useRef<() => void>(() => undefined);
  toggleLeadRef.current = () => {
    const locked = pair.locked;
    if (!locked || !pair.participantId || !offerLead || !snapshot.canManageTabs) return;
    locked.setLeading(leading ? null : { by: pair.participantId, name: displayName });
  };
  const [leadOwner] = useState(() => ({}));
  const leadAvailable = offerLead && snapshot.canManageTabs;
  useEffect(() => {
    leadingControl.publish(
      leadOwner,
      { available: leadAvailable, active: leading !== null, leaderName: leading?.name ?? null, byMe: isLeader },
      () => toggleLeadRef.current(),
    );
  }, [isLeader, leadAvailable, leadOwner, leading]);
  useEffect(() => () => leadingControl.clear(leadOwner), [leadOwner]);

  return (
    <div className="classroom-whiteboard-content tb-board" ref={rootRef}>
      <Toolbar
        canEdit={canEdit}
        addOptions={{ pdf: snapshot.canAddPdf, image: snapshot.canUpload }}
        connection={pair.connection}
        followingName={follow === "following" ? leading?.name : null}
        activeRoomId={snapshot.roomId}
        rooms={snapshot.rooms}
        canManageRooms={snapshot.canManageTabs}
        roomSwitchLocked={snapshot.following}
        onAddCalculatorRoom={() => engine?.addCalculatorRoom()}
        onAddWhiteboardRoom={() => engine?.addWhiteboardRoom()}
        onCloseRoom={(id) => engine?.deleteRoom(id)}
        onSelectRoom={(id) => engine?.setRoom(id)}
        onAddImage={(file) => void importer.addImage(file)}
        onAddPdf={(file) => void importer.addPdf(file)}
        onRedo={() => engine?.redo()}
        onStyle={(patch) => engine?.setStyle(patch)}
        onTool={(id) => engine?.setTool(id)}
        onUndo={() => engine?.undo()}
        onZoomFit={() => engine?.zoomToContent()}
        onZoomIn={() => engine?.zoomIn()}
        onZoomOut={() => engine?.zoomOut()}
        onZoomReset={() => engine?.resetZoom()}
        rootRef={rootRef}
        snapshot={snapshot}
      />
      <div className={`tb-stage${snapshot.following ? " is-following" : ""}`} ref={stageRef} tabIndex={0}>
        <canvas aria-label="Whiteboard" className="tb-canvas" ref={canvasRef} />
        {calculatorRoom && (
          <div
            aria-hidden={activeApp !== "calculator"}
            className={`tb-app-layer${activeApp === "calculator" ? " is-active" : ""}`}
            key={calculatorRoom.id}
          >
            <CalculatorApp
              active={activeApp === "calculator"}
              canControl={isHost && snapshot.canManageTabs}
              onBackToMainRoom={() => engine?.setRoom(MAIN_ROOM_ID)}
              onChange={(next) => engine?.updateCalculatorState(calculatorRoom.id, next)}
              state={calculatorRoom.appState ?? DEFAULT_CALCULATOR_STATE}
            />
          </div>
        )}
        {activeApp && activeApp !== "calculator" && (
          <div className="tb-app-unavailable" role="status">
            This app is not available in this version.
          </div>
        )}
        {activeTab?.page.type !== "board" && activeTab && (
          <SharedResourcePage
            canControl={isHost && snapshot.canManageTabs}
            canDelete={isHost && snapshot.canManageTabs}
            clientId={pair.locked ? String(pair.locked.doc.clientID) : ""}
            onDelete={(id) => engine?.deleteResourcePage(id)}
            onPlaybackChange={updateVideoPlayback}
            page={activeTab.page}
            tabId={activeTab.id}
          />
        )}
        {snapshot.schema === "legacy" && (
          <div className="tb-banner" role="status">
            This board was made with the previous whiteboard and can't be shown here.
          </div>
        )}
        {snapshot.schema === "newer" && (
          <div className="tb-banner" role="status">
            This board was saved by a newer version. Refresh the page to edit it.
          </div>
        )}
        {follow === "following" && leading && (
          <div className="tb-follow-pill" role="status">
            Following {leading.name}
          </div>
        )}
        {engine && (
          <TabBar
            canManage={snapshot.canManageTabs}
            current={snapshot.tab}
            onAdd={() => engine.addTab()}
            onSwitch={(id) => engine.setTab(id)}
            switchLocked={snapshot.following}
            tabs={snapshot.tabs}
          />
        )}
        {follow === "waiting" && leading && (
          <div className="tb-follow-pill is-waiting" role="status">
            Leading mode is on. Waiting for {leading.name}…
          </div>
        )}
        {isHost && leading && !isLeader && (
          <div className="tb-follow-pill is-waiting" role="status">
            {leading.name} is leading. Students follow their view.
          </div>
        )}
        <ImportCard onCancel={importer.cancel} onDismiss={importer.dismiss} state={importer.state} />
        {notice && !importer.state && (
          <div aria-live="polite" className="tb-notice" role="status">
            {notice}
          </div>
        )}
        {pair.error ? (
          <div className="classroom-board-error" role="alert">
            <strong>Could not connect to the board</strong>
            <button onClick={pair.retry} type="button">Retry</button>
          </div>
        ) : pair.loading ? (
          <div className="classroom-whiteboard-loading">Connecting to board…</div>
        ) : null}
      </div>
    </div>
  );
}
