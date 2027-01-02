import type { UserRole } from "@prisma/client";
import { prisma } from "../../db.js";

/**
 * Who is on a space: its one Teacher and its class list of Students. Only an Admin changes this.
 * It changes the class list only: a class that is already running is not touched (who may enter
 * is checked when someone joins, never pushed to people already inside).
 */

export class AssignmentError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AssignmentError";
  }
}

export const PARENT_MESSAGE =
  "Parents join through their child. Link this parent to a child on the Parents page.";

/** "invited" means the account exists but the invite has not been accepted yet. */
export type PersonStatus = "active" | "invited" | "deactivated";

const personSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  hashedPassword: true,
  deactivatedAt: true,
} as const;

type PersonRow = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  hashedPassword: string | null;
  deactivatedAt: Date | null;
};

/** The password itself never leaves this file; only whether one is set. */
function toPerson(user: PersonRow) {
  const status: PersonStatus = user.deactivatedAt ? "deactivated" : user.hashedPassword ? "active" : "invited";
  return { id: user.id, name: user.name, email: user.email, type: user.role, status };
}

export type Person = ReturnType<typeof toPerson>;

/** The reason this person cannot be the Teacher, or null if they can. */
function teacherProblem(user: PersonRow | null): AssignmentError | null {
  if (!user) return new AssignmentError("That person was not found.", 404);
  if (user.deactivatedAt) return new AssignmentError("This account is deactivated.", 409);
  if (user.role === "parent") return new AssignmentError(PARENT_MESSAGE, 409);
  if (user.role !== "tutor") return new AssignmentError("Only a Teacher can be the Teacher of a space.", 400);
  return null;
}

/** The reason this person cannot go on the class list, or null if they can. */
function studentProblem(user: PersonRow | null): AssignmentError | null {
  if (!user) return new AssignmentError("That person was not found.", 404);
  if (user.deactivatedAt) return new AssignmentError("This account is deactivated.", 409);
  if (user.role === "parent") return new AssignmentError(PARENT_MESSAGE, 409);
  if (user.role !== "student") return new AssignmentError("Only Students can be on the class list.", 400);
  return null;
}

// ---------- Search

/**
 * People whose email or name contains the text, not case-sensitive. A full email typed exactly
 * comes first. Everyone is returned (with their type and status) so the panel can say why a
 * Parent, an Admin or a deactivated account cannot be assigned. Database trips: 1.
 */
export async function lookupPeople(text: string) {
  const query = text.trim();
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { email: { contains: query, mode: "insensitive" } },
        { name: { contains: query, mode: "insensitive" } },
      ],
    },
    orderBy: [{ name: "asc" }, { email: "asc" }],
    take: 20,
    select: personSelect,
  });
  const exact = query.toLowerCase();
  return users
    .sort((left, right) => Number(right.email.toLowerCase() === exact) - Number(left.email.toLowerCase() === exact))
    .slice(0, 8)
    .map(toPerson);
}

// ---------- One space

/**
 * The Teacher and class list of a space. An Admin sees names, emails and status; the space's own
 * Teacher sees names only (view only). Database trips: 1 round (the space and its list side by side).
 */
export async function getAssignments(spaceId: string, viewer: { id: string; role: UserRole }) {
  const [space, rows] = await Promise.all([
    prisma.space.findUnique({
      where: { id: spaceId },
      select: { id: true, name: true, teacherId: true, teacher: { select: personSelect } },
    }),
    prisma.spaceStudent.findMany({
      where: { spaceId },
      orderBy: { user: { name: "asc" } },
      select: { user: { select: personSelect } },
    }),
  ]);
  if (!space) throw new AssignmentError("Space not found", 404);
  const isAdmin = viewer.role === "admin";
  if (!isAdmin && !(viewer.role === "tutor" && space.teacherId === viewer.id)) {
    throw new AssignmentError("This space is not assigned to you.", 403);
  }
  const students = rows.map((row) => toPerson(row.user));
  const teacher = space.teacher ? toPerson(space.teacher) : null;
  if (isAdmin) return { space: { id: space.id, name: space.name }, teacher, students };
  // View only for the Teacher: names, nothing else.
  return {
    space: { id: space.id, name: space.name },
    teacher: teacher && { id: teacher.id, name: teacher.name },
    students: students.map((student) => ({ id: student.id, name: student.name })),
  };
}

/**
 * Sets, replaces or removes (userId null) the space's one Teacher. `currentTeacherId` is who the
 * Admin saw as the Teacher: if someone else changed it meanwhile, nothing happens and they are
 * told, so a replacement is never made without seeing it. Database trips: 2 (check, then change).
 */
export async function setTeacher(spaceId: string, userId: string | null, currentTeacherId: string | null) {
  let teacher: Person | null = null;
  if (userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: personSelect });
    const problem = teacherProblem(user);
    if (problem) throw problem;
    teacher = toPerson(user!);
  }
  const updated = await prisma.space.updateMany({
    where: { id: spaceId, teacherId: currentTeacherId },
    data: { teacherId: userId },
  });
  if (updated.count === 0) {
    const exists = await prisma.space.findUnique({ where: { id: spaceId }, select: { id: true } });
    if (!exists) throw new AssignmentError("Space not found", 404);
    throw new AssignmentError("This space’s Teacher was just changed by someone else. Open the panel again.", 409);
  }
  return { teacher };
}

/** Puts a Student on the class list (no change if already there). Database trips: 2. */
export async function addStudent(spaceId: string, userId: string, adminId: string) {
  const [user, space] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: personSelect }),
    prisma.space.findUnique({ where: { id: spaceId }, select: { id: true } }),
  ]);
  if (!space) throw new AssignmentError("Space not found", 404);
  const problem = studentProblem(user);
  if (problem) throw problem;
  await prisma.spaceStudent.createMany({
    data: [{ spaceId, userId, assignedById: adminId }],
    skipDuplicates: true,
  });
  return { student: toPerson(user!) };
}

/** Takes a Student off the class list. Database trips: 1. */
export async function removeStudent(spaceId: string, userId: string) {
  const removed = await prisma.spaceStudent.deleteMany({ where: { spaceId, userId } });
  return { removed: removed.count > 0 };
}

/**
 * Checks the Teacher and Students chosen in the New space form before the space is created.
 * Database trips: 1 (everyone chosen, in one lookup), none if nobody was chosen.
 */
export async function checkNewSpaceAssignments(teacherId: string | null, studentIds: string[]) {
  const ids = [...new Set([...(teacherId ? [teacherId] : []), ...studentIds])];
  if (ids.length === 0) return;
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: personSelect });
  const byId = new Map(users.map((user) => [user.id, user]));
  if (teacherId) {
    const problem = teacherProblem(byId.get(teacherId) ?? null);
    if (problem) throw problem;
  }
  for (const studentId of studentIds) {
    const problem = studentProblem(byId.get(studentId) ?? null);
    if (problem) throw problem;
  }
}
