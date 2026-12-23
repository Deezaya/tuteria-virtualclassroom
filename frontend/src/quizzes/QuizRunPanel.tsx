import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import {
  controlQuiz,
  getActiveQuiz,
  getQuizResults,
  submitQuizAnswer,
  type ActiveQuizState,
  type QuizAnsweredMessage,
  type QuizAnswerEvent,
  type PublicQuizRun,
  type QuizControlAction,
  type QuizRunResults,
  type QuizTimerSettings,
  type ClassRole,
} from "../api/client";
import { PerQuestionQuiz } from "./PerQuestionQuiz";
import { QuizTimerSetup } from "./QuizTimerSetup";
import { formatDuration, useServerClock } from "./useServerClock";

type Props = {
  sessionId: string;
  classRole: ClassRole;
  /** Goes up when the quiz changed for everyone (launched, started, moved on, ended). */
  refreshVersion: number;
  /**
   * Students' answers as they arrive, numbered (tutors and admins only receive these). A pick goes
   * straight into the live results with no request; a hand-in (no pick) asks for the results again.
   */
  answered: ReadonlyArray<{ sequence: number; message: QuizAnsweredMessage }>;
};

type ResultAnswer = QuizRunResults["questions"][number]["answers"][number];

/** The results with one student's pick added (or changed): the tutor sees it without asking the server. */
function withAnswer(results: QuizRunResults, answer: QuizAnswerEvent): QuizRunResults {
  if (!results.questions[answer.questionIndex]) return results;
  const questions = results.questions.map((question, index) => {
    if (index !== answer.questionIndex) return question;
    const answers: ResultAnswer[] = [
      ...question.answers.filter((existing) => existing.participantId !== answer.participantId),
      {
        participantId: answer.participantId,
        displayName: answer.displayName,
        selectedOptionIndex: answer.selectedOptionIndex,
        isCorrect: answer.isCorrect,
        submittedAt: answer.submittedAt,
      },
    ];
    return {
      ...question,
      answers,
      answeredCount: answers.length,
      correctCount: answers.filter((existing) => existing.isCorrect).length,
    };
  });
  const own = questions.flatMap((question) => question.answers.filter((existing) => existing.participantId === answer.participantId));
  const correct = own.filter((existing) => existing.isCorrect).length;
  const known = results.students.some((student) => student.participantId === answer.participantId);
  const students = known
    ? results.students.map((student) =>
        student.participantId === answer.participantId
          ? { ...student, correct, wrong: own.length - correct }
          : student)
    : [
        ...results.students,
        {
          participantId: answer.participantId,
          displayName: answer.displayName,
          correct,
          wrong: own.length - correct,
          timedOut: 0,
          notAnswered: 0,
          total: questions.length,
          status: "in-progress" as const,
        },
      ];
  const answeredBy = new Set(questions.flatMap((question) => question.answers.map((existing) => existing.participantId)));
  return { ...results, questions, students, answeredCount: answeredBy.size };
}

/** After a deadline passes, ask the server a moment later so it has moved on too. */
const AFTER_DEADLINE_MS = 300;

