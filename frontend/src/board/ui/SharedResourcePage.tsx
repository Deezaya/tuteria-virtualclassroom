import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Pause, Play, Volume2, X } from "lucide-react";
import type { BoardPage, VideoPlaybackState } from "../model/schema";

type YouTubePlayer = {
  destroy(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  mute(): void;
  unMute(): void;
  setVolume(volume: number): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
};

type YouTubePlayerEvent = { target: YouTubePlayer };
type YouTubeStateChangeEvent = YouTubePlayerEvent & { data: number };

type YouTubeNamespace = {
  Player: new (
    element: HTMLElement,
    options: {
      width: string;
      height: string;
      videoId: string;
      host: string;
      playerVars: Record<string, number | string>;
      events: {
        onReady: (event: YouTubePlayerEvent) => void;
        onStateChange: (event: YouTubeStateChangeEvent) => void;
      };
    },
  ) => YouTubePlayer;
};

declare global {
  interface Window {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let youtubeApiPromise: Promise<void> | null = null;

function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise<void>((resolve, reject) => {
    const scriptUrl = "https://www.youtube.com/iframe_api";
    let timer = 0;
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      window.clearTimeout(timer);
      if (window.YT?.Player) resolve();
      else reject(new Error("The YouTube player could not be loaded."));
    };

    timer = window.setTimeout(() => {
      reject(new Error("The YouTube player took too long to load. Check your connection and try again."));
    }, 20_000);

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${scriptUrl}"]`);
    if (existing) return;

    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("The YouTube player could not be loaded. Check your connection and try again."));
    };
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    youtubeApiPromise = null;
    throw error;
  });

  return youtubeApiPromise;
}

function currentSharedPosition(playback: VideoPlaybackState, receivedAt: number): number {
  return Math.max(
    0,
    playback.position + (playback.state === "playing" ? (performance.now() - receivedAt) / 1000 : 0),
  );
}

function playbackRevisionKey(playback: VideoPlaybackState): string {
  return `${playback.clientId}:${playback.revision}`;
}

const YOUTUBE_PLAYING = 1;
const YOUTUBE_PAUSED = 2;
const YOUTUBE_BUFFERING = 3;
const YOUTUBE_ENDED = 0;
const PROGRAMMATIC_EVENT_TIMEOUT_MS = 1000;
const SEEK_DETECTION_THRESHOLD_SECONDS = 2;
const SEEK_REVISION_THRESHOLD_SECONDS = 0.5;
const SEEK_COOLDOWN_MS = 5000;
const PLAYBACK_HEARTBEAT_MS = 2000;

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

