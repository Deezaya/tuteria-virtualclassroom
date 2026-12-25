import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { DataPacket_Kind, RoomServiceClient } from "livekit-server-sdk";
import { z } from "zod";
import { config } from "../../config.js";
import { prisma } from "../../db.js";
import { requireRoles } from "../../plugins/auth.js";
import { findManageableSpace } from "../spaces/service.js";
import { findSessionHost } from "../sessions/permissions.js";
import { emitSessionEvent } from "../join/events.js";
import {
  createSpaceQuiz,
  deleteSpaceQuiz,
  duplicateSpaceQuiz,
  loadQuizContext,
  finishQuizRun,
  getPublicQuizState,
  getQuizResults,
  launchSpaceQuiz,
  listSpaceQuizzes,
  QuizServiceError,
  quizInputSchema,
  saveDuplicatedQuiz,
  submitQuizAnswer,
  updateQuizRun,
  updateSpaceQuiz,
} from "./service.js";
import { launchSavedQuiz } from "../saved-quizzes/service.js";
import { listQuizRecords, quizRecordsQuerySchema } from "./records.js";
import { PER_QUESTION_SECONDS, WHOLE_QUIZ_MINUTES } from "./timing.js";

const spaceParams = z.object({ spaceId: z.string().uuid() });
const spaceQuizParams = z.object({
  spaceId: z.string().uuid(),
  quizId: z.string().uuid(),
});
const sessionParams = z.object({ sessionId: z.string().uuid() });
const sessionQuizParams = z.object({
  sessionId: z.string().uuid(),
  quizId: z.string().uuid(),
});
const sessionSavedQuizParams = z.object({
  sessionId: z.string().uuid(),
  savedQuizId: z.string().uuid(),
});
const sessionRunParams = z.object({
  sessionId: z.string().uuid(),
  runId: z.string().uuid(),
});
const timerSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("none") }),
  z.object({
    mode: z.literal("per_question"),
    questionSeconds: z.number().int().min(PER_QUESTION_SECONDS.min).max(PER_QUESTION_SECONDS.max),
  }),
  z.object({
    mode: z.literal("whole_quiz"),
    totalMinutes: z.number().int().min(WHOLE_QUIZ_MINUTES.min).max(WHOLE_QUIZ_MINUTES.max),
  }),
]);
const controlSchema = z.object({
  action: z.enum(["start", "next", "previous", "show-results", "hide-results", "end"]),
  /** How the quiz is timed; only read when starting it. */
  timer: timerSchema.optional(),
});
const answerSchema = z.object({
  questionIndex: z.number().int().min(0).max(49),
  selectedOptionIndex: z.number().int().min(0).max(3),
});

const liveKitRoomService = new RoomServiceClient(
  config.LIVEKIT_URL,
  config.LIVEKIT_API_KEY,
  config.LIVEKIT_API_SECRET,
);

/**
 * Tells everyone in the class the quiz changed. The event stream alone can be
 * slow to reach students, so the same message also goes over LiveKit, the
 * connection every student already has open for video and audio. Whichever
 * arrives first makes the student's screen update.
 */
function broadcastQuizChanged(
  sessionId: string,
  runId: string,
  log: FastifyRequest["log"],
): void {
  emitSessionEvent(sessionId, { type: "quiz-changed", runId });
  void (async () => {
    const breakoutRooms = await prisma.breakoutRoom.findMany({
      where: { sessionId },
      select: { id: true },
    });
    const payload = Buffer.from(JSON.stringify({ type: "quiz-changed", runId }));
    // A room that nobody is in yet does not exist, so a failed send is expected.
    await Promise.allSettled(
      [sessionId, ...breakoutRooms.map((room) => `${sessionId}:${room.id}`)].map((roomName) =>
        liveKitRoomService.sendData(roomName, payload, DataPacket_Kind.RELIABLE, {
          topic: "quiz",
        }),
      ),
    );
  })().catch((error: unknown) => {
    log.warn({ err: error }, "Could not send the quiz update over LiveKit.");
  });
}

function invalid(reply: FastifyReply, message = "Invalid quiz request.") {
  return reply.code(400).send({ message });
}

