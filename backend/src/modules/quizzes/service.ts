import type { Prisma } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma, SLOW_NETWORK_TRANSACTION } from "../../db.js";
import {
  ANSWER_GRACE_MS,
  automaticEnd,
  perQuestionProgress,
  TIME_UP_PAUSE_MS,
  wholeQuizDeadline,
  type PerQuestionPosition,
  type TimedRun,
} from "./timing.js";
import {
  getGuestTokenPayload,
  getOptionalUser,
  getParticipantId,
} from "../join/service.js";

const questionSchema = z.object({
  question: z.string().trim().min(1).max(1000),
  options: z.array(z.string().trim().min(1).max(300)).length(4),
  answerIndex: z.number().int().min(0).max(3),
  explanation: z.string().trim().max(1000).optional(),
});

export const quizInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  questions: z.array(questionSchema).min(1).max(50),
});

const questionSnapshotSchema = z.array(z.object({
  question: z.string(),
  options: z.tuple([z.string(), z.string(), z.string(), z.string()]),
  answerIndex: z.number().int().min(0).max(3),
  explanation: z.string().nullable(),
}));

type QuizQuestionInput = z.infer<typeof questionSchema>;
type QuizSnapshotQuestion = z.infer<typeof questionSnapshotSchema>[number];

export class QuizServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "QuizServiceError";
  }
}

function normalizedQuestion(question: QuizQuestionInput) {
  return {
    question: question.question,
    options: question.options,
    answerIndex: question.answerIndex,
    explanation: question.explanation?.trim() || null,
  };
}

function readSnapshot(value: unknown): QuizSnapshotQuestion[] {
  const parsed = questionSnapshotSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error("Stored quiz run question snapshot is invalid.");
  }
  return parsed.data;
}

export async function listSpaceQuizzes(spaceId: string) {
  return prisma.quiz.findMany({
    where: { spaceId },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
      questions: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          position: true,
          question: true,
          options: true,
          answerIndex: true,
          explanation: true,
        },
      },
    },
  });
}

export async function createSpaceQuiz(
  spaceId: string,
  userId: string,
  input: z.infer<typeof quizInputSchema>,
) {
  return prisma.quiz.create({
    data: {
      spaceId,
      createdById: userId,
      title: input.title,
      questions: {
        create: input.questions.map((question, position) => ({
          ...normalizedQuestion(question),
          position,
        })),
      },
    },
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
      questions: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          position: true,
          question: true,
          options: true,
          answerIndex: true,
          explanation: true,
        },
      },
    },
  });
}

export async function updateSpaceQuiz(
  spaceId: string,
  quizId: string,
  input: z.infer<typeof quizInputSchema>,
) {
  const existing = await prisma.quiz.findFirst({
    where: { id: quizId, spaceId },
    select: { id: true },
  });
  if (!existing) return null;

  return prisma.$transaction(async (transaction) => {
    await transaction.quiz.update({
      where: { id: quizId },
      data: { title: input.title },
    });
    await transaction.quizQuestion.deleteMany({ where: { quizId } });
    await transaction.quizQuestion.createMany({
      data: input.questions.map((question, position) => ({
        quizId,
        position,
        ...normalizedQuestion(question),
      })),
    });
    return transaction.quiz.findUniqueOrThrow({
      where: { id: quizId },
      select: {
        id: true,
        title: true,
        createdAt: true,
        updatedAt: true,
        questions: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            position: true,
            question: true,
            options: true,
            answerIndex: true,
            explanation: true,
          },
        },
      },
    });
  }, SLOW_NETWORK_TRANSACTION);
}

export async function duplicateSpaceQuiz(spaceId: string, quizId: string) {
  const source = await prisma.quiz.findFirst({
    where: { id: quizId, spaceId },
    select: {
      title: true,
      questions: {
        orderBy: { position: "asc" },
        select: {
          question: true,
          options: true,
          answerIndex: true,
          explanation: true,
        },
      },
    },
  });
  return source;
}

