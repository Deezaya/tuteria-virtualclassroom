-- Live quiz records. Additive only: one new table and one new nullable column, nothing existing changes.

-- Students who handed in a whole-quiz early.
CREATE TABLE "quiz_run_finishes" (
    "runId" UUID NOT NULL,
    "participantId" UUID NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_run_finishes_pkey" PRIMARY KEY ("runId", "participantId")
);

ALTER TABLE "quiz_run_finishes" ADD CONSTRAINT "quiz_run_finishes_runId_fkey"
    FOREIGN KEY ("runId") REFERENCES "quiz_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quiz_run_finishes" ADD CONSTRAINT "quiz_run_finishes_participantId_fkey"
    FOREIGN KEY ("participantId") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Who launched each quiz, for the quiz records. Older runs have no launcher recorded (NULL).
ALTER TABLE "quiz_runs" ADD COLUMN "launchedById" UUID;
ALTER TABLE "quiz_runs" ADD CONSTRAINT "quiz_runs_launchedById_fkey"
    FOREIGN KEY ("launchedById") REFERENCES "participants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
