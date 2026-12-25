import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookmarkPlus, Check, Clipboard, LoaderCircle } from "lucide-react";
import { createLibraryQuiz } from "../api/client";
import {
  copyText,
  LIBRARY_QUIZ_SAVED_EVENT,
  quizInputFrom,
  quizPlainText,
  quizProblem,
  type ShareableQuiz,
} from "./quizText";
import "./savedQuizzes.css";

type Props = {
  quiz: ShareableQuiz;
  /** Prefills the title box, e.g. the AI topic. Falls back to the quiz title. */
  suggestedTitle?: string;
  /** Button look: the AI assistant's larger buttons, or the compact quiz-panel ones. */
  buttonClassName?: string;
  disabled?: boolean;
  /** Hide "Save as Quiz", e.g. in the Library's own editor. */
  showSave?: boolean;
  /** Extra buttons shown first in the same row (e.g. "Show answers"). */
  children?: ReactNode;
};

/**
 * "Copy" puts the quiz on the clipboard as plain text. "Save as Quiz" asks for a
 * title and saves a copy to the shared Library (one request).
 */
export function QuizShareActions({
  quiz,
  suggestedTitle,
  buttonClassName = "quiz-share-button",
  disabled = false,
  showSave = true,
  children,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);

  function later(action: () => void) {
    timers.current.push(window.setTimeout(action, 2500));
  }

  async function copy() {
    setError("");
    try {
      await copyText(quizPlainText(quiz));
      setCopied(true);
      later(() => setCopied(false));
    } catch {
      setError("Copy isn’t available in this browser. You can select and copy the quiz manually.");
    }
  }

  function openSave() {
    setError("");
    setSaved(false);
    setTitle((suggestedTitle?.trim() || quiz.title.trim()).slice(0, 120));
    setSaveOpen(true);
  }

  async function save() {
    if (saving) return;
    const input = quizInputFrom(quiz, title);
    const problem = quizProblem(input);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await createLibraryQuiz(input);
      window.dispatchEvent(new CustomEvent(LIBRARY_QUIZ_SAVED_EVENT, { detail: result.quiz }));
      setSaveOpen(false);
      setSaved(true);
      later(() => setSaved(false));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this quiz to the Library.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="quiz-share">
      <div className="quiz-share-buttons">
        {children}
        <button className={buttonClassName} disabled={disabled} onClick={() => void copy()} type="button">
          {copied ? <Check aria-hidden="true" size={15} /> : <Clipboard aria-hidden="true" size={15} />}
          {copied ? "Copied" : "Copy"}
        </button>
        {showSave && (
          <button
            aria-expanded={saveOpen}
            className={buttonClassName}
            disabled={disabled || saving}
            onClick={() => (saveOpen ? setSaveOpen(false) : openSave())}
            title="Save a copy to the shared Library"
            type="button"
          >
            <BookmarkPlus aria-hidden="true" size={15} />
            Save as Quiz
          </button>
        )}
      </div>

      {saveOpen && (
        <div className="quiz-share-save" role="group" aria-label="Save to Library">
          <label>
            Quiz title
            <input
              autoFocus
              className="quiz-share-title"
              maxLength={120}
              onChange={(event) => setTitle(event.currentTarget.value)}
              onKeyDown={(event) => {
                // This box can sit inside another form or dialog: keep Enter and Escape here.
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setSaveOpen(false);
                }
              }}
              placeholder="e.g. Fractions practice"
              value={title}
            />
          </label>
          <div className="quiz-share-save-actions">
            <button className="quiz-share-cancel" disabled={saving} onClick={() => setSaveOpen(false)} type="button">
              Cancel
            </button>
            <button className="quiz-share-confirm" disabled={saving || !title.trim()} onClick={() => void save()} type="button">
              {saving && <LoaderCircle aria-hidden="true" className="quiz-share-spinner" size={14} />}
              {saving ? "Saving…" : "Save to Library"}
            </button>
          </div>
        </div>
      )}

      {saved && (
        <p className="quiz-share-success" role="status">
          <Check aria-hidden="true" size={14} /> Saved to the Library.
        </p>
      )}
      {error && <p className="quiz-share-error" role="alert">{error}</p>}
    </div>
  );
}
