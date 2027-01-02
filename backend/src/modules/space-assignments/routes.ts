import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { z } from "zod";
import { requireRoles } from "../../plugins/auth.js";
import {
  addStudent,
  AssignmentError,
  getAssignments,
  lookupPeople,
  removeStudent,
  setTeacher,
} from "./service.js";

const spaceParams = z.object({ spaceId: z.string().uuid() });
const studentParams = z.object({ spaceId: z.string().uuid(), userId: z.string().uuid() });
const lookupQuery = z.object({ q: z.string().trim().min(2).max(120) });
const teacherBody = z.object({
  userId: z.string().uuid().nullable(),
  currentTeacherId: z.string().uuid().nullable(),
});
const studentBody = z.object({ userId: z.string().uuid() });

function handleError(reply: FastifyReply, error: unknown) {
  if (error instanceof AssignmentError) return reply.code(error.status).send({ message: error.message });
  throw error;
}

/**
 * Assign space. Changing who is on a space is for an Admin only; `requireRoles` reads the role from
 * the database, so anyone else gets 403. The space's own Teacher may read its class list (view only).
 */
export const spaceAssignmentRoutes: FastifyPluginAsync = async (app) => {
  const adminOnly = { preHandler: requireRoles("admin") };

  app.get("/users/lookup", adminOnly, async (request, reply) => {
    const query = lookupQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ message: "Type at least 2 letters." });
    return { people: await lookupPeople(query.data.q) };
  });

  app.get(
    "/spaces/:spaceId/assignments",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceParams.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid space id" });
      try {
        return await getAssignments(params.data.spaceId, request.currentUser!);
      } catch (error) {
        return handleError(reply, error);
      }
    },
  );

  app.put("/spaces/:spaceId/teacher", adminOnly, async (request, reply) => {
    const params = spaceParams.safeParse(request.params);
    const body = teacherBody.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ message: "Invalid request" });
    try {
      return await setTeacher(params.data.spaceId, body.data.userId, body.data.currentTeacherId);
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.post("/spaces/:spaceId/students", adminOnly, async (request, reply) => {
    const params = spaceParams.safeParse(request.params);
    const body = studentBody.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ message: "Invalid request" });
    try {
      return reply.code(201).send(await addStudent(params.data.spaceId, body.data.userId, request.currentUser!.id));
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.delete("/spaces/:spaceId/students/:userId", adminOnly, async (request, reply) => {
    const params = studentParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ message: "Invalid request" });
    return removeStudent(params.data.spaceId, params.data.userId);
  });
};
