import type { UserRole } from "@prisma/client";
import { prisma } from "../../db.js";

export type LibraryVisibility = "private" | "organisation";
export type LibraryScope = "all" | "mine";

export type LibraryFile = {
  id: string;
  name: string;
  mime: string;
  size: number;
  visibility: LibraryVisibility;
  isAiGenerated: boolean;
  createdAt: Date;
  uploadedBy: { id: string | null; name: string };
};

export type StoredLibraryFile = LibraryFile & {
  r2Key: string;
  uploadedById: string | null;
};

type LibraryFileRow = {
  id: string;
  name: string;
  mime: string;
  size: number;
  visibility: LibraryVisibility;
  isAiGenerated: boolean;
  createdAt: Date;
  r2Key: string;
  uploadedById: string | null;
  uploadedByName: string | null;
};

function toStoredFile(row: LibraryFileRow): StoredLibraryFile {
  return {
    id: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    visibility: row.visibility,
    isAiGenerated: row.isAiGenerated,
    createdAt: row.createdAt,
    r2Key: row.r2Key,
    uploadedById: row.uploadedById,
    uploadedBy: {
      id: row.uploadedById,
      name: row.uploadedByName ?? "Former tutor",
    },
  };
}

export async function listLibraryFiles(
  userId: string,
  role: UserRole,
  search: string,
  scope: LibraryScope,
): Promise<LibraryFile[]> {
  const rows = await prisma.$queryRaw<LibraryFileRow[]>`
    SELECT
      f."id"::text AS "id",
      f."name" AS "name",
      f."mime" AS "mime",
      f."size"::integer AS "size",
      f."visibility"::text AS "visibility",
      f."is_ai_generated" AS "isAiGenerated",
      f."created_at" AS "createdAt",
      f."r2_key" AS "r2Key",
      f."uploaded_by"::text AS "uploadedById",
      u."name" AS "uploadedByName"
    FROM "library_files" f
    LEFT JOIN "users" u ON u."id" = f."uploaded_by"
    WHERE (${search} = '' OR strpos(lower(f."name"), lower(${search})) > 0)
      AND (
        (${scope === "all" && role === "admin"}::boolean)
        OR f."uploaded_by" = ${userId}::uuid
        OR (${scope === "all"}::boolean AND f."visibility" = 'organisation')
      )
    ORDER BY f."created_at" DESC, f."id" DESC
  `;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    visibility: row.visibility,
    isAiGenerated: row.isAiGenerated,
    createdAt: row.createdAt,
    uploadedBy: {
      id: row.uploadedById,
      name: row.uploadedByName ?? "Former tutor",
    },
  }));
}

export async function getLibraryFile(id: string): Promise<StoredLibraryFile | null> {
  const rows = await prisma.$queryRaw<LibraryFileRow[]>`
    SELECT
      f."id"::text AS "id",
      f."name" AS "name",
      f."mime" AS "mime",
      f."size"::integer AS "size",
      f."visibility"::text AS "visibility",
      f."is_ai_generated" AS "isAiGenerated",
      f."created_at" AS "createdAt",
      f."r2_key" AS "r2Key",
      f."uploaded_by"::text AS "uploadedById",
      u."name" AS "uploadedByName"
    FROM "library_files" f
    LEFT JOIN "users" u ON u."id" = f."uploaded_by"
    WHERE f."id" = ${id}::uuid
    LIMIT 1
  `;
  return rows[0] ? toStoredFile(rows[0]) : null;
}

export async function createLibraryFile(input: {
  id: string;
  name: string;
  mime: string;
  size: number;
  r2Key: string;
  uploadedById: string;
  visibility: LibraryVisibility;
}): Promise<StoredLibraryFile> {
  await prisma.$executeRaw`
    INSERT INTO "library_files" (
      "id", "name", "mime", "size", "r2_key", "uploaded_by", "visibility"
    ) VALUES (
      ${input.id}::uuid,
      ${input.name},
      ${input.mime},
      ${BigInt(input.size)},
      ${input.r2Key},
      ${input.uploadedById}::uuid,
      ${input.visibility}::"library_visibility"
    )
  `;
  const file = await getLibraryFile(input.id);
  if (!file) throw new Error("The uploaded Library file was not saved.");
  return file;
}

export async function updateLibraryFile(
  id: string,
  changes: { name?: string; visibility?: LibraryVisibility },
): Promise<StoredLibraryFile | null> {
  await prisma.$executeRaw`
    UPDATE "library_files"
    SET
      "name" = COALESCE(${changes.name ?? null}::text, "name"),
      "visibility" = COALESCE(${changes.visibility ?? null}::"library_visibility", "visibility")
    WHERE "id" = ${id}::uuid
  `;
  return getLibraryFile(id);
}

export async function removeLibraryFileRecord(id: string): Promise<boolean> {
  const deleted = await prisma.$executeRaw`
    DELETE FROM "library_files" WHERE "id" = ${id}::uuid
  `;
  return deleted === 1;
}
