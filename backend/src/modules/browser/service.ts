import { prisma } from "../../db.js";
import { emitSessionEvent } from "../join/events.js";
import { getBrowserProvider } from "./providers/index.js";
import {
  BrowserProviderError,
  type BrowserHandle,
  type BrowserViewingLink,
} from "./providers/types.js";

// Short limits keep cost down while the feature is new.
export const BROWSER_ABSOLUTE_SECONDS = 15 * 60;
export const BROWSER_INACTIVE_SECONDS = 5 * 60;
const STARTING_TIMEOUT_MS = 2 * 60_000;
const ABSOLUTE_GRACE_MS = 60_000;

type BrowserRow = {
  id: string;
  sessionId: string;
  provider: string;
  providerSessionId: string | null;
  providerState: string | null;
  status: "starting" | "running" | "stopped";
  startedBy: string | null;
  startedAt: Date | null;
  currentUrl: string | null;
  studentsUnlocked: boolean;
};

export type BrowserStatus = {
  active: boolean;
  startedAt: string | null;
  expiresAt: string | null;
  currentUrl: string | null;
  studentsUnlocked: boolean;
  link: BrowserViewingLink | null;
};

export type StartResult =
  | { kind: "started" }
  | { kind: "already-running" }
  | { kind: "not-configured" }
  | { kind: "class-ended" }
  | { kind: "failed" };

async function findRow(sessionId: string): Promise<BrowserRow | null> {
  const rows = await prisma.$queryRaw<BrowserRow[]>`
    SELECT "id", "sessionId", "provider", "providerSessionId", "providerState",
           "status", "startedBy", "startedAt", "currentUrl", "studentsUnlocked"
    FROM "browser_sessions"
    WHERE "sessionId" = ${sessionId}::uuid
  `;
  return rows[0] ?? null;
}

function handleOf(row: BrowserRow): BrowserHandle | null {
  if (!row.providerSessionId || !row.providerState) return null;
  return { providerSessionId: row.providerSessionId, state: row.providerState };
}

function announce(sessionId: string): void {
  emitSessionEvent(sessionId, { type: "browser-changed" });
}

export function isBrowserConfigured(): boolean {
  return getBrowserProvider().isConfigured();
}

export async function getBrowserStatus(
  sessionId: string,
  viewer: { participantId: string; canControl: boolean },
): Promise<BrowserStatus> {
  const row = await findRow(sessionId);
  const handle = row && row.status === "running" ? handleOf(row) : null;
  if (!row || !handle || !row.startedAt) {
    return { active: false, startedAt: null, expiresAt: null, currentUrl: null, studentsUnlocked: false, link: null };
  }
  const link = await getBrowserProvider().getViewingLink(handle, viewer);
  return {
    active: true,
    startedAt: row.startedAt.toISOString(),
    expiresAt: new Date(row.startedAt.getTime() + BROWSER_ABSOLUTE_SECONDS * 1000).toISOString(),
    currentUrl: row.currentUrl,
    studentsUnlocked: row.studentsUnlocked,
    link,
  };
}

