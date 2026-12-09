import { z } from "zod";
import { config } from "../../config.js";

const REQUEST_TIMEOUT_MS = 30_000;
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
  ) {
    super(message);
    this.name = "AiServiceError";
  }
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
};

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

async function createInteraction(
  model: string,
  input: string,
): Promise<unknown> {
  const apiKey = config.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiServiceError(503, "AI is not set up. Please contact your administrator.");
  }

  const body: InteractionRequest = {
    model,
    input,
    system_instruction: educationalSystemInstruction,
    store: false,
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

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
      if (response.status === 429) {
        throw new AiServiceError(429, "The AI service is busy. Please try again shortly.");
      }
      throw new AiServiceError(502, "The AI service could not complete this request. Please try again.");
    }

    const payload: unknown = await response.json();
    if (isRecord(payload) && payload.status && payload.status !== "completed") {
      throw new AiServiceError(502, "The AI service could not complete this request. Please try again.");
    }
    return payload;
  } catch (error) {
    if (error instanceof AiServiceError) throw error;
    if (controller.signal.aborted) {
      throw new AiServiceError(504, "The AI request took too long. Please try again.");
    }
    throw new AiServiceError(502, "The AI service could not complete this request. Please try again.");
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateLearningResource(input: {
  kind: "lesson notes" | "worksheet" | "summary";
  topic: string;
  classLevel: string;
}): Promise<{ text: string }> {
  const response = await createInteraction(
    config.GEMINI_TEXT_MODEL,
    `Create ${input.kind} for class level "${input.classLevel}" about "${input.topic}". ` +
      "Make the result accurate, clearly organized, concise, and ready for a tutor to review. " +
      "Return Markdown text only.",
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
}): Promise<{ quiz: GeneratedQuiz }> {
  const response = await createInteraction(
    config.GEMINI_TEXT_MODEL,
    `Create exactly ${input.questionCount} ${input.difficulty} multiple-choice quiz questions ` +
      `about "${input.topic}". Return only one JSON object with this exact shape: ` +
      '{"title":"...","questions":[{"question":"...","options":["...","...","...","..."],' +
      '"answerIndex":0,"explanation":"..."}]}. Each question must have exactly four options; ' +
      "answerIndex must be the zero-based index of the correct option. Include a short explanation.",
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
}): Promise<{ mimeType: "image/png"; data: string }> {
  const response = await createInteraction(
    config.GEMINI_IMAGE_MODEL,
    `Create one clear, classroom-appropriate educational illustration based on this description: ` +
      `"${input.description}". Use age-appropriate visual content and return a PNG image.`,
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
