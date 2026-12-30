import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  featureRateLimit,
  isHost,
  loadSessionContext,
  respondWithContextError,
} from "../session-features/routes.js";
import {
  getBrowserStatus,
  isBrowserConfigured,
  navigateBrowser,
  registerBrowserViewer,
  setStudentsUnlocked,
  startBrowser,
  stopBrowser,
} from "./service.js";

const sessionParamsSchema = z.object({ sessionId: z.string().uuid() });
const DEFAULT_START_URL = "https://www.google.com/";

const urlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "Use a secure link that starts with https://");
const startBodySchema = z.object({ url: urlSchema.optional() }).strict();
const navigateBodySchema = z.object({ url: urlSchema }).strict();
const viewerBodySchema = z.object({ viewerRef: z.string().trim().min(1).max(100) }).strict();
const lockBodySchema = z.object({ unlocked: z.boolean() }).strict();

const errorResponse = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
};
const declaredResponses = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  429: errorResponse,
  500: errorResponse,
  503: errorResponse,
};
const security: Array<Record<string, string[]>> = [{ participantCookieAuth: [] }, { cookieAuth: [] }];
const sessionParams = {
  type: "object",
  required: ["sessionId"],
  properties: { sessionId: { type: "string", format: "uuid" } },
};
const statusResponse = {
  type: "object",
  properties: {
    configured: { type: "boolean" },
    active: { type: "boolean" },
    startedAt: { type: "string", format: "date-time", nullable: true },
    expiresAt: { type: "string", format: "date-time", nullable: true },
    currentUrl: { type: "string", nullable: true },
    // The link never carries a provider secret.
    link: { type: "object", nullable: true, additionalProperties: true },
    studentsUnlocked: { type: "boolean" },
    canControl: { type: "boolean" },
    canInteract: { type: "boolean" },
  },
  required: [
    "configured", "active", "startedAt", "expiresAt", "currentUrl", "studentsUnlocked",
    "link", "canControl", "canInteract",
  ],
};
const messageResponse = errorResponse;

