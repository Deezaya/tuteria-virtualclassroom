import { createHash, randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma } from "../../db.js";

export const guestTokenAudience = "tuteria-guest-api";

export type GuestTokenPayload = {
  sub: string;
  aud: string;
  guestSessionId: string;
  tokenUse: "guest";
};

export function hashJoinToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function getOptionalUser(request: FastifyRequest) {
  if (!request.cookies.token) return null;

  try {
    await request.jwtVerify();
  } catch {
    return null;
  }

  const userId = request.user.sub;
  if (!userId) return null;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, deactivatedAt: true },
  });
  // A deactivated account counts as not signed in.
  if (!user || user.deactivatedAt) return null;
  return { id: user.id, name: user.name, role: user.role };
}

/**
 * The signed-in account id from the login cookie, checked but without a database trip.
 * Cookie only: a guest token left in the browser (sent as a Bearer header) must not hide the account.
 */
export async function getSignedInUserId(request: FastifyRequest): Promise<string | null> {
  if (!request.cookies.token) return null;
  try {
    await request.jwtVerify({ onlyCookie: true });
  } catch {
    return null;
  }
  return request.user.sub || null;
}

export function getGuestTokenPayload(request: FastifyRequest): GuestTokenPayload | null {
  const authorization = request.headers.authorization;
  const bearer = typeof authorization === "string"
    ? /^Bearer\s+(\S+)$/i.exec(authorization)?.[1]
    : undefined;

  if (!bearer) return null;

  try {
    const payload = request.server.jwt.verify<GuestTokenPayload>(bearer);
    if (
      payload.aud !== guestTokenAudience ||
      payload.tokenUse !== "guest" ||
      !z.string().uuid().safeParse(payload.sub).success ||
      !z.string().uuid().safeParse(payload.guestSessionId).success
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function getParticipantId(request: FastifyRequest): string | null {
  const guestToken = getGuestTokenPayload(request);
  if (guestToken) return guestToken.sub;

  const cookie = request.cookies.participant;
  if (!cookie) return null;

  const unsigned = request.unsignCookie(cookie);
  if (!unsigned.valid || !z.string().uuid().safeParse(unsigned.value).success) {
    return null;
  }

  return unsigned.value;
}

export function createObserverRandomId(): string {
  return randomUUID();
}
