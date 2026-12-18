-- Shared remote browser for a class. One row per class session; starting again reuses the row.
-- Additive only: a new table, nothing existing is changed, so the currently deployed backend keeps working.
-- "providerState" holds provider-private data (for Hyperbeam: its admin token). It is never sent to a browser.
CREATE TABLE "browser_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sessionId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "providerSessionId" TEXT,
    "providerState" TEXT,
    "status" TEXT NOT NULL DEFAULT 'stopped',
    "startedBy" UUID,
    "startedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "stopReason" TEXT,
    "currentUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "browser_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "browser_sessions_sessionId_key"
ON "browser_sessions"("sessionId");

CREATE INDEX "browser_sessions_status_idx"
ON "browser_sessions"("status");

ALTER TABLE "browser_sessions"
ADD CONSTRAINT "browser_sessions_sessionId_fkey"
FOREIGN KEY ("sessionId") REFERENCES "sessions"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