function YouTubePage({
  page,
  tabId,
  clientId,
  canControl,
  onPlaybackChange,
}: {
  page: Extract<BoardPage, { type: "video" }>;
  tabId: string;
  clientId: string;
  canControl: boolean;
  onPlaybackChange: (id: string, playback: VideoPlaybackState) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const playbackRef = useRef(page.playback);
  const receivedAtRef = useRef(performance.now());
  const lastObservedRef = useRef<{ position: number; sampledAt: number } | null>(null);
  const lastAppliedRevisionRef = useRef<string | null>(null);
  const lastSeekAtRef = useRef(Number.NEGATIVE_INFINITY);
  const lastHeartbeatAtRef = useRef(Number.NEGATIVE_INFINITY);
  const lastProgrammaticActionAtRef = useRef(Number.NEGATIVE_INFINITY);
  const suppressedStateEventsRef = useRef(new Map<number, number>());
  const programmaticSeekRef = useRef<{ position: number; expiresAt: number } | null>(null);
  const canControlRef = useRef(canControl);
  const clientIdRef = useRef(clientId);
  const localRevisionRef = useRef(
    page.playback.clientId === clientId ? page.playback.revision : 0,
  );
  const publishPlaybackRef = useRef<(state: VideoPlaybackState["state"], position: number) => void>(() => undefined);
  const applyRemotePlaybackRef = useRef<() => void>(() => undefined);
  const [ready, setReady] = useState(false);
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  canControlRef.current = canControl;
  clientIdRef.current = clientId;

  const markProgrammatic = useCallback(
    (command: { state?: VideoPlaybackState["state"]; position?: number }) => {
      const now = performance.now();
      const expiresAt = now + PROGRAMMATIC_EVENT_TIMEOUT_MS;
      lastProgrammaticActionAtRef.current = now;
      if (command.state) {
        suppressedStateEventsRef.current.set(
          command.state === "playing" ? YOUTUBE_PLAYING : YOUTUBE_PAUSED,
          expiresAt,
        );
      }
      if (command.position !== undefined) {
        programmaticSeekRef.current = {
          position: command.position,
          expiresAt: now + SEEK_COOLDOWN_MS,
        };
      }
    },
    [],
  );

  const publishPlayback = useCallback(
    (state: VideoPlaybackState["state"], position: number) => {
      const revision = Math.max(
        localRevisionRef.current,
        playbackRef.current.clientId === clientIdRef.current ? playbackRef.current.revision : 0,
      ) + 1;
      localRevisionRef.current = revision;
      const playback: VideoPlaybackState = {
        state,
        position: Math.max(0, position),
        updatedAt: Date.now(),
        clientId: clientIdRef.current,
        revision,
      };
      playbackRef.current = playback;
      receivedAtRef.current = performance.now();
      lastObservedRef.current = { position: playback.position, sampledAt: receivedAtRef.current };
      onPlaybackChange(tabId, playback);
    },
    [onPlaybackChange, tabId],
  );

  const applyRemotePlayback = useCallback(() => {
    const player = playerRef.current;
    const playback = playbackRef.current;
    if (!player || (playback.clientId && playback.clientId === clientIdRef.current)) return;

    const playerState = player.getPlayerState();
    if (playerState === YOUTUBE_BUFFERING) return;

    const revisionKey = playbackRevisionKey(playback);
    const revisionChanged = revisionKey !== lastAppliedRevisionRef.current;
    const target = currentSharedPosition(playback, receivedAtRef.current);
    const position = player.getCurrentTime();
    const drift = Math.abs(position - target);
    const needsRevisionSeek = revisionChanged && drift > SEEK_REVISION_THRESHOLD_SECONDS;
    const needsDriftCorrection = drift > 2;
    const now = performance.now();

    if (needsRevisionSeek || needsDriftCorrection) {
      if (now - lastSeekAtRef.current >= SEEK_COOLDOWN_MS) {
        markProgrammatic({ position: target });
        player.seekTo(target, true);
        lastSeekAtRef.current = now;
        lastAppliedRevisionRef.current = revisionKey;
      }
    } else if (revisionChanged) {
      lastAppliedRevisionRef.current = revisionKey;
    }

    if (
      playback.state === "playing" &&
      playerState !== YOUTUBE_PLAYING &&
      playerState !== YOUTUBE_BUFFERING
    ) {
      markProgrammatic({ state: "playing" });
      player.playVideo();
    } else if (playback.state === "paused" && playerState === YOUTUBE_PLAYING) {
      markProgrammatic({ state: "paused" });
      player.pauseVideo();
    }
  }, [markProgrammatic]);
  applyRemotePlaybackRef.current = applyRemotePlayback;
  publishPlaybackRef.current = publishPlayback;

  useEffect(() => {
    playbackRef.current = page.playback;
    receivedAtRef.current = performance.now();
    if (page.playback.clientId === clientIdRef.current) {
      localRevisionRef.current = Math.max(localRevisionRef.current, page.playback.revision);
    }
    applyRemotePlaybackRef.current();
  }, [page.playback.clientId, page.playback.position, page.playback.revision, page.playback.state]);

  useEffect(() => {
    let cancelled = false;
    void loadYouTubeApi()
      .then(() => {
        const mount = mountRef.current;
        const Player = window.YT?.Player;
        if (cancelled || !mount || !Player) return;
        const player = new Player(mount, {
          width: "100%",
          height: "100%",
          videoId: page.videoId,
          host: "https://www.youtube-nocookie.com",
          playerVars: {
            autoplay: 0,
            controls: 1,
            disablekb: canControlRef.current ? 0 : 1,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: ({ target }) => {
              if (cancelled) {
                target.destroy();
                return;
              }
              playerRef.current = target;
              target.mute();
              setReady(true);
              setDuration(target.getDuration());
              lastObservedRef.current = {
                position: target.getCurrentTime(),
                sampledAt: performance.now(),
              };
              applyRemotePlaybackRef.current();
            },
            onStateChange: ({ target, data }) => {
              if (!canControlRef.current) return;
              const now = performance.now();
              const position = target.getCurrentTime();
              if (data === YOUTUBE_BUFFERING) {
                lastObservedRef.current = { position, sampledAt: now };
                return;
              }

              const seek = programmaticSeekRef.current;
              const matchesProgrammaticSeek =
                seek !== null &&
                seek.expiresAt >= now &&
                Math.abs(position - seek.position) <= 1.5;
              if (matchesProgrammaticSeek && (data === YOUTUBE_PLAYING || data === YOUTUBE_PAUSED)) {
                programmaticSeekRef.current = null;
                return;
              }

              const stateEventExpiry = suppressedStateEventsRef.current.get(data);
              for (const [state, expiresAt] of suppressedStateEventsRef.current) {
                if (expiresAt < now) suppressedStateEventsRef.current.delete(state);
              }
              const stateMatchesShared =
                (data === YOUTUBE_PLAYING && playbackRef.current.state === "playing") ||
                ((data === YOUTUBE_PAUSED || data === YOUTUBE_ENDED) &&
                  playbackRef.current.state === "paused");
              if (
                (stateEventExpiry !== undefined && stateEventExpiry >= now) ||
                (stateMatchesShared && now - lastProgrammaticActionAtRef.current < PROGRAMMATIC_EVENT_TIMEOUT_MS)
              ) {
                suppressedStateEventsRef.current.delete(data);
                return;
              }
              if (data === YOUTUBE_PLAYING) {
                publishPlaybackRef.current("playing", position);
              } else if (data === YOUTUBE_PAUSED || data === YOUTUBE_ENDED) {
                publishPlaybackRef.current("paused", position);
              }
            },
          },
        });
        playerRef.current = player;
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "The YouTube player could not be loaded.");
        }
      });

    return () => {
      cancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [page.videoId]);

  useEffect(() => {
    if (!ready) return;
    const interval = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      const now = performance.now();
      const position = player.getCurrentTime();
      const playerState = player.getPlayerState();
      setCurrentTime(position);
      setDuration(player.getDuration());
      if (canControlRef.current && playerState !== YOUTUBE_BUFFERING) {
        let wrotePlayback = false;
        const previous = lastObservedRef.current;
        if (previous) {
          const elapsed = Math.max(0, (now - previous.sampledAt) / 1000);
          const expected =
            previous.position + (playbackRef.current.state === "playing" ? elapsed : 0);
          const seek = programmaticSeekRef.current;
          const isProgrammaticSeek =
            seek !== null &&
            seek.expiresAt >= now &&
            Math.abs(position - seek.position) <= 1.5;
          if (seek && seek.expiresAt < now) {
            programmaticSeekRef.current = null;
          }

          if (
            !isProgrammaticSeek &&
            now - lastProgrammaticActionAtRef.current >= PROGRAMMATIC_EVENT_TIMEOUT_MS &&
            Math.abs(position - expected) > SEEK_DETECTION_THRESHOLD_SECONDS
          ) {
            const state = playerState === YOUTUBE_PAUSED || playerState === YOUTUBE_ENDED
              ? "paused"
              : playbackRef.current.state;
            publishPlaybackRef.current(state, position);
            wrotePlayback = true;
          }
        }
        const playback = playbackRef.current;
        if (
          !wrotePlayback &&
          playerState === YOUTUBE_PLAYING &&
          playback.state === "playing" &&
          playback.clientId === clientIdRef.current &&
          now - lastHeartbeatAtRef.current >= PLAYBACK_HEARTBEAT_MS
        ) {
          lastHeartbeatAtRef.current = now;
          publishPlaybackRef.current("playing", position);
        }
        lastObservedRef.current = { position, sampledAt: now };
      } else if (playerState === YOUTUBE_BUFFERING) {
        lastObservedRef.current = { position, sampledAt: now };
      }
      applyRemotePlaybackRef.current();
    }, 500);
    return () => window.clearInterval(interval);
  }, [ready]);

  function setSharedPlayback(state: VideoPlaybackState["state"], position?: number) {
    const player = playerRef.current;
    if (!player || !canControl) return;
    const currentPosition = position ?? player.getCurrentTime();
    markProgrammatic({ state });
    if (state === "playing") player.playVideo();
    else player.pauseVideo();
    publishPlayback(state, currentPosition);
  }

  function seek(position: number) {
    const player = playerRef.current;
    if (!player || !canControl) return;
    markProgrammatic({ position });
    player.seekTo(position, true);
    publishPlayback(playbackRef.current.state, position);
  }

  function unmute() {
    const player = playerRef.current;
    if (!player) return;
    player.unMute();
    player.setVolume(100);
    setMuted(false);
  }

  return (
    <section aria-label="Shared YouTube video" className="tb-shared-page tb-video-page">
      <div className="tb-video-page-frame">
        <div aria-label="YouTube video player" className="tb-video-player" ref={mountRef} />
        {!canControl && <div aria-label="Playback controlled by the teacher" className="tb-video-player-shield" />}
        {error && <p className="tb-video-error" role="alert">{error}</p>}
        {!error && !ready && <p className="tb-video-loading">Loading video…</p>}
      </div>
      <div className="tb-video-controls">
        <button
          aria-label={page.playback.state === "playing" ? "Pause shared video" : "Play shared video"}
          className="tb-video-control-button"
          disabled={!canControl || !ready}
          onClick={() => setSharedPlayback(page.playback.state === "playing" ? "paused" : "playing")}
          type="button"
        >
          {page.playback.state === "playing"
            ? <Pause aria-hidden="true" size={17} />
            : <Play aria-hidden="true" size={17} />}
          {page.playback.state === "playing" ? "Pause" : "Play"}
        </button>
        <span className="tb-video-time">{formatTime(currentTime)} / {formatTime(duration)}</span>
        <input
          aria-label="Seek shared video"
          className="tb-video-seek"
          disabled={!canControl || !ready || duration <= 0}
          max={Math.max(1, duration)}
          min={0}
          onChange={(event) => seek(Number(event.currentTarget.value))}
          step={1}
          type="range"
          value={Math.min(currentTime, Math.max(1, duration))}
        />
        <button
          aria-label="Unmute video"
          className="tb-video-control-button"
          disabled={!ready || !muted}
          onClick={unmute}
          type="button"
        >
          <Volume2 aria-hidden="true" size={17} />
          {muted ? "Unmute" : "Audio on"}
        </button>
      </div>
    </section>
  );
}

