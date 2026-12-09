CREATE TYPE "QuizRunStatus" AS ENUM ('ready', 'active', 'ended');

CREATE TABLE "quizzes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "spaceId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quizzes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "quiz_questions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "quizId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "question" TEXT NOT NULL,
    "options" TEXT[] NOT NULL,
    "answerIndex" INTEGER NOT NULL,
    "explanation" TEXT,

    CONSTRAINT "quiz_questions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quiz_questions_options_count_check" CHECK (cardinality("options") = 4),
    CONSTRAINT "quiz_questions_answer_index_check" CHECK ("answerIndex" >= 0 AND "answerIndex" <= 3),
    CONSTRAINT "quiz_questions_position_check" CHECK ("position" >= 0)
);

CREATE TABLE "quiz_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sessionId" UUID NOT NULL,
    "quizId" UUID,
    "title" TEXT NOT NULL,
    "questionsSnapshot" JSONB NOT NULL,
    "status" "QuizRunStatus" NOT NULL DEFAULT 'ready',
    "currentQuestion" INTEGER NOT NULL DEFAULT 0,
    "showResults" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "quiz_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quiz_runs_current_question_check" CHECK ("currentQuestion" >= 0)
);

CREATE TABLE "quiz_answers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "runId" UUID NOT NULL,
    "participantId" UUID NOT NULL,
    "questionIndex" INTEGER NOT NULL,
    "selectedOptionIndex" INTEGER NOT NULL,
    "is_correct" BOOLEAN NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_answers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quiz_answers_question_index_check" CHECK ("questionIndex" >= 0),
    CONSTRAINT "quiz_answers_option_index_check" CHECK ("selectedOptionIndex" >= 0 AND "selectedOptionIndex" <= 3)
);

CREATE UNIQUE INDEX "quiz_questions_quizId_position_key" ON "quiz_questions"("quizId", "position");
CREATE INDEX "quizzes_spaceId_updatedAt_idx" ON "quizzes"("spaceId", "updatedAt");
CREATE INDEX "quiz_runs_sessionId_status_createdAt_idx" ON "quiz_runs"("sessionId", "status", "createdAt");
CREATE UNIQUE INDEX "quiz_runs_one_open_per_session_idx" ON "quiz_runs"("sessionId")
    WHERE "status" IN ('ready', 'active');
CREATE UNIQUE INDEX "quiz_answers_runId_questionIndex_participantId_key" ON "quiz_answers"("runId", "questionIndex", "participantId");
CREATE INDEX "quiz_answers_runId_questionIndex_idx" ON "quiz_answers"("runId", "questionIndex");

ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_spaceId_fkey"
    FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_quizId_fkey"
    FOREIGN KEY ("quizId") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quiz_runs" ADD CONSTRAINT "quiz_runs_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quiz_runs" ADD CONSTRAINT "quiz_runs_quizId_fkey"
    FOREIGN KEY ("quizId") REFERENCES "quizzes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_runId_fkey"
    FOREIGN KEY ("runId") REFERENCES "quiz_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_participantId_fkey"
    FOREIGN KEY ("participantId") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
