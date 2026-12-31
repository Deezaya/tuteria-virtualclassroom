import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../../db.js";

export function createSpaceToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSpaceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

type AccountForSpace = { role: string; deactivatedAt: Date | null } | null;

/**
 * Who runs a space: an Admin (every space), or the Teacher assigned to it. Teachers are stored
 * with the role "tutor". A deactivated account runs nothing.
 */
export function canRunSpace(
  account: AccountForSpace,
  accountId: string,
  space: { teacherId: string | null },
): boolean {
  if (!account || account.deactivatedAt) return false;
  return account.role === "admin" || (account.role === "tutor" && space.teacherId === accountId);
}

/**
 * A space the signed-in person may manage (links, quizzes, settings). The role is read from the
 * database, not from the login token, so a changed role counts straight away.
 * Database trips: 1 (the space and the account, side by side).
 */
export async function findManageableSpace(
  request: FastifyRequest,
  reply: FastifyReply,
  spaceId: string,
): Promise<{ id: string; creatorId: string; teacherId: string | null } | null> {
  const userId = request.currentUser?.id;
  if (!userId) {
    await reply.code(401).send({ message: "Unauthorized" });
    return null;
  }
  const [space, account] = await Promise.all([
    prisma.space.findUnique({
      where: { id: spaceId },
      select: { id: true, creatorId: true, teacherId: true },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, deactivatedAt: true },
    }),
  ]);

  if (!space) {
    await reply.code(404).send({ message: "Space not found" });
    return null;
  }
  if (!canRunSpace(account, userId, space)) {
    await reply.code(403).send({ message: "This space is not assigned to you." });
    return null;
  }

  return space;
}
