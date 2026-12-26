import type { QuizInput, QuizQuestionInput } from "../api/client";

/** Any quiz shape the app shows: AI results, class quizzes, Library quizzes and drafts. */
export type ShareableQuiz = {
  title: string;
  questions: ReadonlyArray<{
    question: string;
    options: readonly string[];
    answerIndex: number;
    explanation?: string | null;
  }>;
};

const letter = (index: number) => String.fromCharCode(65 + index);

/** The quiz as plain text: title, numbered questions, lettered options, answer, explanation. */
export function quizPlainText(quiz: ShareableQuiz): string {
  return [
    quiz.title.trim(),
    "",
    ...quiz.questions.flatMap((question, index) => {
      const explanation = question.explanation?.trim();
      return [
        `${index + 1}. ${question.question.trim()}`,
        ...question.options.map((option, optionIndex) => `${letter(optionIndex)}. ${option.trim()}`),
        `Answer: ${letter(question.answerIndex)}. ${question.options[question.answerIndex]?.trim() ?? ""}`,
        ...(explanation ? [`Explanation: ${explanation}`] : []),
        "",
      ];
    }),
  ].join("\n").trimEnd();
}

/** Trimmed copy ready to send to the server. */
export function quizInputFrom(quiz: ShareableQuiz, title: string): QuizInput {
  return {
    title: title.trim(),
    questions: quiz.questions.map((question) => ({
      question: question.question.trim(),
      options: question.options.slice(0, 4).map((option) => option.trim()) as QuizQuestionInput["options"],
      answerIndex: question.answerIndex,
      explanation: question.explanation?.trim() || "",
    })),
  };
}

/** Says what is missing before a save, so the tutor is not sent a vague server error. */
export function quizProblem(input: QuizInput): string | null {
  if (!input.title) return "Give the quiz a title.";
  if (input.questions.length === 0) return "Add at least one question.";
  if (input.questions.length > 50) return "A quiz can have at most 50 questions.";
  const incomplete = input.questions.findIndex(
    (question) =>
      !question.question ||
      question.options.length !== 4 ||
      question.options.some((option) => !option),
  );
  if (incomplete >= 0) return `Fill in question ${incomplete + 1} and all four of its options.`;
  return null;
}

/** Copies text, with a fallback for browsers or plain-http pages without the Clipboard API. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("Copy is not available in this browser.");
}

/**
 * Fired after "Save as Quiz" saves an AI quiz into a class space, with { spaceId, quiz }.
 * That space's open quiz list adds it without another request; other spaces ignore it.
 */
export const CLASS_QUIZ_SAVED_EVENT = "tuteria:class-quiz-saved";
