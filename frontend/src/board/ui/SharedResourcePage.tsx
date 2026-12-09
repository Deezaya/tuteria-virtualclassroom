import { useEffect, useRef, useState } from "react";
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

type YouTubeNamespace = {
  Player: new (
    element: HTMLElement,
    options: {
      width: string;
      height: string;
      videoId: string;
      host: string;
      playerVars: Record<string, number | string>;
      events: { onReady: (event: YouTubePlayerEvent) => void };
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

function currentSharedPosition(playback: VideoPlaybackState): number {
  return Math.max(
    0,
    playback.position + (playback.state === "playing" ? (Date.now() - playback.updatedAt) / 1000 : 0),
  );
}

function syncPlayer(player: YouTubePlayer, playback: VideoPlaybackState, shouldCorrectDrift: boolean): void {
  const target = currentSharedPosition(playback);
  const current = player.getCurrentTime();
  const playerState = player.getPlayerState();
  if (shouldCorrectDrift && Math.abs(current - target) > 2) {
    player.seekTo(target, true);
  }
  if (playback.state === "playing" && playerState !== 1) player.playVideo();
  if (playback.state === "paused" && playerState === 1) player.pauseVideo();
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

function YouTubePage({
  page,
  tabId,
  canControl,
  onPlaybackChange,
}: {
  page: Extract<BoardPage, { type: "video" }>;
  tabId: string;
  canControl: boolean;
  onPlaybackChange: (id: string, playback: VideoPlaybackState) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const playbackRef = useRef(page.playback);
  const [ready, setReady] = useState(false);
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  playbackRef.current = page.playback;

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
            controls: 0,
            disablekb: 1,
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
              syncPlayer(target, playbackRef.current, true);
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
    const player = playerRef.current;
    if (!ready || !player) return;
    syncPlayer(player, page.playback, !canControl);
  }, [canControl, page.playback.position, page.playback.state, page.playback.updatedAt, ready]);

  useEffect(() => {
    if (!ready) return;
    const interval = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      setCurrentTime(player.getCurrentTime());
      setDuration(player.getDuration());
      if (!canControl) syncPlayer(player, playbackRef.current, true);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [canControl, ready]);

  function setSharedPlayback(state: VideoPlaybackState["state"], position?: number) {
    const player = playerRef.current;
    if (!player || !canControl) return;
    const currentPosition = position ?? player.getCurrentTime();
    if (state === "playing") player.playVideo();
    else player.pauseVideo();
    onPlaybackChange(tabId, { state, position: currentPosition, updatedAt: Date.now() });
  }

  function seek(position: number) {
    const player = playerRef.current;
    if (!player || !canControl) return;
    player.seekTo(position, true);
    onPlaybackChange(tabId, {
      state: page.playback.state,
      position,
      updatedAt: Date.now(),
    });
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
        {!canControl && <div aria-label="Playback controlled by the tutor" className="tb-video-player-shield" />}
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
  canControl,
  canDelete,
  onPlaybackChange,
  onDelete,
}: {
  page: Extract<BoardPage, { type: "link" | "video" }>;
  tabId: string;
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
