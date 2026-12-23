-- Per-question timer: when each question was first sent to each student, so their time for it starts
-- when they can actually see it. Additive only: a new table, nothing existing changes.
CREATE TABLE "quiz_question_opens" (
    "runId" UUID NOT NULL,
    "participantId" UUID NOT NULL,
    "questionIndex" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quiz_question_opens_pkey" PRIMARY KEY ("runId", "participantId", "questionIndex")
);

ALTER TABLE "quiz_question_opens" ADD CONSTRAINT "quiz_question_opens_runId_fkey"
    FOREIGN KEY ("runId") REFERENCES "quiz_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quiz_question_opens" ADD CONSTRAINT "quiz_question_opens_participantId_fkey"
    FOREIGN KEY ("participantId") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
