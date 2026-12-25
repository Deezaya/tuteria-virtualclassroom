-- Optional timers for live quizzes: per question, or one limit for the whole quiz.
-- Additive only: every existing run defaults to "none" (no timer), so the currently deployed
-- backend and all existing rows keep working unchanged.
CREATE TYPE "QuizTimerMode" AS ENUM ('none', 'per_question', 'whole_quiz');

ALTER TABLE "quiz_runs"
ADD COLUMN "timerMode" "QuizTimerMode" NOT NULL DEFAULT 'none',
ADD COLUMN "questionSeconds" INTEGER,
ADD COLUMN "totalSeconds" INTEGER;