export function QuizRunPanel({ sessionId, classRole, refreshVersion, answered }: Props) {
  const [run, setRun] = useState<PublicQuizRun | null>(null);
  const [results, setResults] = useState<QuizRunResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [timerSettings, setTimerSettings] = useState<QuizTimerSettings | null>({ mode: "none" });
  const isHost = classRole === "admin" || classRole === "tutor";
  const canAnswer = classRole === "student" || classRole === "guest";
  const timed = run?.status === "active" && run.timer.mode !== "none";
  const { now, sync, msUntil } = useServerClock(timed);

  /** Tutor: every pick received for the running quiz, to add again after the results reload. */
  const picksRef = useRef<{ runId: string | null; answers: QuizAnswerEvent[] }>({ runId: null, answers: [] });

  /** Changes when the session or role changes, so an answer for the old one is not shown. */
  const generationRef = useRef(0);
  useEffect(() => {
    generationRef.current += 1;
  }, [isHost, sessionId]);

  /** Show a reply from the server: the quiz as this person sees it, and the server's clock. */
  const applyState = useCallback((state: ActiveQuizState) => {
    sync(state.serverNow, Date.now());
    setRun(state.run);
  }, [sync]);

  const loadOnce = useCallback(async () => {
    const generation = generationRef.current;
    try {
      const current = await getActiveQuiz(sessionId);
      if (generation !== generationRef.current) return;
      applyState(current);
      if (isHost && current.run) {
        const hostResults = await getQuizResults(sessionId, current.run.id);
        if (generation !== generationRef.current) return;
        // Picks that arrived while this was loading may be missing from it: add them again (adding a
        // pick twice changes nothing).
        const picks = picksRef.current.runId === hostResults.results.id ? picksRef.current.answers : [];
        setResults(picks.reduce(withAnswer, hostResults.results));
      } else {
        setResults(null);
      }
      setError("");
    } catch (cause) {
      if (generation === generationRef.current) {
        setError(cause instanceof Error ? cause.message : "Could not update the live quiz.");
      }
    } finally {
      if (generation === generationRef.current) setLoading(false);
    }
  }, [applyState, isHost, sessionId]);

  /**
   * Requests to the server run one at a time, and every reply is shown. Asking the server is what
   * sends a timed student their next question and starts its clock, so a reply must never be dropped
   * (its question would lose seconds) or overtaken by an older one (the screen would jump back).
   */
  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  const exclusive = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const result = chainRef.current.then(task, task);
    chainRef.current = result.catch(() => undefined);
    return result;
  }, []);

  /**
   * A quiz change arrives twice (the class event stream and the video connection): asks made while a
   * refresh is still waiting its turn share that one request.
   */
  const waitingRefreshRef = useRef<Promise<void> | null>(null);
  const loadOnceRef = useRef(loadOnce);
  loadOnceRef.current = loadOnce;
  const refresh = useCallback((): Promise<void> => {
    if (waitingRefreshRef.current) return waitingRefreshRef.current;
    const queued = exclusive(async () => {
      waitingRefreshRef.current = null;
      await loadOnceRef.current();
    });
    waitingRefreshRef.current = queued;
    return queued;
  }, [exclusive]);

  // Load on open, when the quiz changed, and for a new session or role (after any request running).
  useEffect(() => {
    void refresh();
  }, [loadOnce, refresh, refreshVersion]);

  // A student answered: their pick goes straight into the tutor's live results, with no request.
  const handledSequenceRef = useRef(0);
  useEffect(() => {
    const fresh = answered.filter((entry) => entry.sequence > handledSequenceRef.current);
    if (fresh.length === 0) return;
    handledSequenceRef.current = fresh[fresh.length - 1].sequence;
    if (!isHost) return;
    let reload = false;
    for (const { message } of fresh) {
      if (!message.answer) {
        reload = true; // a hand-in: the statuses come from the server
        continue;
      }
      const pick = message.answer;
      if (picksRef.current.runId !== message.runId) picksRef.current = { runId: message.runId, answers: [] };
      picksRef.current.answers.push(pick);
      setResults((current) => (current && current.id === message.runId ? withAnswer(current, pick) : current));
    }
    if (reload) void refresh();
  }, [answered, isHost, refresh]);

  // Per-question timer: when this student's question closes, or the "Time is up" pause ends, ask the
  // server what comes next.
  const position = run?.timer.mode === "per_question" ? run.position : null;
  const nextChangeAt = !position || position.kind === "finished"
    ? null
    : position.kind === "time-up"
      ? position.nextStartsAt
      : position.kind === "to-open"
        ? position.availableAt
        : position.deadline;
  useEffect(() => {
    if (nextChangeAt === null) return;
    const timer = window.setTimeout(() => void refresh(), Math.max(0, msUntil(nextChangeAt)) + AFTER_DEADLINE_MS);
    return () => window.clearTimeout(timer);
  }, [msUntil, nextChangeAt, refresh]);

  // The tutor's view of a timed quiz has no events for time passing: check now and then.
  useEffect(() => {
    if (!isHost || !timed) return;
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => window.clearInterval(timer);
  }, [isHost, refresh, timed]);

  async function control(action: QuizControlAction, timer?: QuizTimerSettings) {
    if (!run) return;
    setBusy(true);
    setError("");
    try {
      await controlQuiz(sessionId, run.id, action, timer);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the quiz.");
    } finally {
      setBusy(false);
    }
  }

  /** One request: the reply already holds what comes next (for a timed student, the next question). */
  async function submitAnswer(optionIndex: number, questionIndex = run?.currentQuestion ?? 0) {
    if (!run || run.status !== "active") return;
    const runId = run.id;
    setBusy(true);
    setError("");
    await exclusive(async () => {
      try {
        const result = await submitQuizAnswer(sessionId, runId, questionIndex, optionIndex);
        applyState(result.state);
      } catch (cause) {
        // Refused (for example time was up): show where the quiz is now, and say why.
        const failure = cause instanceof Error ? cause.message : "Could not submit your answer.";
        await loadOnceRef.current();
        setError(failure);
      }
    });
    setBusy(false);
  }

  if (loading || typeof document === "undefined") return null;
  if (!run) {
    return error
      ? createPortal(<p className="quiz-run-load-error" role="alert">{error}</p>, document.body)
      : null;
  }

  const timerLabel = run.timer.mode === "per_question"
    ? `${formatDuration(run.timer.questionSeconds ?? 0)} per question`
    : run.timer.mode === "whole_quiz"
      ? `${formatDuration(run.timer.totalSeconds ?? 0)} for the whole quiz`
      : null;
  const eyebrow = run.status === "ready"
    ? "READY TO START"
    : run.timer.mode === "per_question" && canAnswer
      ? position && position.kind !== "finished"
        ? `QUESTION ${position.questionIndex + 1} OF ${run.questionCount}`
        : "FINISHED"
      : run.timer.mode !== "none"
        ? `TIMED QUIZ · ${run.questionCount} QUESTIONS`
        : `QUESTION ${run.currentQuestion + 1} OF ${run.questionCount}`;

  return createPortal(
    <div className="quiz-run-backdrop">
      <section aria-label={`Live quiz: ${run.title}`} aria-modal="true" className="quiz-run-panel" role="dialog">
        <header className="quiz-run-header">
          <div>
            <span className="quiz-run-eyebrow">{eyebrow}</span>
            <h2>{run.title}</h2>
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
            {isHost ? (
              <>
                <QuizTimerSetup disabled={busy} onChange={setTimerSettings} questionCount={run.questionCount} />
                <button
                  className="quiz-primary-button"
                  disabled={busy || timerSettings === null}
                  onClick={() => {
                    if (timerSettings) void control("start", timerSettings);
                  }}
                  type="button"
                >
                  {busy ? "Starting…" : "Start quiz"}
                </button>
              </>
            ) : (
              <p>The tutor will start the quiz shortly.</p>
            )}
          </div>
        ) : run.timer.mode !== "none" ? (
          <TimedRunView
            busy={busy}
            canAnswer={canAnswer}
            classRole={classRole}
            isHost={isHost}
            now={now}
            onEnd={() => void control("end")}
            onSubmit={(questionIndex, optionIndex) => void submitAnswer(optionIndex, questionIndex)}
            results={results}
            run={run}
            timerLabel={timerLabel}
          />
        ) : (
          <UntimedRunView
            busy={busy}
            canAnswer={canAnswer}
            classRole={classRole}
            control={(action) => void control(action)}
            isHost={isHost}
            results={results}
            run={run}
            selectedAnswers={selectedAnswers}
            setSelectedAnswers={setSelectedAnswers}
            submitAnswer={(optionIndex) => void submitAnswer(optionIndex)}
          />
        )}
      </section>
    </div>,
    document.body,
  );
}

