import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { config } from "../../config.js";

/** Quick requests (notes, images) give up after this long. */
const REQUEST_TIMEOUT_MS = 30_000;
/** A whole quiz is a long answer, so it gets more time. Keep in step with the quiz screens' wait message. */
const QUIZ_TIMEOUT_MS = 90_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const requestsByUser = new Map<string, number[]>();

const educationalSystemInstruction =
  "You are an educational assistant for tutors. Use educational content only. " +
  "The audience may include minors, so keep every response age-appropriate, respectful, " +
  "and suitable for a classroom. Decline unsafe requests briefly and offer a safe " +
  "educational alternative when appropriate. Do not provide dangerous instructions, " +
  "sexual content, hateful content, harassment, or other unsafe material.";

const quizSchema = z.object({
  title: z.string().trim().min(1),
  questions: z.array(z.object({
    question: z.string().trim().min(1),
    options: z.array(z.string().trim().min(1)).length(4),
    answerIndex: z.number().int().min(0).max(3),
    explanation: z.string().trim().min(1),
  })),
});

export type GeneratedQuiz = z.infer<typeof quizSchema>;

export class AiServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    /** Why it failed, for the server log only. Never contains the API key. */
    readonly detail?: string,
  ) {
    super(message);
    this.name = "AiServiceError";
  }
}

/** A short, log-safe description of what the AI service answered. */
async function describeFailedResponse(response: Response): Promise<string> {
  let body = "";
  try {
    body = (await response.text()).slice(0, 500);
  } catch {
    // The body could not be read; the status is still useful.
  }
  return `HTTP ${response.status}${body ? `: ${body}` : ""}`;
}

/** The underlying network error (for example a dropped connection), without request headers. */
function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, 300);
  const cause = error.cause instanceof Error ? ` (${error.cause.name}: ${error.cause.message})` : "";
  return `${error.name}: ${error.message}${cause}`.slice(0, 500);
}

export type AiQuotaResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number; message: string };

export function consumeAiQuota(userId: string, now = Date.now()): AiQuotaResult {
  const recent = (requestsByUser.get(userId) ?? []).filter(
    (timestamp) => timestamp > now - DAY_MS,
  );
  const minuteRequests = recent.filter((timestamp) => timestamp > now - MINUTE_MS);

  if (recent.length >= 40) {
    requestsByUser.set(userId, recent);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + DAY_MS - now) / 1000)),
      message: "You’ve reached the daily AI request limit. Please try again tomorrow.",
    };
  }

  if (minuteRequests.length >= 10) {
    requestsByUser.set(userId, recent);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((minuteRequests[0] + MINUTE_MS - now) / 1000)),
      message: "You’ve reached the AI request limit for this minute. Please try again shortly.",
    };
  }

  recent.push(now);
  requestsByUser.set(userId, recent);

  for (const [id, timestamps] of requestsByUser) {
    if (timestamps.every((timestamp) => timestamp <= now - DAY_MS)) {
      requestsByUser.delete(id);
    }
  }

  return { allowed: true };
}

type InteractionRequest = {
  model: string;
  input: string;
  system_instruction: string;
  store: false;
  generation_config?: { thinking_level: ThinkingLevel };
};

type ThinkingLevel = "minimal" | "low";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getModelOutputParts(response: unknown): JsonRecord[] {
  if (!isRecord(response)) return [];

  if (Array.isArray(response.steps)) {
    for (let index = response.steps.length - 1; index >= 0; index -= 1) {
      const step = response.steps[index];
      if (
        isRecord(step) &&
        step.type === "model_output" &&
        Array.isArray(step.content)
      ) {
        return step.content.filter(isRecord);
      }
    }
  }

  if (Array.isArray(response.output)) {
    return response.output.filter(isRecord);
  }

  return [];
}

function extractText(response: unknown): string {
  if (isRecord(response) && typeof response.output_text === "string") {
    return response.output_text.trim();
  }

  return getModelOutputParts(response)
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n")
    .trim();
}

function extractImage(response: unknown): { data: string; mimeType: string } | null {
  const parts = getModelOutputParts(response);
  const imagePart = parts.find((part) => part.type === "image");
  if (imagePart && typeof imagePart.data === "string") {
    return {
      data: imagePart.data,
      mimeType: typeof imagePart.mime_type === "string" ? imagePart.mime_type : "",
    };
  }

  if (isRecord(response) && isRecord(response.output_image)) {
    const image = response.output_image;
    if (typeof image.data === "string") {
      return {
        data: image.data,
        mimeType: typeof image.mime_type === "string" ? image.mime_type : "",
      };
    }
  }

  return null;
}

/**
 * The least thinking a model accepts, so it answers sooner. Per Google's thinking docs, these models
 * accept "minimal"; other Gemini 3 models go down to "low". Older models use a different setting,
 * so they keep their default.
 */
const MINIMAL_THINKING_MODELS = new Set([
  "gemini-3.6-flash",
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
]);

