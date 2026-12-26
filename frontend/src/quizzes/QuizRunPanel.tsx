import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import {
  controlQuiz,
  finishQuiz,
  getActiveQuiz,
  getQuizResults,
  submitQuizAnswer,
  type ActiveQuizState,
  type EndedQuizRun,
  type QuizAnsweredMessage,
  type QuizAnswerEvent,
  type PublicQuizRun,
  type QuizControlAction,
  type QuizRunResults,
  type QuizTimerSettings,
  type ClassRole,
} from "../api/client";
import { PerQuestionQuiz } from "./PerQuestionQuiz";
import { ClosingNote, QuizResult } from "./QuizResult";
import { QuizTimerSetup } from "./QuizTimerSetup";
import { TutorResultsTable } from "./TutorResultsTable";
import { formatDuration, useServerClock } from "./useServerClock";
import { WholeQuiz } from "./WholeQuiz";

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
  // Answering the last question completes the quiz for that student, at the time of that answer.
  const completedNow = own.length >= questions.length ? answer.submittedAt : null;
  const students = known
    ? results.students.map((student) =>
        student.participantId === answer.participantId
          ? {
              ...student,
              correct,
              wrong: own.length - correct,
              answeredCount: own.length,
              completedAt: student.completedAt ?? completedNow,
            }
          : student)
    : [
        ...results.students,
        {
          participantId: answer.participantId,
          displayName: answer.displayName,
          answeredCount: own.length,
          completedAt: completedNow,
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
/** The server still accepts answers this long after a deadline (slow connections). */
const ANSWER_GRACE_MS = 2_000;

function readSessionValue(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionValue(key: string, value: string) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Storage can be blocked; the result then just shows again after a refresh.
  }
}

export function QuizRunPanel({ sessionId, classRole, refreshVersion, answered }: Props) {
  const [run, setRun] = useState<PublicQuizRun | null>(null);
  /** The quiz that ended most recently, whose results stay on screen until closed. */
  const [lastRun, setLastRun] = useState<EndedQuizRun | null>(null);
  // Remembered for this tab, so a refresh does not bring a closed result back.
  const closedKey = `tuteria-quiz-result-closed:${sessionId}`;
  const [closedRunId, setClosedRunId] = useState<string | null>(() => readSessionValue(closedKey));
  const [results, setResults] = useState<QuizRunResults | null>(null);
  const [loading, setLoading] = useState(true);
  // Requests on their way (a whole-quiz student can save several picks in a row).
  const [pending, setPending] = useState(0);
  const busy = pending > 0;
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

  /** Hide an ended quiz's result, for the rest of this tab's visit. */
  const closeResult = useCallback((runId: string) => {
    setClosedRunId(runId);
    writeSessionValue(closedKey, runId);
  }, [closedKey]);

  const runRef = useRef(run);
  runRef.current = run;

  /** Show a reply from the server: the quiz as this person sees it, and the server's clock. */
  const applyState = useCallback((state: ActiveQuizState) => {
    sync(state.serverNow, Date.now());
    // The quiz just ended and this student was already looking at their mark (they finished or
    // handed in earlier): nothing new to read, so close it straight away.
    const previous = runRef.current;
    if (
      !state.run
      && state.lastRun
      && previous?.id === state.lastRun.id
      && previous.finished
      && previous.myResult
    ) {
      closeResult(state.lastRun.id);
    }
    setRun(state.run);
    setLastRun(state.lastRun);
  }, [closeResult, sync]);

  const loadOnce = useCallback(async () => {
    const generation = generationRef.current;
    try {
      const current = await getActiveQuiz(sessionId);
      if (generation !== generationRef.current) return;
      applyState(current);
      // The tutor's table: for the running quiz, or the one that just ended.
      const resultsRunId = current.run?.id ?? current.lastRun?.id;
      if (isHost && resultsRunId) {
        const hostResults = await getQuizResults(sessionId, resultsRunId);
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
  // server what comes next. Whole quiz: when time is up (after the server's grace for late answers),
  // ask again so the mark and the tutor's final table appear.
  const position = run?.timer.mode === "per_question" ? run.position : null;
  const wholeQuizEnd = run?.status === "active" && run.timer.mode === "whole_quiz" && run.timer.deadline !== null
    ? run.timer.deadline + ANSWER_GRACE_MS
    : null;
  const nextChangeAt = !position || position.kind === "finished"
    ? wholeQuizEnd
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
    setPending((count) => count + 1);
    setError("");
    try {
      await controlQuiz(sessionId, run.id, action, timer);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the quiz.");
    } finally {
      setPending((count) => count - 1);
    }
  }

  /**
   * A student's request whose reply already holds what they see next: one request per action.
   * If it is refused (for example time was up), ask where the quiz is now, and say why.
   */
  async function studentAction(send: () => Promise<{ state: ActiveQuizState }>, fallbackError: string) {
    setPending((count) => count + 1);
    setError("");
    await exclusive(async () => {
      try {
        applyState((await send()).state);
      } catch (cause) {
        const failure = cause instanceof Error ? cause.message : fallbackError;
        await loadOnceRef.current();
        setError(failure);
      }
    });
    setPending((count) => count - 1);
  }

  /** For a timed student the reply carries the next question, its clock already running. */
  function submitAnswer(optionIndex: number, questionIndex = run?.currentQuestion ?? 0) {
    if (!run || run.status !== "active") return;
    const runId = run.id;
    void studentAction(
      () => submitQuizAnswer(sessionId, runId, questionIndex, optionIndex),
      "Could not submit your answer.",
    );
  }

  /** Whole quiz: hand in early. The reply carries the student's mark. */
  function finish() {
    if (!run || run.status !== "active") return;
    const runId = run.id;
    void studentAction(() => finishQuiz(sessionId, runId), "Could not hand in the quiz.");
  }

  if (loading || typeof document === "undefined") return null;
  if (!run) {
    if (lastRun && lastRun.id !== closedRunId) {
      return createPortal(
        <EndedRunView
          canAnswer={canAnswer}
          isHost={isHost}
          key={lastRun.id}
          lastRun={lastRun}
          onClose={() => closeResult(lastRun.id)}
          results={results && results.id === lastRun.id ? results : null}
        />,
        document.body,
      );
    }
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
    : canAnswer && run.finished
      ? "FINISHED"
      : run.timer.mode === "per_question" && canAnswer && position && position.kind !== "finished"
        ? `QUESTION ${position.questionIndex + 1} OF ${run.questionCount}`
      : run.timer.mode === "whole_quiz" && canAnswer
        ? `WHOLE QUIZ · ${run.questionCount} QUESTIONS`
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
            onFinish={finish}
            onSubmit={(questionIndex, optionIndex) => submitAnswer(optionIndex, questionIndex)}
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
            submitAnswer={(optionIndex) => submitAnswer(optionIndex)}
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
  onFinish,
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
  onFinish(): void;
  onEnd(): void;
}) {
  if (canAnswer) {
    // Done (finished, handed in, or time is up): their own mark, which only they receive.
    if (run.finished && run.myResult) return <QuizResult result={run.myResult} />;
    if (run.timer.mode === "per_question") {
      return <PerQuestionQuiz busy={busy} now={now} onSubmit={onSubmit} run={run} />;
    }
    return <WholeQuiz now={now} onAnswer={onSubmit} onFinish={onFinish} run={run} saving={busy} />;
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
        <strong>{timerLabel}.</strong>{" "}
        {run.timer.mode === "per_question"
          ? "Each student goes at their own pace on the clock."
          : "Students move between questions and can change answers until time is up."}{" "}
        The quiz ends by itself when time is up. Each student sees their own mark when they finish.
      </p>
      <div className="quiz-control-actions">
        <button className="quiz-end-button" disabled={busy} onClick={onEnd} type="button">
          End quiz now
        </button>
      </div>
      <TutorResultsTable results={results} />
      <StudentCompletion results={results} />
      <LiveResults results={results} />
    </div>
  );
}

/** After a quiz ends: each student's own mark, or the tutor's table, until closed. */
function EndedRunView({
  lastRun,
  results,
  canAnswer,
  isHost,
  onClose,
}: {
  lastRun: EndedQuizRun;
  results: QuizRunResults | null;
  canAnswer: boolean;
  isHost: boolean;
  onClose(): void;
}) {
  // Students and observers: the result closes by itself, so it does not stay over the class.
  // The tutor keeps the scores table until they close it.
  const closingIn = useAutoClose(isHost ? null : AUTO_CLOSE_SECONDS, onClose);
  return (
    <div className="quiz-run-backdrop">
      <section aria-label={`Quiz ended: ${lastRun.title}`} aria-modal="true" className="quiz-run-panel" role="dialog">
        <header className="quiz-run-header">
          <div>
            <span className="quiz-run-eyebrow">QUIZ ENDED</span>
            <h2>{lastRun.title}</h2>
          </div>
        </header>
        {canAnswer && lastRun.myResult ? (
          <QuizResult closingIn={closingIn ?? undefined} onClose={onClose} result={lastRun.myResult} />
        ) : (
          <div className="quiz-host-controls">
            {isHost ? (
              <>
                <TutorResultsTable results={results} />
                <StudentCompletion results={results} />
                <LiveResults results={results} title="Answers" />
              </>
            ) : (
              <p className="quiz-observer-note">This quiz has ended.</p>
            )}
            <div className="quiz-control-actions">
              {closingIn !== null && <ClosingNote seconds={closingIn} />}
              <button className="quiz-primary-button" onClick={onClose} type="button">Close</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/** How long an ended quiz's result stays on a student's screen. */
const AUTO_CLOSE_SECONDS = 10;

/**
 * Counts down from `seconds` once a second, then calls `onClose`. Returns the seconds left, or null
 * when `seconds` is null (no countdown). Runs on this device's clock: no request.
 */
function useAutoClose(seconds: number | null, onClose: () => void): number | null {
  const [left, setLeft] = useState(seconds);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (seconds === null) return;
    const closesAt = Date.now() + seconds * 1_000;
    const timer = window.setInterval(() => {
      const remaining = Math.ceil((closesAt - Date.now()) / 1_000);
      if (remaining <= 0) {
        window.clearInterval(timer);
        onCloseRef.current();
        return;
      }
      setLeft(remaining);
    }, 250);
    return () => window.clearInterval(timer);
  }, [seconds]);
  return seconds === null ? null : left;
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
          <TutorResultsTable results={results} />
          <StudentCompletion results={results} />
          <LiveResults results={results} />
        </div>
      )}
    </>
  );
}

/** Each student's score and when they completed the quiz ("Completed 10:42" or "Not finished"). Tutors only. */
function StudentCompletion({ results }: { results: QuizRunResults | null }) {
  if (!results || results.students.length === 0) return null;
  return (
    <div className="quiz-live-results">
      <h3>Students</h3>
      <ul className="quiz-student-results">
        {results.students.map((student) => (
          <li key={student.participantId}>
            <span className="quiz-student-name">{student.displayName}</span>
            <span className="quiz-student-score">
              {student.correct} / {student.total}
            </span>
            <span className={`quiz-student-status${student.completedAt ? " done" : ""}`}>
              {student.completedAt
                ? `Completed ${formatTime(student.completedAt)}`
                : student.status === "not-started"
                  ? "Not started"
                  : `Not finished · ${student.answeredCount} of ${student.total} answered`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LiveResults({ results, title = "Live results" }: { results: QuizRunResults | null; title?: string }) {
  return (
    <div className="quiz-live-results">
      <h3>{title}</h3>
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
