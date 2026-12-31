import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { z } from "zod";
import { requireRoles } from "../../plugins/auth.js";
import {
  acceptInvite,
  acceptInviteSchema,
  checkInvite,
  deactivateUser,
  getUser,
  inviteTokenSchema,
  inviteUser,
  inviteUserSchema,
  listSpaceOptions,
  listUsers,
  listUsersQuerySchema,
  reactivateUser,
  resendInvite,
  updateUser,
  updateUserSchema,
  UserServiceError,
} from "./service.js";

const userParams = z.object({ userId: z.string().uuid() });

function handleError(reply: FastifyReply, error: unknown) {
  if (error instanceof UserServiceError) {
    return reply.code(error.status).send({ message: error.message });
  }
  throw error;
}

/** Only the password rule's own wording is shown; anything else gets the plain fallback. */
function passwordIssue(error: z.ZodError, fallback: string): string {
  const issue = error.issues.find((item) => item.path[0] === "password");
  return issue?.code === "too_small" ? issue.message : fallback;
}

/**
 * Accounts (Admin only) and the public invite page.
 * Every Admin check reads the role from the database (see `authenticate`), never the login token.
 * The older POST /users (temporary password) stays until the invite flow has been tested.
 */
export const userRoutes: FastifyPluginAsync = async (app) => {
  const adminOnly = { preHandler: requireRoles("admin") };

  app.get("/users", adminOnly, async (request, reply) => {
    const query = listUsersQuerySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ message: "Invalid filter." });
    return { users: await listUsers(query.data) };
  });

  app.get("/users/space-options", adminOnly, async () => ({ spaces: await listSpaceOptions() }));

  app.post("/users/invite", adminOnly, async (request, reply) => {
    const body = inviteUserSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ message: "Enter a full name and a valid email address." });
    }
    try {
      const result = await inviteUser(body.data, request.currentUser!.id);
      return reply.code(201).send(result);
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.get("/users/:userId", adminOnly, async (request, reply) => {
    const params = userParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ message: "Invalid user id." });
    try {
      return { user: await getUser(params.data.userId) };
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.patch("/users/:userId", adminOnly, async (request, reply) => {
    const params = userParams.safeParse(request.params);
    const body = updateUserSchema.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ message: "Invalid change." });
    try {
      return { user: await updateUser(params.data.userId, body.data, request.currentUser!.id) };
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.post("/users/:userId/resend-invite", adminOnly, async (request, reply) => {
    const params = userParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ message: "Invalid user id." });
    try {
      return await resendInvite(params.data.userId, request.currentUser!.id);
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.post("/users/:userId/deactivate", adminOnly, async (request, reply) => {
    const params = userParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ message: "Invalid user id." });
    try {
      return { user: await deactivateUser(params.data.userId, request.currentUser!.id) };
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.post("/users/:userId/reactivate", adminOnly, async (request, reply) => {
    const params = userParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ message: "Invalid user id." });
    try {
      return { user: await reactivateUser(params.data.userId) };
    } catch (error) {
      return handleError(reply, error);
    }
  });

  // Public: the invite page. The invite code travels in the body, never in a server log line.
  const inviteRateLimit = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

  app.post("/account-invites/check", inviteRateLimit, async (request, reply) => {
    const body = inviteTokenSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(404).send({ message: "This invite link is no longer valid. Ask an Admin to send you a new one." });
    }
    try {
      return { invite: await checkInvite(body.data.token) };
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.post("/account-invites/accept", inviteRateLimit, async (request, reply) => {
    const body = acceptInviteSchema.safeParse(request.body);
    if (!body.success) {
      const tokenProblem = body.error.issues.some((item) => item.path[0] === "token");
      if (tokenProblem) {
        return reply.code(404).send({ message: "This invite link is no longer valid. Ask an Admin to send you a new one." });
      }
      return reply.code(400).send({ message: passwordIssue(body.error, "Choose a password of at least 8 characters.") });
    }
    try {
      return await acceptInvite(body.data.token, body.data.password);
    } catch (error) {
      return handleError(reply, error);
    }
  });
};
