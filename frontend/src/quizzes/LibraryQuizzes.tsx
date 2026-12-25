import { useEffect, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, LoaderCircle, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import {
  ApiError,
  deleteLibraryQuiz,
  getLibraryQuiz,
  getLibraryQuizzes,
  launchLibraryQuiz,
  updateLibraryQuiz,
  type LibraryQuizSummary,
  type QuizInput,
  type QuizQuestionInput,
} from "../api/client";
import { QuizShareActions } from "./QuizShareActions";
import { LIBRARY_QUIZ_SAVED_EVENT, quizInputFrom, quizProblem } from "./quizText";
import "./savedQuizzes.css";

type Props = {
  /** The class to launch into. Without it (the Library page) there is no Launch button. */
  sessionId?: string;
  onRunChanged?: () => void;
  layout?: "page" | "panel";
};

type Editing = { id: string; draft: QuizInput; dirty: boolean };

function blankQuestion(): QuizQuestionInput {
  return { question: "", options: ["", "", "", ""], answerIndex: 0, explanation: "" };
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(date);
}

/** The shared Library's quizzes: list, edit, delete and (inside a class) launch. */
export function LibraryQuizzes({ sessionId, onRunChanged, layout = "panel" }: Props) {
  const [quizzes, setQuizzes] = useState<LibraryQuizSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [editorError, setEditorError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    getLibraryQuizzes()
      .then((result) => {
        if (active) setQuizzes(result.quizzes);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause, "Could not load the quiz Library."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  // A quiz saved elsewhere on screen ("Save as Quiz") joins the list without another request.
  useEffect(() => {
    const onSaved = (event: Event) => {
      const quiz = (event as CustomEvent<LibraryQuizSummary>).detail;
      if (!quiz?.id) return;
      setQuizzes((current) => [quiz, ...current.filter((item) => item.id !== quiz.id)]);
    };
    window.addEventListener(LIBRARY_QUIZ_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(LIBRARY_QUIZ_SAVED_EVENT, onSaved);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function openEditor(quiz: LibraryQuizSummary) {
    setBusyId(quiz.id);
    setError("");
    setNotice("");
    try {
      const { quiz: full } = await getLibraryQuiz(quiz.id);
      setEditorError("");
      setEditing({
        id: full.id,
        dirty: false,
        draft: {
          title: full.title,
          questions: full.questions.map((question) => ({
            question: question.question,
            options: [...question.options] as QuizQuestionInput["options"],
            answerIndex: question.answerIndex,
            explanation: question.explanation ?? "",
          })),
        },
      });
    } catch (cause) {
      setError(messageOf(cause, "Could not open this quiz."));
      if (cause instanceof ApiError && cause.status === 404) {
        setQuizzes((current) => current.filter((item) => item.id !== quiz.id));
      }
    } finally {
      setBusyId(null);
    }
  }

  function closeEditor() {
    if (editing?.dirty && !window.confirm("Discard your unsaved changes to this quiz?")) return;
    setEditing(null);
    setEditorError("");
  }

  function changeDraft(change: (draft: QuizInput) => QuizInput) {
    setEditing((current) => current && { ...current, dirty: true, draft: change(current.draft) });
  }

  function updateQuestion(index: number, patch: Partial<QuizQuestionInput>) {
    changeDraft((draft) => ({
      ...draft,
      questions: draft.questions.map((question, questionIndex) =>
        questionIndex === index ? { ...question, ...patch } : question,
      ),
    }));
  }

  function updateOption(questionIndex: number, optionIndex: number, value: string) {
    changeDraft((draft) => ({
      ...draft,
      questions: draft.questions.map((question, index) => {
        if (index !== questionIndex) return question;
        const options = [...question.options] as QuizQuestionInput["options"];
        options[optionIndex] = value;
        return { ...question, options };
      }),
    }));
  }

  function moveQuestion(index: number, offset: -1 | 1) {
    changeDraft((draft) => {
      const target = index + offset;
      if (target < 0 || target >= draft.questions.length) return draft;
      const questions = [...draft.questions];
      [questions[index], questions[target]] = [questions[target], questions[index]];
      return { ...draft, questions };
    });
  }

  async function saveEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || saving) return;
    const input = quizInputFrom(editing.draft, editing.draft.title);
    const problem = quizProblem(input);
    if (problem) {
      setEditorError(problem);
      return;
    }
    setSaving(true);
    setEditorError("");
    try {
      const { quiz } = await updateLibraryQuiz(editing.id, input);
      setQuizzes((current) => current.map((item) => (item.id === quiz.id ? quiz : item)));
      setEditing(null);
      setNotice(`“${quiz.title}” saved.`);
    } catch (cause) {
      setEditorError(messageOf(cause, "Could not save your changes."));
    } finally {
      setSaving(false);
    }
  }

  async function removeQuiz(quiz: LibraryQuizSummary) {
    if (!window.confirm(`Delete “${quiz.title}” from the Library for everyone? Past quiz results are kept.`)) return;
    setBusyId(quiz.id);
    setError("");
    setNotice("");
    try {
      await deleteLibraryQuiz(quiz.id);
      setQuizzes((current) => current.filter((item) => item.id !== quiz.id));
      setNotice(`“${quiz.title}” deleted.`);
    } catch (cause) {
      setError(messageOf(cause, "Could not delete this quiz."));
    } finally {
      setBusyId(null);
    }
  }

  async function launch(quiz: LibraryQuizSummary) {
    if (!sessionId) return;
    setBusyId(quiz.id);
    setError("");
    setNotice("");
    try {
      await launchLibraryQuiz(sessionId, quiz.id);
      onRunChanged?.();
    } catch (cause) {
      setError(messageOf(cause, "Could not launch this quiz."));
    } finally {
      setBusyId(null);
    }
  }

  if (editing) {
    const { draft } = editing;
    return (
      <section aria-label="Edit Library quiz" className={`library-quizzes is-${layout}`}>
        <form className="quiz-editor library-quiz-editor" onSubmit={(event) => void saveEditor(event)}>
          <div className="quiz-editor-heading">
            <h4>Edit quiz</h4>
            <button aria-label="Close quiz editor" className="quiz-icon-button" disabled={saving} onClick={closeEditor} type="button">
              <X aria-hidden="true" size={16} />
            </button>
          </div>
          <p className="library-quiz-hint">
            Changes apply the next time this quiz is launched. Live quizzes and past results are not changed.
          </p>
          <label>
            Quiz title
            <input
              maxLength={120}
              onChange={(event) => {
                const title = event.currentTarget.value;
                changeDraft((current) => ({ ...current, title }));
              }}
              required
              value={draft.title}
            />
          </label>

          <div className="quiz-question-list">
            {draft.questions.map((question, questionIndex) => (
              <fieldset className="quiz-question-editor" key={questionIndex}>
                <legend>Question {questionIndex + 1}</legend>
                <div className="quiz-question-actions">
                  <button
                    aria-label={`Move question ${questionIndex + 1} up`}
                    disabled={questionIndex === 0}
                    onClick={() => moveQuestion(questionIndex, -1)}
                    type="button"
                  >
                    <ArrowUp aria-hidden="true" size={13} />
                  </button>
                  <button
                    aria-label={`Move question ${questionIndex + 1} down`}
                    disabled={questionIndex === draft.questions.length - 1}
                    onClick={() => moveQuestion(questionIndex, 1)}
                    type="button"
                  >
                    <ArrowDown aria-hidden="true" size={13} />
                  </button>
                  <button
                    aria-label={`Delete question ${questionIndex + 1}`}
                    disabled={draft.questions.length === 1}
                    onClick={() => changeDraft((current) => ({
                      ...current,
                      questions: current.questions.filter((_, index) => index !== questionIndex),
                    }))}
                    type="button"
                  >
                    Delete
                  </button>
                </div>
                <label>
                  Question text
                  <textarea
                    maxLength={1000}
                    onChange={(event) => updateQuestion(questionIndex, { question: event.currentTarget.value })}
                    required
                    value={question.question}
                  />
                </label>
                <div className="quiz-option-editor">
                  {question.options.map((option, optionIndex) => (
                    <label className="quiz-option-field" key={optionIndex}>
                      <input
                        aria-label={`Option ${optionIndex + 1} is correct`}
                        checked={question.answerIndex === optionIndex}
                        name={`library-correct-${editing.id}-${questionIndex}`}
                        onChange={() => updateQuestion(questionIndex, { answerIndex: optionIndex })}
                        type="radio"
                      />
                      <input
                        aria-label={`Question ${questionIndex + 1}, option ${optionIndex + 1}`}
                        maxLength={300}
                        onChange={(event) => updateOption(questionIndex, optionIndex, event.currentTarget.value)}
                        placeholder={`Option ${optionIndex + 1}`}
                        required
                        value={option}
                      />
                    </label>
                  ))}
                </div>
                <label>
                  Explanation (optional)
                  <textarea
                    maxLength={1000}
                    onChange={(event) => updateQuestion(questionIndex, { explanation: event.currentTarget.value })}
                    value={question.explanation ?? ""}
                  />
                </label>
              </fieldset>
            ))}
          </div>

          {editorError && <p className="quiz-error" role="alert">{editorError}</p>}
          <div className="quiz-editor-footer">
            <button
              disabled={draft.questions.length >= 50}
              onClick={() => changeDraft((current) => ({
                ...current,
                questions: [...current.questions, blankQuestion()],
              }))}
              type="button"
            >
              <Plus aria-hidden="true" size={13} /> Add question
            </button>
            <QuizShareActions quiz={draft} showSave={false} />
            <button className="quiz-primary-button" disabled={saving} type="submit">
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section aria-label="Library quizzes" className={`library-quizzes is-${layout}`}>
      {layout === "page" && (
        <p className="library-quiz-hint">
          To launch a quiz, open a class and go to Resources → Quiz Library.
        </p>
      )}
      {error && (
        <div className="quiz-error library-quiz-error" role="alert">
          <span>{error}</span>
          {!loading && quizzes.length === 0 && (
            <button onClick={() => setReload((count) => count + 1)} type="button">Try again</button>
          )}
        </div>
      )}
      {notice && <p className="quiz-share-success" role="status">{notice}</p>}

      {loading ? (
        <p className="quiz-library-empty library-quiz-loading" role="status">
          <LoaderCircle aria-hidden="true" className="quiz-share-spinner" size={14} /> Loading quizzes…
        </p>
      ) : quizzes.length === 0 ? (
        error ? null : (
          <p className="quiz-library-empty">
            No saved quizzes yet. Use “Save as Quiz” on any quiz to keep it here.
          </p>
        )
      ) : (
        <ul className="library-quiz-list">
          {quizzes.map((quiz) => {
            const busy = busyId === quiz.id;
            return (
              <li aria-busy={busy} className="quiz-saved-card library-quiz-card" key={quiz.id}>
                <div>
                  <strong title={quiz.title}>{quiz.title}</strong>
                  <span>
                    {quiz.questionCount} {quiz.questionCount === 1 ? "question" : "questions"}
                    {" · "}By {quiz.createdBy?.name ?? "a former member"}
                    {formatDate(quiz.createdAt) && ` · ${formatDate(quiz.createdAt)}`}
                  </span>
                </div>
                <div className="quiz-saved-actions">
                  {sessionId && (
                    <button
                      className="library-quiz-launch"
                      disabled={busyId !== null}
                      onClick={() => void launch(quiz)}
                      type="button"
                    >
                      <Play aria-hidden="true" size={12} /> {busy ? "Launching…" : "Launch"}
                    </button>
                  )}
                  <button disabled={busyId !== null} onClick={() => void openEditor(quiz)} type="button">
                    <Pencil aria-hidden="true" size={12} /> Edit
                  </button>
                  <button
                    className="library-quiz-delete"
                    disabled={busyId !== null}
                    onClick={() => void removeQuiz(quiz)}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" size={12} /> Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
