-- Shared Library quizzes. These are templates only: launching one copies its
-- questions into quiz_runs."questionsSnapshot", so no run or answer points here.
CREATE TABLE "saved_quizzes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_quizzes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "saved_quiz_questions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "savedQuizId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "question" TEXT NOT NULL,
    "options" TEXT[] NOT NULL,
    "answerIndex" INTEGER NOT NULL,
    "explanation" TEXT,

    CONSTRAINT "saved_quiz_questions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "saved_quiz_questions_options_count_check" CHECK (cardinality("options") = 4),
    CONSTRAINT "saved_quiz_questions_answer_index_check" CHECK ("answerIndex" >= 0 AND "answerIndex" <= 3),
    CONSTRAINT "saved_quiz_questions_position_check" CHECK ("position" >= 0)
);

CREATE INDEX "saved_quizzes_createdAt_idx" ON "saved_quizzes"("createdAt");
CREATE UNIQUE INDEX "saved_quiz_questions_savedQuizId_position_key" ON "saved_quiz_questions"("savedQuizId", "position");

-- A quiz outlives the account that made it, so the Library stays shared.
ALTER TABLE "saved_quizzes" ADD CONSTRAINT "saved_quizzes_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "saved_quiz_questions" ADD CONSTRAINT "saved_quiz_questions_savedQuizId_fkey"
    FOREIGN KEY ("savedQuizId") REFERENCES "saved_quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
