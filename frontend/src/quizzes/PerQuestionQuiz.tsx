import { useState } from "react";
import type { PublicQuizRun } from "../api/client";
import { formatCountdown } from "./useServerClock";

/** Shown with the "Time is up" notice before the next question opens (the server's pause). */
const TIME_UP_PAUSE_MS = 3_000;
/** The countdown turns urgent for the last few seconds. */
const URGENT_MS = 5_000;

type Props = {
  run: PublicQuizRun;
  /** The server's clock, in milliseconds. */
  now: number;
  busy: boolean;
  onSubmit(questionIndex: number, optionIndex: number): void;
};

/**
 * A student taking a quiz with a timer on each question: their own countdown, progress dots, and no
 * going back. Answering moves straight on; when time runs out the question counts as wrong.
 */
export function PerQuestionQuiz({ run, now, busy, onSubmit }: Props) {
  const [selected, setSelected] = useState<Record<string, number>>({});
  const position = run.position;
  const totalMs = (run.timer.questionSeconds ?? 0) * 1000;

  if (!position || position.kind === "finished") {
    return (
      <div className="quiz-run-waiting" role="status">
        <p>You&apos;ve reached the end of the quiz.</p>
        {run.myResult && (
          <p className="quiz-pq-score">
            Your score: <strong>{run.myResult.correct} / {run.myResult.total}</strong>
          </p>
        )}
      </div>
    );
  }

  if (position.kind === "to-open") {
    return <p className="quiz-run-waiting" role="status">Getting the next question…</p>;
  }

  const index = position.questionIndex;
  // The clock can run out here before the server says so: show "Time is up" straight away.
  const timeUp = position.kind === "time-up" || now >= position.deadline;
  const nextStartsAt = position.kind === "time-up" ? position.nextStartsAt : position.deadline + TIME_UP_PAUSE_MS;
  const remainingMs = position.kind === "answering" ? Math.max(0, position.deadline - now) : 0;
  const urgent = !timeUp && remainingMs <= URGENT_MS;
  const isLast = index >= run.questionCount - 1;
  const key = `${run.id}:${index}`;
  const choice = selected[key];
  const answered = new Set(run.myAnswers.map((answer) => answer.questionIndex));

  return (
    <div className="quiz-run-content quiz-pq">
      <div className="quiz-pq-top">
        <span className={`quiz-pq-timer${urgent ? " urgent" : ""}${timeUp ? " up" : ""}`} role="timer">
          {timeUp ? "0:00" : formatCountdown(remainingMs)}
        </span>
        <ol aria-label="Your progress" className="quiz-pq-dots">
          {Array.from({ length: run.questionCount }, (_, dot) => {
            const state = dot === index ? "current" : dot > index ? "upcoming" : answered.has(dot) ? "answered" : "missed";
            const label = state === "current"
              ? "current question"
              : state === "upcoming"
                ? "not reached yet"
                : state === "answered"
                  ? "answered"
                  : "time ran out";
            return (
              <li aria-label={`Question ${dot + 1}: ${label}`} className={`quiz-pq-dot ${state}`} key={dot} />
            );
          })}
        </ol>
      </div>
      <div aria-hidden="true" className="quiz-pq-bar">
        <span
          className={urgent ? "urgent" : ""}
          style={{ width: `${timeUp || totalMs <= 0 ? 0 : Math.min(100, (remainingMs / totalMs) * 100)}%` }}
        />
      </div>
      <p className="quiz-pq-note">The quiz moves on by itself, and you can&apos;t go back.</p>

      {run.question && <h3>{run.question.question}</h3>}
      <div aria-label="Answer options" className="quiz-run-options">
        {run.question?.options.map((option, optionIndex) => (
          <label className={`quiz-run-option${choice === optionIndex ? " selected" : ""}`} key={optionIndex}>
            <input
              checked={choice === optionIndex}
              disabled={busy || timeUp}
              name={`quiz-answer-${key}`}
              onChange={() => setSelected((current) => ({ ...current, [key]: optionIndex }))}
              type="radio"
            />
            <span>{option}</span>
          </label>
        ))}
      </div>

      {timeUp ? (
        <div className="quiz-pq-timeup" role="alert">
          <strong>Time is up</strong>
          <p>
            This question is marked wrong.{" "}
            {isLast
              ? "That was the last question."
              : `The next question starts in ${Math.max(1, Math.ceil((nextStartsAt - now) / 1000))} seconds.`}
          </p>
        </div>
      ) : (
        <button
          className="quiz-primary-button quiz-submit-answer"
          disabled={busy || choice === undefined}
          onClick={() => {
            if (choice !== undefined) onSubmit(index, choice);
          }}
          type="button"
        >
          {busy ? "Saving…" : isLast ? "Submit answer and finish" : "Submit answer and continue"}
        </button>
      )}
    </div>
  );
}
