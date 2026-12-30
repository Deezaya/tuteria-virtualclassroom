import { randomUUID } from "node:crypto";
import { DataPacket_Kind, RoomServiceClient } from "livekit-server-sdk";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "../../config.js";
import { prisma } from "../../db.js";
import {
  getObjectMetadata,
  isStorageConfigured,
  presignDownload,
  presignUpload,
} from "../../services/storage.js";
import { findChatParticipant } from "./service.js";
import { readPermissions } from "../sessions/permissions.js";

/** Files that can be attached to a chat message, with the extension each is stored under. */
const ATTACHMENT_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
};
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const UPLOAD_EXPIRES = 600;
const VIEW_EXPIRES = 3600;
const ATTACHMENT_KEY_PATTERN =
  /^spaces\/[0-9a-f-]{36}\/chat\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]{2,4}$/;

const sessionParamsSchema = z.object({ sessionId: z.string().uuid() });
const messageParamsSchema = z.object({
  sessionId: z.string().uuid(),
  messageId: z.string().uuid(),
});
const sendBodySchema = z
  .object({
    body: z.string().trim().max(2000),
    attachment: z
      .object({
        key: z.string().max(300),
        name: z.string().max(300),
      })
      .optional(),
  })
  .refine((value) => value.body.length > 0 || value.attachment !== undefined);
const uploadBodySchema = z.object({
  name: z.string().max(300),
  contentType: z.string().max(200),
  bytes: z.number().int().positive(),
});
const historyQuerySchema = z.object({
  before: z.string().datetime().optional(),
});

const errorResponse = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
};

const chatMessageSchema = {
  type: "object",
  properties: {
    id: { type: "string", format: "uuid" },
    senderName: { type: "string", nullable: true },
    senderRole: {
      type: "string",
      enum: ["admin", "tutor", "student", "guest", "observer"],
    },
    participantId: { type: "string", format: "uuid" },
    body: { type: "string" },
    attachment: {
      type: "object",
      nullable: true,
      properties: {
        name: { type: "string" },
        mime: { type: "string" },
        size: { type: "integer" },
      },
    },
    createdAt: { type: "string", format: "date-time" },
  },
  required: ["id", "senderName", "senderRole", "participantId", "body", "createdAt"],
};

const messageSelect = {
  id: true,
  senderName: true,
  senderRole: true,
  participantId: true,
  body: true,
  attachmentName: true,
  attachmentMime: true,
  attachmentSize: true,
  createdAt: true,
} as const;

type StoredMessage = {
  id: string;
  senderName: string;
  senderRole: string;
  participantId: string;
  body: string;
  attachmentName: string | null;
  attachmentMime: string | null;
  attachmentSize: number | null;
  createdAt: Date;
};

/** The message as browsers see it: the storage key is never included. */
function toApiMessage(message: StoredMessage) {
  const { attachmentName, attachmentMime, attachmentSize, ...rest } = message;
  return {
    ...rest,
    attachment:
      attachmentName && attachmentMime && attachmentSize !== null
        ? { name: attachmentName, mime: attachmentMime, size: attachmentSize }
        : null,
  };
}

/** A file name that is safe to show: no folders, no control characters. */
function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (cleaned || "file").slice(0, 200);
}

const liveKitRoomService = new RoomServiceClient(
  config.LIVEKIT_URL,
  config.LIVEKIT_API_KEY,
  config.LIVEKIT_API_SECRET,
);

