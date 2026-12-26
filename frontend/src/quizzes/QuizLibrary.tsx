import { useEffect, useState, type FormEvent } from "react";
import {
  createAiQuiz,
  createSpaceQuiz,
  deleteSpaceQuiz,
  duplicateSpaceQuiz,
  getSpaceQuizzes,
  launchQuiz,
  updateSpaceQuiz,
  type QuizInput,
  type QuizQuestionInput,
  type SavedQuiz,
} from "../api/client";
import { CLASS_QUIZ_SAVED_EVENT } from "./quizText";

type Props = {
  spaceId: string;
  sessionId: string;
  onRunChanged: () => void;
};

function blankQuestion(): QuizQuestionInput {
  return {
    question: "",
    options: ["", "", "", ""],
    answerIndex: 0,
    explanation: "",
  };
}

function blankQuiz(): QuizInput {
  return { title: "", questions: [blankQuestion()] };
}

export function QuizLibrary({ spaceId, sessionId, onRunChanged }: Props) {
  const [quizzes, setQuizzes] = useState<SavedQuiz[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  /** Only while an AI quiz is being generated (busy also covers saving and launching). */
  const [aiGenerating, setAiGenerating] = useState(false);
  const [error, setError] = useState("");
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<QuizInput>(blankQuiz);
  const [aiTopic, setAiTopic] = useState("");
  const [aiCount, setAiCount] = useState(5);
  const [aiDifficulty, setAiDifficulty] = useState<"easy" | "medium" | "hard">("medium");

  async function loadQuizzes() {
    setLoading(true);
    setError("");
    try {
      const result = await getSpaceQuizzes(spaceId);
      setQuizzes(result.quizzes);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load saved quizzes.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadQuizzes();
  }, [spaceId]);

  // An AI quiz saved with "Save as Quiz" joins this list straight away, only in its own space.
  useEffect(() => {
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ spaceId: string; quiz: SavedQuiz }>).detail;
      if (!detail?.quiz?.id || detail.spaceId !== spaceId) return;
      setQuizzes((current) => [detail.quiz, ...current.filter((quiz) => quiz.id !== detail.quiz.id)]);
    };
    window.addEventListener(CLASS_QUIZ_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(CLASS_QUIZ_SAVED_EVENT, onSaved);
  }, [spaceId]);

  function startNewQuiz() {
    setEditingQuizId(null);
    setEditorOpen(true);
    setDraft(blankQuiz());
    setError("");
  }

  function editQuiz(quiz: SavedQuiz) {
    setEditingQuizId(quiz.id);
    setEditorOpen(true);
    setDraft({
      title: quiz.title,
      questions: quiz.questions.map((question) => ({
        question: question.question,
        options: [...question.options] as QuizQuestionInput["options"],
        answerIndex: question.answerIndex,
        explanation: question.explanation ?? "",
      })),
    });
    setError("");
  }

  function updateQuestion(index: number, patch: Partial<QuizQuestionInput>) {
    setDraft((current) => ({
      ...current,
      questions: current.questions.map((question, questionIndex) =>
        questionIndex === index ? { ...question, ...patch } : question,
      ),
    }));
  }

  function updateOption(questionIndex: number, optionIndex: number, value: string) {
    setDraft((current) => ({
      ...current,
      questions: current.questions.map((question, index) => {
        if (index !== questionIndex) return question;
        const options = [...question.options] as QuizQuestionInput["options"];
        options[optionIndex] = value;
        return { ...question, options };
      }),
    }));
  }

  function moveQuestion(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= draft.questions.length) return;
    setDraft((current) => {
      const questions = [...current.questions];
      [questions[index], questions[target]] = [questions[target], questions[index]];
      return { ...current, questions };
    });
  }

  async function generateWithAi() {
    if (!aiTopic.trim()) {
      setError("Enter a topic for the AI quiz.");
      return;
    }
    setBusy(true);
    setAiGenerating(true);
    setError("");
    try {
      const result = await createAiQuiz({
        topic: aiTopic.trim(),
        questionCount: aiCount,
        difficulty: aiDifficulty,
      });
      setDraft({
        title: result.quiz.title,
        questions: result.quiz.questions.map((question) => ({
          ...question,
          options: [...question.options] as QuizQuestionInput["options"],
        })),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate an AI quiz.");
    } finally {
      setBusy(false);
      setAiGenerating(false);
    }
  }

  async function saveQuiz(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const input: QuizInput = {
        title: draft.title.trim(),
        questions: draft.questions.map((question) => ({
          ...question,
          question: question.question.trim(),
          options: question.options.map((option) => option.trim()) as QuizQuestionInput["options"],
          explanation: question.explanation?.trim() || "",
        })),
      };
      if (editingQuizId) {
        await updateSpaceQuiz(spaceId, editingQuizId, input);
      } else {
        await createSpaceQuiz(spaceId, input);
      }
      setEditingQuizId(null);
      setEditorOpen(false);
      await loadQuizzes();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this quiz.");
    } finally {
      setBusy(false);
    }
  }

  async function duplicateQuiz(quiz: SavedQuiz) {
    setBusy(true);
    setError("");
    try {
      await duplicateSpaceQuiz(spaceId, quiz.id);
      await loadQuizzes();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not duplicate this quiz.");
    } finally {
      setBusy(false);
    }
  }

  async function removeQuiz(quiz: SavedQuiz) {
    if (!window.confirm(`Delete “${quiz.title}”?`)) return;
    setBusy(true);
    setError("");
    try {
      await deleteSpaceQuiz(spaceId, quiz.id);
      await loadQuizzes();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete this quiz.");
    } finally {
      setBusy(false);
    }
  }

  async function launch(quiz: SavedQuiz) {
    setBusy(true);
    setError("");
    try {
      await launchQuiz(sessionId, quiz.id);
      onRunChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not launch this quiz.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Saved quizzes" className="quiz-library">
      <div className="quiz-library-heading">
        <p>Build a quiz or launch one for everyone in this class.</p>
        <button className="quiz-primary-button" disabled={busy} onClick={startNewQuiz} type="button">
          New quiz
        </button>
      </div>
      {error && <p className="quiz-error" role="alert">{error}</p>}

      {editorOpen ? (
        <form className="quiz-editor" onSubmit={(event) => void saveQuiz(event)}>
          <div className="quiz-editor-heading">
            <h4>{editingQuizId ? "Edit quiz" : "New quiz"}</h4>
            <button
              aria-label="Close quiz editor"
              className="quiz-icon-button"
              onClick={() => {
                setEditingQuizId(null);
                setEditorOpen(false);
                setDraft(blankQuiz());
                setError("");
              }}
              type="button"
            >
              ×
            </button>
          </div>
          <label>
            Quiz title
            <input
              maxLength={120}
              onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
              required
              value={draft.title}
            />
          </label>

          <details className="quiz-ai-generator">
            <summary>Use AI quiz</summary>
            <div className="quiz-ai-fields">
              <label>
                Topic
                <input
                  maxLength={1000}
                  onChange={(event) => setAiTopic(event.target.value)}
                  placeholder="e.g. Fractions"
                  value={aiTopic}
                />
              </label>
              <label>
                Questions
                <select
                  onChange={(event) => setAiCount(Number(event.target.value))}
                  value={aiCount}
                >
                  {Array.from({ length: 8 }, (_, index) => index + 3).map((count) => (
                    <option key={count} value={count}>{count}</option>
                  ))}
                </select>
              </label>
              <label>
                Difficulty
                <select
                  onChange={(event) => setAiDifficulty(event.target.value as typeof aiDifficulty)}
                  value={aiDifficulty}
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </label>
              <button
                disabled={busy || !aiTopic.trim()}
                onClick={() => void generateWithAi()}
                type="button"
              >
                {aiGenerating ? "Generating…" : "Generate and edit"}
              </button>
            </div>
            {aiGenerating && (
              <p className="quiz-ai-wait" role="status">Generating, this can take up to a minute.</p>
            )}
          </details>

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
                    ↑
                  </button>
                  <button
                    aria-label={`Move question ${questionIndex + 1} down`}
                    disabled={questionIndex === draft.questions.length - 1}
                    onClick={() => moveQuestion(questionIndex, 1)}
                    type="button"
                  >
                    ↓
                  </button>
                  <button
                    aria-label={`Delete question ${questionIndex + 1}`}
                    disabled={draft.questions.length === 1}
                    onClick={() => setDraft((current) => ({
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
                    onChange={(event) => updateQuestion(questionIndex, { question: event.target.value })}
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
                        name={`correct-${questionIndex}`}
                        onChange={() => updateQuestion(questionIndex, { answerIndex: optionIndex })}
                        type="radio"
                      />
                      <input
                        aria-label={`Question ${questionIndex + 1}, option ${optionIndex + 1}`}
                        maxLength={300}
                        onChange={(event) => updateOption(questionIndex, optionIndex, event.target.value)}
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
                    onChange={(event) => updateQuestion(questionIndex, { explanation: event.target.value })}
                    value={question.explanation ?? ""}
                  />
                </label>
              </fieldset>
            ))}
          </div>
          <div className="quiz-editor-footer">
            <button
              disabled={draft.questions.length >= 50}
              onClick={() => setDraft((current) => ({
                ...current,
                questions: [...current.questions, blankQuestion()],
              }))}
              type="button"
            >
              Add question
            </button>
            <button className="quiz-primary-button" disabled={busy} type="submit">
              {busy ? "Saving…" : "Save quiz"}
            </button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <p className="quiz-library-empty">Loading quizzes…</p>
      ) : quizzes.length === 0 ? (
        <p className="quiz-library-empty">No saved quizzes yet.</p>
      ) : (
        <ul className="quiz-saved-list">
          {quizzes.map((quiz) => (
            <li className="quiz-saved-card" key={quiz.id}>
              <div>
                <strong>{quiz.title}</strong>
                <span>{quiz.questions.length} questions</span>
              </div>
              <div className="quiz-saved-actions">
                <button disabled={busy} onClick={() => void launch(quiz)} type="button">Launch</button>
                <button disabled={busy} onClick={() => editQuiz(quiz)} type="button">Edit</button>
                <button disabled={busy} onClick={() => void duplicateQuiz(quiz)} type="button">Duplicate</button>
                <button disabled={busy} onClick={() => void removeQuiz(quiz)} type="button">Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
