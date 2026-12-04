CREATE TABLE "event_stream_tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tokenHash" TEXT NOT NULL,
    "participantId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "stream" VARCHAR(16) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_stream_tickets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_stream_tickets_tokenHash_key"
ON "event_stream_tickets"("tokenHash");

CREATE INDEX "event_stream_tickets_expiresAt_idx"
ON "event_stream_tickets"("expiresAt");

CREATE INDEX "event_stream_tickets_participantId_sessionId_idx"
ON "event_stream_tickets"("participantId", "sessionId");

ALTER TABLE "event_stream_tickets"
ADD CONSTRAINT "event_stream_tickets_participantId_fkey"
FOREIGN KEY ("participantId") REFERENCES "participants"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "event_stream_tickets"
ADD CONSTRAINT "event_stream_tickets_sessionId_fkey"
FOREIGN KEY ("sessionId") REFERENCES "sessions"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