export async function saveDuplicatedQuiz(
  spaceId: string,
  userId: string,
  source: NonNullable<Awaited<ReturnType<typeof duplicateSpaceQuiz>>>,
) {
  return prisma.quiz.create({
    data: {
      spaceId,
      createdById: userId,
      title: `${source.title} (copy)`.slice(0, 120),
      questions: {
        create: source.questions.map((question, position) => ({
          ...question,
          position,
        })),
      },
    },
  });
}

export async function deleteSpaceQuiz(spaceId: string, quizId: string) {
  const existing = await prisma.quiz.findFirst({
    where: { id: quizId, spaceId },
    select: { id: true },
  });
  if (!existing) return false;
  await prisma.quiz.delete({ where: { id: quizId } });
  return true;
}

export async function launchSpaceQuiz(
  sessionId: string,
  quizId: string,
  spaceId: string,
  launchedById: string,
) {
  const source = await prisma.quiz.findFirst({
    where: { id: quizId, spaceId },
    select: {
      id: true,
      title: true,
      questions: {
        orderBy: { position: "asc" },
        select: {
          question: true,
          options: true,
          answerIndex: true,
          explanation: true,
        },
      },
    },
  });
  if (!source) {
    throw new QuizServiceError(404, "Quiz not found in this class space.");
  }
  if (source.questions.length === 0) {
    throw new QuizServiceError(400, "Add at least one question before launching this quiz.");
  }

  const questions = source.questions.map((question) => ({
    question: question.question,
    options: question.options,
    answerIndex: question.answerIndex,
    explanation: question.explanation,
  }));
  const snapshot = questionSnapshotSchema.safeParse(questions);
  if (!snapshot.success) {
    throw new Error("Saved quiz question data is invalid.");
  }

  const existingRun = await prisma.quizRun.findFirst({
    where: { sessionId, status: { in: ["ready", "active"] } },
    select: { id: true },
  });
  if (existingRun) {
    throw new QuizServiceError(409, "End the current quiz before launching another.");
  }

  return prisma.quizRun.create({
    data: {
      sessionId,
      quizId: source.id,
      title: source.title,
      questionsSnapshot: snapshot.data,
      status: "ready",
      launchedById,
    },
    select: { id: true, sessionId: true },
  });
}

// ---- live runs ----

/** How the tutor chose to time a quiz when starting it. */
export type TimerSettings =
  | { mode: "none" }
  | { mode: "per_question"; questionSeconds: number }
  | { mode: "whole_quiz"; totalMinutes: number };

/** A run that ended this recently still shows its results (each student's own mark, the tutor's table). */
const RECENT_RESULT_MS = 3 * 60 * 60 * 1000;

const runSelect = {
  id: true,
  title: true,
  questionsSnapshot: true,
  status: true,
  currentQuestion: true,
  showResults: true,
  timerMode: true,
  questionSeconds: true,
  totalSeconds: true,
  startedAt: true,
  endedAt: true,
} satisfies Prisma.QuizRunSelect;

type RunRow = Prisma.QuizRunGetPayload<{ select: typeof runSelect }>;

type AnswerRow = {
  questionIndex: number;
  selectedOptionIndex: number;
  isCorrect: boolean;
  submittedAt: Date;
};

/** How one question went for one student. "pending" means it is still open or not reached yet. */
export type QuestionOutcome = "correct" | "wrong" | "timed-out" | "not-answered" | "pending";

function isAnsweringRole(classRole: string): boolean {
  return classRole === "student" || classRole === "guest";
}

function timedRun(run: RunRow): TimedRun {
  return {
    timerMode: run.timerMode,
    questionSeconds: run.questionSeconds,
    totalSeconds: run.totalSeconds,
    startedAt: run.startedAt,
  };
}

function timerInfo(run: RunRow) {
  return {
    mode: run.timerMode,
    questionSeconds: run.questionSeconds,
    totalSeconds: run.totalSeconds,
    startedAt: run.startedAt?.getTime() ?? null,
    deadline: run.timerMode === "whole_quiz" ? wholeQuizDeadline(timedRun(run)) : null,
  };
}

