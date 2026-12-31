import { createHash, randomBytes } from "node:crypto";
import { Prisma, type TeacherKind, type UserRole } from "@prisma/client";
import { z } from "zod";
import { config } from "../../config.js";
import { prisma } from "../../db.js";
import { forgetAccount } from "../../plugins/auth.js";
import { sendInviteEmail } from "../../services/email.js";
import { hashPassword, normalizeEmail } from "../auth/service.js";

/**
 * Accounts and invites. Only an Admin creates accounts, always with an invite: the account exists
 * from the moment of the invite ("Invite sent"), and opening the link confirms the email and lets
 * the person choose their password, which activates it. Accounts are never deleted, only
 * deactivated, and the last active Admin can never be changed or deactivated.
 */

/** Stored account types. A Teacher is stored as "tutor". */
export const userTypes = ["admin", "tutor", "student", "parent"] as const;
const INVITE_DAYS = 7;
const INVITE_INVALID = "This invite link is no longer valid. Ask an Admin to send you a new one.";

export class UserServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "UserServiceError";
  }
}

export type UserStatus = "active" | "invited" | "invite-expired" | "deactivated";

export function typeLabel(role: UserRole): string {
  if (role === "admin") return "Admin";
  if (role === "tutor") return "Teacher";
  if (role === "student") return "Student";
  return "Parent";
}

function statusOf(
  user: {
    hashedPassword: string | null;
    deactivatedAt: Date | null;
    invites: Array<{ expiresAt: Date; usedAt: Date | null }>;
  },
  now: number,
): UserStatus {
  if (user.deactivatedAt) return "deactivated";
  if (user.hashedPassword) return "active";
  const latest = user.invites[0];
  return latest && !latest.usedAt && latest.expiresAt.getTime() > now ? "invited" : "invite-expired";
}

/** What every user row and the user page show. The password itself never leaves this file. */
const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  teacherKind: true,
  hashedPassword: true,
  deactivatedAt: true,
  createdAt: true,
  teachingSpaces: { orderBy: { name: "asc" }, select: { id: true, name: true } },
  spaceAssignments: {
    orderBy: { space: { name: "asc" } },
    select: { space: { select: { id: true, name: true } } },
  },
  invites: { orderBy: { createdAt: "desc" }, take: 1, select: { expiresAt: true, usedAt: true } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function toView(user: UserRow, now: number) {
  const spaces = user.role === "tutor"
    ? user.teachingSpaces
    : user.role === "student"
      ? user.spaceAssignments.map((row) => row.space)
      : [];
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    type: user.role,
    teacherKind: user.role === "tutor" ? (user.teacherKind ?? "human") : null,
    status: statusOf(user, now),
    createdAt: user.createdAt,
    spaces,
  };
}

export type UserView = ReturnType<typeof toView>;

// ---------- Listing

export const listUsersQuerySchema = z.object({
  type: z.enum(userTypes).optional(),
  /** Teachers only: human or AI. */
  kind: z.enum(["human", "ai"]).optional(),
  search: z.string().trim().max(100).optional(),
});

/** Database trips: 1 round for the users, then Prisma reads their spaces and latest invite. */
export async function listUsers(query: z.infer<typeof listUsersQuerySchema>) {
  const conditions: Prisma.UserWhereInput[] = [];
  if (query.type) conditions.push({ role: query.type });
  if (query.type === "tutor" && query.kind === "ai") conditions.push({ teacherKind: "ai" });
  if (query.type === "tutor" && query.kind === "human") {
    conditions.push({ OR: [{ teacherKind: null }, { teacherKind: "human" }] });
  }
  if (query.search) {
    conditions.push({
      OR: [
        { name: { contains: query.search, mode: "insensitive" } },
        { email: { contains: query.search, mode: "insensitive" } },
      ],
    });
  }
  const users = await prisma.user.findMany({
    where: conditions.length ? { AND: conditions } : {},
    orderBy: [{ name: "asc" }, { email: "asc" }],
    take: 500,
    select: userSelect,
  });
  const now = Date.now();
  return users.map((user) => toView(user, now));
}

/** Spaces for the "Assign to spaces" choice, with the Teacher each already has. */
export async function listSpaceOptions() {
  return prisma.space.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, teacher: { select: { id: true, name: true } } },
  });
}

// ---------- Invites

function createInviteToken() {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashInviteToken(token),
    expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
  };
}

function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function inviteLink(token: string): string {
  return `${config.FRONTEND_URL.replace(/\/$/, "")}/accept-invite?token=${encodeURIComponent(token)}`;
}

/**
 * Emails the invite. Until an email service is set up nothing is sent, and the Admin gets the
 * link to copy instead (only an Admin ever sees it).
 */
async function deliverInvite(
  user: { email: string; name: string; role: UserRole },
  invite: { token: string; expiresAt: Date },
) {
  const link = inviteLink(invite.token);
  const emailed = await sendInviteEmail({
    to: user.email,
    name: user.name,
    typeLabel: typeLabel(user.role),
    link,
    expiresAt: invite.expiresAt,
  });
  return emailed
    ? { emailed: true as const, expiresAt: invite.expiresAt }
    : { emailed: false as const, link, expiresAt: invite.expiresAt };
}

