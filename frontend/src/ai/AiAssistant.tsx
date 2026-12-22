import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Clipboard, Download, LoaderCircle, Plus, X } from "lucide-react";
import {
  ApiError,
  createAiImage,
  createAiQuiz,
  createLearningResource,
  type GeneratedPng,
  type GeneratedQuiz,
  type LearningResourceKind,
} from "../api/client";

export type AiAssistantKind = "learning-resource" | "quiz" | "image";

type Props = {
  kind: AiAssistantKind;
  onClose: () => void;
  onAddImage: (file: File) => void;
};

type Result =
  | { kind: "learning-resource"; text: string }
  | { kind: "quiz"; quiz: GeneratedQuiz }
  | { kind: "image"; image: GeneratedPng };

const headings: Record<AiAssistantKind, string> = {
  "learning-resource": "Learning resource",
  quiz: "Generate a quiz",
  image: "Create an image",
};

function SafeMarkdown({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  const blocks: ReactNode[] = [];

  for (let index = 0; index < lines.length;) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const content = heading[2];
      blocks.push(
        level === 1
          ? <h3 key={index}>{content}</h3>
          : level === 2
            ? <h4 key={index}>{content}</h4>
            : <h5 key={index}>{content}</h5>,
      );
      index += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^[-*]\s+/, ""));
        index += 1;
      }
      blocks.push(
        <ul key={`list-${index}`}>
          {items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
        </ul>,
      );
      continue;
    }

    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^#{1,3}\s+/.test(lines[index].trim()) &&
      !/^[-*]\s+/.test(lines[index].trim())
    ) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(<p key={`paragraph-${index}`}>{paragraph.join(" ")}</p>);
  }

  return <div className="ai-assistant-markdown">{blocks}</div>;
}

function quizCopyText(quiz: GeneratedQuiz): string {
  return [
    quiz.title,
    "",
    ...quiz.questions.flatMap((question, index) => [
      `${index + 1}. ${question.question}`,
      ...question.options.map((option, optionIndex) =>
        `${String.fromCharCode(65 + optionIndex)}. ${option}`,
      ),
      `Answer: ${String.fromCharCode(65 + question.answerIndex)}. ${question.options[question.answerIndex]}`,
      `Explanation: ${question.explanation}`,
      "",
    ]),
  ].join("\n");
}

function downloadImage(image: GeneratedPng): void {
  const anchor = document.createElement("a");
  anchor.href = `data:${image.mimeType};base64,${image.data}`;
  anchor.download = "tuteria-learning-resource.png";
  anchor.click();
}