/** A quiz on a timer: students take it at their own pace on the clock; the tutor follows along. */
function TimedRunView({
  run,
  now,
  busy,
  canAnswer,
  classRole,
  isHost,
  results,
  timerLabel,
  onSubmit,
  onEnd,
}: {
  run: PublicQuizRun;
  now: number;
  busy: boolean;
  canAnswer: boolean;
  classRole: ClassRole;
  isHost: boolean;
  results: QuizRunResults | null;
  timerLabel: string | null;
  onSubmit(questionIndex: number, optionIndex: number): void;
  onEnd(): void;
}) {
  if (canAnswer && run.timer.mode === "per_question") {
    return <PerQuestionQuiz busy={busy} now={now} onSubmit={onSubmit} run={run} />;
  }
  if (!isHost) {
    return (
      <p className="quiz-observer-note">
        {classRole === "observer" ? "You are observing this timed quiz and cannot answer." : "This quiz is running."}
      </p>
    );
  }
  return (
    <div className="quiz-host-controls">
      <p className="quiz-timed-host-note">
        <strong>{timerLabel}.</strong> Each student goes at their own pace on the clock, and the quiz ends by
        itself when time is up. Marks show when students finish.
      </p>
      <div className="quiz-control-actions">
        <button className="quiz-end-button" disabled={busy} onClick={onEnd} type="button">
          End quiz now
        </button>
      </div>
      <LiveResults results={results} />
    </div>
  );
}