export const inviteUserSchema = z.object({
  type: z.enum(userTypes),
  /** Teachers only. AI Teachers are not built yet. */
  teacherKind: z.enum(["human", "ai"]).optional(),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  /** Teachers and Students only. */
  spaceIds: z.array(z.string().uuid()).max(100).default([]),
});

/**
 * Creates the account (no password yet) and its invite, assigns the chosen spaces, then sends the
 * invite. Database trips: 1 round of checks side by side, then 1 short transaction.
 */
export async function inviteUser(input: z.infer<typeof inviteUserSchema>, adminId: string) {
  if (input.type === "tutor" && input.teacherKind === "ai") {
    throw new UserServiceError("AI Teachers are coming soon.", 400);
  }
  const spaceIds = [...new Set(input.spaceIds)];
  if (spaceIds.length && input.type !== "tutor" && input.type !== "student") {
    throw new UserServiceError("Only Teachers and Students are assigned to spaces.", 400);
  }
  const email = normalizeEmail(input.email);

  const [existing, spaces] = await Promise.all([
    prisma.user.findUnique({ where: { email }, select: { id: true } }),
    spaceIds.length
      ? prisma.space.findMany({
          where: { id: { in: spaceIds } },
          select: { id: true, name: true, teacherId: true },
        })
      : Promise.resolve([]),
  ]);
  if (existing) throw new UserServiceError("An account with that email already exists.", 409);
  if (spaces.length !== spaceIds.length) {
    throw new UserServiceError("One of the chosen spaces no longer exists. Reload and try again.", 409);
  }
  const taken = input.type === "tutor" ? spaces.find((space) => space.teacherId) : undefined;
  if (taken) {
    throw new UserServiceError(`${taken.name} already has a Teacher. Each space has one Teacher.`, 409);
  }

  const invite = createInviteToken();
  let user: UserRow;
  try {
    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: input.name,
          email,
          role: input.type,
          teacherKind: input.type === "tutor" ? "human" : null,
          invites: {
            create: { tokenHash: invite.tokenHash, expiresAt: invite.expiresAt, createdById: adminId },
          },
          ...(input.type === "student" && spaceIds.length
            ? { spaceAssignments: { create: spaceIds.map((spaceId) => ({ spaceId, assignedById: adminId })) } }
            : {}),
        },
        select: { id: true },
      });
      if (input.type === "tutor" && spaceIds.length) {
        // Only spaces that still have no Teacher: one Teacher per space.
        const assigned = await tx.space.updateMany({
          where: { id: { in: spaceIds }, teacherId: null },
          data: { teacherId: created.id },
        });
        if (assigned.count !== spaceIds.length) {
          throw new UserServiceError("One of the chosen spaces was just given a Teacher. Reload and try again.", 409);
        }
      }
      return tx.user.findUniqueOrThrow({ where: { id: created.id }, select: userSelect });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new UserServiceError("An account with that email already exists.", 409);
    }
    throw error;
  }

  return { user: toView(user, Date.now()), invite: await deliverInvite(user, invite) };
}

/** A new invite for someone who has not set up their account yet. Older links stop working. */
export async function resendInvite(userId: string, adminId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true, hashedPassword: true, deactivatedAt: true },
  });
  if (!user) throw new UserServiceError("User not found.", 404);
  if (user.deactivatedAt) throw new UserServiceError("Reactivate this account before sending an invite.", 409);
  if (user.hashedPassword) throw new UserServiceError("This person has already set up their account.", 409);

  const invite = createInviteToken();
  const now = new Date();
  await prisma.$transaction([
    prisma.userInvite.updateMany({
      where: { userId, usedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    }),
    prisma.userInvite.create({
      data: { userId, tokenHash: invite.tokenHash, expiresAt: invite.expiresAt, createdById: adminId },
    }),
  ]);
  return { invite: await deliverInvite(user, invite) };
}

/** Reads an invite for the invite page. Database trips: 1. */
async function findUsableInvite(token: string) {
  const invite = await prisma.userInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    select: {
      id: true,
      expiresAt: true,
      usedAt: true,
      user: {
        select: { id: true, name: true, email: true, role: true, hashedPassword: true, deactivatedAt: true },
      },
    },
  });
  if (
    !invite ||
    invite.usedAt ||
    invite.expiresAt.getTime() <= Date.now() ||
    invite.user.deactivatedAt ||
    invite.user.hashedPassword
  ) {
    throw new UserServiceError(INVITE_INVALID, 404);
  }
  return invite;
}

export const inviteTokenSchema = z.object({ token: z.string().trim().min(20).max(128) });
export const acceptInviteSchema = inviteTokenSchema.extend({
  password: z.string().min(8, "Use at least 8 characters.").max(200),
});

export async function checkInvite(token: string) {
  const invite = await findUsableInvite(token);
  return {
    name: invite.user.name,
    email: invite.user.email,
    type: invite.user.role,
    expiresAt: invite.expiresAt,
  };
}

/**
 * Opening the invite confirms the email; choosing a password activates the account. Afterwards
 * the person signs in normally. Database trips: 1 read, then 1 short transaction.
 */
