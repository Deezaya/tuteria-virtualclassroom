import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { z } from "zod";
import { requireRoles } from "../../plugins/auth.js";
import { quizInputSchema } from "../quizzes/service.js";
import {
  createSavedQuiz,
  deleteSavedQuiz,
  getSavedQuiz,
  listSavedQuizzes,
  updateSavedQuiz,
} from "./service.js";

// Saved quizzes are shared: every tutor and admin can see, edit and delete any of them.
const tutorsAndAdmins = { preHandler: requireRoles("admin", "tutor") };
const idParams = z.object({ quizId: z.string().uuid() });

function invalid(reply: FastifyReply, message = "Invalid quiz request.") {
  return reply.code(400).send({ message });
}

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ message: "This quiz is no longer in the Library." });
}

export const savedQuizRoutes: FastifyPluginAsync = async (app) => {
  app.get("/saved-quizzes", tutorsAndAdmins, async () => {
    return { quizzes: await listSavedQuizzes() };
  });

  app.post("/saved-quizzes", tutorsAndAdmins, async (request, reply) => {
    const body = quizInputSchema.safeParse(request.body);
    if (!body.success) return invalid(reply, "Give the quiz a title and fill in every question and option.");
    if (!request.currentUser) return reply.code(401).send({ message: "Authentication required." });
    return reply.code(201).send({
      quiz: await createSavedQuiz(request.currentUser.id, body.data),
    });
  });

  app.get("/saved-quizzes/:quizId", tutorsAndAdmins, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return invalid(reply);
    const quiz = await getSavedQuiz(params.data.quizId);
    if (!quiz) return notFound(reply);
    return { quiz };
  });

  app.patch("/saved-quizzes/:quizId", tutorsAndAdmins, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = quizInputSchema.safeParse(request.body);
    if (!params.success) return invalid(reply);
    if (!body.success) return invalid(reply, "Give the quiz a title and fill in every question and option.");
    const quiz = await updateSavedQuiz(params.data.quizId, body.data);
    if (!quiz) return notFound(reply);
    return { quiz };
  });

  app.delete("/saved-quizzes/:quizId", tutorsAndAdmins, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return invalid(reply);
    if (!(await deleteSavedQuiz(params.data.quizId))) return notFound(reply);
    return { deleted: true };
  });
};
