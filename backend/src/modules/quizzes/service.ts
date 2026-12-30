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
  type OpenTime,
  type PerQuestionPosition,
  type TimedRun,
} from "./timing.js";
import type { QuizAnswerEvent } from "../join/events.js";
import {
  getGuestTokenPayload,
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
export type QuizSnapshotQuestion = z.infer<typeof questionSnapshotSchema>[number];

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

export function readSnapshot(value: unknown): QuizSnapshotQuestion[] {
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

export const runSelect = {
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

export type RunRow = Prisma.QuizRunGetPayload<{ select: typeof runSelect }>;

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
export function evaluateStudent(
  run: RunRow,
  questionCount: number,
  { answers, opens, finishedAt }: StudentProgress,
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
    const { position, timedOut } = perQuestionProgress(timedRun(run), questionCount, answers, opens, at);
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

/** One student's answers, when each question was sent to them, and when they handed in (if early). */
export type StudentProgress = {
  answers: AnswerRow[];
  opens: OpenTime[];
  finishedAt: Date | null;
};

const NO_PROGRESS: StudentProgress = { answers: [], opens: [], finishedAt: null };

/**
 * When a student completed a quiz: when they handed it in (whole-quiz timer), otherwise when they
 * answered its last question. Null if they have not answered every question. Used by the live
 * quiz panel and the Quiz results page, so both show the same time.
 */
export function completionTime(
  progress: { answers: ReadonlyArray<{ submittedAt: Date }>; finishedAt: Date | null },
  questionCount: number,
): Date | null {
  if (progress.finishedAt) return progress.finishedAt;
  if (progress.answers.length < questionCount) return null;
  return progress.answers.reduce<Date | null>(
    (latest, answer) => (!latest || answer.submittedAt > latest ? answer.submittedAt : latest),
    null,
  );
}

/** A student's progress rows, possibly for more than one run; see `progressFor`. */
type ProgressRows = {
  answers: Array<AnswerRow & { runId: string }>;
  opens: Array<OpenTime & { runId: string }>;
  finishes: Array<{ runId: string; finishedAt: Date }>;
};

/** One database trip: the three small lookups run side by side. */
async function loadProgressRows(participantId: string, run: Prisma.QuizRunWhereInput): Promise<ProgressRows> {
  const [answers, opens, finishes] = await Promise.all([
    prisma.quizAnswer.findMany({
      where: { participantId, run },
      select: { runId: true, questionIndex: true, selectedOptionIndex: true, isCorrect: true, submittedAt: true },
    }),
    prisma.quizQuestionOpen.findMany({
      where: { participantId, run },
      select: { runId: true, questionIndex: true, openedAt: true },
    }),
    prisma.quizRunFinish.findMany({
      where: { participantId, run },
      select: { runId: true, finishedAt: true },
    }),
  ]);
  return { answers, opens, finishes };
}

function progressFor(rows: ProgressRows, runId: string): StudentProgress {
  return {
    answers: rows.answers.filter((answer) => answer.runId === runId),
    opens: rows.opens.filter((open) => open.runId === runId),
    finishedAt: rows.finishes.find((finish) => finish.runId === runId)?.finishedAt ?? null,
  };
}

/** The quiz run a request is about: a given one, or whichever is live in the class. */
export type QuizRunTarget = { runId: string } | "live";

/** The person asking, with the name the tutor's results show for them. */
export type QuizAsker = { id: string; classRole: string; displayName: string };

export type QuizContext = {
  participant: QuizAsker | null;
  run: RunRow | null;
  /** The participant's own progress in `run` (empty for tutors and observers). */
  progress: StudentProgress;
};

const participantSelect = {
  id: true,
  classRole: true,
  displayName: true,
  user: { select: { name: true } },
} satisfies Prisma.ParticipantSelect;

/** How a person is named in quiz results. */
export function participantName(person: { displayName: string | null; classRole: string; user: { name: string } | null }) {
  return person.user?.name ?? person.displayName ?? (person.classRole === "guest" ? "Guest" : "Participant");
}

/**
 * Who is asking, the quiz run, and their own progress in it, in as few database trips as possible.
 *
 * Guests and anyone with a class cookie say who they are without the database, so checking them,
 * finding the run and loading their progress all happen at once: 1 trip. Someone signed in without
 * a class cookie must be found in the class first: 2 trips.
 */
export async function loadQuizContext(
  request: FastifyRequest,
  sessionId: string,
  target: QuizRunTarget,
): Promise<QuizContext> {
  const guestPayload = getGuestTokenPayload(request);
  if (guestPayload && guestPayload.guestSessionId !== sessionId) {
    throw new QuizServiceError(403, "Access not available.");
  }
  const runFilter: Prisma.QuizRunWhereInput = target === "live"
    ? { sessionId, status: { in: ["ready", "active"] } }
    : { id: target.runId, sessionId };
  const findRun = () => target === "live"
    ? findActiveQuizRun(sessionId)
    : prisma.quizRun.findFirst({ where: runFilter, select: runSelect });
  const withProgress = (
    found: Prisma.ParticipantGetPayload<{ select: typeof participantSelect }> | null,
    run: RunRow | null,
    rows: ProgressRows | null,
  ): QuizContext => {
    const participant = found
      ? { id: found.id, classRole: found.classRole, displayName: participantName(found) }
      : null;
    return {
      participant,
      run,
      progress: participant && run && rows && isAnsweringRole(participant.classRole) ? progressFor(rows, run.id) : NO_PROGRESS,
    };
  };

  const claimedId = getParticipantId(request);
  if (claimedId) {
    const [participant, run, rows] = await Promise.all([
      prisma.participant.findFirst({
        where: { id: claimedId, sessionId, status: "admitted" },
        select: participantSelect,
      }),
      findRun(),
      loadProgressRows(claimedId, runFilter),
    ]);
    return withProgress(participant, run, rows);
  }

  const userId = await verifiedUserId(request);
  if (!userId) return withProgress(null, null, null);
  const [participant, run] = await Promise.all([
    prisma.participant.findFirst({
      where: { sessionId, userId, status: "admitted" },
      orderBy: { joinedAt: "desc" },
      select: participantSelect,
    }),
    findRun(),
  ]);
  const rows = participant && run && isAnsweringRole(participant.classRole)
    ? await loadProgressRows(participant.id, { id: run.id })
    : null;
  return withProgress(participant, run, rows);
}

/** The signed-in user's id from their login cookie, without a database trip. */
async function verifiedUserId(request: FastifyRequest): Promise<string | null> {
  if (!request.cookies.token) return null;
  try {
    await request.jwtVerify();
  } catch {
    return null;
  }
  return request.user.sub || null;
}

/**
 * Per-question timer: if the student's next question is due, send it now and start its clock. Called
 * just before the answer goes back to the student, so the time it takes to reach them is as short as
 * possible. Returns the progress with the new question included.
 */
async function openDueQuestion(
  run: RunRow,
  questionCount: number,
  participantId: string,
  progress: StudentProgress,
): Promise<StudentProgress> {
  if (run.status !== "active" || run.timerMode !== "per_question") return progress;
  const now = Date.now();
  const { position } = perQuestionProgress(timedRun(run), questionCount, progress.answers, progress.opens, now);
  if (position.kind !== "to-open" || now < position.availableAt) return progress;
  const openedAt = new Date(now);
  const created = await prisma.quizQuestionOpen.createMany({
    data: [{ runId: run.id, participantId, questionIndex: position.questionIndex, openedAt }],
    skipDuplicates: true,
  });
  if (created.count > 0) {
    return { ...progress, opens: [...progress.opens, { questionIndex: position.questionIndex, openedAt }] };
  }
  // Another request from this student sent it a moment ago: use that time.
  return { ...progress, opens: await prisma.quizQuestionOpen.findMany({
    where: { runId: run.id, participantId },
    select: { questionIndex: true, openedAt: true },
  }) };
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
  context: Pick<QuizContext, "run" | "progress">,
) {
  const now = Date.now();
  let run = context.run;
  let autoEnded = false;
  if (run) {
    const settled = await settleRun(run, readSnapshot(run.questionsSnapshot).length, now);
    run = settled.run;
    autoEnded = settled.ended;
  }

  if (!run || run.status === "ended") {
    // The quiz that just ended was loaded with its progress already. Otherwise find the latest
    // recently ended quiz and this student's progress in it side by side: 1 trip.
    let last = run;
    let progress = run ? context.progress : NO_PROGRESS;
    if (!last) {
      const recentlyEnded = {
        sessionId,
        status: "ended",
        endedAt: { gte: new Date(now - RECENT_RESULT_MS) },
      } satisfies Prisma.QuizRunWhereInput;
      const [found, rows] = await Promise.all([
        prisma.quizRun.findFirst({
          where: recentlyEnded,
          orderBy: [{ endedAt: "desc" }, { id: "desc" }],
          select: runSelect,
        }),
        isAnsweringRole(participant.classRole) ? loadProgressRows(participant.id, recentlyEnded) : null,
      ]);
      last = found;
      progress = found && rows ? progressFor(rows, found.id) : NO_PROGRESS;
    }
    const lastRun = last ? describeEndedRun(last, participant, progress, now) : null;
    return { serverNow: Date.now(), autoEnded, runId: run?.id ?? null, run: null, lastRun };
  }

  return liveState(run, participant, context.progress, now, autoEnded);
}

/** The reply for someone in a live run. May send a timed student their next question (1 trip). */
async function liveState(
  run: RunRow,
  participant: { id: string; classRole: string },
  progress: StudentProgress,
  now: number,
  autoEnded = false,
) {
  const live = await describeLiveRun(run, participant, progress, now);
  // Stamped as late as possible: the database work above can take seconds on a slow connection,
  // and screens line their countdowns up with this time.
  return { serverNow: Date.now(), autoEnded, runId: run.id, run: live, lastRun: null };
}

async function describeLiveRun(
  run: RunRow,
  participant: { id: string; classRole: string },
  progress: StudentProgress,
  startedAt: number,
) {
  let now = startedAt;
  const questions = readSnapshot(run.questionsSnapshot);
  const answering = isAnsweringRole(participant.classRole);
  let own = answering ? progress : NO_PROGRESS;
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

  if (run.timerMode === "per_question") {
    // The last database step before answering, so the question's clock starts as close as possible
    // to when the student sees it.
    own = await openDueQuestion(run, questions.length, participant.id, own);
    now = Date.now();
  }
  const evaluation = evaluateStudent(run, questions.length, own, now);
  const myResult = evaluation.done ? markFrom(evaluation.outcomes, questions) : null;

  if (run.timerMode === "per_question") {
    const position = evaluation.position;
    const index = position && position.kind !== "finished" ? position.questionIndex : 0;
    // A question is shown only once it has been sent, so its clock is running.
    const showing = position?.kind === "answering" || position?.kind === "time-up";
    return {
      ...base,
      currentQuestion: index,
      question: showing ? publicQuestion(index) : null,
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

function describeEndedRun(
  run: RunRow,
  participant: { id: string; classRole: string },
  progress: StudentProgress,
  now: number,
) {
  const questions = readSnapshot(run.questionsSnapshot);
  const myResult = isAnsweringRole(participant.classRole)
    ? markFrom(evaluateStudent(run, questions.length, progress, now).outcomes, questions)
    : null;
  return {
    id: run.id,
    title: run.title,
    timerMode: run.timerMode,
    questionCount: questions.length,
    endedAt: run.endedAt?.getTime() ?? null,
    myResult,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

/**
 * A student answers. Saves the answer and replies with what the student sees next, so moving on is
 * one request. With a per-question timer the next question is sent in the same reply and its clock
 * starts now; it is saved in the same database trip as the answer.
 *
 * Database trips, after `loadQuizContext` (1 trip): saving (1 trip). Nothing else.
 */
export async function submitQuizAnswer(input: {
  participant: QuizAsker;
  run: RunRow | null;
  progress: StudentProgress;
  questionIndex: number;
  selectedOptionIndex: number;
  /** When the answer reached the server (milliseconds), before any database work. */
  receivedAt: number;
}) {
  if (input.participant.classRole === "observer") {
    throw new QuizServiceError(403, "Observers can watch but cannot answer.");
  }
  if (!isAnsweringRole(input.participant.classRole)) {
    throw new QuizServiceError(403, "Only students and guests can answer this quiz.");
  }
  if (!input.run || input.run.status !== "active") {
    throw new QuizServiceError(409, "This quiz is no longer open.");
  }
  // Judge the answer by when it arrived: the lookups before this point can take seconds on a slow
  // connection to the database, and must not count against the student.
  const now = input.receivedAt;
  const questions = readSnapshot(input.run.questionsSnapshot);
  const { run } = await settleRun(input.run, questions.length, now);
  if (run.status !== "active") {
    throw new QuizServiceError(409, "Time is up for this quiz.");
  }
  const question = questions[input.questionIndex];
  if (!question || input.selectedOptionIndex < 0 || input.selectedOptionIndex > 3) {
    throw new QuizServiceError(400, "Choose one of the available answers.");
  }
  const own = input.progress;
  const isCorrect = input.selectedOptionIndex === question.answerIndex;
  const submittedAt = new Date(now);
  const answerData = {
    runId: run.id,
    participantId: input.participant.id,
    questionIndex: input.questionIndex,
    selectedOptionIndex: input.selectedOptionIndex,
    isCorrect,
    submittedAt,
  };
  const saved: AnswerRow = { questionIndex: input.questionIndex, selectedOptionIndex: input.selectedOptionIndex, isCorrect, submittedAt };
  const withAnswer = (progress: StudentProgress): StudentProgress => ({
    ...progress,
    answers: [...progress.answers.filter((answer) => answer.questionIndex !== input.questionIndex), saved],
  });
  const reply = async (progress: StudentProgress) => ({
    /** For the student. Never says whether they were right: that waits for their mark. */
    reply: {
      answer: { questionIndex: input.questionIndex, selectedOptionIndex: input.selectedOptionIndex },
      state: await liveState(run, input.participant, progress, Date.now()),
    },
    /** For the tutors' live results only. */
    tutorEvent: {
      participantId: input.participant.id,
      displayName: input.participant.displayName,
      questionIndex: input.questionIndex,
      selectedOptionIndex: input.selectedOptionIndex,
      isCorrect,
      submittedAt: submittedAt.toISOString(),
    } satisfies QuizAnswerEvent,
  });

  if (run.timerMode === "whole_quiz") {
    const deadline = wholeQuizDeadline(timedRun(run));
    if (deadline !== null && now > deadline + ANSWER_GRACE_MS) {
      throw new QuizServiceError(409, "Time is up for this quiz.");
    }
    if (own.finishedAt) {
      throw new QuizServiceError(409, "You have already handed in this quiz.");
    }
    // Until time is up, a student may change an answer.
    await prisma.quizAnswer.upsert({
      where: {
        runId_questionIndex_participantId: {
          runId: run.id,
          questionIndex: input.questionIndex,
          participantId: input.participant.id,
        },
      },
      create: answerData,
      update: { selectedOptionIndex: input.selectedOptionIndex, isCorrect, submittedAt },
      select: { questionIndex: true },
    });
    return reply(withAnswer(own));
  }

  if (run.timerMode === "per_question") {
    const { position } = perQuestionProgress(timedRun(run), questions.length, own.answers, own.opens, now);
    const open =
      (position.kind === "answering" && position.questionIndex === input.questionIndex) ||
      // Sent just before the deadline on a slow connection.
      (position.kind === "time-up" &&
        position.questionIndex === input.questionIndex &&
        now <= position.nextStartsAt - TIME_UP_PAUSE_MS + ANSWER_GRACE_MS);
    if (!open) {
      throw new QuizServiceError(409, "Time is up for this question.");
    }

    // Answering moves the student straight on: save the answer and send the next question together.
    const nextIndex = input.questionIndex + 1;
    const nextOpen = nextIndex < questions.length ? { questionIndex: nextIndex, openedAt: new Date() } : null;
    const [answerResult, openResult] = await Promise.allSettled([
      prisma.quizAnswer.create({ data: answerData, select: { questionIndex: true } }),
      nextOpen
        ? prisma.quizQuestionOpen.createMany({
            data: [{ runId: run.id, participantId: input.participant.id, ...nextOpen }],
            skipDuplicates: true,
          })
        : Promise.resolve({ count: 0 }),
    ]);
    if (answerResult.status === "rejected") {
      // The next question must not start while this one is still unanswered: take it back.
      if (nextOpen && openResult.status === "fulfilled" && openResult.value.count > 0) {
        await prisma.quizQuestionOpen.deleteMany({
          where: { runId: run.id, participantId: input.participant.id, questionIndex: nextIndex },
        });
      }
      if (isUniqueViolation(answerResult.reason)) {
        throw new QuizServiceError(409, "You have already submitted an answer for this question.");
      }
      throw answerResult.reason;
    }
    if (openResult.status === "rejected") throw openResult.reason;
    const opened = nextOpen && openResult.value.count > 0 ? [nextOpen] : [];
    return reply({ ...withAnswer(own), opens: [...own.opens, ...opened] });
  }

  if (run.currentQuestion !== input.questionIndex || run.showResults) {
    throw new QuizServiceError(409, "This question is no longer open.");
  }
  try {
    await prisma.quizAnswer.create({ data: answerData, select: { questionIndex: true } });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new QuizServiceError(409, "You have already submitted an answer for this question.");
    }
    throw error;
  }
  return reply(withAnswer(own));
}

/**
 * A student hands in a whole-quiz early: their answers lock, and the reply carries their mark, so
 * handing in is one request. Database trips, after `loadQuizContext` (1 trip): saving (1 trip).
 */
export async function finishQuizRun(input: {
  participant: QuizAsker;
  run: RunRow | null;
  progress: StudentProgress;
}) {
  if (!isAnsweringRole(input.participant.classRole)) {
    throw new QuizServiceError(403, "Only students and guests can hand in this quiz.");
  }
  const run = input.run;
  if (!run || run.status !== "active" || run.timerMode !== "whole_quiz") {
    throw new QuizServiceError(409, "This quiz is no longer open.");
  }
  const finishedAt = input.progress.finishedAt ?? new Date();
  await prisma.quizRunFinish.createMany({
    data: [{ runId: run.id, participantId: input.participant.id, finishedAt }],
    skipDuplicates: true,
  });
  return {
    id: run.id,
    state: await liveState(run, input.participant, { ...input.progress, finishedAt }, Date.now()),
  };
}

/** Everything the tutor sees about a run: each question's answers, and each student's mark. */
export async function getQuizResults(sessionId: string, runId: string) {
  const found = await prisma.quizRun.findFirst({
    where: { id: runId, sessionId },
    select: {
      ...runSelect,
      // When the quiz was issued (launched) in the class.
      createdAt: true,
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
      questionOpens: { select: { participantId: true, questionIndex: true, openedAt: true } },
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
  const nameOf = participantName;

  // Everyone in the class now, and anyone who answered and has since left.
  const students = new Map<string, string>();
  for (const person of found.session.participants) students.set(person.id, nameOf(person));
  for (const answer of found.answers) {
    if (!students.has(answer.participantId)) students.set(answer.participantId, nameOf(answer.participant));
  }
  const finishedAt = new Map(found.finishes.map((finish) => [finish.participantId, finish.finishedAt]));

  const scores = [...students].map(([participantId, displayName]) => {
    const evaluation = evaluateStudent(run, questions.length, {
      answers: found.answers.filter((answer) => answer.participantId === participantId),
      opens: found.questionOpens.filter((open) => open.participantId === participantId),
      finishedAt: finishedAt.get(participantId) ?? null,
    }, now);
    const count = (outcome: QuestionOutcome) => evaluation.outcomes.filter((value) => value === outcome).length;
    const answers = found.answers.filter((answer) => answer.participantId === participantId);
    return {
      participantId,
      displayName,
      answeredCount: answers.length,
      // Completed = handed in (whole-quiz timer) or answered every question; the time is when.
      completedAt: completionTime(
        { answers, finishedAt: finishedAt.get(participantId) ?? null },
        questions.length,
      ),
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
    // When the quiz was issued (launched), started and ended.
    issuedAt: found.createdAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    questionCount: questions.length,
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
          participantId: answer.participantId,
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
