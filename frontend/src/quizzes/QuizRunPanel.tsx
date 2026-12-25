import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  controlQuiz,
  getActiveQuiz,
  getQuizResults,
  submitQuizAnswer,
  type PublicQuizRun,
  type QuizControlAction,
  type QuizRunResults,
  type ClassRole,
} from "../api/client";

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
}

type Props = {
  sessionId: string;
  classRole: ClassRole;
  refreshVersion: number;
};

export function QuizRunPanel({ sessionId, classRole, refreshVersion }: Props) {
  const [run, setRun] = useState<PublicQuizRun | null>(null);
  const [results, setResults] = useState<QuizRunResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const refreshSequenceRef = useRef(0);
  const isHost = classRole === "admin" || classRole === "tutor";
  const canAnswer = classRole === "student" || classRole === "guest";

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequenceRef.current;
    try {
      const current = await getActiveQuiz(sessionId);
      if (sequence !== refreshSequenceRef.current) return;
      setRun(current.run);
      if (isHost && current.run) {
        const hostResults = await getQuizResults(sessionId, current.run.id);
        if (sequence !== refreshSequenceRef.current) return;
        setResults(hostResults.results);
      } else {
        setResults(null);
      }
      setError("");
    } catch (cause) {
      if (sequence === refreshSequenceRef.current) {
        setError(cause instanceof Error ? cause.message : "Could not update the live quiz.");
      }
    } finally {
      if (sequence === refreshSequenceRef.current) setLoading(false);
    }
  }, [isHost, sessionId]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshVersion]);

  async function control(action: QuizControlAction) {
    if (!run) return;
    setBusy(true);
    setError("");
    try {
      await controlQuiz(sessionId, run.id, action);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the quiz.");
    } finally {
      setBusy(false);
    }
  }

  async function submitAnswer(optionIndex: number) {
    if (!run || run.status !== "active") return;
    setBusy(true);
    setError("");
    try {
      await submitQuizAnswer(
        sessionId,
        run.id,
        run.currentQuestion,
        optionIndex,
      );
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not submit your answer.");
    } finally {
      setBusy(false);
    }
  }

  if (loading || typeof document === "undefined") return null;
  if (!run) {
    return error
      ? createPortal(<p className="quiz-run-load-error" role="alert">{error}</p>, document.body)
      : null;
  }

  const submittedAnswer = run.myAnswers.find(
    (answer) => answer.questionIndex === run.currentQuestion,
  );
  const selectionKey = `${run.id}:${run.currentQuestion}`;
  const selectedOption = submittedAnswer?.selectedOptionIndex ??
    selectedAnswers[selectionKey];

  return createPortal(
    <div className="quiz-run-backdrop">
      <section aria-label={`Live quiz: ${run.title}`} aria-modal="true" className="quiz-run-panel" role="dialog">
        <header className="quiz-run-header">
          <div>
            <span className="quiz-run-eyebrow">
              {run.status === "ready" ? "READY TO START" : `QUESTION ${run.currentQuestion + 1} OF ${run.questionCount}`}
            </span>
            <h2>{run.title}</h2>
            {isHost && results?.issuedAt && (
              <p className="quiz-run-issued">Issued {formatDateTime(results.issuedAt)}</p>
            )}
          </div>
          {isHost && (
            <span className="quiz-live-count">
              {results?.answeredCount ?? 0} / {results?.participantCount ?? 0} answered
            </span>
          )}
        </header>

        {error && <p className="quiz-error" role="alert">{error}</p>}

        {run.status === "ready" ? (
          <div className="quiz-run-waiting">
            <p>{isHost ? "Start when everyone is ready." : "The tutor will start the quiz shortly."}</p>
            {isHost && (
              <button
                className="quiz-primary-button"
                disabled={busy}
                onClick={() => void control("start")}
                type="button"
              >
                {busy ? "Starting…" : "Start quiz"}
              </button>
            )}
          </div>
        ) : run.question ? (
          <>
            <div className="quiz-run-content">
              <h3>{run.question.question}</h3>
              <div aria-label="Answer options" className="quiz-run-options">
                {run.question.options.map((option, optionIndex) => {
                  const isCorrect = run.question?.answerIndex === optionIndex;
                  return canAnswer ? (
                    <label
                      className={`quiz-run-option${submittedAnswer?.selectedOptionIndex === optionIndex ? " selected" : ""}${run.showResults && isCorrect ? " correct" : ""}`}
                      key={optionIndex}
                    >
                      <input
                        checked={selectedOption === optionIndex}
                        disabled={busy || Boolean(submittedAnswer) || run.showResults}
                        name={`quiz-answer-${run.id}-${run.currentQuestion}`}
                        onChange={() => setSelectedAnswers((answers) => ({
                          ...answers,
                          [selectionKey]: optionIndex,
                        }))}
                        type="radio"
                      />
                      <span>{option}</span>
                    </label>
                  ) : (
                    <div
                      className={`quiz-run-option${run.showResults && isCorrect ? " correct" : ""}`}
                      key={optionIndex}
                    >
                      <span>{option}</span>
                      {run.showResults && isCorrect && <strong>Correct answer</strong>}
                    </div>
                  );
                })}
              </div>
              {canAnswer && !submittedAnswer && !run.showResults && (
                <button
                  className="quiz-primary-button quiz-submit-answer"
                  disabled={busy || selectedOption === undefined}
                  onClick={() => {
                    if (selectedOption !== undefined) void submitAnswer(selectedOption);
                  }}
                  type="button"
                >
                  {busy ? "Submitting…" : "Submit answer"}
                </button>
              )}
              {canAnswer && submittedAnswer && (
                <p className="quiz-answer-submitted" role="status">Your answer is submitted and locked.</p>
              )}
              {classRole === "observer" && (
                <p className="quiz-observer-note">You are observing this quiz and cannot answer.</p>
              )}
              {run.showResults && run.question.answerIndex !== undefined && (
                <div className="quiz-revealed-answer" role="status">
                  <strong>Correct answer: {run.question.options[run.question.answerIndex]}</strong>
                  {run.question.explanation && <p>{run.question.explanation}</p>}
                </div>
              )}
            </div>

            {isHost && (
              <div className="quiz-host-controls">
                <div className="quiz-control-actions">
                  <button
                    disabled={busy}
                    onClick={() => void control(run.showResults ? "hide-results" : "show-results")}
                    type="button"
                  >
                    {run.showResults ? "Hide results from students" : "Show results to students"}
                  </button>
                  <button
                    disabled={busy || run.currentQuestion <= 0}
                    onClick={() => void control("previous")}
                    type="button"
                  >
                    Previous question
                  </button>
                  <button
                    disabled={busy || run.currentQuestion >= run.questionCount - 1}
                    onClick={() => void control("next")}
                    type="button"
                  >
                    Next question
                  </button>
                  <button
                    className="quiz-end-button"
                    disabled={busy}
                    onClick={() => void control("end")}
                    type="button"
                  >
                    End quiz
                  </button>
                </div>
                <div className="quiz-live-results">
                  <h3>Students</h3>
                  {results && results.students.length > 0 ? (
                    <ul className="quiz-student-results">
                      {results.students.map((student) => (
                        <li key={student.participantId}>
                          <span className="quiz-student-name">{student.displayName}</span>
                          <span className="quiz-student-score">
                            {student.score} / {results.questionCount}
                          </span>
                          <span className={`quiz-student-status${student.completedAt ? " done" : ""}`}>
                            {student.completedAt
                              ? `Completed ${formatTime(student.completedAt)}`
                              : `Not finished · ${student.answeredCount} of ${results.questionCount} answered`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="quiz-student-empty">No students in the class yet.</span>
                  )}
                  <h3>Live results</h3>
                  {results?.questions.map((question, questionIndex) => (
                    <section className="quiz-result-question" key={questionIndex}>
                      <strong>
                        Q{questionIndex + 1}: {question.correctCount} correct · {question.answeredCount} answered
                      </strong>
                      <p>{question.question}</p>
                      {question.answers.length > 0 ? (
                        <ul>
                          {question.answers.map((answer, answerIndex) => (
                            <li key={`${answer.displayName}-${answerIndex}`}>
                              {answer.displayName}: {question.options[answer.selectedOptionIndex]}
                              {answer.isCorrect ? " ✓" : ""}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span>No answers yet.</span>
                      )}
                    </section>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="quiz-run-waiting">Waiting for the next question.</p>
        )}
      </section>
    </div>,
    document.body,
  );
}
