import type {
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { z } from "zod";
import { prisma } from "../../db.js";
import { authenticate } from "../../plugins/auth.js";
import { getGuestTokenPayload, getParticipantId } from "../join/service.js";
import {
  AiServiceError,
  consumeAiQuota,
  generateImage,
  generateLearningResource,
  generateQuiz,
} from "./service.js";

const learningResourceSchema = z.object({
  kind: z.enum(["lesson notes", "worksheet", "summary"]),
  topic: z.string().trim().min(1).max(1000),
  classLevel: z.string().trim().min(1).max(1000),
});

const quizRequestSchema = z.object({
  topic: z.string().trim().min(1).max(1000),
  questionCount: z.number().int().min(3).max(10),
  difficulty: z.enum(["easy", "medium", "hard"]),
});

const imageRequestSchema = z.object({
  description: z.string().trim().min(1).max(1000),
});

const requireAiHostRole: preHandlerHookHandler = async (request, reply) => {
  if (getGuestTokenPayload(request)) {
    await reply.code(403).send({ message: "AI tools are available to teachers and admins only." });
    return;
  }

  const participantId = getParticipantId(request);
  if (participantId) {
    const participant = await prisma.participant.findUnique({
      where: { id: participantId },
      select: { classRole: true },
    });
    if (participant?.classRole === "guest" || participant?.classRole === "observer") {
      await reply.code(403).send({ message: "AI tools are available to teachers and admins only." });
      return;
    }
  }

  await authenticate(request, reply);
  if (reply.sent) return;

  if (!request.currentUser || !["admin", "tutor"].includes(request.currentUser.role)) {
    await reply.code(403).send({ message: "AI tools are available to teachers and admins only." });
  }
};

function isWithinInputLimit(values: string[]): boolean {
  return values.reduce((total, value) => total + value.length, 0) <= 1000;
}

async function runAiRequest<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  type: string,
  action: () => Promise<T>,
): Promise<T | FastifyReply> {
  const userId = request.currentUser?.id;
  if (!userId) {
    return reply.code(403).send({ message: "AI tools are available to teachers and admins only." });
  }

  request.log.info({ type, userId }, "AI assistant request");
  const quota = consumeAiQuota(userId);
  if (!quota.allowed) {
    reply.header("Retry-After", String(quota.retryAfterSeconds));
    return reply.code(429).send({ message: quota.message });
  }

  try {
    return await action();
  } catch (error) {
    if (error instanceof AiServiceError) {
      // The reason stays in the server log only; the person sees the friendly message.
      request.log.warn({ type, status: error.statusCode, detail: error.detail }, "AI assistant request failed");
      return reply.code(error.statusCode).send({ message: error.message });
    }
    throw error;
  }
}

function invalidRequest(reply: FastifyReply, message: string): FastifyReply {
  return reply.code(400).send({ message });
}

export const aiRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    "/ai/learning-resource",
    { preHandler: requireAiHostRole },
    async (request, reply) => {
      const parsed = learningResourceSchema.safeParse(request.body);
      if (!parsed.success) {
        return invalidRequest(reply, "Enter a topic and class level to generate a learning resource.");
      }
      if (!isWithinInputLimit([parsed.data.kind, parsed.data.topic, parsed.data.classLevel])) {
        return invalidRequest(reply, "Your input must be 1000 characters or fewer.");
      }
      return runAiRequest(request, reply, "learning-resource", () =>
        generateLearningResource(parsed.data, request.log),
      );
    },
  );

  app.post(
    "/ai/quiz",
    { preHandler: requireAiHostRole },
    async (request, reply) => {
      const parsed = quizRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return invalidRequest(reply, "Enter a topic, choose 3 to 10 questions, and select a difficulty.");
      }
      if (!isWithinInputLimit([parsed.data.topic, parsed.data.difficulty])) {
        return invalidRequest(reply, "Your input must be 1000 characters or fewer.");
      }
      return runAiRequest(request, reply, "quiz", () => generateQuiz(parsed.data, request.log));
    },
  );

  app.post(
    "/ai/image",
    { preHandler: requireAiHostRole },
    async (request, reply) => {
      const parsed = imageRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return invalidRequest(reply, "Enter a description for the classroom image.");
      }
      if (!isWithinInputLimit([parsed.data.description])) {
        return invalidRequest(reply, "Your input must be 1000 characters or fewer.");
      }
      return runAiRequest(request, reply, "image", () => generateImage(parsed.data, request.log));
    },
  );
};
