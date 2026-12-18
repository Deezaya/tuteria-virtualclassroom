-- Whether students may control the shared browser. Defaults to locked (false), so every existing row
-- and the currently deployed backend keep working unchanged. Additive only.
ALTER TABLE "browser_sessions"
ADD COLUMN "studentsUnlocked" BOOLEAN NOT NULL DEFAULT false;
