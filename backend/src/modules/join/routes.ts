import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../db.js";
import { config } from "../../config.js";
import { defaultPermissions } from "../sessions/permissions.js";
import {
  applySettings,
  getOrganisationSettings,
  readSparseSettings,
  resolveSettingsForNewClass,
} from "../settings/service.js";
import { canRunSpace } from "../spaces/service.js";
import { publishWaitingListChanged } from "../sessions/service.js";
import { emitJoinStatus, subscribeToJoinStatus } from "./events.js";
import {
  createObserverRandomId,
  getGuestTokenPayload,
  getOptionalUser,
  getParticipantId,
  getSignedInUserId,
  guestTokenAudience,
  hashJoinToken,
} from "./service.js";
import {
  consumeEventStreamTicket,
  createEventStreamTicket,
} from "./streamTickets.js";

const joinBodySchema = z.object({
  token: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(120).optional(),
});
const spaceParamsSchema = z.object({ spaceId: z.string().uuid() });

/** Shown when a signed-in account may not enter this space (for example another Teacher's space). */
const NOT_ALLOWED = "You are not allowed into this class.";

const errorResponse = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
};

const participantCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? ("none" as const) : ("strict" as const),
  path: "/",
  maxAge: 8 * 60 * 60,
};

export const joinRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    "/join",
    {
      schema: {
        tags: ["Join"],
        summary: "Join a space using an invite or observer token",
        description:
          "Invite guests wait for admission. Signed-in users with invite links are admitted immediately. Observer links create hidden, unnamed observers.",
        body: {
          type: "object",
          required: ["token"],
          properties: {
            token: { type: "string", minLength: 1, maxLength: 128 },
            name: {
              type: "string",
              minLength: 1,
              maxLength: 120,
              description: "Required for guests using an invite link; ignored for observers.",
            },
          },
        },
        response: {
          201: {
            type: "object",
            properties: {
              session: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  spaceId: { type: "string" },
                  spaceName: { type: "string" },
                },
                required: ["id", "spaceId", "spaceName"],
              },
              participant: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  classRole: {
                    type: "string",
                    enum: ["admin", "tutor", "student", "guest", "observer"],
                  },
                  status: {
                    type: "string",
                    enum: ["waiting", "admitted", "denied", "left", "removed"],
                  },
                },
                required: ["id", "classRole", "status"],
              },
              guestToken: { type: "string" },
            },
            required: ["session", "participant"],
          },
          400: errorResponse,
          429: errorResponse,
          404: errorResponse,
          403: errorResponse,
          500: errorResponse,
        },
      },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const parsed = joinBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ message: "Invalid request body" });
      }

      const tokenHash = hashJoinToken(parsed.data.token);
      const [observerSpace, inviteSpace] = await Promise.all([
        prisma.space.findUnique({
          where: { observerTokenHash: tokenHash },
          select: { id: true, name: true },
        }),
        prisma.space.findUnique({
            where: { inviteTokenHash: tokenHash },
            select: { id: true, name: true, teacherId: true },
        }),
      ]);
      const space = observerSpace ?? inviteSpace;

      if (!space) {
        return reply.code(404).send({ message: "Invalid link" });
      }

      const observer = observerSpace !== null;
      const now = new Date();
      const [user, latestSession] = await Promise.all([
        observer ? null : getOptionalUser(request),
        prisma.session.findFirst({
          where: { spaceId: space.id },
          orderBy: { startedAt: "desc" },
          select: { id: true, endedAt: true, defaultPermissions: true, waitingRoom: true },
        }),
      ]);
      // A Teacher may enter only the spaces assigned to them, even with the guest link. Admins
      // enter any space. The role comes from the database (getOptionalUser), not the login token.
      if (
        !observer &&
        user?.role === "tutor" &&
        !canRunSpace({ role: user.role, deactivatedAt: null }, user.id, { teacherId: inviteSpace?.teacherId ?? null })
      ) {
        return reply.code(403).send({ message: NOT_ALLOWED });
      }
      // Parents may only watch a class their child is on. Until that check exists, a signed-in
      // Parent is never let in with a guest link (they would otherwise join as a student).
      if (!observer && user?.role === "parent") {
        return reply.code(403).send({ message: NOT_ALLOWED });
      }

      const currentParticipantId = getParticipantId(request);
      if (!observer && latestSession && !latestSession.endedAt) {
        const previouslyRemoved = await prisma.participant.findFirst({
          where: {
            sessionId: latestSession.id,
            status: "removed",
            OR: [
              ...(currentParticipantId ? [{ id: currentParticipantId }] : []),
              ...(user ? [{ userId: user.id }] : []),
            ],
          },
          select: { id: true },
        });
        if (previouslyRemoved) {
          return reply.code(403).send({ message: "You were removed from this class" });
        }
      }
      if (!observer && currentParticipantId && latestSession) {
        const previouslyDenied = await prisma.participant.findFirst({
          where: {
            id: currentParticipantId,
            sessionId: latestSession.id,
            status: "denied",
          },
          select: { id: true, classRole: true, status: true },
        });
        if (previouslyDenied) {
          const guestToken = previouslyDenied.classRole === "guest"
            ? request.server.jwt.sign(
                {
                  sub: previouslyDenied.id,
                  aud: guestTokenAudience,
                  guestSessionId: latestSession.id,
                  tokenUse: "guest",
                },
                { expiresIn: "8h" },
              )
            : undefined;
          return reply
            .code(201)
            .setCookie("participant", previouslyDenied.id, {
              ...participantCookieOptions,
              signed: true,
            })
            .send({
              session: { id: latestSession.id, spaceId: space.id, spaceName: space.name },
              participant: previouslyDenied,
              ...(guestToken ? { guestToken } : {}),
            });
        }
      }

      if (!observer && !user && !parsed.data.name) {
        return reply.code(400).send({ message: "A name is required for guests" });
      }

      // A running class keeps the settings it started with. Only a new class reads the Space settings.
      const session =
        latestSession && !latestSession.endedAt
          ? latestSession
          : await (async () => {
              const startSettings = await resolveSettingsForNewClass(space.id);
              return prisma.session.create({
                data: {
                  spaceId: space.id,
                  waitingRoom: startSettings.waitingRoom,
                  defaultPermissions: startSettings.permissions as Prisma.InputJsonValue,
                },
                select: { id: true, defaultPermissions: true, waitingRoom: true },
              });
            })();

      const classRole = observer
        ? "observer"
        : user?.role === "admin"
          ? "admin"
          : user?.role === "tutor"
            ? "tutor"
            : user
              ? "student"
              : "guest";
      const status = classRole === "guest" && session.waitingRoom ? "waiting" : "admitted";

      const [participant] = await Promise.all([
        prisma.participant.create({
          data: {
            sessionId: session.id,
            userId: user?.id,
            displayName: observer ? null : user?.name ?? parsed.data.name,
            classRole,
            status,
            // The Space defaults are for students and guests. Admins and tutors are never restricted by them.
            permissions: (classRole === "admin" || classRole === "tutor"
              ? defaultPermissions
              : session.defaultPermissions ?? defaultPermissions) as Prisma.InputJsonValue,
            admittedAt: status === "admitted" ? now : null,
            randomId: observer ? createObserverRandomId() : null,
          },
          select: { id: true, classRole: true, status: true },
        }),
        prisma.space.update({
          where: { id: space.id },
          data: { lastUsedAt: now },
        }),
      ]);

      if (status === "waiting") {
        void publishWaitingListChanged(session.id).catch((error: unknown) => {
          request.log.error(
            { err: error, sessionId: session.id },
            "Could not notify session hosts about a waiting guest.",
          );
        });
      }

      const guestToken = classRole === "guest"
        ? request.server.jwt.sign(
            {
              sub: participant.id,
              aud: guestTokenAudience,
              guestSessionId: session.id,
              tokenUse: "guest",
            },
            { expiresIn: "8h" },
          )
        : undefined;

      return reply
        .code(201)
        .setCookie("participant", participant.id, {
          ...participantCookieOptions,
          signed: true,
        })
        .send({
          session: { id: session.id, spaceId: space.id, spaceName: space.name },
          participant,
          ...(guestToken ? { guestToken } : {}),
        });
    },
  );

  // "Enter space" for the people who run a space: an Admin, or the Teacher assigned to it.
  // It uses the space id, so the guest invite link is never replaced. Students and parents
  // join their classes in a later phase; until then they are refused here.
  //
  // Database trips: 1 round of lookups side by side (account, space, open class, "removed"
  // check, organisation settings), then 1 more to open a new class if none is running, then
  // 1 to add the person. So 2 when the class is running, 3 when this starts it.
  app.post(
    "/spaces/:spaceId/join",
    {
      schema: {
        tags: ["Join"],
        summary: "Enter a space as its Admin or assigned Teacher",
        description:
          "Opens the class if none is running and lets the caller in as host. Refused (403) for anyone who does not run this space. The guest invite link is not changed.",
        security: [{ cookieAuth: [] }],
        params: {
          type: "object",
          required: ["spaceId"],
          properties: { spaceId: { type: "string", format: "uuid" } },
        },
        response: {
          201: {
            type: "object",
            properties: {
              session: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  spaceId: { type: "string" },
                  spaceName: { type: "string" },
                },
                required: ["id", "spaceId", "spaceName"],
              },
              participant: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  classRole: {
                    type: "string",
                    enum: ["admin", "tutor", "student", "guest", "observer", "parent"],
                  },
                  status: {
                    type: "string",
                    enum: ["waiting", "admitted", "denied", "left", "removed"],
                  },
                },
                required: ["id", "classRole", "status"],
              },
            },
            required: ["session", "participant"],
          },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
      },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const params = spaceParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ message: "Invalid space id" });
      }
      const userId = await getSignedInUserId(request);
      if (!userId) {
        return reply.code(401).send({ message: "Please sign in to enter this space." });
      }
      const spaceId = params.data.spaceId;

      const [account, space, openSession, removed, organisation] = await Promise.all([
        prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, name: true, role: true, deactivatedAt: true },
        }),
        prisma.space.findUnique({
          where: { id: spaceId },
          select: { id: true, name: true, teacherId: true, settingsOverrides: true },
        }),
        prisma.session.findFirst({
          where: { spaceId, endedAt: null },
          orderBy: { startedAt: "desc" },
          select: { id: true },
        }),
        prisma.participant.findFirst({
          where: { userId, status: "removed", session: { spaceId, endedAt: null } },
          select: { id: true },
        }),
        getOrganisationSettings(),
      ]);

      if (!account) {
        return reply.code(401).send({ message: "Please sign in to enter this space." });
      }
      if (!space) {
        return reply.code(404).send({ message: "Space not found" });
      }
      if (!canRunSpace(account, account.id, space)) {
        return reply.code(403).send({ message: NOT_ALLOWED });
      }
      if (removed) {
        return reply.code(403).send({ message: "You were removed from this class" });
      }

      const now = new Date();
      // A running class keeps the settings it started with. Only a new class reads the Space settings.
      const session =
        openSession ??
        (await (async () => {
          const startSettings = applySettings(organisation, readSparseSettings(space.settingsOverrides));
          return prisma.session.create({
            data: {
              spaceId: space.id,
              waitingRoom: startSettings.waitingRoom,
              defaultPermissions: startSettings.permissions as Prisma.InputJsonValue,
            },
            select: { id: true },
          });
        })());

      const classRole = account.role === "admin" ? "admin" : "tutor";
      const [participant] = await Promise.all([
        prisma.participant.create({
          data: {
            sessionId: session.id,
            userId: account.id,
            displayName: account.name,
            classRole,
            status: "admitted",
            // Admins and Teachers are never restricted by the Space defaults.
            permissions: defaultPermissions as Prisma.InputJsonValue,
            admittedAt: now,
          },
          select: { id: true, classRole: true, status: true },
        }),
        prisma.space.update({
          where: { id: space.id },
          data: { lastUsedAt: now },
        }),
      ]);

      return reply
        .code(201)
        .setCookie("participant", participant.id, {
          ...participantCookieOptions,
          signed: true,
        })
        .send({
          session: { id: session.id, spaceId: space.id, spaceName: space.name },
          participant,
        });
    },
  );

  app.post(
    "/join/events/ticket",
    {
      schema: {
        tags: ["Join"],
        summary: "Create a single-use ticket for the join-status event stream",
        security: [{ participantCookieAuth: [] }, { guestBearerAuth: [] }],
        response: {
          200: {
            type: "object",
            properties: {
              ticket: { type: "string" },
              expiresIn: { type: "integer" },
            },
            required: ["ticket", "expiresIn"],
          },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const participantId = getParticipantId(request);
      if (!participantId) {
        return reply.code(401).send({ message: "Join session not found" });
      }

      const participant = await prisma.participant.findUnique({
        where: { id: participantId },
        select: { id: true, sessionId: true, classRole: true, status: true },
      });
      const tokenPayload = getGuestTokenPayload(request);
      if (
        !participant ||
        participant.classRole !== "guest" ||
        (tokenPayload && tokenPayload.guestSessionId !== participant.sessionId) ||
        !["waiting", "admitted", "denied", "removed"].includes(participant.status)
      ) {
        return reply.code(403).send({ message: "Join status is unavailable" });
      }

      const ticket = await createEventStreamTicket(
        participant.id,
        participant.sessionId,
        "join",
      );
      return { ticket, expiresIn: 60 };
    },
  );

  app.get(
    "/join/events",
    {
      schema: {
        tags: ["Join"],
        summary: "Stream join status changes for the current waiting guest",
        security: [{ participantCookieAuth: [] }, { guestBearerAuth: [] }],
        querystring: {
          type: "object",
          properties: { ticket: { type: "string", minLength: 1, maxLength: 128 } },
        },
        response: {
          200: {
            type: "string",
            description: "Server-sent join status events",
            content: {
              "text/event-stream": {
                schema: { type: "string" },
              },
            },
          },
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          500: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const parsedQuery = z.object({ ticket: z.string().min(1).max(128).optional() })
        .safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ message: "Invalid stream ticket" });
      }

      const ticketData = parsedQuery.data.ticket
        ? await consumeEventStreamTicket(parsedQuery.data.ticket, null, "join")
        : null;
      if (parsedQuery.data.ticket && !ticketData) {
        return reply.code(401).send({ message: "Invalid or expired stream ticket" });
      }

      const tokenPayload = getGuestTokenPayload(request);
      const participantId = ticketData?.participantId ?? getParticipantId(request);
      if (!participantId) {
        return reply.code(401).send({ message: "Join session not found" });
      }

      const expectedSessionId = ticketData?.sessionId ?? tokenPayload?.guestSessionId;
      let active = false;
      let closed = false;
      const queuedStatuses: Array<"admitted" | "denied" | "removed"> = [];
      const raw = reply.raw;
      let keepAlive: ReturnType<typeof setInterval> | null = null;
      const sendStatus = (status: "admitted" | "denied" | "removed") => {
        if (active && !raw.destroyed) {
          raw.write(`event: status\ndata: ${JSON.stringify({ status })}\n\n`);
        } else {
          queuedStatuses.push(status);
        }
      };
      const unsubscribe = subscribeToJoinStatus(participantId, sendStatus);
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (keepAlive !== null) clearInterval(keepAlive);
        unsubscribe();
        raw.off("close", cleanup);
        request.raw.socket.off("close", cleanup);
      };

      let participant;
      try {
        participant = expectedSessionId
          ? await prisma.participant.findFirst({
              where: { id: participantId, sessionId: expectedSessionId },
              select: { classRole: true, status: true },
            })
          : await prisma.participant.findUnique({
              where: { id: participantId },
              select: { classRole: true, status: true },
            });
      } catch (error) {
        cleanup();
        throw error;
      }
      if (
        !participant ||
        participant.classRole !== "guest" ||
        !["waiting", "admitted", "denied", "removed"].includes(participant.status)
      ) {
        cleanup();
        return reply.code(404).send({ message: "Join status not found" });
      }

      reply.hijack();
      raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": config.FRONTEND_ORIGIN,
        "Access-Control-Allow-Credentials": "true",
        Vary: "Origin",
      });
      raw.flushHeaders();
      raw.write(": connected\n\n");
      active = true;
      raw.on("close", cleanup);
      request.raw.socket.on("close", cleanup);

      if (participant.status !== "waiting") {
        raw.write(`event: status\ndata: ${JSON.stringify({ status: participant.status })}\n\n`);
        cleanup();
        raw.end();
        return;
      }

      for (const status of queuedStatuses) {
        raw.write(`event: status\ndata: ${JSON.stringify({ status })}\n\n`);
      }
      queuedStatuses.length = 0;
      keepAlive = setInterval(() => {
        if (!raw.destroyed) raw.write(": ping\n\n");
      }, 25_000);
    },
  );

  app.get(
    "/join/status",
    {
      schema: {
        tags: ["Join"],
        summary: "Get the current participant's join status",
        security: [{ participantCookieAuth: [] }, { guestBearerAuth: [] }],
        response: {
          200: {
            type: "object",
            properties: {
              status: { type: "string", enum: ["waiting", "admitted", "denied", "removed"] },
              sessionId: { type: "string" },
              spaceId: { type: "string" },
              spaceName: { type: "string" },
              classRole: {
                type: "string",
                enum: ["admin", "tutor", "student", "guest", "observer"],
              },
            },
            required: ["status", "sessionId", "spaceId", "spaceName", "classRole"],
          },
          401: errorResponse,
          404: errorResponse,
          500: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const participantId = getParticipantId(request);
      if (!participantId) {
        return reply.code(401).send({ message: "Join session not found" });
      }

      const tokenPayload = getGuestTokenPayload(request);
      const participant = tokenPayload
        ? await prisma.participant.findFirst({
            where: { id: participantId, sessionId: tokenPayload.guestSessionId },
            select: {
              id: true,
              status: true,
              classRole: true,
              sessionId: true,
              session: { select: { spaceId: true, space: { select: { name: true } } } },
            },
          })
        : await prisma.participant.findUnique({
            where: { id: participantId },
            select: {
              id: true,
              status: true,
              classRole: true,
              sessionId: true,
              session: { select: { spaceId: true, space: { select: { name: true } } } },
            },
          });
      if (
        !participant ||
        !["waiting", "admitted", "denied", "removed"].includes(participant.status)
      ) {
        return reply.code(404).send({ message: "Join status not found" });
      }

      return {
        status: participant.status,
        sessionId: participant.sessionId,
        spaceId: participant.session.spaceId,
        spaceName: participant.session.space.name,
        classRole: participant.classRole,
      };
    },
  );
};
