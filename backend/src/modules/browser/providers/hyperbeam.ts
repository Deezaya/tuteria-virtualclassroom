// The ONLY file that knows about Hyperbeam. The API key and the per-session admin token stay here
// and in our database; neither is ever returned to a browser.
import { config } from "../../../config.js";
import {
  BrowserProviderError,
  type BrowserHandle,
  type BrowserProvider,
  type BrowserStartOptions,
  type BrowserViewer,
  type BrowserViewingLink,
} from "./types.js";

const API_BASE = "https://engine.hyperbeam.com/v0";
const REQUEST_TIMEOUT_MS = 15_000;

// Small viewports keep the stream light for phones and weak networks.
const QUALITY = {
  low: { width: 640, height: 360, mode: "blocky" },
  medium: { width: 854, height: 480, mode: "blocky" },
  high: { width: 1280, height: 720, mode: "smooth" },
} as const;

type HyperbeamState = { adminToken: string; embedUrl: string };

async function call(
  url: string,
  token: string,
  method: "GET" | "POST" | "DELETE",
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new BrowserProviderError(
      error instanceof Error ? `Browser provider unreachable: ${error.message}` : "Browser provider unreachable",
    );
  }
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Keep the raw text.
  }
  return { status: response.status, body: parsed };
}

function readState(handle: BrowserHandle): HyperbeamState {
  try {
    const parsed = JSON.parse(handle.state) as Partial<HyperbeamState>;
    if (typeof parsed.adminToken === "string" && typeof parsed.embedUrl === "string") {
      return { adminToken: parsed.adminToken, embedUrl: parsed.embedUrl };
    }
  } catch {
    // Fall through.
  }
  throw new BrowserProviderError("The stored browser session data is unreadable.");
}

function sessionBaseUrl(state: HyperbeamState): string {
  return state.embedUrl.split("?")[0];
}

function apiKey(): string {
  if (!config.HYPERBEAM_API_KEY) throw new BrowserProviderError("The remote browser is not configured.");
  return config.HYPERBEAM_API_KEY;
}

async function adminCall(handle: BrowserHandle, method: string, args: unknown) {
  const state = readState(handle);
  const reply = await call(`${sessionBaseUrl(state)}/${method}`, state.adminToken, "POST", args);
  if (reply.status < 200 || reply.status >= 300) {
    throw new BrowserProviderError(`Browser provider rejected ${method}.`, reply.status);
  }
  return reply.body;
}

export const hyperbeamProvider: BrowserProvider = {
  name: "hyperbeam",

  isConfigured() {
    return Boolean(config.HYPERBEAM_API_KEY);
  },

  async start(options: BrowserStartOptions): Promise<BrowserHandle> {
    const quality = QUALITY[options.quality];
    const reply = await call(`${API_BASE}/vm`, apiKey(), "POST", {
      start_url: options.startUrl,
      region: "EU", // closest documented region to Nigeria
      width: quality.width,
      height: quality.height,
      fps: 24,
      quality: { mode: quality.mode },
      adblock: true,
      // Nobody can type or click until a tutor grants control. No `profile`, so every session starts clean.
      control_disable_default: true,
      tenant_id: options.classSessionId,
      timeout: {
        absolute: options.limits.absoluteSeconds,
        inactive: options.limits.inactiveSeconds,
        offline: 60,
        warning: 30,
      },
    });
    const data = reply.body as { session_id?: unknown; embed_url?: unknown; admin_token?: unknown } | null;
    if (
      reply.status !== 200 ||
      typeof data?.session_id !== "string" ||
      typeof data.embed_url !== "string" ||
      typeof data.admin_token !== "string"
    ) {
      throw new BrowserProviderError("The browser provider could not start a browser.", reply.status);
    }
    const state: HyperbeamState = { adminToken: data.admin_token, embedUrl: data.embed_url };
    return { providerSessionId: data.session_id, state: JSON.stringify(state) };
  },

  async stop(handle: BrowserHandle): Promise<void> {
    const reply = await call(`${API_BASE}/vm/${encodeURIComponent(handle.providerSessionId)}`, apiKey(), "DELETE");
    // 404 means it is already gone, which is the outcome we want.
    if (reply.status === 200 || reply.status === 404) return;
    throw new BrowserProviderError("The browser provider could not stop the browser.", reply.status);
  },

  async isAlive(handle: BrowserHandle): Promise<boolean> {
    const reply = await call(`${API_BASE}/vm/${encodeURIComponent(handle.providerSessionId)}`, apiKey(), "GET");
    if (reply.status === 404) return false;
    if (reply.status !== 200) throw new BrowserProviderError("Could not check the browser.", reply.status);
    const data = reply.body as { termination_date?: unknown } | null;
    return !data?.termination_date;
  },

  async getViewingLink(handle: BrowserHandle, _viewer: BrowserViewer): Promise<BrowserViewingLink> {
    // The embed URL carries a join token but not the admin token. Phase 1 gives it to admitted
    // participants only; per-viewer webhook authentication comes later.
    return { kind: "embed", url: readState(handle).embedUrl };
  },

  async navigate(handle: BrowserHandle, url: string): Promise<void> {
    await adminCall(handle, "tabs.update", [{ url }]);
  },

  async setViewerControl(handle: BrowserHandle, viewerRefs: string[], allowed: boolean): Promise<void> {
    if (viewerRefs.length === 0) return;
    // Hyperbeam has two control gates: the older per-user `control_disabled` flag and the newer
    // `control` role. Testing showed control working when both were set together, so we always set
    // both. Each viewer is handled separately so one who already left cannot block the others.
    const outcomes = await Promise.allSettled([
      ...viewerRefs.map((ref) =>
        adminCall(handle, "setPermissions", [ref, { control_disabled: !allowed }]),
      ),
      adminCall(handle, allowed ? "addRoles" : "removeRoles", [viewerRefs, ["control"]]),
    ]);
    if (outcomes.every((outcome) => outcome.status === "rejected")) {
      throw new BrowserProviderError("Browser provider rejected the control change.");
    }
  },
};
