import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { requireRoles } from "../../plugins/auth.js";
import { permissionKeys } from "../sessions/permissions.js";
import { findManageableSpace } from "../spaces/service.js";
import {
  getOrganisationSettings,
  getSpaceSettings,
  recordingModes,
  saveOrganisationSettings,
  saveSpaceSettings,
  type ClassSettings,
} from "./service.js";

const spaceParamsSchema = z.object({ spaceId: z.string().uuid() });

// Every setting must be sent, so a save always describes the whole page.
const settingsBodySchema = z
  .object({
    recordingMode: z.enum(recordingModes),
    waitingRoom: z.boolean(),
    permissions: z
      .object(
        Object.fromEntries(permissionKeys.map((key) => [key, z.boolean()])) as Record<
          (typeof permissionKeys)[number],
          z.ZodBoolean
        >,
      )
      .strict(),
  })
  .strict();

export const settingsRoutes: FastifyPluginAsync = async (app) => {
  // "All spaces": admins only, for reading and for saving.
  app.get(
    "/settings/organisation",
    { preHandler: requireRoles("admin") },
    async () => ({ settings: await getOrganisationSettings() }),
  );

  app.put(
    "/settings/organisation",
    { preHandler: requireRoles("admin") },
    async (request, reply) => {
      const body = settingsBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ message: "Invalid settings." });
      const settings = await saveOrganisationSettings(body.data as ClassSettings);
      return { settings };
    },
  );

  // One Space: admins, or the tutor who manages that Space.
  app.get(
    "/spaces/:spaceId/settings",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid space id" });
      const space = await findManageableSpace(request, reply, params.data.spaceId);
      if (!space) return;
      const view = await getSpaceSettings(space.id);
      if (!view) return reply.code(404).send({ message: "Space not found" });
      return view;
    },
  );

  app.put(
    "/spaces/:spaceId/settings",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = spaceParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid space id" });
      const body = settingsBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ message: "Invalid settings." });
      const space = await findManageableSpace(request, reply, params.data.spaceId);
      if (!space) return;
      const view = await saveSpaceSettings(space.id, body.data as ClassSettings);
      if (!view) return reply.code(404).send({ message: "Space not found" });
      return view;
    },
  );
};
