import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { z } from "zod";
import { prisma } from "../../db.js";
import { requireRoles } from "../../plugins/auth.js";
import { getConnectedParticipantIds } from "../sessions/presence.js";
import { AssignmentError, checkNewSpaceAssignments } from "../space-assignments/service.js";
import { createSpaceToken, hashSpaceToken } from "./service.js";

const renameSpaceSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

/** New space: a name, and optionally its Teacher and Students. */
const createSpaceSchema = renameSpaceSchema.extend({
  teacherId: z.string().uuid().nullable().optional(),
  studentIds: z.array(z.string().uuid()).max(500).optional(),
});
const spaceParamsSchema = z.object({ spaceId: z.string().uuid() });
const searchQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  sort: z.enum(["lastUsed", "nameAsc"]).default("lastUsed"),
  scope: z.enum(["all", "mine"]).default("all"),
});
const errorResponseSchema = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
};

function invalidBody(reply: FastifyReply) {
  return reply.code(400).send({ message: "Invalid request body" });
}

function invalidParams(reply: FastifyReply) {
  return reply.code(400).send({ message: "Invalid space id" });
}

export const spaceRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    "/spaces",
    {
      preHandler: requireRoles("admin"),
      schema: {
        tags: ["Spaces"],
        summary: "Create a space (admin only)",
        security: [{ cookieAuth: [] }],
        body: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string", minLength: 1, maxLength: 120 },
            teacherId: { type: "string", format: "uuid", nullable: true },
            studentIds: { type: "array", items: { type: "string", format: "uuid" } },
          },
        },
        response: {
          201: { description: "Space created." },
          400: { description: "Invalid request body." },
          401: { description: "Authentication required." },
          403: { description: "Admin role required." },
          404: { description: "A chosen person was not found." },
          409: { description: "A chosen person cannot be assigned (deactivated, or a Parent)." },
        },
      },
    },
    async (request, reply) => {
      const parsed = createSpaceSchema.safeParse(request.body);
      if (!parsed.success) return invalidBody(reply);
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Unauthorized" });
      }

      // Database trips: 1 to check the people chosen (none if nobody was chosen), 1 to create.
      const teacherId = parsed.data.teacherId ?? null;
      const studentIds = [...new Set(parsed.data.studentIds ?? [])];
      try {
        await checkNewSpaceAssignments(teacherId, studentIds);
      } catch (error) {
        if (error instanceof AssignmentError) {
          return reply.code(error.status as 400 | 403 | 404 | 409).send({ message: error.message });
        }
        throw error;
      }

      const space = await prisma.space.create({
        data: {
          name: parsed.data.name,
          creatorId: request.currentUser.id,
          inviteTokenHash: hashSpaceToken(createSpaceToken()),
          observerTokenHash: hashSpaceToken(createSpaceToken()),
          teacherId,
          ...(studentIds.length
            ? {
                students: {
                  create: studentIds.map((userId) => ({ userId, assignedById: request.currentUser!.id })),
                },
              }
            : {}),
        },
        select: {
          id: true,
          name: true,
          creatorId: true,
          createdAt: true,
          lastUsedAt: true,
        },
      });

      return reply.code(201).send({ space });
    },
  );

  app.get(
    "/spaces",
    {
      preHandler: requireRoles("admin", "tutor"),
      schema: {
        tags: ["Spaces"],
        summary: "List spaces with optional name search",
        security: [{ cookieAuth: [] }],
        querystring: {
          type: "object",
          properties: {
            search: { type: "string", maxLength: 100 },
            sort: { type: "string", enum: ["lastUsed", "nameAsc"], default: "lastUsed" },
            scope: { type: "string", enum: ["all", "mine"], default: "all" },
          },
        },
        response: {
          200: {
            type: "object",
            properties: {
              spaces: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    name: { type: "string" },
                    creatorId: { type: "string" },
                    createdAt: { type: "string", format: "date-time" },
                    lastUsedAt: { type: "string", format: "date-time", nullable: true },
                    peopleInClass: { type: "integer", minimum: 0 },
                    activeNow: { type: "boolean" },
                  },
                  required: [
                    "id",
                    "name",
                    "creatorId",
                    "createdAt",
                    "lastUsedAt",
                    "peopleInClass",
                    "activeNow",
                  ],
                },
              },
            },
            required: ["spaces"],
          },
          400: errorResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const parsed = searchQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ message: "Invalid spaces query" });
      }
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Unauthorized" });
      }

      // A Teacher sees only the spaces assigned to them. An Admin sees every space, or with
      // "mine" the spaces they created.
      const isAdmin = request.currentUser.role === "admin";
      const spaces = await prisma.space.findMany({
        where: {
          ...(!isAdmin
            ? { teacherId: request.currentUser.id }
            : parsed.data.scope === "mine"
              ? { creatorId: request.currentUser.id }
              : {}),
          ...(parsed.data.search
            ? { name: { contains: parsed.data.search, mode: "insensitive" } }
            : {}),
        },
        select: {
          id: true,
          name: true,
          creatorId: true,
          createdAt: true,
          sessions: {
            orderBy: { startedAt: "desc" },
            take: 1,
            select: { startedAt: true },
          },
        },
      });

      const activeSessions = spaces.length
        ? await prisma.session.findMany({
            where: {
              spaceId: { in: spaces.map((space) => space.id) },
              endedAt: null,
            },
            orderBy: { startedAt: "desc" },
            select: {
              id: true,
              spaceId: true,
              participants: {
                where: {
                  status: "admitted",
                  classRole: { not: "observer" },
                },
                select: { id: true },
              },
            },
          })
        : [];
      // Someone who closed the tab without leaving is still "admitted" in the database,
      // so only count the people who are actually connected right now.
      const connected = await getConnectedParticipantIds(
        activeSessions.map((session) => session.id),
      );
      const liveCounts = new Map<string, number>();
      for (const session of activeSessions) {
        if (liveCounts.has(session.spaceId)) continue;
        const here = connected.get(session.id) ?? null;
        liveCounts.set(
          session.spaceId,
          here === null
            ? session.participants.length
            : session.participants.filter((person) => here.has(person.id)).length,
        );
      }

      const result = spaces.map((space) => {
        const peopleInClass = liveCounts.get(space.id) ?? 0;
        return {
          id: space.id,
          name: space.name,
          creatorId: space.creatorId,
          createdAt: space.createdAt,
          lastUsedAt: space.sessions[0]?.startedAt ?? null,
          peopleInClass,
          activeNow: peopleInClass > 0,
        };
      });

      // A space that has never been used counts from the day it was created, so a
      // brand new space appears first instead of sinking to the bottom of the list.
      const lastActivity = (space: (typeof result)[number]) =>
        (space.lastUsedAt ?? space.createdAt).getTime();
      result.sort((left, right) => {
        if (parsed.data.sort === "nameAsc") {
          return left.name.localeCompare(right.name);
        }
        return lastActivity(right) - lastActivity(left);
      });

      return { spaces: result };
    },
  );

  app.patch(
    "/spaces/:spaceId",
    {
      preHandler: requireRoles("admin"),
      schema: {
        tags: ["Spaces"],
        summary: "Rename a space (admin only)",
        security: [{ cookieAuth: [] }],
        params: {
          type: "object",
          required: ["spaceId"],
          properties: { spaceId: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          required: ["name"],
          properties: { name: { type: "string", minLength: 1, maxLength: 120 } },
        },
        response: {
          200: { description: "Space renamed." },
          400: { description: "Invalid request." },
          401: { description: "Authentication required." },
          403: { description: "Admin role required." },
          404: { description: "Space not found." },
        },
      },
    },
    async (request, reply) => {
      const params = spaceParamsSchema.safeParse(request.params);
      if (!params.success) return invalidParams(reply);
      const body = renameSpaceSchema.safeParse(request.body);
      if (!body.success) return invalidBody(reply);
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Unauthorized" });
      }

      const existing = await prisma.space.findUnique({
        where: { id: params.data.spaceId },
        select: { id: true },
      });
      if (!existing) {
        return reply.code(404).send({ message: "Space not found" });
      }

      const space = await prisma.space.update({
        where: { id: existing.id },
        data: { name: body.data.name },
        select: {
          id: true,
          name: true,
          creatorId: true,
          createdAt: true,
          lastUsedAt: true,
        },
      });
      return { space };
    },
  );

  app.delete(
    "/spaces/:spaceId",
    {
      preHandler: requireRoles("admin"),
      schema: {
        tags: ["Spaces"],
        summary: "Delete a space (admin only)",
        security: [{ cookieAuth: [] }],
        params: {
          type: "object",
          required: ["spaceId"],
          properties: { spaceId: { type: "string", format: "uuid" } },
        },
        response: {
          200: {
            type: "object",
            properties: { message: { type: "string" } },
            required: ["message"],
          },
          400: { description: "Invalid space id." },
          401: { description: "Authentication required." },
          403: { description: "Admin role required." },
          404: { description: "Space not found." },
        },
      },
    },
    async (request, reply) => {
      const params = spaceParamsSchema.safeParse(request.params);
      if (!params.success) return invalidParams(reply);

      const deleted = await prisma.space.deleteMany({
        where: { id: params.data.spaceId },
      });
      if (deleted.count === 0) {
        return reply.code(404).send({ message: "Space not found" });
      }
      return { message: "Space deleted" };
    },
  );
};