export function SharedResourcePage({
  page,
  tabId,
  clientId,
  canControl,
  canDelete,
  onPlaybackChange,
  onDelete,
}: {
  page: Extract<BoardPage, { type: "link" | "video" }>;
  tabId: string;
  clientId: string;
  canControl: boolean;
  canDelete: boolean;
  onPlaybackChange: (id: string, playback: VideoPlaybackState) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="tb-shared-page-layer">
      {canDelete && (
        <button
          aria-label="Delete this page"
          className="tb-resource-page-delete"
          onClick={() => onDelete(tabId)}
          title="Delete page"
          type="button"
        >
          <X aria-hidden="true" size={17} />
        </button>
      )}
      {page.type === "video" ? (
        <YouTubePage
          canControl={canControl}
          clientId={clientId}
          onPlaybackChange={onPlaybackChange}
          page={page}
          tabId={tabId}
        />
      ) : (
        <section aria-label="Shared link" className="tb-shared-page tb-link-page">
          <div className="tb-link-page-card">
            <span className="tb-link-page-eyebrow">SHARED LINK</span>
            <h2>{page.siteName}</h2>
            <p className="tb-link-page-url">{page.url}</p>
            <a href={page.url} rel="noopener noreferrer" target="_blank">
              Open in new tab
              <ExternalLink aria-hidden="true" size={16} />
            </a>
          </div>
        </section>
      )}
    </div>
  );
}
