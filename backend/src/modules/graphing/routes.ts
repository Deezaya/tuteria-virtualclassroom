import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { config } from "../../config.js";
import {
  featureRateLimit,
  loadSessionContext,
  respondWithContextError,
} from "../session-features/routes.js";

const sessionParamsSchema = z.object({ sessionId: z.string().uuid() });
const errorResponse = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
};

export const graphingRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    "/sessions/:sessionId/graphing/key",
    {
      config: { rateLimit: featureRateLimit(30, 60_000) },
      schema: {
        tags: ["Graphing calculator"],
        summary: "Get the Desmos API key for the graphing calculator",
        description:
          "Admitted participants of a live session only, observers included because they watch the shared graph. Desmos keys are loaded by the participant's browser, so this limits who receives it but it is not a secret from them.",
        security: [{ participantCookieAuth: [] }, { cookieAuth: [] }],
        params: {
          type: "object",
          required: ["sessionId"],
          properties: { sessionId: { type: "string", format: "uuid" } },
        },
        response: {
          200: {
            type: "object",
            properties: {
              configured: { type: "boolean" },
              apiKey: { type: "string", nullable: true },
            },
            required: ["configured", "apiKey"],
          },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid session id" });
      try {
        const result = await loadSessionContext(request, params.data.sessionId);
        if (result.kind !== "ok") return respondWithContextError(reply, result.kind);
        const apiKey = config.DESMOS_API_KEY || null;
        reply.header("Cache-Control", "no-store");
        return reply.send({ configured: apiKey !== null, apiKey });
      } catch (error) {
        request.log.error({ err: error, sessionId: params.data.sessionId }, "Could not load the graphing calculator key.");
        return reply.code(500).send({ message: "Could not load the graphing calculator" });
      }
    },
  );
};