export async function startBrowser(
  sessionId: string,
  participantId: string,
  startUrl: string,
): Promise<StartResult> {
  const provider = getBrowserProvider();
  if (!provider.isConfigured()) return { kind: "not-configured" };

  // One atomic claim per class: only a stopped (or brand new) row can move to "starting".
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "browser_sessions"
      ("sessionId", "provider", "status", "startedBy", "startedAt", "currentUrl", "updatedAt")
    VALUES
      (${sessionId}::uuid, ${provider.name}, 'starting', ${participantId}::uuid, NOW(), ${startUrl}, NOW())
    ON CONFLICT ("sessionId") DO UPDATE SET
      "provider" = EXCLUDED."provider",
      "status" = 'starting',
      "providerSessionId" = NULL,
      "providerState" = NULL,
      "startedBy" = EXCLUDED."startedBy",
      "startedAt" = NOW(),
      "stoppedAt" = NULL,
      "stopReason" = NULL,
      "currentUrl" = EXCLUDED."currentUrl",
      "studentsUnlocked" = FALSE,
      "updatedAt" = NOW()
    WHERE "browser_sessions"."status" = 'stopped'
    RETURNING "id"
  `;
  if (claimed.length === 0) return { kind: "already-running" };

  const markStopped = (reason: string) => prisma.$executeRaw`
    UPDATE "browser_sessions"
    SET "status" = 'stopped', "stoppedAt" = NOW(), "stopReason" = ${reason}, "updatedAt" = NOW()
    WHERE "sessionId" = ${sessionId}::uuid AND "status" = 'starting'
  `;

  const session = await prisma.session.findUnique({ where: { id: sessionId }, select: { endedAt: true } });
  if (!session || session.endedAt) {
    await markStopped("class-ended");
    return { kind: "class-ended" };
  }

  let handle: BrowserHandle;
  try {
    handle = await provider.start({
      classSessionId: sessionId,
      startUrl,
      quality: "medium",
      limits: { absoluteSeconds: BROWSER_ABSOLUTE_SECONDS, inactiveSeconds: BROWSER_INACTIVE_SECONDS },
    });
  } catch (error) {
    await markStopped("start-failed");
    if (error instanceof BrowserProviderError) return { kind: "failed" };
    throw error;
  }

  await prisma.$executeRaw`
    UPDATE "browser_sessions"
    SET "status" = 'running', "providerSessionId" = ${handle.providerSessionId},
        "providerState" = ${handle.state}, "updatedAt" = NOW()
    WHERE "sessionId" = ${sessionId}::uuid AND "status" = 'starting'
  `;

  // The class may have ended while the browser was starting; never leave one running.
  const after = await prisma.session.findUnique({ where: { id: sessionId }, select: { endedAt: true } });
  if (!after || after.endedAt) {
    await stopBrowser(sessionId, "class-ended");
    return { kind: "class-ended" };
  }
  announce(sessionId);
  return { kind: "started" };
}

/**
 * Deletes the browser at the provider, then marks it stopped. If the provider cannot be reached
 * the row stays "running" so the reaper retries; returns false in that case.
 */
export async function stopBrowser(sessionId: string, reason: string): Promise<boolean> {
  const row = await findRow(sessionId);
  if (!row || row.status === "stopped") return true;

  const handle = handleOf(row);
  if (handle) {
    try {
      await getBrowserProvider().stop(handle);
    } catch {
      return false;
    }
  }
  await prisma.$executeRaw`
    UPDATE "browser_sessions"
    SET "status" = 'stopped', "stoppedAt" = NOW(), "stopReason" = ${reason}, "updatedAt" = NOW()
    WHERE "sessionId" = ${sessionId}::uuid AND "status" <> 'stopped'
  `;
  viewerRegistry.delete(sessionId);
  announce(sessionId);
  return true;
}

/** Called from endSession. Never throws: ending a class must not fail because of the browser. */
export async function stopBrowserForEndedClass(
  sessionId: string,
  logger?: { error: (context: object, message: string) => void },
): Promise<void> {
  try {
    await stopBrowser(sessionId, "class-ended");
  } catch (error) {
    logger?.error({ err: error, sessionId }, "Could not stop the class browser; the reaper will retry.");
  }
}

export type NavigateResult = "ok" | "not-running" | "failed";

export async function navigateBrowser(sessionId: string, url: string): Promise<NavigateResult> {
  const row = await findRow(sessionId);
  const handle = row?.status === "running" ? handleOf(row) : null;
  if (!handle) return "not-running";
  try {
    await getBrowserProvider().navigate(handle, url);
  } catch {
    return "failed";
  }
  await prisma.$executeRaw`
    UPDATE "browser_sessions" SET "currentUrl" = ${url}, "updatedAt" = NOW()
    WHERE "sessionId" = ${sessionId}::uuid
  `;
  return "ok";
}

// Viewers that have connected, as reported by their own browsers. Kept in memory only: viewers
// register again whenever they connect or the lock changes, so a backend restart loses nothing lasting.
type RegisteredViewer = { participantId: string; isHost: boolean };
const viewerRegistry = new Map<string, Map<string, RegisteredViewer>>();
const MAX_VIEWERS_PER_BROWSER = 300;

export type ViewerResult =
  | { kind: "ok"; controlAllowed: boolean }
  | { kind: "not-running" }
  | { kind: "failed" };

/**
 * Called by a viewer's browser once it has connected. Tutors and admins may always control; students
 * may only while the browser is unlocked. Observers never may.
 */
export async function registerBrowserViewer(
  sessionId: string,
  viewer: { participantId: string; isHost: boolean; isObserver: boolean },
  viewerRef: string,
): Promise<ViewerResult> {
  const row = await findRow(sessionId);
  const handle = row?.status === "running" ? handleOf(row) : null;
  if (!row || !handle) return { kind: "not-running" };

  const known = viewerRegistry.get(sessionId) ?? new Map<string, RegisteredViewer>();
  if (known.size >= MAX_VIEWERS_PER_BROWSER && !known.has(viewerRef)) return { kind: "failed" };
  known.set(viewerRef, { participantId: viewer.participantId, isHost: viewer.isHost });
  viewerRegistry.set(sessionId, known);

  const allowed = !viewer.isObserver && (viewer.isHost || row.studentsUnlocked);
  try {
    await getBrowserProvider().setViewerControl(handle, [viewerRef], allowed);
  } catch {
    return { kind: "failed" };
  }
  return { kind: "ok", controlAllowed: allowed };
}

/** Locks or unlocks control for students. Tutors and admins are never affected. */
export async function setStudentsUnlocked(
  sessionId: string,
  unlocked: boolean,
): Promise<"ok" | "not-running" | "failed"> {
  const row = await findRow(sessionId);
  const handle = row?.status === "running" ? handleOf(row) : null;
  if (!row || !handle) return "not-running";

  const studentRefs = [...(viewerRegistry.get(sessionId) ?? [])]
    .filter(([, viewer]) => !viewer.isHost)
    .map(([ref]) => ref);
  try {
    // Change the permissions first; only record the new state if the provider accepted it.
    await getBrowserProvider().setViewerControl(handle, studentRefs, unlocked);
  } catch {
    return "failed";
  }
  await prisma.$executeRaw`
    UPDATE "browser_sessions" SET "studentsUnlocked" = ${unlocked}, "updatedAt" = NOW()
    WHERE "sessionId" = ${sessionId}::uuid
  `;
  announce(sessionId);
  return "ok";
}

// --- Reaper ---------------------------------------------------------------------------------

type ReaperRow = BrowserRow & { sessionEndedAt: Date | null };

/** Cleans up browsers that outlived their class, hit the time limit, or were closed by the provider. */
export async function sweepBrowsers(
  logger: { error: (context: object, message: string) => void },
): Promise<void> {
  const rows = await prisma.$queryRaw<ReaperRow[]>`
    SELECT b."id", b."sessionId", b."provider", b."providerSessionId", b."providerState",
           b."status", b."startedBy", b."startedAt", b."currentUrl", b."studentsUnlocked", s."endedAt" AS "sessionEndedAt"
    FROM "browser_sessions" b
    JOIN "sessions" s ON s."id" = b."sessionId"
    WHERE b."status" IN ('starting', 'running')
  `;
  const now = Date.now();
  for (const row of rows) {
    try {
      const startedMs = row.startedAt?.getTime() ?? 0;
      if (row.status === "starting") {
        if (now - startedMs > STARTING_TIMEOUT_MS) {
          await prisma.$executeRaw`
            UPDATE "browser_sessions"
            SET "status" = 'stopped', "stoppedAt" = NOW(), "stopReason" = 'start-timeout', "updatedAt" = NOW()
            WHERE "sessionId" = ${row.sessionId}::uuid AND "status" = 'starting'
          `;
        }
        continue;
      }
      if (row.sessionEndedAt) {
        await stopBrowser(row.sessionId, "class-ended");
      } else if (now - startedMs > BROWSER_ABSOLUTE_SECONDS * 1000 + ABSOLUTE_GRACE_MS) {
        await stopBrowser(row.sessionId, "time-limit");
      } else {
        const handle = handleOf(row);
        if (handle && !(await getBrowserProvider().isAlive(handle))) {
          await prisma.$executeRaw`
            UPDATE "browser_sessions"
            SET "status" = 'stopped', "stoppedAt" = NOW(), "stopReason" = 'provider-ended', "updatedAt" = NOW()
            WHERE "sessionId" = ${row.sessionId}::uuid AND "status" = 'running'
          `;
          announce(row.sessionId);
        }
      }
    } catch (error) {
      logger.error({ err: error, sessionId: row.sessionId }, "Browser sweep failed for a class.");
    }
  }
}

export function startBrowserReaper(
  logger: { error: (context: object, message: string) => void },
): void {
  if (!getBrowserProvider().isConfigured()) return;
  const run = () => void sweepBrowsers(logger).catch((error) => {
    logger.error({ err: error }, "Browser sweep failed.");
  });
  run();
  setInterval(run, 60_000).unref?.();
}
