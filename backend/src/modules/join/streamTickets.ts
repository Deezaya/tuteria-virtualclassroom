import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../../db.js";

export type EventStreamKind = "join" | "session";

const ticketLifetimeMs = 60_000;

function hashTicket(ticket: string): string {
  return createHash("sha256").update(ticket).digest("hex");
}

export async function createEventStreamTicket(
  participantId: string,
  sessionId: string,
  stream: EventStreamKind,
): Promise<string> {
  const now = new Date();
  const ticket = randomBytes(32).toString("base64url");
  await prisma.eventStreamTicket.deleteMany({
    where: { expiresAt: { lte: now } },
  });
  await prisma.eventStreamTicket.create({
    data: {
      tokenHash: hashTicket(ticket),
      participantId,
      sessionId,
      stream,
      expiresAt: new Date(now.getTime() + ticketLifetimeMs),
    },
  });
  return ticket;
}

export async function consumeEventStreamTicket(
  ticket: string,
  sessionId: string | null,
  stream: EventStreamKind,
): Promise<{ participantId: string; sessionId: string } | null> {
  const tokenHash = hashTicket(ticket);
  const now = new Date();
  const record = await prisma.eventStreamTicket.findUnique({
    where: { tokenHash },
    select: { id: true, participantId: true, sessionId: true, stream: true, expiresAt: true },
  });
  if (
    !record ||
    record.stream !== stream ||
    (sessionId !== null && record.sessionId !== sessionId) ||
    record.expiresAt <= now
  ) {
    return null;
  }

  const consumed = await prisma.eventStreamTicket.updateMany({
    where: {
      id: record.id,
      stream,
      consumedAt: null,
      expiresAt: { gt: now },
      ...(sessionId === null ? {} : { sessionId }),
    },
    data: { consumedAt: now },
  });
  if (consumed.count !== 1) return null;

  return { participantId: record.participantId, sessionId: record.sessionId };
}
