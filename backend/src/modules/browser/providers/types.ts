// The only contract the rest of the app uses to run a shared remote browser.
// Hyperbeam implements it today; our own server streaming through LiveKit can replace it later
// without touching the routes, database tables or the Resources panel.

/** Opaque handle the provider gave us at start. `state` is provider-private text kept in our database. */
export type BrowserHandle = { providerSessionId: string; state: string };

export type BrowserLimits = {
  absoluteSeconds: number;
  inactiveSeconds: number;
};

export type BrowserStartOptions = {
  /** Used by the provider for tagging and usage tracking only. */
  classSessionId: string;
  startUrl: string;
  quality: "low" | "medium" | "high";
  limits: BrowserLimits;
};

/** What a viewer's browser needs to show the stream. Never contains a provider secret. */
export type BrowserViewingLink =
  | { kind: "embed"; url: string }
  | { kind: "livekit"; url: string; token: string; room: string };

export type BrowserViewer = { participantId: string; canControl: boolean };

export interface BrowserProvider {
  readonly name: string;
  isConfigured(): boolean;
  start(options: BrowserStartOptions): Promise<BrowserHandle>;
  /** Must succeed (or report the browser already gone) before we mark it stopped. */
  stop(handle: BrowserHandle): Promise<void>;
  isAlive(handle: BrowserHandle): Promise<boolean>;
  getViewingLink(handle: BrowserHandle, viewer: BrowserViewer): Promise<BrowserViewingLink>;
  navigate(handle: BrowserHandle, url: string): Promise<void>;
  /**
   * Allows or denies mouse and keyboard input for the given connected viewers. `viewerRefs` are the
   * provider's own ids for viewers, reported by their browsers. Tolerates viewers that already left.
   */
  setViewerControl(handle: BrowserHandle, viewerRefs: string[], allowed: boolean): Promise<void>;
}

export class BrowserProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "BrowserProviderError";
  }
}
