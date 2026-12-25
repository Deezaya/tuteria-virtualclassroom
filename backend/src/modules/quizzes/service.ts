import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma } from "../../db.js";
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

export const questionSnapshotSchema = z.array(z.object({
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
  });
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
    },
    select: { id: true, sessionId: true },
  });
}

export async function findActiveQuizRun(sessionId: string) {
  return prisma.quizRun.findFirst({
    where: { sessionId, status: { in: ["ready", "active"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      title: true,
      questionsSnapshot: true,
      status: true,
      currentQuestion: true,
      showResults: true,
    },
  });
}

export async function getPublicQuizState(
  sessionId: string,
  participant: { id: string; classRole: string },
) {
  const run = await findActiveQuizRun(sessionId);
  if (!run) return { run: null };

  const questions = readSnapshot(run.questionsSnapshot);
  const myAnswers = participant.classRole === "student" || participant.classRole === "guest"
    ? await prisma.quizAnswer.findMany({
        where: { runId: run.id, participantId: participant.id },
        select: { questionIndex: true, selectedOptionIndex: true },
      })
    : [];
  const activeQuestion = run.status === "active"
    ? questions[run.currentQuestion]
    : undefined;

  return {
    run: {
      id: run.id,
      title: run.title,
      status: run.status,
      currentQuestion: run.currentQuestion,
      questionCount: questions.length,
      showResults: run.showResults,
      question: activeQuestion
        ? {
            question: activeQuestion.question,
            options: activeQuestion.options,
            ...(run.showResults
              ? {
                  answerIndex: activeQuestion.answerIndex,
                  explanation: activeQuestion.explanation,
                }
              : {}),
          }
        : null,
      myAnswers,
    },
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
  if (input.participant.classRole !== "student" && input.participant.classRole !== "guest") {
    throw new QuizServiceError(403, "Only students and guests can answer this quiz.");
  }

  const run = await prisma.quizRun.findFirst({
    where: {
      id: input.runId,
      sessionId: input.sessionId,
      status: "active",
      currentQuestion: input.questionIndex,
      showResults: false,
    },
    select: { id: true, questionsSnapshot: true },
  });
  if (!run) {
    throw new QuizServiceError(409, "This question is no longer open.");
  }
  const questions = readSnapshot(run.questionsSnapshot);
  const question = questions[input.questionIndex];
  if (!question || input.selectedOptionIndex < 0 || input.selectedOptionIndex > 3) {
    throw new QuizServiceError(400, "Choose one of the available answers.");
  }

  try {
    const answer = await prisma.quizAnswer.create({
      data: {
        runId: run.id,
        participantId: input.participant.id,
        questionIndex: input.questionIndex,
        selectedOptionIndex: input.selectedOptionIndex,
        isCorrect: input.selectedOptionIndex === question.answerIndex,
      },
      select: { questionIndex: true, selectedOptionIndex: true },
    });
    return answer;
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

export async function getQuizResults(sessionId: string, runId: string) {
  const run = await prisma.quizRun.findFirst({
    where: { id: runId, sessionId },
    select: {
      id: true,
      title: true,
      status: true,
      currentQuestion: true,
      showResults: true,
      questionsSnapshot: true,
      createdAt: true,
      startedAt: true,
      endedAt: true,
      session: {
        select: {
          participants: {
            where: {
              status: "admitted",
              classRole: { in: ["student", "guest"] },
            },
            select: { id: true, displayName: true, classRole: true },
          },
        },
      },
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
  if (!run) return null;

  const questions = readSnapshot(run.questionsSnapshot);

  // One row per student: everyone admitted now, plus anyone who answered and has since left.
  // Score and completion time come from the answers already loaded above (no extra query).
  type StudentRow = {
    participantId: string;
    displayName: string;
    score: number;
    answeredCount: number;
    lastAnsweredAt: Date | null;
  };
  const students = new Map<string, StudentRow>();
  for (const participant of run.session.participants) {
    students.set(participant.id, {
      participantId: participant.id,
      displayName: participant.displayName ??
        (participant.classRole === "guest" ? "Guest" : "Participant"),
      score: 0,
      answeredCount: 0,
      lastAnsweredAt: null,
    });
  }
  for (const answer of run.answers) {
    const student = students.get(answer.participantId) ?? {
      participantId: answer.participantId,
      displayName: answer.participant.user?.name ??
        answer.participant.displayName ??
        (answer.participant.classRole === "guest" ? "Guest" : "Participant"),
      score: 0,
      answeredCount: 0,
      lastAnsweredAt: null,
    };
    student.answeredCount += 1;
    if (answer.isCorrect) student.score += 1;
    if (!student.lastAnsweredAt || answer.submittedAt > student.lastAnsweredAt) {
      student.lastAnsweredAt = answer.submittedAt;
    }
    students.set(answer.participantId, student);
  }

  return {
    id: run.id,
    title: run.title,
    status: run.status,
    currentQuestion: run.currentQuestion,
    showResults: run.showResults,
    // When the quiz was issued (launched), started and ended.
    issuedAt: run.createdAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    questionCount: questions.length,
    students: [...students.values()]
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map(({ lastAnsweredAt, ...student }) => ({
        ...student,
        // Finished = answered every question; the time is their last answer.
        completedAt: student.answeredCount >= questions.length ? lastAnsweredAt : null,
      })),
    answeredCount: new Set(run.answers.map((answer) => answer.participantId)).size,
    participantCount: run.session.participants.length,
    questions: questions.map((question, questionIndex) => {
      const answers = run.answers.filter((answer) => answer.questionIndex === questionIndex);
      return {
        question: question.question,
        options: question.options,
        answerIndex: question.answerIndex,
        explanation: question.explanation,
        correctCount: answers.filter((answer) => answer.isCorrect).length,
        answeredCount: answers.length,
        answers: answers.map((answer) => ({
          displayName: answer.participant.user?.name ??
            answer.participant.displayName ??
            (answer.participant.classRole === "guest" ? "Guest" : "Participant"),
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
) {
  const run = await prisma.quizRun.findFirst({
    where: { id: runId, sessionId, status: { in: ["ready", "active"] } },
    select: {
      id: true,
      status: true,
      currentQuestion: true,
      questionsSnapshot: true,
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
      data: { status: "active", startedAt: new Date(), currentQuestion: 0 },
      select: { id: true },
    });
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
  if (action === "show-results" || action === "hide-results") {
    if (run.status !== "active") {
      throw new QuizServiceError(409, "Results can only be changed during an active quiz.");
    }
    return prisma.quizRun.update({
      where: { id: run.id },
      data: { showResults: action === "show-results" },
      select: { id: true },
    });
  }

  return prisma.quizRun.update({
    where: { id: run.id },
    data: { status: "ended", endedAt: new Date() },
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