export async function acceptInvite(token: string, password: string) {
  const invite = await findUsableInvite(token);
  const hashedPassword = await hashPassword(password);
  const now = new Date();
  const [activated] = await prisma.$transaction([
    prisma.user.updateMany({
      where: { id: invite.user.id, hashedPassword: null, deactivatedAt: null },
      data: { hashedPassword },
    }),
    prisma.userInvite.updateMany({
      where: { userId: invite.user.id, usedAt: null },
      data: { usedAt: now },
    }),
  ]);
  if (activated.count === 0) throw new UserServiceError(INVITE_INVALID, 404);
  forgetAccount(invite.user.id);
  return { email: invite.user.email };
}

// ---------- One user

/** Database trips: 1 round (the user, then Prisma reads their spaces and latest invite). */
export async function getUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
  if (!user) throw new UserServiceError("User not found.", 404);
  return toView(user, Date.now());
}

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    type: z.enum(userTypes).optional(),
    teacherKind: z.enum(["human", "ai"]).optional(),
  })
  .refine((value) => value.name !== undefined || value.type !== undefined || value.teacherKind !== undefined);

/**
 * Locks the active Admins for this transaction and refuses if `userId` is the only one left.
 * Two Admins changing each other at the same moment cannot both succeed.
 */
async function keepOneAdmin(tx: Prisma.TransactionClient, userId: string) {
  const admins = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "users"
    WHERE "role" = 'admin' AND "deactivatedAt" IS NULL
    FOR UPDATE
  `;
  if (admins.some((admin) => admin.id === userId) && admins.length <= 1) {
    throw new UserServiceError("This is the last Admin. Make someone else an Admin first.", 409);
  }
}

/**
 * Edit the name, change the type, or (Teachers) the kind. Changing the type takes the person off
 * what no longer fits: a former Teacher leaves their spaces, a former Student leaves their class
 * lists and parent links, a former Parent loses their child links.
 */
export async function updateUser(
  userId: string,
  input: z.infer<typeof updateUserSchema>,
  adminId: string,
) {
  if (input.teacherKind === "ai") throw new UserServiceError("AI Teachers are coming soon.", 400);
  if (input.type !== undefined && userId === adminId) {
    throw new UserServiceError("You can't change your own type. Ask another Admin.", 409);
  }

  const user = await prisma.$transaction(async (tx) => {
    const current = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
    if (!current) throw new UserServiceError("User not found.", 404);
    const nextRole = input.type ?? current.role;
    const typeChanges = nextRole !== current.role;
    if (input.teacherKind !== undefined && nextRole !== "tutor") {
      throw new UserServiceError("Only Teachers are human or AI.", 400);
    }

    if (typeChanges && current.role === "admin") await keepOneAdmin(tx, userId);
    if (typeChanges && current.role === "tutor") {
      await tx.space.updateMany({ where: { teacherId: userId }, data: { teacherId: null } });
    }
    if (typeChanges && current.role === "student") {
      await tx.spaceStudent.deleteMany({ where: { userId } });
      await tx.parentLink.deleteMany({ where: { studentId: userId } });
    }
    if (typeChanges && current.role === "parent") {
      await tx.parentLink.deleteMany({ where: { parentId: userId } });
    }

    // Only Teachers have a kind. A new Teacher starts as human.
    let teacherKind: TeacherKind | null | undefined;
    if (nextRole !== "tutor") teacherKind = null;
    else if (input.teacherKind !== undefined) teacherKind = input.teacherKind;
    else if (typeChanges) teacherKind = "human";

    return tx.user.update({
      where: { id: userId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(typeChanges ? { role: nextRole } : {}),
        ...(teacherKind !== undefined ? { teacherKind } : {}),
      },
      select: userSelect,
    });
  });

  forgetAccount(userId);
  return toView(user, Date.now());
}

/** Deactivate: the account can no longer sign in or join. Never a delete. */
export async function deactivateUser(userId: string, adminId: string) {
  if (userId === adminId) throw new UserServiceError("You can't deactivate your own account.", 409);
  const user = await prisma.$transaction(async (tx) => {
    const current = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, deactivatedAt: true },
    });
    if (!current) throw new UserServiceError("User not found.", 404);
    if (current.deactivatedAt) throw new UserServiceError("This account is already deactivated.", 409);
    if (current.role === "admin") await keepOneAdmin(tx, userId);
    const now = new Date();
    // Any open invite stops working too.
    await tx.userInvite.updateMany({
      where: { userId, usedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });
    return tx.user.update({ where: { id: userId }, data: { deactivatedAt: now }, select: userSelect });
  });
  forgetAccount(userId);
  return toView(user, Date.now());
}

export async function reactivateUser(userId: string) {
  const updated = await prisma.user.updateMany({
    where: { id: userId, deactivatedAt: { not: null } },
    data: { deactivatedAt: null },
  });
  if (updated.count === 0) {
    const exists = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    throw new UserServiceError(exists ? "This account is already active." : "User not found.", exists ? 409 : 404);
  }
  forgetAccount(userId);
  return getUser(userId);
}