function lowestThinkingLevel(model: string): ThinkingLevel | null {
  const name = model.replace(/^models\//, "");
  if (MINIMAL_THINKING_MODELS.has(name)) return "minimal";
  if (name.startsWith("gemini-3")) return "low";
  return null;
}

/** A short summary of the token use Gemini reports, for the timing log. */
function usageSummary(payload: unknown): Record<string, number> {
  if (!isRecord(payload) || !isRecord(payload.usage)) return {};
  const summary: Record<string, number> = {};
  for (const field of ["total_thought_tokens", "total_output_tokens", "total_tokens"]) {
    const value = payload.usage[field];
    if (typeof value === "number") summary[field] = value;
  }
  return summary;
}

type InteractionOptions = {
  /** Why the call was made, for the log (for example "quiz"). */
  purpose: string;
  log: FastifyBaseLogger;
  timeoutMs?: number;
  /** Ask for as little thinking as the model allows, for faster answers. */
  minimalThinking?: boolean;
};

async function createInteraction(
  model: string,
  input: string,
  { purpose, log, timeoutMs = REQUEST_TIMEOUT_MS, minimalThinking = false }: InteractionOptions,
): Promise<unknown> {
  const apiKey = config.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiServiceError(503, "AI is not set up. Please contact your administrator.");
  }

  const thinkingLevel = minimalThinking ? lowestThinkingLevel(model) : null;
  const body: InteractionRequest = {
    model,
    input,
    system_instruction: educationalSystemInstruction,
    store: false,
    ...(thinkingLevel ? { generation_config: { thinking_level: thinkingLevel } } : {}),
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  let outcome = "failed";
  let usage: Record<string, number> = {};

  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
        "Api-Revision": "2026-05-20",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = await describeFailedResponse(response);
      if (response.status === 429) {
        throw new AiServiceError(429, "The AI service is busy. Please try again shortly.", detail);
      }
      throw new AiServiceError(502, "The AI service could not complete this request. Please try again.", detail);
    }

    const payload: unknown = await response.json();
    usage = usageSummary(payload);
    if (isRecord(payload) && payload.status && payload.status !== "completed") {
      throw new AiServiceError(
        502,
        "The AI service could not complete this request. Please try again.",
        `Interaction status: ${String(payload.status).slice(0, 100)}`,
      );
    }
    outcome = "completed";
    return payload;
  } catch (error) {
    if (error instanceof AiServiceError) throw error;
    if (controller.signal.aborted) {
      outcome = "timed out";
      throw new AiServiceError(
        504,
        "The AI request took too long. Please try again.",
        `No answer within ${timeoutMs / 1000} seconds`,
      );
    }
    throw new AiServiceError(
      502,
      "The AI service could not complete this request. Please try again.",
      describeNetworkError(error),
    );
  } finally {
    clearTimeout(timeout);
    log.info(
      { purpose, model, thinkingLevel: thinkingLevel ?? "default", ms: Date.now() - startedAt, outcome, ...usage },
      "Gemini call finished",
    );
  }
}

export async function generateLearningResource(input: {
  kind: "lesson notes" | "worksheet" | "summary";
  topic: string;
  classLevel: string;
}, log: FastifyBaseLogger): Promise<{ text: string }> {
  const response = await createInteraction(
    config.GEMINI_TEXT_MODEL,
    `Create ${input.kind} for class level "${input.classLevel}" about "${input.topic}". ` +
      "Make the result accurate, clearly organized, concise, and ready for a tutor to review. " +
      "Return Markdown text only.",
    { purpose: "learning-resource", log },
  );
  const text = extractText(response);
  if (!text) {
    throw new AiServiceError(502, "The AI service returned an empty result. Please try again.");
  }
  return { text };
}

export async function generateQuiz(input: {
  topic: string;
  questionCount: number;
  difficulty: "easy" | "medium" | "hard";
}, log: FastifyBaseLogger): Promise<{ quiz: GeneratedQuiz }> {
  const response = await createInteraction(
    config.GEMINI_TEXT_MODEL,
    `Create exactly ${input.questionCount} ${input.difficulty} multiple-choice quiz questions ` +
      `about "${input.topic}". Return only one JSON object with this exact shape: ` +
      '{"title":"...","questions":[{"question":"...","options":["...","...","...","..."],' +
      '"answerIndex":0,"explanation":"..."}]}. Each question must have exactly four options; ' +
      "answerIndex must be the zero-based index of the correct option. Include a short explanation.",
    // A full quiz is a long answer: more time, and as little thinking as the model allows.
    { purpose: "quiz", log, timeoutMs: QUIZ_TIMEOUT_MS, minimalThinking: true },
  );
  const text = extractText(response);
  const jsonText = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new AiServiceError(502, "The AI service returned an invalid quiz. Please try generating it again.");
  }

  const result = quizSchema.safeParse(parsed);
  if (!result.success || result.data.questions.length !== input.questionCount) {
    throw new AiServiceError(502, "The AI service returned an invalid quiz. Please try generating it again.");
  }
  return { quiz: result.data };
}

export async function generateImage(input: {
  description: string;
}, log: FastifyBaseLogger): Promise<{ mimeType: "image/png"; data: string }> {
  const response = await createInteraction(
    config.GEMINI_IMAGE_MODEL,
    `Create one clear, classroom-appropriate educational illustration based on this description: ` +
      `"${input.description}". Use age-appropriate visual content and return a PNG image.`,
    { purpose: "image", log },
  );
  const image = extractImage(response);
  if (!image || image.mimeType !== "image/png") {
    throw new AiServiceError(502, "The AI service did not return a PNG image. Please try again.");
  }
  if (
    image.data.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.data)
  ) {
    throw new AiServiceError(502, "The generated image was too large or invalid. Please try again.");
  }

  const bytes = Buffer.from(image.data, "base64");
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (
    bytes.length > MAX_IMAGE_BYTES ||
    !pngSignature.every((byte, index) => bytes[index] === byte)
  ) {
    throw new AiServiceError(502, "The generated image was too large or invalid. Please try again.");
  }

  return { mimeType: "image/png", data: bytes.toString("base64") };
}