/**
 * Ends a timed run once nobody can answer any more. Returns the run as it now is, and whether this
 * call ended it (so everyone can be told).
 */
async function settleRun(run: RunRow, questionCount: number, now: number): Promise<{ run: RunRow; ended: boolean }> {
  if (run.status !== "active") return { run, ended: false };
  const endsAt = automaticEnd(timedRun(run), questionCount);
  if (endsAt === null || now < endsAt) return { run, ended: false };
  const endedAt = new Date(endsAt);
  const updated = await prisma.quizRun.updateMany({
    where: { id: run.id, status: "active" },
    data: { status: "ended", endedAt },
  });
  return { run: { ...run, status: "ended", endedAt }, ended: updated.count > 0 };
}

/**
 * How each question went for one student, and whether they are done (they see their mark then).
 * A run the tutor ended counts as done for everyone.
 */
function evaluateStudent(
  run: RunRow,
  questionCount: number,
  answers: readonly AnswerRow[],
  finishedAt: Date | null,
  now: number,
): { outcomes: QuestionOutcome[]; done: boolean; position: PerQuestionPosition | null } {
  const ended = run.status === "ended";
  // Judge an ended run as it stood when it ended.
  const at = ended && run.endedAt ? Math.min(now, run.endedAt.getTime()) : now;
  const byQuestion = new Map(answers.map((answer) => [answer.questionIndex, answer]));
  const answeredOutcome = (index: number): QuestionOutcome | null => {
    const answer = byQuestion.get(index);
    if (!answer) return null;
    return answer.isCorrect ? "correct" : "wrong";
  };
  const range = Array.from({ length: questionCount }, (_, index) => index);

  if (run.status === "ready") {
    return { outcomes: range.map(() => "pending"), done: false, position: null };
  }

  if (run.timerMode === "per_question") {
    const { position, timedOut } = perQuestionProgress(timedRun(run), questionCount, answers, at);
    const done = ended || position.kind === "finished";
    const outcomes = range.map((index): QuestionOutcome =>
      answeredOutcome(index) ?? (timedOut.has(index) ? "timed-out" : done ? "not-answered" : "pending"));
    return { outcomes, done, position };
  }

  if (run.timerMode === "whole_quiz") {
    const deadline = wholeQuizDeadline(timedRun(run)) ?? Number.POSITIVE_INFINITY;
    const done = ended || finishedAt !== null || at >= deadline;
    // Questions left blank when the clock ran out "ran out of time"; blanks handed in early, or
    // when the tutor ended the quiz before time was up, were simply not answered.
    const stoppedAt = finishedAt?.getTime() ?? at;
    const unanswered: QuestionOutcome = !done ? "pending" : stoppedAt >= deadline ? "timed-out" : "not-answered";
    return { outcomes: range.map((index) => answeredOutcome(index) ?? unanswered), done, position: null };
  }

  // No timer: the tutor moves everyone along; marks are final when the tutor ends the quiz.
  return {
    outcomes: range.map((index) => answeredOutcome(index) ?? (ended ? "not-answered" : "pending")),
    done: ended,
    position: null,
  };
}

function markFrom(outcomes: readonly QuestionOutcome[], questions: readonly QuizSnapshotQuestion[]) {
  return {
    correct: outcomes.filter((outcome) => outcome === "correct").length,
    total: outcomes.length,
    questions: outcomes.map((outcome, index) => ({ question: questions[index]?.question ?? "", outcome })),
  };
}

async function loadOwnProgress(runId: string, participantId: string) {
  const [answers, finish] = await Promise.all([
    prisma.quizAnswer.findMany({
      where: { runId, participantId },
      select: { questionIndex: true, selectedOptionIndex: true, isCorrect: true, submittedAt: true },
    }),
    prisma.quizRunFinish.findUnique({
      where: { runId_participantId: { runId, participantId } },
      select: { finishedAt: true },
    }),
  ]);
  return { answers, finishedAt: finish?.finishedAt ?? null };
}

