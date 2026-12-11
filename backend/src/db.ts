import "dotenv/config";
import { PrismaClient } from "@prisma/client";

/**
 * Gives the database connection pool roomier defaults, unless DATABASE_URL already
 * sets them. Prisma's own defaults (5 connections, waiting 10 seconds) run out
 * quickly when connections to the database are slow to open.
 */
function databaseUrlWithPoolDefaults(): string | undefined {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return undefined;
  const defaults: Record<string, string> = {
    connection_limit: "10",
    pool_timeout: "30",
    connect_timeout: "30",
  };
  let result = url;
  for (const [name, value] of Object.entries(defaults)) {
    if (new RegExp(`[?&]${name}=`).test(result)) continue;
    result += `${result.includes("?") ? "&" : "?"}${name}=${value}`;
  }
  return result;
}

export const prisma = new PrismaClient({ datasourceUrl: databaseUrlWithPoolDefaults() });