function serviceError(reply: FastifyReply, error: unknown) {
  if (error instanceof QuizServiceError) {
    return reply.code(error.statusCode).send({ message: error.message });
  }
  throw error;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/** The tutor or admin making the request (their place in this class), or null after replying 403. */
async function requireHost(
  request: FastifyRequest,
  reply: FastifyReply,
  sessionId: string,
): Promise<{ id: string } | null> {
  const host = await findSessionHost(request, sessionId);
  if (host) return host;
  reply.code(403).send({ message: "Only an admitted tutor or admin can manage the live quiz." });
  return null;
}

export const quizRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    "/spaces/:spaceId/quizzes",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceParams.safeParse(request.params);
      if (!params.success || !request.currentUser) return invalid(reply);
      const space = await findManageableSpace(request, reply, params.data.spaceId);
      if (!space) return;
      return { quizzes: await listSpaceQuizzes(space.id) };
    },
  );

  app.post(
    "/spaces/:spaceId/quizzes",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceParams.safeParse(request.params);
      const body = quizInputSchema.safeParse(request.body);
      if (!params.success || !body.success) return invalid(reply);
      if (!request.currentUser) return reply.code(401).send({ message: "Authentication required." });
      const space = await findManageableSpace(request, reply, params.data.spaceId);
      if (!space) return;
      return reply.code(201).send({
        quiz: await createSpaceQuiz(space.id, request.currentUser.id, body.data),
      });
    },
  );

  app.patch(
    "/spaces/:spaceId/quizzes/:quizId",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceQuizParams.safeParse(request.params);
      const body = quizInputSchema.safeParse(request.body);
      if (!params.success || !body.success) return invalid(reply);
      const space = await findManageableSpace(request, reply, params.data.spaceId);
      if (!space) return;
      const quiz = await updateSpaceQuiz(space.id, params.data.quizId, body.data);
      if (!quiz) return reply.code(404).send({ message: "Quiz not found." });
      return { quiz };
    },
  );

  app.post(
    "/spaces/:spaceId/quizzes/:quizId/duplicate",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceQuizParams.safeParse(request.params);
      if (!params.success || !request.currentUser) return invalid(reply);
      const space = await findManageableSpace(request, reply, params.data.spaceId);
      if (!space) return;
      const source = await duplicateSpaceQuiz(space.id, params.data.quizId);
      if (!source) return reply.code(404).send({ message: "Quiz not found." });
      const quiz = await saveDuplicatedQuiz(space.id, request.currentUser.id, source);
      return reply.code(201).send({ quiz });
    },
  );

  app.delete(
    "/spaces/:spaceId/quizzes/:quizId",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceQuizParams.safeParse(request.params);
      if (!params.success) return invalid(reply);
      const space = await findManageableSpace(request, reply, params.data.spaceId);
      if (!space) return;
      if (!(await deleteSpaceQuiz(space.id, params.data.quizId))) {
        return reply.code(404).send({ message: "Quiz not found." });
      }
      return { deleted: true };
    },
  );

  app.post(
    "/sessions/:sessionId/quizzes/:quizId/launch",
    async (request, reply) => {
      const params = sessionQuizParams.safeParse(request.params);
      if (!params.success) return invalid(reply);
      const host = await requireHost(request, reply, params.data.sessionId);
      if (!host) return;
      const session = await prisma.session.findUnique({
        where: { id: params.data.sessionId },
        select: { spaceId: true, endedAt: true },
      });
      if (!session || session.endedAt) {
        return reply.code(404).send({ message: "The active class session could not be found." });
      }
      try {
        const run = await launchSpaceQuiz(
          params.data.sessionId,
          params.data.quizId,
          session.spaceId,
          host.id,
        );
        broadcastQuizChanged(params.data.sessionId, run.id, request.log);
        return reply.code(201).send({ run });
      } catch (error) {
        if (isUniqueViolation(error)) {
          return reply.code(409).send({ message: "End the current quiz before launching another." });
        }
        return serviceError(reply, error);
      }
    },
  );

  // Launches a shared Library quiz in this class. Only tutors and admins who are
  // hosting the class can do this; the saved quiz itself is never changed.
  app.post(
    "/sessions/:sessionId/saved-quizzes/:savedQuizId/launch",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = sessionSavedQuizParams.safeParse(request.params);
      if (!params.success) return invalid(reply);
      const host = await requireHost(request, reply, params.data.sessionId);
      if (!host) return;
      try {
        const run = await launchSavedQuiz(params.data.sessionId, params.data.savedQuizId, host.id);
        broadcastQuizChanged(params.data.sessionId, run.id, request.log);
        return reply.code(201).send({ run });
      } catch (error) {
        if (isUniqueViolation(error)) {
          return reply.code(409).send({ message: "End the current quiz before launching another." });
        }
        return serviceError(reply, error);
      }
    },
  );

  app.get(
    "/sessions/:sessionId/quizzes/active",
    async (request, reply) => {
      const params = sessionParams.safeParse(request.params);
      if (!params.success) return invalid(reply);
      try {
        // 1 trip: who is asking, the live quiz and their own progress, side by side.
        const context = await loadQuizContext(request, params.data.sessionId, "live");
        if (!context.participant) return reply.code(401).send({ message: "Admitted participant required." });
        // +1 trip only when a timed student's next question is due (it is sent and its clock starts).
        const state = await getPublicQuizState(params.data.sessionId, context.participant, context);
        // The quiz's time just ran out: tell everyone, so every screen shows the results.
        if (state.autoEnded && state.runId) broadcastQuizChanged(params.data.sessionId, state.runId, request.log);
        return state;
      } catch (error) {
        return serviceError(reply, error);
      }
    },
  );

  app.post(
    "/sessions/:sessionId/quizzes/:runId/control",
    async (request, reply) => {
      const params = sessionRunParams.safeParse(request.params);
      const body = controlSchema.safeParse(request.body);
      if (!params.success || !body.success) return invalid(reply);
      if (!(await requireHost(request, reply, params.data.sessionId))) return;
      try {
        const run = await updateQuizRun(
          params.data.sessionId,
          params.data.runId,
          body.data.action,
          body.data.timer,
        );
        broadcastQuizChanged(params.data.sessionId, run.id, request.log);
        return { run };
      } catch (error) {
        return serviceError(reply, error);
      }
    },
  );

  // One request per answer: the reply carries what the student sees next (with a per-question timer,
  // the next question, its clock already running). 2 database trips: loading, then saving.
  app.post(
    "/sessions/:sessionId/quizzes/:runId/answers",
    async (request, reply) => {
      // Timed answers are judged by when they arrived, before any (possibly slow) database work.
      const receivedAt = Date.now();
      const params = sessionRunParams.safeParse(request.params);
      const body = answerSchema.safeParse(request.body);
      if (!params.success || !body.success) return invalid(reply);
      try {
        const context = await loadQuizContext(request, params.data.sessionId, { runId: params.data.runId });
        if (!context.participant) return reply.code(401).send({ message: "Admitted participant required." });
        const result = await submitQuizAnswer({
          participant: context.participant,
          run: context.run,
          progress: context.progress,
          questionIndex: body.data.questionIndex,
          selectedOptionIndex: body.data.selectedOptionIndex,
          receivedAt,
        });
        // The pick goes straight to tutors' live results (the event stream sends it to tutors and
        // admins only), so they see it at once without asking the server.
        emitSessionEvent(params.data.sessionId, {
          type: "quiz-answered",
          runId: params.data.runId,
          answer: result.tutorEvent,
        });
        return reply.code(201).send(result.reply);
      } catch (error) {
        return serviceError(reply, error);
      }
    },
  );

  app.post(
    "/sessions/:sessionId/quizzes/:runId/finish",
    async (request, reply) => {
      const params = sessionRunParams.safeParse(request.params);
      if (!params.success) return invalid(reply);
      try {
        const context = await loadQuizContext(request, params.data.sessionId, { runId: params.data.runId });
        if (!context.participant) return reply.code(401).send({ message: "Admitted participant required." });
        // One request: the reply carries the student's mark. 2 trips: loading, then saving.
        const finished = await finishQuizRun({
          participant: context.participant,
          run: context.run,
          progress: context.progress,
        });
        // Only the tutor's results change (a hand-in has no pick: tutors ask for their results again).
        emitSessionEvent(params.data.sessionId, { type: "quiz-answered", runId: finished.id, answer: null });
        return { finished: true, state: finished.state };
      } catch (error) {
        return serviceError(reply, error);
      }
    },
  );

  app.get(
    "/sessions/:sessionId/quizzes/:runId/results",
    async (request, reply) => {
      const params = sessionRunParams.safeParse(request.params);
      if (!params.success) return invalid(reply);
      if (!(await requireHost(request, reply, params.data.sessionId))) return;
      const results = await getQuizResults(params.data.sessionId, params.data.runId);
      if (!results) return reply.code(404).send({ message: "Quiz run not found." });
      return { results };
    },
  );

  // Quiz records for the admin pages: admins see every space, tutors their own spaces.
  app.get(
    "/quiz-records",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const query = quizRecordsQuerySchema.safeParse(request.query);
      if (!query.success) return invalid(reply, "Invalid quiz records filter.");
      if (!request.currentUser) return reply.code(401).send({ message: "Authentication required" });
      return listQuizRecords(request.currentUser, query.data);
    },
  );
};
