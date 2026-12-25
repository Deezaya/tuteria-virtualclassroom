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
  findQuizParticipant,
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
const controlSchema = z.object({
  action: z.enum(["start", "next", "previous", "show-results", "hide-results", "end"]),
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

async function requireHost(
  request: FastifyRequest,
  reply: FastifyReply,
  sessionId: string,
): Promise<boolean> {
  if (await findSessionHost(request, sessionId)) return true;
  reply.code(403).send({ message: "Only an admitted tutor or admin can manage the live quiz." });
  return false;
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
      if (!(await requireHost(request, reply, params.data.sessionId))) return;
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
      if (!(await requireHost(request, reply, params.data.sessionId))) return;
      try {
        const run = await launchSavedQuiz(params.data.sessionId, params.data.savedQuizId);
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
      let participant;
      try {
        participant = await findQuizParticipant(request, params.data.sessionId);
      } catch (error) {
        return serviceError(reply, error);
      }
      if (!participant) return reply.code(401).send({ message: "Admitted participant required." });
      return getPublicQuizState(params.data.sessionId, participant);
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
        );
        broadcastQuizChanged(params.data.sessionId, run.id, request.log);
        return { run };
      } catch (error) {
        return serviceError(reply, error);
      }
    },
  );

  app.post(
    "/sessions/:sessionId/quizzes/:runId/answers",
    async (request, reply) => {
      const params = sessionRunParams.safeParse(request.params);
      const body = answerSchema.safeParse(request.body);
      if (!params.success || !body.success) return invalid(reply);
      let participant;
      try {
        participant = await findQuizParticipant(request, params.data.sessionId);
      } catch (error) {
        return serviceError(reply, error);
      }
      if (!participant) return reply.code(401).send({ message: "Admitted participant required." });
      try {
        const answer = await submitQuizAnswer({
          sessionId: params.data.sessionId,
          runId: params.data.runId,
          questionIndex: body.data.questionIndex,
          selectedOptionIndex: body.data.selectedOptionIndex,
          participant,
        });
        emitSessionEvent(params.data.sessionId, {
          type: "quiz-changed",
          runId: params.data.runId,
        });
        return reply.code(201).send({ answer });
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
};