export const chatRoutes: FastifyPluginAsync = async (app) => {
  const rateLimitIdentities = new WeakMap<FastifyRequest, string>();
  const checkSendRateLimit = app.createRateLimit({
    max: 20,
    timeWindow: "1 minute",
    keyGenerator: (request) =>
      rateLimitIdentities.get(request) ?? `ip:${request.ip}`,
  });

  app.post(
    "/sessions/:sessionId/chat/uploads",
    {
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: {
        tags: ["Chat"],
        summary: "Get a link to upload one file to attach to a chat message",
        description:
          "Tutors and admins always; others need the File uploads permission. Observers cannot attach files. The link only accepts a file of the stated type and exact size.",
        security: [{ participantCookieAuth: [] }, { cookieAuth: [] }],
        params: {
          type: "object",
          required: ["sessionId"],
          properties: { sessionId: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          required: ["name", "contentType", "bytes"],
          properties: {
            name: { type: "string" },
            contentType: { type: "string" },
            bytes: { type: "integer", minimum: 1 },
          },
        },
        response: {
          200: {
            type: "object",
            properties: {
              key: { type: "string" },
              uploadUrl: { type: "string" },
              expiresIn: { type: "integer" },
            },
            required: ["key", "uploadUrl", "expiresIn"],
          },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          413: errorResponse,
          503: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      const body = uploadBodySchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ message: "Invalid upload request" });
      }

      const participant = await findChatParticipant(request, params.data.sessionId);
      if (!participant) {
        return reply.code(401).send({ message: "Admitted participant required" });
      }
      if (participant.status !== "admitted" || participant.classRole === "observer") {
        return reply.code(403).send({ message: "Access not available" });
      }
      const permissions = readPermissions(participant.permissions);
      if (!permissions.chat) {
        return reply.code(403).send({ message: "Chat has been turned off by the host" });
      }
      const host = participant.classRole === "admin" || participant.classRole === "tutor";
      if (!host && !permissions.fileUploads) {
        return reply.code(403).send({ message: "Your teacher hasn't allowed file uploads." });
      }

      const extension = ATTACHMENT_TYPES[body.data.contentType];
      if (!extension) {
        return reply.code(400).send({
          message: "That file type can't be sent in chat. Use an image, PDF, Word, Excel, PowerPoint or text file.",
        });
      }
      if (body.data.bytes > MAX_ATTACHMENT_BYTES) {
        return reply.code(413).send({ message: "That file is too large. The limit is 10 MB." });
      }
      if (!isStorageConfigured()) {
        return reply.code(503).send({ message: "File storage isn't set up yet." });
      }

      const key = `spaces/${participant.session.spaceId}/chat/${params.data.sessionId}/${randomUUID()}.${extension}`;
      return reply.send({
        key,
        uploadUrl: presignUpload(key, body.data.contentType, body.data.bytes, UPLOAD_EXPIRES),
        expiresIn: UPLOAD_EXPIRES,
      });
    },
  );

  app.post(
    "/sessions/:sessionId/chat",
    {
      schema: {
        tags: ["Chat"],
        summary: "Send a chat message",
        description:
          "Only admitted participants may send messages. Observers cannot send chat messages. A message may carry one file uploaded through the chat upload link.",
        security: [{ participantCookieAuth: [] }, { cookieAuth: [] }],
        params: {
          type: "object",
          required: ["sessionId"],
          properties: { sessionId: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          required: ["body"],
          properties: {
            body: { type: "string", maxLength: 2000 },
            attachment: {
              type: "object",
              required: ["key", "name"],
              properties: { key: { type: "string" }, name: { type: "string" } },
            },
          },
        },
        response: {
          201: chatMessageSchema,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          429: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ message: "Invalid session id" });
      }
      const parsedBody = sendBodySchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.code(400).send({ message: "Write a message of up to 2000 characters, or attach a file" });
      }

      const participant = await findChatParticipant(request, params.data.sessionId);
      if (!participant) {
        return reply.code(401).send({ message: "Admitted participant required" });
      }
      if (participant.status !== "admitted") {
        return reply.code(403).send({ message: "Admitted participant required" });
      }
      if (participant.classRole === "observer") {
        return reply.code(403).send({ message: "Observers cannot send chat messages" });
      }
      const permissions = readPermissions(participant.permissions);
      if (!permissions.chat) {
        return reply.code(403).send({ message: "Chat has been turned off by the host" });
      }

      let attachment:
        | { key: string; name: string; mime: string; size: number }
        | null = null;
      if (parsedBody.data.attachment) {
        const host = participant.classRole === "admin" || participant.classRole === "tutor";
        if (!host && !permissions.fileUploads) {
          return reply.code(403).send({ message: "Your teacher hasn't allowed file uploads." });
        }
        const { key, name } = parsedBody.data.attachment;
        // Only files uploaded for this class, through the chat upload link.
        const prefix = `spaces/${participant.session.spaceId}/chat/${params.data.sessionId}/`;
        if (!key.startsWith(prefix) || !ATTACHMENT_KEY_PATTERN.test(key)) {
          return reply.code(400).send({ message: "That file can't be attached." });
        }
        if (!isStorageConfigured()) {
          return reply.code(400).send({ message: "File storage isn't set up yet." });
        }
        let stored: Awaited<ReturnType<typeof getObjectMetadata>>;
        try {
          stored = await getObjectMetadata(key);
        } catch {
          return reply.code(400).send({ message: "We couldn't check the uploaded file. Please try again." });
        }
        if (
          !stored ||
          !ATTACHMENT_TYPES[stored.contentType] ||
          stored.bytes > MAX_ATTACHMENT_BYTES
        ) {
          return reply.code(400).send({ message: "The uploaded file wasn't found. Please try again." });
        }
        attachment = {
          key,
          name: cleanFileName(name),
          mime: stored.contentType,
          size: stored.bytes,
        };
      }

      rateLimitIdentities.set(request, `participant:${participant.id}`);
      const rateLimit = await checkSendRateLimit(request);
      if (!rateLimit.isAllowed && rateLimit.isExceeded) {
        return reply.code(429).send({ message: "Chat message limit exceeded" });
      }

      const saved = await prisma.chatMessage.create({
        data: {
          spaceId: participant.session.spaceId,
          sessionId: params.data.sessionId,
          participantId: participant.id,
          senderName: participant.displayName ?? "Participant",
          senderRole: participant.classRole,
          body: parsedBody.data.body,
          ...(attachment
            ? {
                attachmentKey: attachment.key,
                attachmentName: attachment.name,
                attachmentMime: attachment.mime,
                attachmentSize: attachment.size,
              }
            : {}),
        },
        select: messageSelect,
      });
      const message = toApiMessage(saved);

      await liveKitRoomService.sendData(
        params.data.sessionId,
        Buffer.from(JSON.stringify(message)),
        DataPacket_Kind.RELIABLE,
        { topic: "chat" },
      );

      return reply.code(201).send(message);
    },
  );

  app.get(
    "/sessions/:sessionId/chat/:messageId/attachment",
    {
      config: { rateLimit: { max: 240, timeWindow: "1 minute" } },
      schema: {
        tags: ["Chat"],
        summary: "Get a short-lived link to view or download a chat attachment",
        description:
          "Only for admitted participants of the same space as the message.",
        security: [{ participantCookieAuth: [] }, { cookieAuth: [] }],
        params: {
          type: "object",
          required: ["sessionId", "messageId"],
          properties: {
            sessionId: { type: "string", format: "uuid" },
            messageId: { type: "string", format: "uuid" },
          },
        },
        response: {
          200: {
            type: "object",
            properties: {
              url: { type: "string" },
              expiresIn: { type: "integer" },
            },
            required: ["url", "expiresIn"],
          },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          503: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const params = messageParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ message: "Invalid request" });
      }
      const participant = await findChatParticipant(request, params.data.sessionId);
      if (!participant) {
        return reply.code(401).send({ message: "Admitted participant required" });
      }
      if (participant.status !== "admitted") {
        return reply.code(403).send({ message: "Admitted participant required" });
      }
      if (!isStorageConfigured()) {
        return reply.code(503).send({ message: "File storage isn't set up yet." });
      }

      // History is shared by the whole space, so the space is what must match.
      const message = await prisma.chatMessage.findFirst({
        where: { id: params.data.messageId, spaceId: participant.session.spaceId },
        select: { attachmentKey: true },
      });
      if (!message?.attachmentKey) {
        return reply.code(404).send({ message: "Attachment not found" });
      }
      return reply.send({
        url: presignDownload(message.attachmentKey, VIEW_EXPIRES),
        expiresIn: VIEW_EXPIRES,
      });
    },
  );

  app.get(
    "/sessions/:sessionId/chat",
    {
      schema: {
        tags: ["Chat"],
        summary: "Get recent chat messages",
        description:
          "Returns the latest 100 messages from the admitted participant's space, oldest first. Observers may read chat history.",
        security: [{ participantCookieAuth: [] }, { cookieAuth: [] }],
        params: {
          type: "object",
          required: ["sessionId"],
          properties: { sessionId: { type: "string", format: "uuid" } },
        },
        querystring: {
          type: "object",
          properties: {
            before: {
              type: "string",
              format: "date-time",
              description: "Return messages created before this timestamp.",
            },
          },
        },
        response: {
          200: {
            type: "object",
            properties: {
              messages: { type: "array", items: chatMessageSchema },
            },
            required: ["messages"],
          },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const params = sessionParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ message: "Invalid session id" });
      }
      const query = historyQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ message: "Invalid chat cursor" });
      }

      const participant = await findChatParticipant(request, params.data.sessionId);
      if (!participant) {
        return reply.code(401).send({ message: "Admitted participant required" });
      }
      if (participant.status !== "admitted") {
        return reply.code(403).send({ message: "Admitted participant required" });
      }

      const messages = await prisma.chatMessage.findMany({
        where: {
          spaceId: participant.session.spaceId,
          ...(query.data.before
            ? { createdAt: { lt: new Date(query.data.before) } }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
        select: messageSelect,
      });

      return {
        messages: messages.reverse().map((message) => ({
          ...toApiMessage(message),
          senderName:
            message.senderRole === "observer" ? null : message.senderName,
        })),
      };
    },
  );
};
