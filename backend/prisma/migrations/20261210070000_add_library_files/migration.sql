CREATE TYPE "library_visibility" AS ENUM ('private', 'organisation');

CREATE TABLE "library_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" BIGINT NOT NULL,
    "r2_key" TEXT NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "visibility" "library_visibility" NOT NULL DEFAULT 'organisation',
    "is_ai_generated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "library_files_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_files_name_check" CHECK (length(btrim("name")) > 0),
    CONSTRAINT "library_files_mime_check" CHECK (
        "mime" IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif')
    ),
    CONSTRAINT "library_files_size_check" CHECK ("size" > 0)
);

CREATE UNIQUE INDEX "library_files_r2_key_key" ON "library_files"("r2_key");
CREATE INDEX "library_files_uploaded_by_created_at_idx" ON "library_files"("uploaded_by", "created_at");
CREATE INDEX "library_files_visibility_created_at_idx" ON "library_files"("visibility", "created_at");

ALTER TABLE "library_files" ADD CONSTRAINT "library_files_uploaded_by_fkey"
    FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
