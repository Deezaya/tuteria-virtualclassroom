import "dotenv/config";
import { z } from "zod";

const environmentSchema = z.object({
  DATABASE_URL: z.string().trim().min(1, "DATABASE_URL is required"),
  DIRECT_URL: z.string().trim().min(1, "DIRECT_URL is required"),
  JWT_SECRET: z
    .string()
    .trim()
    .min(32, "JWT_SECRET must be at least 32 characters"),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
  FRONTEND_ORIGIN: z
    .string()
    .trim()
    .url("FRONTEND_ORIGIN must be a valid URL")
    .transform((value) => new URL(value).origin),
  FRONTEND_URL: z.string().trim().url("FRONTEND_URL must be a valid URL"),
  LIVEKIT_URL: z.string().trim().url("LIVEKIT_URL must be a valid URL"),
  LIVEKIT_API_KEY: z.string().trim().min(1, "LIVEKIT_API_KEY is required"),
  LIVEKIT_API_SECRET: z.string().trim().min(1, "LIVEKIT_API_SECRET is required"),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().optional(),
  R2_ENDPOINT_URL: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  // Remote browser. The key stays on the backend; without it the feature reports "not configured".
  HYPERBEAM_API_KEY: z.string().trim().optional(),
  // Desmos graphing calculator. Optional: without it the calculator says it is not set up.
  DESMOS_API_KEY: z.string().trim().optional(),
  BROWSER_PROVIDER: z.enum(["hyperbeam"]).default("hyperbeam"),
  GEMINI_TEXT_MODEL: z.string().trim().min(1).default("gemini-3.6-flash"),
  GEMINI_IMAGE_MODEL: z.string().trim().min(1).default("gemini-nano-banana-2.1"),
});

const result = environmentSchema.safeParse(process.env);

if (!result.success) {
  const missingValues = result.error.issues
    .map((issue) => issue.path.join("."))
    .filter((name, index, names) => names.indexOf(name) === index);

  throw new Error(
    `Invalid environment configuration. Set the required value(s): ${missingValues.join(", ")}`,
  );
}

export const config = result.data;
