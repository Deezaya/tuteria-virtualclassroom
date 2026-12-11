-- Additive only: one new table and two new columns with defaults.

CREATE TABLE "organisation_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organisation_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organisation_settings_single_row_check" CHECK ("id" = 'default')
);

ALTER TABLE "spaces" ADD COLUMN "settingsOverrides" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "sessions" ADD COLUMN "waitingRoom" BOOLEAN NOT NULL DEFAULT true;
