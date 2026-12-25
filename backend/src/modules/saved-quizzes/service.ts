import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "../../db.js";
import {
  questionSnapshotSchema,
  QuizServiceError,
  type quizInputSchema,
} from "../quizzes/service.js";

type SavedQuizInput = z.infer<typeof quizInputSchema>;

/** What the Library list needs: no questions, so the list stays small on slow networks. */
const summarySelect = {
  id: true,
  title: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
  _count: { select: { questions: true } },
} satisfies Prisma.SavedQuizSelect;

const questionSelect = {
  id: true,
  position: true,
  question: true,
  options: true,
  answerIndex: true,
  explanation: true,
} satisfies Prisma.SavedQuizQuestionSelect;

type SummaryRow = Prisma.SavedQuizGetPayload<{ select: typeof summarySelect }>;

function toSummary(row: SummaryRow) {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdBy: row.createdBy,
    questionCount: row._count.questions,
  };
}

function questionRows(input: SavedQuizInput) {
  return input.questions.map((question, position) => ({
    position,
    question: question.question,
    options: question.options,
    answerIndex: question.answerIndex,
    explanation: question.explanation?.trim() || null,
  }));
}

function isNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";
}

/** Every saved quiz, newest first. One database trip. */
export async function listSavedQuizzes() {
  const rows = await prisma.savedQuiz.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: summarySelect,
  });
  return rows.map(toSummary);
}

/** One saved quiz with its questions in order. One database trip. */
export async function getSavedQuiz(id: string) {
  const row = await prisma.savedQuiz.findUnique({
    where: { id },
    select: {
      ...summarySelect,
      questions: { orderBy: { position: "asc" }, select: questionSelect },
    },
  });
  if (!row) return null;
  return { ...toSummary(row), questions: row.questions };
}

export async function createSavedQuiz(userId: string, input: SavedQuizInput) {
  const row = await prisma.savedQuiz.create({
    data: {
      title: input.title,
      createdById: userId,
      questions: { create: questionRows(input) },
    },
    select: summarySelect,
  });
  return toSummary(row);
}

/**
 * Replaces the title and the whole question list. Runs already launched keep
 * their own snapshot, so this never changes a live quiz or past results.
 */
export async function updateSavedQuiz(id: string, input: SavedQuizInput) {
  try {
    const [, row] = await prisma.$transaction([
      prisma.savedQuizQuestion.deleteMany({ where: { savedQuizId: id } }),
      prisma.savedQuiz.update({
        where: { id },
        data: {
          title: input.title,
          questions: { create: questionRows(input) },
        },
        select: summarySelect,
      }),
    ]);
    return toSummary(row);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Deletes the template only. Runs made from it keep their snapshot and answers. */
export async function deleteSavedQuiz(id: string): Promise<boolean> {
  const result = await prisma.savedQuiz.deleteMany({ where: { id } });
  return result.count > 0;
}

/**
 * Starts a live quiz in a class from a saved quiz. The questions are copied into
 * the run, and the saved quiz is not changed, so it can be launched again later.
 * The reads run in parallel: one round trip, then the insert.
 */
export async function launchSavedQuiz(
  sessionId: string,
  savedQuizId: string,
  /** The host's place in this class, shown as "launched by" on the Quiz results page. */
  launchedById: string,
) {
  const [session, source, openRun] = await Promise.all([
    prisma.session.findUnique({
      where: { id: sessionId },
      select: { endedAt: true },
    }),
    prisma.savedQuiz.findUnique({
      where: { id: savedQuizId },
      select: {
        title: true,
        questions: {
          orderBy: { position: "asc" },
          select: { question: true, options: true, answerIndex: true, explanation: true },
        },
      },
    }),
    prisma.quizRun.findFirst({
      where: { sessionId, status: { in: ["ready", "active"] } },
      select: { id: true },
    }),
  ]);

  if (!session || session.endedAt) {
    throw new QuizServiceError(404, "The active class session could not be found.");
  }
  if (!source) {
    throw new QuizServiceError(404, "This quiz is no longer in the Library.");
  }
  if (source.questions.length === 0) {
    throw new QuizServiceError(400, "Add at least one question before launching this quiz.");
  }
  if (openRun) {
    throw new QuizServiceError(409, "End the current quiz before launching another.");
  }

  const snapshot = questionSnapshotSchema.safeParse(source.questions);
  if (!snapshot.success) {
    throw new Error("Saved quiz question data is invalid.");
  }

  return prisma.quizRun.create({
    data: {
      sessionId,
      title: source.title,
      questionsSnapshot: snapshot.data,
      status: "ready",
      launchedById,
    },
    select: { id: true, sessionId: true },
  });
}