export async function findActiveQuizRun(sessionId: string) {
  return prisma.quizRun.findFirst({
    where: { sessionId, status: { in: ["ready", "active"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: runSelect,
  });
}

/**
 * What one person in the class sees of the live quiz. Students see only their own answers and their
 * own mark. `lastRun` is the quiz that ended most recently, so its results can still be shown.
 */
export async function getPublicQuizState(
  sessionId: string,
  participant: { id: string; classRole: string },
) {
  const now = Date.now();
  let run = await findActiveQuizRun(sessionId);
  let autoEnded = false;
  if (run) {
    const settled = await settleRun(run, readSnapshot(run.questionsSnapshot).length, now);
    run = settled.run;
    autoEnded = settled.ended;
  }

  if (!run || run.status === "ended") {
    const last = run ?? await prisma.quizRun.findFirst({
      where: { sessionId, status: "ended", endedAt: { gte: new Date(now - RECENT_RESULT_MS) } },
      orderBy: [{ endedAt: "desc" }, { id: "desc" }],
      select: runSelect,
    });
    return {
      serverNow: now,
      autoEnded,
      runId: run?.id ?? null,
      run: null,
      lastRun: last ? await describeEndedRun(last, participant, now) : null,
    };
  }

  return {
    serverNow: now,
    autoEnded,
    runId: run.id,
    run: await describeLiveRun(run, participant, now),
    lastRun: null,
  };
}

async function describeLiveRun(run: RunRow, participant: { id: string; classRole: string }, now: number) {
  const questions = readSnapshot(run.questionsSnapshot);
  const answering = isAnsweringRole(participant.classRole);
  const own = answering ? await loadOwnProgress(run.id, participant.id) : { answers: [], finishedAt: null };
  const myAnswers = own.answers.map(({ questionIndex, selectedOptionIndex }) => ({ questionIndex, selectedOptionIndex }));
  const base = {
    id: run.id,
    title: run.title,
    status: run.status,
    questionCount: questions.length,
    showResults: run.showResults,
    timer: timerInfo(run),
    myAnswers,
  };
  const publicQuestion = (index: number) => {
    const question = questions[index];
    return question ? { question: question.question, options: question.options } : null;
  };

  if (run.timerMode === "none" || run.status === "ready") {
    const activeQuestion = run.status === "active" ? questions[run.currentQuestion] : undefined;
    return {
      ...base,
      currentQuestion: run.currentQuestion,
      question: activeQuestion
        ? {
            question: activeQuestion.question,
            options: activeQuestion.options,
            ...(run.showResults
              ? { answerIndex: activeQuestion.answerIndex, explanation: activeQuestion.explanation }
              : {}),
          }
        : null,
      position: null,
      questions: null,
      finished: false,
      myResult: null,
    };
  }

  // Tutors and observers do not take a timed quiz; the tutor follows it in the results.
  if (!answering) {
    return { ...base, currentQuestion: 0, question: null, position: null, questions: null, finished: false, myResult: null };
  }

  const evaluation = evaluateStudent(run, questions.length, own.answers, own.finishedAt, now);
  const myResult = evaluation.done ? markFrom(evaluation.outcomes, questions) : null;

  if (run.timerMode === "per_question") {
    const position = evaluation.position;
    const index = position && position.kind !== "finished" ? position.questionIndex : 0;
    return {
      ...base,
      currentQuestion: index,
      question: position && position.kind !== "finished" ? publicQuestion(index) : null,
      position,
      questions: null,
      finished: evaluation.done,
      myResult,
    };
  }

  // Whole quiz: every question at once, so students can move between them.
  return {
    ...base,
    currentQuestion: 0,
    question: null,
    position: null,
    questions: questions.map((_, index) => publicQuestion(index)),
    finished: evaluation.done,
    myResult,
  };
}

async function describeEndedRun(run: RunRow, participant: { id: string; classRole: string }, now: number) {
  const questions = readSnapshot(run.questionsSnapshot);
  let myResult = null;
  if (isAnsweringRole(participant.classRole)) {
    const own = await loadOwnProgress(run.id, participant.id);
    myResult = markFrom(evaluateStudent(run, questions.length, own.answers, own.finishedAt, now).outcomes, questions);
  }
  return {
    id: run.id,
    title: run.title,
    timerMode: run.timerMode,
    questionCount: questions.length,
    endedAt: run.endedAt?.getTime() ?? null,
    myResult,
  };
}

export async function submitQuizAnswer(input: {
  sessionId: string;
  runId: string;
  questionIndex: number;
  selectedOptionIndex: number;
  participant: { id: string; classRole: string };
}) {
  if (input.participant.classRole === "observer") {
    throw new QuizServiceError(403, "Observers can watch but cannot answer.");
  }
  if (!isAnsweringRole(input.participant.classRole)) {
    throw new QuizServiceError(403, "Only students and guests can answer this quiz.");
  }

  const found = await prisma.quizRun.findFirst({
    where: { id: input.runId, sessionId: input.sessionId, status: "active" },
    select: runSelect,
  });
  if (!found) {
    throw new QuizServiceError(409, "This quiz is no longer open.");
  }
  const now = Date.now();
  const questions = readSnapshot(found.questionsSnapshot);
  const { run } = await settleRun(found, questions.length, now);
  if (run.status !== "active") {
    throw new QuizServiceError(409, "Time is up for this quiz.");
  }
  const question = questions[input.questionIndex];
  if (!question || input.selectedOptionIndex < 0 || input.selectedOptionIndex > 3) {
    throw new QuizServiceError(400, "Choose one of the available answers.");
  }
  const isCorrect = input.selectedOptionIndex === question.answerIndex;
  const submittedAt = new Date(now);

  if (run.timerMode === "whole_quiz") {
    const deadline = wholeQuizDeadline(timedRun(run));
    if (deadline !== null && now > deadline + ANSWER_GRACE_MS) {
      throw new QuizServiceError(409, "Time is up for this quiz.");
    }
    const own = await loadOwnProgress(run.id, input.participant.id);
    if (own.finishedAt) {
      throw new QuizServiceError(409, "You have already handed in this quiz.");
    }
    // Until time is up, a student may change an answer.
    return prisma.quizAnswer.upsert({
      where: {
        runId_questionIndex_participantId: {
          runId: run.id,
          questionIndex: input.questionIndex,
          participantId: input.participant.id,
        },
      },
      create: {
        runId: run.id,
        participantId: input.participant.id,
        questionIndex: input.questionIndex,
        selectedOptionIndex: input.selectedOptionIndex,
        isCorrect,
        submittedAt,
      },
      update: { selectedOptionIndex: input.selectedOptionIndex, isCorrect, submittedAt },
      select: { questionIndex: true, selectedOptionIndex: true },
    });
  }

  if (run.timerMode === "per_question") {
    const own = await loadOwnProgress(run.id, input.participant.id);
    const { position } = perQuestionProgress(timedRun(run), questions.length, own.answers, now);
    const open =
      (position.kind === "answering" && position.questionIndex === input.questionIndex) ||
      // Sent just before the deadline on a slow connection.
      (position.kind === "time-up" &&
        position.questionIndex === input.questionIndex &&
        now <= position.nextStartsAt - TIME_UP_PAUSE_MS + ANSWER_GRACE_MS);
    if (!open) {
      throw new QuizServiceError(409, "Time is up for this question.");
    }
  } else if (run.currentQuestion !== input.questionIndex || run.showResults) {
    throw new QuizServiceError(409, "This question is no longer open.");
  }

  try {
    return await prisma.quizAnswer.create({
      data: {
        runId: run.id,
        participantId: input.participant.id,
        questionIndex: input.questionIndex,
        selectedOptionIndex: input.selectedOptionIndex,
        isCorrect,
        submittedAt,
      },
      select: { questionIndex: true, selectedOptionIndex: true },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new QuizServiceError(409, "You have already submitted an answer for this question.");
    }
    throw error;
  }
}

/** A student hands in a whole-quiz early: their answers lock and they see their mark. */
export async function finishQuizRun(input: {
  sessionId: string;
  runId: string;
  participant: { id: string; classRole: string };
}) {
  if (!isAnsweringRole(input.participant.classRole)) {
    throw new QuizServiceError(403, "Only students and guests can hand in this quiz.");
  }
  const run = await prisma.quizRun.findFirst({
    where: { id: input.runId, sessionId: input.sessionId, status: "active", timerMode: "whole_quiz" },
    select: { id: true },
  });
  if (!run) {
    throw new QuizServiceError(409, "This quiz is no longer open.");
  }
  await prisma.quizRunFinish.createMany({
    data: [{ runId: run.id, participantId: input.participant.id, finishedAt: new Date() }],
    skipDuplicates: true,
  });
  return { id: run.id };
}

/** Everything the tutor sees about a run: each question's answers, and each student's mark. */
export async function getQuizResults(sessionId: string, runId: string) {
  const found = await prisma.quizRun.findFirst({
    where: { id: runId, sessionId },
    select: {
      ...runSelect,
      session: {
        select: {
          participants: {
            where: {
              status: "admitted",
              classRole: { in: ["student", "guest"] },
            },
            select: { id: true, displayName: true, classRole: true, user: { select: { name: true } } },
          },
        },
      },
      finishes: { select: { participantId: true, finishedAt: true } },
      answers: {
        orderBy: [{ questionIndex: "asc" }, { submittedAt: "asc" }],
        select: {
          participantId: true,
          questionIndex: true,
          selectedOptionIndex: true,
          isCorrect: true,
          submittedAt: true,
          participant: {
            select: {
              displayName: true,
              classRole: true,
              user: { select: { name: true } },
            },
          },
        },
      },
    },
  });
  if (!found) return null;

  const now = Date.now();
  const questions = readSnapshot(found.questionsSnapshot);
  const { run } = await settleRun(found, questions.length, now);
  const nameOf = (person: { displayName: string | null; classRole: string; user: { name: string } | null }) =>
    person.user?.name ?? person.displayName ?? (person.classRole === "guest" ? "Guest" : "Participant");

  // Everyone in the class now, and anyone who answered and has since left.
  const students = new Map<string, string>();
  for (const person of found.session.participants) students.set(person.id, nameOf(person));
  for (const answer of found.answers) {
    if (!students.has(answer.participantId)) students.set(answer.participantId, nameOf(answer.participant));
  }
  const finishedAt = new Map(found.finishes.map((finish) => [finish.participantId, finish.finishedAt]));

  const scores = [...students].map(([participantId, displayName]) => {
    const answers = found.answers.filter((answer) => answer.participantId === participantId);
    const evaluation = evaluateStudent(run, questions.length, answers, finishedAt.get(participantId) ?? null, now);
    const count = (outcome: QuestionOutcome) => evaluation.outcomes.filter((value) => value === outcome).length;
    return {
      participantId,
      displayName,
      correct: count("correct"),
      wrong: count("wrong"),
      timedOut: count("timed-out"),
      notAnswered: count("not-answered"),
      total: questions.length,
      status: run.status === "ready"
        ? ("not-started" as const)
        : evaluation.done
          ? ("finished" as const)
          : ("in-progress" as const),
    };
  }).sort((a, b) => b.correct - a.correct || a.displayName.localeCompare(b.displayName));

  return {
    id: run.id,
    title: run.title,
    status: run.status,
    currentQuestion: run.currentQuestion,
    showResults: run.showResults,
    timer: timerInfo(run),
    answeredCount: new Set(found.answers.map((answer) => answer.participantId)).size,
    participantCount: found.session.participants.length,
    students: scores,
    questions: questions.map((question, questionIndex) => {
      const answers = found.answers.filter((answer) => answer.questionIndex === questionIndex);
      return {
        question: question.question,
        options: question.options,
        answerIndex: question.answerIndex,
        explanation: question.explanation,
        correctCount: answers.filter((answer) => answer.isCorrect).length,
        answeredCount: answers.length,
        answers: answers.map((answer) => ({
          displayName: nameOf(answer.participant),
          selectedOptionIndex: answer.selectedOptionIndex,
          isCorrect: answer.isCorrect,
          submittedAt: answer.submittedAt,
        })),
      };
    }),
  };
}

export async function updateQuizRun(
  sessionId: string,
  runId: string,
  action: "start" | "next" | "previous" | "show-results" | "hide-results" | "end",
  timer: TimerSettings = { mode: "none" },
) {
  const run = await prisma.quizRun.findFirst({
    where: { id: runId, sessionId, status: { in: ["ready", "active"] } },
    select: {
      id: true,
      status: true,
      currentQuestion: true,
      questionsSnapshot: true,
      timerMode: true,
    },
  });
  if (!run) throw new QuizServiceError(404, "The active quiz could not be found.");

  const questions = readSnapshot(run.questionsSnapshot);
  if (action === "start") {
    if (run.status !== "ready") {
      throw new QuizServiceError(409, "This quiz has already started.");
    }
    return prisma.quizRun.update({
      where: { id: run.id },
      data: {
        status: "active",
        startedAt: new Date(),
        currentQuestion: 0,
        timerMode: timer.mode,
        questionSeconds: timer.mode === "per_question" ? timer.questionSeconds : null,
        totalSeconds: timer.mode === "whole_quiz" ? timer.totalMinutes * 60 : null,
      },
      select: { id: true },
    });
  }
  if (action === "end") {
    return prisma.quizRun.update({
      where: { id: run.id },
      data: { status: "ended", endedAt: new Date() },
      select: { id: true },
    });
  }
  // A timed quiz moves on by itself, and marks come at the end.
  if (run.timerMode !== "none") {
    throw new QuizServiceError(409, "This quiz runs on a timer, so it moves on by itself.");
  }
  if (action === "next") {
    if (run.status !== "active" || run.currentQuestion >= questions.length - 1) {
      throw new QuizServiceError(409, "There are no more questions to show.");
    }
    return prisma.quizRun.update({
      where: { id: run.id },
      data: { currentQuestion: { increment: 1 }, showResults: false },
      select: { id: true },
    });
  }
  if (action === "previous") {
    if (run.status !== "active" || run.currentQuestion <= 0) {
      throw new QuizServiceError(409, "This is already the first question.");
    }
    return prisma.quizRun.update({
      where: { id: run.id },
      data: { currentQuestion: { decrement: 1 }, showResults: false },
      select: { id: true },
    });
  }
  if (run.status !== "active") {
    throw new QuizServiceError(409, "Results can only be changed during an active quiz.");
  }
  return prisma.quizRun.update({
    where: { id: run.id },
    data: { showResults: action === "show-results" },
    select: { id: true },
  });
}

export async function findQuizParticipant(
  request: FastifyRequest,
  sessionId: string,
) {
  const guestPayload = getGuestTokenPayload(request);
  if (guestPayload && guestPayload.guestSessionId !== sessionId) {
    throw new QuizServiceError(403, "Access not available.");
  }

  const participantId = getParticipantId(request);
  if (participantId) {
    return prisma.participant.findFirst({
      where: { id: participantId, sessionId, status: "admitted" },
      select: { id: true, classRole: true },
    });
  }

  const user = await getOptionalUser(request);
  if (!user) return null;
  return prisma.participant.findFirst({
    where: { sessionId, userId: user.id, status: "admitted" },
    orderBy: { joinedAt: "desc" },
    select: { id: true, classRole: true },
  });
}
