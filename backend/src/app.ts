import { STATUS_CODES } from "node:http";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { config } from "./config.js";
import { authRoutes } from "./modules/auth/routes.js";
import { boardRoutes } from "./modules/boards/routes.js";
import { boardUploadRoutes } from "./modules/boards/uploads.js";
import { browserRoutes } from "./modules/browser/routes.js";
import { graphingRoutes } from "./modules/graphing/routes.js";
import { breakoutRoutes } from "./modules/breakouts/routes.js";
import { chatRoutes } from "./modules/chat/routes.js";
import { aiRoutes } from "./modules/ai/routes.js";
import { quizRoutes } from "./modules/quizzes/routes.js";
import { inviteRoutes } from "./modules/invites/routes.js";
import { joinRoutes } from "./modules/join/routes.js";
import { livekitRoutes } from "./modules/livekit/routes.js";
import { sessionRoutes } from "./modules/sessions/routes.js";
import { sessionFeatureRoutes } from "./modules/session-features/routes.js";
import { spaceRoutes } from "./modules/spaces/routes.js";
import { libraryRoutes } from "./modules/library/routes.js";
import { settingsRoutes } from "./modules/settings/routes.js";
import { userRoutes } from "./modules/users/routes.js";
import { spaceAssignmentRoutes } from "./modules/space-assignments/routes.js";
import { registerAuthDecorators } from "./plugins/auth.js";


export function buildApp() {
  const app = Fastify({ logger: true, trustProxy: true });
    app.setErrorHandler((error: { statusCode?: number; message: string }, request, reply) => {
    request.log.error({ err: error }, "Request failed.");
    const statusCode =
      error.statusCode && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;

    return reply.code(statusCode).send({
      statusCode,
      error: STATUS_CODES[statusCode] ?? "Error",
      message:
        process.env.NODE_ENV === "production" && statusCode >= 500
          ? "Something went wrong. Please try again."
          : error.message,
    });
  });
  registerAuthDecorators(app);

  app.register(cors, {
    origin: config.FRONTEND_ORIGIN,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });
  app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => ({
      message: "Too many join requests. Please wait a minute and try again.",
    }),
  });

  app.register(swagger, {
    openapi: {
      info: {
        title: "Tuteria Classroom API",
        description: "API documentation and interactive endpoint testing.",
        version: "1.0.0",
      },
      components: {
        securitySchemes: {
          cookieAuth: {
            type: "apiKey",
            in: "cookie",
            name: "token",
            description: "Set automatically after a successful login.",
          },
          participantCookieAuth: {
            type: "apiKey",
            in: "cookie",
            name: "participant",
            description: "Set when joining as a guest or observer.",
          },
          guestBearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
            description: "Short-lived guest access token returned by POST /join.",
          },
        },
      },
    },
  });
  app.register(swaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      deepLinking: false,
      docExpansion: "list",
    },
  });

  app.register(cookie, { secret: config.JWT_SECRET });
  app.register(jwt, {
    secret: config.JWT_SECRET,
    cookie: {
      cookieName: "token",
      signed: false,
    },
  });
  app.register(authRoutes);
  app.register(spaceRoutes);
  app.register(inviteRoutes);
  app.register(joinRoutes);
  app.register(livekitRoutes);
  app.register(boardRoutes);
  app.register(boardUploadRoutes);
  app.register(breakoutRoutes);
  app.register(chatRoutes);
  app.register(browserRoutes);
  app.register(graphingRoutes);
  app.register(aiRoutes);
  app.register(quizRoutes);
  app.register(libraryRoutes);
  app.register(settingsRoutes);
  app.register(userRoutes);
  app.register(spaceAssignmentRoutes);
  app.register(sessionRoutes);
  app.register(sessionFeatureRoutes);

  app.get(
    "/health",
    {
      schema: {
        tags: ["Health"],
        summary: "Check API health",
        response: {
          200: {
            type: "object",
            properties: { status: { type: "string" } },
            required: ["status"],
          },
        },
      },
    },
    async () => ({ status: "ok" }),
  );

  return app;
}
