/**
 * The clock rules for timed live quizzes. Everything here is worked out from the run's start time,
 * its timer settings and a student's own answers, with the server's clock, so nobody can get more
 * time by refreshing or by changing the clock on their device.
 *
 * - "none": the tutor moves everyone along; no clock.
 * - "per_question": every student has their own clock. A question stays open for `questionSeconds`
 *   from when the server sends it to the student.
 *   Answering moves the student straight on; if time runs out the question counts as wrong and,
 *   after a short pause that shows "Time is up", the next one starts. There is no going back.
 * - "whole_quiz": one clock for the class. Students move around freely and may change answers
 *   until the time ends or they hand in early.
 */

export type QuizTimerMode = "none" | "per_question" | "whole_quiz";

/** After a question's time runs out, how long "Time is up" shows before the next question starts. */
export const TIME_UP_PAUSE_MS = 3_000;
/** An answer sent just before the deadline may arrive a little after it on a slow connection. */
export const ANSWER_GRACE_MS = 2_000;

export const PER_QUESTION_SECONDS = { min: 5, max: 600 } as const;
export const WHOLE_QUIZ_MINUTES = { min: 1, max: 180 } as const;

export type TimedRun = {
  timerMode: QuizTimerMode;
  questionSeconds: number | null;
  totalSeconds: number | null;
  startedAt: Date | null;
};

/**
 * Per-question timer: how late a question may reach a student (a slow connection, a refresh) and
 * still get its full time. Only used to decide when the whole run can end by itself.
 */
export const OPEN_ALLOWANCE_MS = 15_000;

/** When one of the student's answers reached the server. */
export type AnswerTime = { questionIndex: number; submittedAt: Date };
/** When the server first sent a question to the student. */
export type OpenTime = { questionIndex: number; openedAt: Date };

export type PerQuestionPosition =
  /** The question is on the student's screen; its time runs from when it was sent. */
  | { kind: "answering"; questionIndex: number; startsAt: number; deadline: number }
  | { kind: "time-up"; questionIndex: number; nextStartsAt: number }
  /** The next question is due but has not been sent yet; it starts when it is. */
  | { kind: "to-open"; questionIndex: number; availableAt: number }
  | { kind: "finished"; finishedAt: number };

/**
 * Where a student is in a per-question quiz at `now` (milliseconds), and which questions ran out of
 * time. A question becomes due when the quiz starts (the first one), when the student answered the
 * one before, or after the "Time is up" pause; its time runs from when the server sent it to the
 * student, so a slow connection does not eat into it.
 */
export function perQuestionProgress(
  run: TimedRun,
  questionCount: number,
  answers: readonly AnswerTime[],
  opens: readonly OpenTime[],
  now: number,
): { position: PerQuestionPosition; timedOut: Set<number> } {
  const timedOut = new Set<number>();
  const questionMs = (run.questionSeconds ?? 0) * 1000;
  const answeredAt = new Map(answers.map((answer) => [answer.questionIndex, answer.submittedAt.getTime()]));
  const openedAt = new Map(opens.map((open) => [open.questionIndex, open.openedAt.getTime()]));
  let availableAt = run.startedAt?.getTime() ?? now;

  for (let index = 0; index < questionCount; index += 1) {
    const startsAt = openedAt.get(index);
    if (startsAt === undefined) {
      return { position: { kind: "to-open", questionIndex: index, availableAt }, timedOut };
    }
    const deadline = startsAt + questionMs;
    const answered = answeredAt.get(index);
    // An answer counts only if it arrived in time (with the grace for slow connections).
    if (answered !== undefined && answered <= deadline + ANSWER_GRACE_MS) {
      if (now < answered) return { position: { kind: "answering", questionIndex: index, startsAt, deadline }, timedOut };
      availableAt = answered;
      continue;
    }
    if (now < deadline) return { position: { kind: "answering", questionIndex: index, startsAt, deadline }, timedOut };
    timedOut.add(index);
    const nextStartsAt = deadline + TIME_UP_PAUSE_MS;
    if (now < nextStartsAt) return { position: { kind: "time-up", questionIndex: index, nextStartsAt }, timedOut };
    availableAt = nextStartsAt;
  }
  return { position: { kind: "finished", finishedAt: availableAt }, timedOut };
}

/**
 * The latest moment anyone can still be busy with a per-question quiz: every question timed out,
 * and each reached the student as late as the allowance permits.
 */
export function perQuestionLatestEnd(run: TimedRun, questionCount: number): number | null {
  if (!run.startedAt || !run.questionSeconds) return null;
  return run.startedAt.getTime() +
    questionCount * (run.questionSeconds * 1000 + TIME_UP_PAUSE_MS + OPEN_ALLOWANCE_MS);
}

/** When a whole-quiz run's time is up, in milliseconds. */
export function wholeQuizDeadline(run: TimedRun): number | null {
  if (!run.startedAt || !run.totalSeconds) return null;
  return run.startedAt.getTime() + run.totalSeconds * 1000;
}

/**
 * When the server should end a timed run by itself: once nobody can answer any more.
 * Null for runs the tutor ends (no timer, or not started yet).
 */
export function automaticEnd(run: TimedRun, questionCount: number): number | null {
  if (run.timerMode === "per_question") {
    const latest = perQuestionLatestEnd(run, questionCount);
    return latest === null ? null : latest + ANSWER_GRACE_MS;
  }
  if (run.timerMode === "whole_quiz") {
    const deadline = wholeQuizDeadline(run);
    return deadline === null ? null : deadline + ANSWER_GRACE_MS;
  }
  return null;
}
