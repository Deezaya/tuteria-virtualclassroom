-- User types: Admin, Teacher (stored as "tutor"), Student and Parent.
-- Additive only: new enum values, new nullable columns, new tables and indexes.
-- Nothing is dropped and no existing column is changed. The only statement that
-- updates existing rows is the teacherId fill at the end of this file.

-- 1. New enum values. Nothing below uses them, so this is safe in one migration.
ALTER TYPE "UserRole" ADD VALUE 'parent';
ALTER TYPE "ClassRole" ADD VALUE 'parent';

-- Teachers only: human or AI. Empty means human.
CREATE TYPE "TeacherKind" AS ENUM ('human', 'ai');

-- 2. New nullable columns on users. Existing rows get NULL (human, not deactivated).
ALTER TABLE "users" ADD COLUMN "teacherKind" "TeacherKind";
ALTER TABLE "users" ADD COLUMN "deactivatedAt" TIMESTAMP(3);

-- 3. The one Teacher assigned to each space. If that account is ever deleted the space stays, with no Teacher.
ALTER TABLE "spaces" ADD COLUMN "teacherId" UUID;
CREATE INDEX "spaces_teacherId_idx" ON "spaces"("teacherId");
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_teacherId_fkey"
    FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. The class list: Students an Admin assigned to a space.
CREATE TABLE "space_students" (
    "spaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "assignedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "space_students_pkey" PRIMARY KEY ("spaceId", "userId")
);

CREATE INDEX "space_students_userId_idx" ON "space_students"("userId");

ALTER TABLE "space_students" ADD CONSTRAINT "space_students_spaceId_fkey"
    FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "space_students" ADD CONSTRAINT "space_students_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "space_students" ADD CONSTRAINT "space_students_assignedById_fkey"
    FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Parent linked to their child (a Student). A parent cannot be linked to themselves.
CREATE TABLE "parent_links" (
    "parentId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parent_links_pkey" PRIMARY KEY ("parentId", "studentId"),
    CONSTRAINT "parent_links_not_self_check" CHECK ("parentId" <> "studentId")
);

CREATE INDEX "parent_links_studentId_idx" ON "parent_links"("studentId");

ALTER TABLE "parent_links" ADD CONSTRAINT "parent_links_parentId_fkey"
    FOREIGN KEY ("parentId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "parent_links" ADD CONSTRAINT "parent_links_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "parent_links" ADD CONSTRAINT "parent_links_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. Invite emails. Only a hash of the invite code is stored, never the code itself.
CREATE TABLE "user_invites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_invites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_invites_tokenHash_key" ON "user_invites"("tokenHash");
CREATE INDEX "user_invites_userId_createdAt_idx" ON "user_invites"("userId", "createdAt");

ALTER TABLE "user_invites" ADD CONSTRAINT "user_invites_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_invites" ADD CONSTRAINT "user_invites_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Buzz: a short message from a Teacher to the students of a space.
CREATE TABLE "buzzes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "spaceId" UUID NOT NULL,
    "senderId" UUID,
    "body" VARCHAR(500) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "buzzes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "buzzes_body_not_blank_check" CHECK (char_length(btrim("body")) > 0)
);

CREATE INDEX "buzzes_spaceId_createdAt_idx" ON "buzzes"("spaceId", "createdAt");

ALTER TABLE "buzzes" ADD CONSTRAINT "buzzes_spaceId_fkey"
    FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "buzzes" ADD CONSTRAINT "buzzes_senderId_fkey"
    FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Who each buzz went to. It stays until the student dismisses it.
CREATE TABLE "buzz_recipients" (
    "buzzId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "dismissedAt" TIMESTAMP(3),

    CONSTRAINT "buzz_recipients_pkey" PRIMARY KEY ("buzzId", "userId")
);

CREATE INDEX "buzz_recipients_userId_dismissedAt_idx" ON "buzz_recipients"("userId", "dismissedAt");

ALTER TABLE "buzz_recipients" ADD CONSTRAINT "buzz_recipients_buzzId_fkey"
    FOREIGN KEY ("buzzId") REFERENCES "buzzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "buzz_recipients" ADD CONSTRAINT "buzz_recipients_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 8. The only update to existing rows: existing tutors stay the Teacher of the spaces they created.
-- It fills the new teacherId column only, only where it is still empty, and only when the
-- creator's account is a tutor. Spaces created by an Admin keep no Teacher until one is assigned.
UPDATE "spaces" AS s
SET "teacherId" = s."creatorId"
FROM "users" AS u
WHERE u."id" = s."creatorId"
  AND u."role" = 'tutor'
  AND s."teacherId" IS NULL;
