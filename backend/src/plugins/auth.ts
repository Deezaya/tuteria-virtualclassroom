import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { prisma } from "../db.js";
import type { UserRole } from "@prisma/client";

export type AuthenticatedUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
};

declare module "fastify" {
  interface FastifyRequest {
    currentUser: AuthenticatedUser | null;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: {
      sub: string;
      name?: string;
      email?: string;
      role?: UserRole;
      aud?: string;
      classRole?: string;
      guestSessionId?: string;
      tokenUse?: "guest";
      documentName?: string;
      editing?: boolean;
      spy?: boolean;
    };
    user: {
      sub: string;
      name?: string;
      email?: string;
      role?: UserRole;
      aud?: string;
      guestSessionId?: string;
      tokenUse?: "guest";
    };
  }
}

export function registerAuthDecorators(app: FastifyInstance): void {
  app.decorateRequest("currentUser", null);
}

/**
 * Who is signed in, read from the database rather than trusted from the login token, so a
 * changed type or a deactivated account counts at once. A short cache keeps this from costing a
 * database trip on every request; this server clears an entry the moment that account changes.
 */
const ACCOUNT_CACHE_MS = 30_000;
const ACCOUNT_CACHE_LIMIT = 5_000;
const accountCache = new Map<string, { account: AuthenticatedUser | null; expiresAt: number }>();

/** Call after changing an account's type, name or deactivating it. */
export function forgetAccount(userId: string): void {
  accountCache.delete(userId);
}

/** The active account for this id, or null if it is missing or deactivated. */
export async function loadActiveAccount(userId: string): Promise<AuthenticatedUser | null> {
  const now = Date.now();
  const cached = accountCache.get(userId);
  if (cached && cached.expiresAt > now) return cached.account;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true, deactivatedAt: true },
  });
  const account = user && !user.deactivatedAt
    ? { id: user.id, name: user.name, email: user.email, role: user.role }
    : null;
  if (accountCache.size >= ACCOUNT_CACHE_LIMIT) accountCache.clear();
  accountCache.set(userId, { account, expiresAt: now + ACCOUNT_CACHE_MS });
  return account;
}

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  try {
    await request.jwtVerify();
  } catch {
    await reply.code(401).send({ message: "Unauthorized" });
    return;
  }

  const userId = request.user.sub;
  if (!userId) {
    await reply.code(401).send({ message: "Unauthorized" });
    return;
  }

  // The role and the account's state come from the database (see loadActiveAccount), never
  // from the token. A deactivated account is signed out.
  const user = await loadActiveAccount(userId);
  if (!user) {
    await reply.code(401).send({ message: "Unauthorized" });
    return;
  }

  request.currentUser = user;
}

export function requireRoles(
  ...allowedRoles: AuthenticatedUser["role"][]
): preHandlerHookHandler {
  return async (request, reply) => {
    await authenticate(request, reply);
    if (reply.sent) return;

    if (!request.currentUser || !allowedRoles.includes(request.currentUser.role)) {
      await reply.code(403).send({ message: "Forbidden" });
    }
  };
}
