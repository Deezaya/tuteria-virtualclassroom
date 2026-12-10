import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { requireRoles } from "../../plugins/auth.js";
import {
  deleteObject,
  getObjectMetadata,
  isStorageConfigured,
  presignDownload,
  presignUpload,
} from "../../services/storage.js";
import {
  createLibraryFile,
  getLibraryFile,
  listLibraryFiles,
  removeLibraryFileRecord,
  updateLibraryFile,
  type StoredLibraryFile,
} from "./service.js";

const MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
const EXTENSIONS: Record<(typeof MIME_TYPES)[number], string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const PDF_MAX_BYTES = 50 * 1024 * 1024;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const UPLOAD_EXPIRES = 600;
const DOWNLOAD_EXPIRES = 3600;

const listQuerySchema = z.object({
  search: z.string().trim().max(120).default(""),
  scope: z.enum(["all", "mine"]).default("all"),
});
const idParamsSchema = z.object({ id: z.uuid() });
const uploadSchema = z.object({
  mime: z.enum(MIME_TYPES),
  size: z.number().int().positive(),
});
const completeSchema = z.object({
  name: z.string().trim().min(1).max(255),
  mime: z.enum(MIME_TYPES),
  size: z.number().int().positive(),
  visibility: z.enum(["private", "organisation"]).default("organisation"),
});
const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    visibility: z.enum(["private", "organisation"]).optional(),
  })
  .refine((body) => body.name !== undefined || body.visibility !== undefined);

function isAllowedSize(mime: (typeof MIME_TYPES)[number], size: number): boolean {
  return size <= (mime === "application/pdf" ? PDF_MAX_BYTES : IMAGE_MAX_BYTES);
}

function libraryKey(userId: string, id: string, mime: (typeof MIME_TYPES)[number]): string {
  return `library/${userId}/${id}.${EXTENSIONS[mime]}`;
}

function publicFile(file: StoredLibraryFile) {
  return {
    id: file.id,
    name: file.name,
    mime: file.mime,
    size: file.size,
    visibility: file.visibility,
    isAiGenerated: file.isAiGenerated,
    createdAt: file.createdAt,
    uploadedBy: file.uploadedBy,
  };
}

export const libraryRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    "/library/files",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const query = listQuerySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ message: "Invalid Library search." });
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Authentication required." });
      }
      const files = await listLibraryFiles(
        request.currentUser.id,
        request.currentUser.role,
        query.data.search,
        query.data.scope,
      );
      return { files };
    },
  );

  app.post(
    "/library/uploads",
    {
      preHandler: requireRoles("admin", "tutor"),
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const body = uploadSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ message: "Choose a PDF, PNG, JPEG, WebP or GIF file." });
      }
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Authentication required." });
      }
      if (!isAllowedSize(body.data.mime, body.data.size)) {
        return reply.code(413).send({ message: "That file is too large." });
      }
      if (!isStorageConfigured()) {
        return reply.code(503).send({ message: "File storage isn't set up yet." });
      }

      const id = randomUUID();
      const key = libraryKey(request.currentUser.id, id, body.data.mime);
      return reply.code(201).send({
        id,
        key,
        uploadUrl: presignUpload(key, body.data.mime, body.data.size, UPLOAD_EXPIRES),
        expiresIn: UPLOAD_EXPIRES,
      });
    },
  );

  app.post(
    "/library/uploads/:id/complete",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = idParamsSchema.safeParse(request.params);
      const body = completeSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ message: "Invalid Library upload details." });
      }
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Authentication required." });
      }
      if (!isAllowedSize(body.data.mime, body.data.size)) {
        return reply.code(413).send({ message: "That file is too large." });
      }
      if (!isStorageConfigured()) {
        return reply.code(503).send({ message: "File storage isn't set up yet." });
      }

      const key = libraryKey(request.currentUser.id, params.data.id, body.data.mime);
      const object = await getObjectMetadata(key);
      if (!object) {
        return reply.code(409).send({ message: "The upload is incomplete. Please try again." });
      }
      if (
        object.bytes !== body.data.size ||
        object.contentType.split(";")[0].trim().toLowerCase() !== body.data.mime
      ) {
        return reply.code(400).send({ message: "The uploaded file does not match its details." });
      }

      const file = await createLibraryFile({
        id: params.data.id,
        name: body.data.name,
        mime: body.data.mime,
        size: body.data.size,
        r2Key: key,
        uploadedById: request.currentUser.id,
        visibility: body.data.visibility,
      });
      return reply.code(201).send({ file: publicFile(file) });
    },
  );

  app.get(
    "/library/files/:id/download-url",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = idParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid Library file id." });
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Authentication required." });
      }
      const file = await getLibraryFile(params.data.id);
      if (!file) return reply.code(404).send({ message: "Library file not found." });
      if (
        request.currentUser.role !== "admin" &&
        file.uploadedById !== request.currentUser.id &&
        file.visibility !== "organisation"
      ) {
        return reply.code(404).send({ message: "Library file not found." });
      }
      if (!isStorageConfigured()) {
        return reply.code(503).send({ message: "File storage isn't set up yet." });
      }
      return {
        url: presignDownload(file.r2Key, DOWNLOAD_EXPIRES),
        expiresIn: DOWNLOAD_EXPIRES,
      };
    },
  );

  app.patch(
    "/library/files/:id",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = idParamsSchema.safeParse(request.params);
      const body = updateSchema.safeParse(request.body);
      if (!params.success) return reply.code(400).send({ message: "Invalid Library file id." });
      if (!body.success) return reply.code(400).send({ message: "Invalid Library file changes." });
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Authentication required." });
      }
      const file = await getLibraryFile(params.data.id);
      if (!file) return reply.code(404).send({ message: "Library file not found." });
      if (
        request.currentUser.role !== "admin" &&
        (file.uploadedById === null || file.uploadedById !== request.currentUser.id)
      ) {
        return reply.code(403).send({ message: "Only the owner or an admin can change this file." });
      }
      const updated = await updateLibraryFile(params.data.id, body.data);
      if (!updated) return reply.code(404).send({ message: "Library file not found." });
      return { file: publicFile(updated) };
    },
  );

  app.delete(
    "/library/files/:id",
    { preHandler: requireRoles("admin", "tutor") },
    async (request, reply) => {
      const params = idParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: "Invalid Library file id." });
      if (!request.currentUser) {
        return reply.code(401).send({ message: "Authentication required." });
      }
      const file = await getLibraryFile(params.data.id);
      if (!file) return reply.code(404).send({ message: "Library file not found." });
      if (
        request.currentUser.role !== "admin" &&
        (file.uploadedById === null || file.uploadedById !== request.currentUser.id)
      ) {
        return reply.code(403).send({ message: "Only the owner or an admin can delete this file." });
      }
      if (!isStorageConfigured()) {
        return reply.code(503).send({ message: "File storage isn't set up yet." });
      }

      await deleteObject(file.r2Key);
      if (!(await removeLibraryFileRecord(file.id))) {
        return reply.code(404).send({ message: "Library file not found." });
      }
      return { message: "Library file deleted." };
    },
  );
};