function imageFile(image: GeneratedPng): File {
  const binary = window.atob(image.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new File([bytes], "ai-generated.png", { type: image.mimeType });
}

export function AiAssistant({ kind, onClose, onAddImage }: Props) {
  const [resourceKind, setResourceKind] = useState<LearningResourceKind>("lesson notes");
  const [topic, setTopic] = useState("");
  const [classLevel, setClassLevel] = useState("");
  const [questionCount, setQuestionCount] = useState(5);
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [showAnswers, setShowAnswers] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const inputLength = kind === "learning-resource"
    ? topic.length + classLevel.length + resourceKind.length
    : kind === "quiz"
      ? topic.length + difficulty.length
      : description.length;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setCopied(false);
    setLoading(true);
    try {
      if (kind === "learning-resource") {
        const generated = await createLearningResource({ kind: resourceKind, topic, classLevel });
        setResult({ kind, text: generated.text });
      } else if (kind === "quiz") {
        const generated = await createAiQuiz({ topic, questionCount, difficulty });
        setResult({ kind, quiz: generated.quiz });
      } else {
        const generated = await createAiImage(description);
        setResult({ kind, image: generated });
      }
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "We couldn’t generate that result. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function copyResult(text: string) {
    setError("");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError("Copy isn’t available in this browser. You can select and copy the result manually.");
    }
  }

  function startOver() {
    setResult(null);
    setError("");
    setCopied(false);
    setShowAnswers(false);
  }

  return createPortal(
    <div
      className="ai-assistant-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        aria-labelledby="ai-assistant-title"
        aria-modal="true"
        className="ai-assistant-dialog"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <header className="ai-assistant-header">
          <div>
            <span className="ai-assistant-eyebrow">AI ASSISTANT</span>
            <h2 id="ai-assistant-title">{headings[kind]}</h2>
          </div>
          <button aria-label="Close AI assistant" className="ai-assistant-close" onClick={onClose} type="button">
            <X aria-hidden="true" size={18} />
          </button>
        </header>

        {result ? (
          <div className="ai-assistant-result">
            {result.kind === "learning-resource" && (
              <>
                <div className="ai-assistant-result-content"><SafeMarkdown markdown={result.text} /></div>
                <button className="ai-assistant-secondary" onClick={() => void copyResult(result.text)} type="button">
                  {copied ? <Check aria-hidden="true" size={16} /> : <Clipboard aria-hidden="true" size={16} />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </>
            )}

            {result.kind === "quiz" && (
              <>
                <div className="ai-assistant-quiz-content">
                  <h3>{result.quiz.title}</h3>
                  {result.quiz.questions.map((question, index) => (
                    <article className="ai-assistant-question" key={`${index}-${question.question}`}>
                      <h4>{index + 1}. {question.question}</h4>
                      <ol type="A">
                        {question.options.map((option, optionIndex) => (
                          <li
                            className={showAnswers && optionIndex === question.answerIndex ? "is-correct" : ""}
                            key={optionIndex}
                          >
                            {option}
                          </li>
                        ))}
                      </ol>
                      {showAnswers && <p><strong>Explanation:</strong> {question.explanation}</p>}
                    </article>
                  ))}
                </div>
                <div className="ai-assistant-result-actions">
                  <button
                    aria-expanded={showAnswers}
                    className="ai-assistant-secondary"
                    onClick={() => setShowAnswers((visible) => !visible)}
                    type="button"
                  >
                    {showAnswers ? "Hide answers" : "Show answers"}
                  </button>
                  <button className="ai-assistant-secondary" onClick={() => void copyResult(quizCopyText(result.quiz))} type="button">
                    {copied ? <Check aria-hidden="true" size={16} /> : <Clipboard aria-hidden="true" size={16} />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </>
            )}

            {result.kind === "image" && (
              <>
                <img
                  alt="AI-generated classroom illustration"
                  className="ai-assistant-image-preview"
                  src={`data:${result.image.mimeType};base64,${result.image.data}`}
                />
                <div className="ai-assistant-result-actions">
                  <button className="ai-assistant-primary" onClick={() => onAddImage(imageFile(result.image))} type="button">
                    <Plus aria-hidden="true" size={16} />
                    Add to board
                  </button>
                  <button className="ai-assistant-secondary" onClick={() => downloadImage(result.image)} type="button">
                    <Download aria-hidden="true" size={16} />
                    Download
                  </button>
                </div>
              </>
            )}

            <button className="ai-assistant-start-over" onClick={startOver} type="button">
              Generate another
            </button>
          </div>
        ) : (
          <form className="ai-assistant-form" onSubmit={(event) => void handleSubmit(event)}>
            {kind === "learning-resource" && (
              <>
                <label>
                  Resource type
                  <select
                    onChange={(event) => setResourceKind(event.currentTarget.value as LearningResourceKind)}
                    value={resourceKind}
                  >
                    <option value="lesson notes">Lesson notes</option>
                    <option value="worksheet">Worksheet</option>
                    <option value="summary">Summary</option>
                  </select>
                </label>
                <label>
                  Topic
                  <input
                    autoFocus
                    maxLength={1000}
                    onChange={(event) => setTopic(event.currentTarget.value)}
                    placeholder="e.g. Fractions and equivalent fractions"
                    required
                    value={topic}
                  />
                </label>
                <label>
                  Class level
                  <input
                    maxLength={1000}
                    onChange={(event) => setClassLevel(event.currentTarget.value)}
                    placeholder="e.g. Primary 5"
                    required
                    value={classLevel}
                  />
                </label>
              </>
            )}

            {kind === "quiz" && (
              <>
                <label>
                  Topic
                  <input
                    autoFocus
                    maxLength={1000}
                    onChange={(event) => setTopic(event.currentTarget.value)}
                    placeholder="e.g. The water cycle"
                    required
                    value={topic}
                  />
                </label>
                <div className="ai-assistant-form-row">
                  <label>
                    Questions
                    <select onChange={(event) => setQuestionCount(Number(event.currentTarget.value))} value={questionCount}>
                      {Array.from({ length: 8 }, (_, index) => index + 3).map((count) => (
                        <option key={count} value={count}>{count}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Difficulty
                    <select
                      onChange={(event) => setDifficulty(event.currentTarget.value as "easy" | "medium" | "hard")}
                      value={difficulty}
                    >
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                  </label>
                </div>
              </>
            )}

            {kind === "image" && (
              <label>
                Image description
                <textarea
                  autoFocus
                  maxLength={1000}
                  onChange={(event) => setDescription(event.currentTarget.value)}
                  placeholder="Describe an educational illustration or diagram..."
                  required
                  rows={4}
                  value={description}
                />
              </label>
            )}

            <p className="ai-assistant-input-count">{inputLength} / 1000 characters</p>
            {error && <p className="ai-assistant-error" role="alert">{error}</p>}
            {loading && kind === "quiz" && (
              <p className="ai-assistant-wait" role="status">Generating, this can take up to a minute.</p>
            )}
            <button className="ai-assistant-primary ai-assistant-submit" disabled={loading || inputLength > 1000} type="submit">
              {loading ? (
                <>
                  <LoaderCircle aria-hidden="true" className="ai-assistant-spinner" size={17} />
                  Generating…
                </>
              ) : (
                "Generate"
              )}
            </button>
          </form>
        )}

        {result && error && <p className="ai-assistant-error" role="alert">{error}</p>}
        <p className="ai-assistant-footnote">AI-generated content may need review for accuracy before sharing.</p>
      </section>
    </div>,
    document.body,
  );
}