export const browserRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    "/sessions/:sessionId/browser",
    {
      config: { rateLimit: featureRateLimit(60, 60_000) },
      schema: {
        tags: ["Remote browser"],
        summary: "Get the shared browser's status and viewing link",
        description:
          "Admitted participants only. Students and observers can watch; only tutors can control it.",
        security,
        params: sessionParams,
        response: { 200: statusResponse, ...declaredResponses },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid session id" });
      try {
        const result = await loadSessionContext(request, params.data.sessionId);
        if (result.kind !== "ok") return respondWithContextError(reply, result.kind);
        const caller = result.session.caller;
        // canControl: may manage the browser (tutors and admins). canInteract: may click and type in it now.
        const canControl = isHost(caller);
        const status = await getBrowserStatus(params.data.sessionId, {
          participantId: caller.id,
          canControl,
        });
        const canInteract =
          caller.classRole !== "observer" && (canControl || status.studentsUnlocked);
        return reply.send({ configured: isBrowserConfigured(), ...status, canControl, canInteract });
      } catch (error) {
        request.log.error({ err: error, sessionId: params.data.sessionId }, "Could not load the browser status.");
        return reply.code(500).send({ message: "Could not load the shared browser" });
      }
    },
  );

  app.post(
    "/sessions/:sessionId/browser/start",
    {
      config: { rateLimit: featureRateLimit(6, 60_000) },
      schema: {
        tags: ["Remote browser"],
        summary: "Start the shared browser (tutors and admins)",
        security,
        params: sessionParams,
        response: { 200: messageResponse, ...declaredResponses },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      const body = startBodySchema.safeParse(request.body ?? {});
      if (!params.success || !body.success) {
        return reply.code(400).send({ message: "Use a secure link that starts with https://" });
      }
      try {
        const result = await loadSessionContext(request, params.data.sessionId);
        if (result.kind !== "ok") return respondWithContextError(reply, result.kind);
        if (!isHost(result.session.caller)) {
          return reply.code(403).send({ message: "Only a teacher can start the browser" });
        }
        const started = await startBrowser(
          params.data.sessionId,
          result.session.caller.id,
          body.data.url ?? DEFAULT_START_URL,
        );
        if (started.kind === "not-configured") {
          return reply.code(503).send({ message: "The shared browser is not available right now" });
        }
        if (started.kind === "already-running") {
          return reply.code(409).send({ message: "The browser is already running" });
        }
        if (started.kind === "class-ended") {
          return reply.code(403).send({ message: "This class has ended" });
        }
        if (started.kind === "failed") {
          return reply.code(503).send({ message: "The browser could not be started. Please try again." });
        }
        return reply.send({ message: "Browser started" });
      } catch (error) {
        request.log.error({ err: error, sessionId: params.data.sessionId }, "Could not start the browser.");
        return reply.code(500).send({ message: "Could not start the browser" });
      }
    },
  );

  app.post(
    "/sessions/:sessionId/browser/stop",
    {
      config: { rateLimit: featureRateLimit(10, 60_000) },
      schema: {
        tags: ["Remote browser"],
        summary: "Stop and delete the shared browser (tutors and admins)",
        security,
        params: sessionParams,
        response: { 200: messageResponse, ...declaredResponses },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid session id" });
      try {
        const result = await loadSessionContext(request, params.data.sessionId);
        if (result.kind !== "ok") return respondWithContextError(reply, result.kind);
        if (!isHost(result.session.caller)) {
          return reply.code(403).send({ message: "Only a teacher can stop the browser" });
        }
        const stopped = await stopBrowser(params.data.sessionId, "stopped-by-tutor");
        if (!stopped) {
          return reply.code(503).send({ message: "The browser could not be stopped yet. It will be cleaned up shortly." });
        }
        return reply.send({ message: "Browser stopped" });
      } catch (error) {
        request.log.error({ err: error, sessionId: params.data.sessionId }, "Could not stop the browser.");
        return reply.code(500).send({ message: "Could not stop the browser" });
      }
    },
  );

  app.post(
    "/sessions/:sessionId/browser/navigate",
    {
      config: { rateLimit: featureRateLimit(30, 60_000) },
      schema: {
        tags: ["Remote browser"],
        summary: "Open a web address in the shared browser (tutors and admins)",
        security,
        params: sessionParams,
        response: { 200: messageResponse, ...declaredResponses },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      const body = navigateBodySchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ message: "Use a secure link that starts with https://" });
      }
      try {
        const result = await loadSessionContext(request, params.data.sessionId);
        if (result.kind !== "ok") return respondWithContextError(reply, result.kind);
        if (!isHost(result.session.caller)) {
          return reply.code(403).send({ message: "Only a teacher can change the page" });
        }
        const outcome = await navigateBrowser(params.data.sessionId, body.data.url);
        if (outcome === "not-running") return reply.code(409).send({ message: "The browser is not running" });
        if (outcome === "failed") return reply.code(503).send({ message: "The page could not be opened. Please try again." });
        return reply.send({ message: "Page opened" });
      } catch (error) {
        request.log.error({ err: error, sessionId: params.data.sessionId }, "Could not navigate the browser.");
        return reply.code(500).send({ message: "Could not open the page" });
      }
    },
  );

  app.post(
    "/sessions/:sessionId/browser/viewer",
    {
      config: { rateLimit: featureRateLimit(30, 60_000) },
      schema: {
        tags: ["Remote browser"],
        summary: "A viewer reports its browser connection so control can be applied to it",
        description:
          "Admitted participants only. Tutors and admins always get control; students only while the browser is unlocked; observers never.",
        security,
        params: sessionParams,
        response: {
          200: {
            type: "object",
            properties: { controlAllowed: { type: "boolean" } },
            required: ["controlAllowed"],
          },
          ...declaredResponses,
        },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      const body = viewerBodySchema.safeParse(request.body);
      if (!params.success || !body.success) return reply.code(400).send({ message: "Invalid viewer" });
      try {
        const result = await loadSessionContext(request, params.data.sessionId);
        if (result.kind !== "ok") return respondWithContextError(reply, result.kind);
        const caller = result.session.caller;
        const outcome = await registerBrowserViewer(
          params.data.sessionId,
          {
            participantId: caller.id,
            isHost: isHost(caller),
            isObserver: caller.classRole === "observer",
          },
          body.data.viewerRef,
        );
        if (outcome.kind === "not-running") return reply.code(409).send({ message: "The browser is not running" });
        if (outcome.kind === "failed") return reply.code(503).send({ message: "Control could not be set up. Please try again." });
        return reply.send({ controlAllowed: outcome.controlAllowed });
      } catch (error) {
        request.log.error({ err: error, sessionId: params.data.sessionId }, "Could not register a browser viewer.");
        return reply.code(500).send({ message: "Could not set up the shared browser" });
      }
    },
  );

  app.post(
    "/sessions/:sessionId/browser/lock",
    {
      config: { rateLimit: featureRateLimit(20, 60_000) },
      schema: {
        tags: ["Remote browser"],
        summary: "Lock or unlock the shared browser for students (tutors and admins)",
        security,
        params: sessionParams,
        response: { 200: messageResponse, ...declaredResponses },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      const body = lockBodySchema.safeParse(request.body);
      if (!params.success || !body.success) return reply.code(400).send({ message: "Invalid request" });
      try {
        const result = await loadSessionContext(request, params.data.sessionId);
        if (result.kind !== "ok") return respondWithContextError(reply, result.kind);
        if (!isHost(result.session.caller)) {
          return reply.code(403).send({ message: "Only a teacher can lock or unlock the browser" });
        }
        const outcome = await setStudentsUnlocked(params.data.sessionId, body.data.unlocked);
        if (outcome === "not-running") return reply.code(409).send({ message: "The browser is not running" });
        if (outcome === "failed") return reply.code(503).send({ message: "The change could not be made. Please try again." });
        return reply.send({ message: body.data.unlocked ? "Students can now use the browser" : "Browser locked for students" });
      } catch (error) {
        request.log.error({ err: error, sessionId: params.data.sessionId }, "Could not lock or unlock the browser.");
        return reply.code(500).send({ message: "Could not change the browser lock" });
      }
    },
  );
};