/** The quiz without a timer, as before: the tutor moves everyone from question to question. */
function UntimedRunView({
  run,
  busy,
  canAnswer,
  classRole,
  isHost,
  results,
  selectedAnswers,
  setSelectedAnswers,
  submitAnswer,
  control,
}: {
  run: PublicQuizRun;
  busy: boolean;
  canAnswer: boolean;
  classRole: ClassRole;
  isHost: boolean;
  results: QuizRunResults | null;
  selectedAnswers: Record<string, number>;
  setSelectedAnswers: Dispatch<SetStateAction<Record<string, number>>>;
  submitAnswer(optionIndex: number): void;
  control(action: QuizControlAction): void;
}) {
  if (!run.question) return <p className="quiz-run-waiting">Waiting for the next question.</p>;

  const submittedAnswer = run.myAnswers.find((answer) => answer.questionIndex === run.currentQuestion);
  const selectionKey = `${run.id}:${run.currentQuestion}`;
  const selectedOption = submittedAnswer?.selectedOptionIndex ?? selectedAnswers[selectionKey];

  return (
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
              if (selectedOption !== undefined) submitAnswer(selectedOption);
            }}
            type="button"
          >
            {busy ? "Saving…" : "Submit answer"}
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
              onClick={() => control(run.showResults ? "hide-results" : "show-results")}
              type="button"
            >
              {run.showResults ? "Hide results from students" : "Show results to students"}
            </button>
            <button
              disabled={busy || run.currentQuestion <= 0}
              onClick={() => control("previous")}
              type="button"
            >
              Previous question
            </button>
            <button
              disabled={busy || run.currentQuestion >= run.questionCount - 1}
              onClick={() => control("next")}
              type="button"
            >
              Next question
            </button>
            <button
              className="quiz-end-button"
              disabled={busy}
              onClick={() => control("end")}
              type="button"
            >
              End quiz
            </button>
          </div>
          <LiveResults results={results} />
        </div>
      )}
    </>
  );
}

function LiveResults({ results }: { results: QuizRunResults | null }) {
  return (
    <div className="quiz-live-results">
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
  );
}
