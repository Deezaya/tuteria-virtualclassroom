import { useState } from "react";
import type { PublicQuizRun } from "../api/client";
import { formatCountdown } from "./useServerClock";

/** The countdown turns urgent in the last minute. */
const URGENT_MS = 60_000;

type Props = {
  run: PublicQuizRun;
  /** The server's clock, in milliseconds. */
  now: number;
  /** An answer or hand-in is on its way to the server. */
  saving: boolean;
  onAnswer(questionIndex: number, optionIndex: number): void;
  onFinish(): void;
};

/**
 * A student taking a quiz with one timer for the whole quiz: they move between questions freely and
 * can change an answer until time is up, or hand in early. Each pick is saved as it is made.
 */
export function WholeQuiz({ run, now, saving, onAnswer, onFinish }: Props) {
  const [index, setIndex] = useState(0);
  // What the student last picked, shown at once while it is saved.
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [confirmingFinish, setConfirmingFinish] = useState(false);
  const questions = run.questions ?? [];
  const deadline = run.timer.deadline ?? now;
  const remainingMs = Math.max(0, deadline - now);
  const totalMs = (run.timer.totalSeconds ?? 0) * 1000;
  const timeUp = remainingMs <= 0;
  const urgent = !timeUp && remainingMs <= URGENT_MS;
  const saved = new Map(run.myAnswers.map((answer) => [answer.questionIndex, answer.selectedOptionIndex]));
  const choiceFor = (questionIndex: number) => picked[questionIndex] ?? saved.get(questionIndex);
  const answeredCount = questions.filter((_, questionIndex) => choiceFor(questionIndex) !== undefined).length;
  const unanswered = questions.length - answeredCount;
  const current = questions[index];
  const choice = choiceFor(index);
  const isLast = index >= questions.length - 1;

  return (
    <div className="quiz-run-content quiz-wq">
      <div className="quiz-pq-top">
        <span className={`quiz-pq-timer${urgent ? " urgent" : ""}${timeUp ? " up" : ""}`} role="timer">
          {formatCountdown(remainingMs)}
        </span>
        <span className="quiz-wq-progress">{answeredCount} of {questions.length} answered</span>
      </div>
      <div aria-hidden="true" className="quiz-pq-bar">
        <span
          className={urgent ? "urgent" : ""}
          style={{ width: `${timeUp || totalMs <= 0 ? 0 : Math.min(100, (remainingMs / totalMs) * 100)}%` }}
        />
      </div>

      <nav aria-label="Questions" className="quiz-wq-nav">
        {questions.map((_, questionIndex) => (
          <button
            aria-current={questionIndex === index ? "step" : undefined}
            aria-label={`Question ${questionIndex + 1}${choiceFor(questionIndex) !== undefined ? ", answered" : ""}`}
            className={`${questionIndex === index ? "current" : ""}${choiceFor(questionIndex) !== undefined ? " answered" : ""}`}
            key={questionIndex}
            onClick={() => {
              setIndex(questionIndex);
              setConfirmingFinish(false);
            }}
            type="button"
          >
            {questionIndex + 1}
          </button>
        ))}
      </nav>

      {timeUp ? (
        <div className="quiz-pq-timeup" role="alert">
          <strong>Time is up</strong>
          <p>Your answers are in. Unanswered questions are marked wrong. Your mark appears in a moment.</p>
        </div>
      ) : (
        <p className="quiz-pq-note">You can go back and change an answer until time is up.</p>
      )}

      {current && (
        <>
          <h3>
            <span className="quiz-wq-number">Question {index + 1} of {questions.length}</span>
            {current.question}
          </h3>
          <div aria-label="Answer options" className="quiz-run-options">
            {current.options.map((option, optionIndex) => (
              <label className={`quiz-run-option${choice === optionIndex ? " selected" : ""}`} key={optionIndex}>
                <input
                  checked={choice === optionIndex}
                  disabled={timeUp}
                  name={`quiz-answer-${run.id}-${index}`}
                  onChange={() => {
                    setPicked((current) => ({ ...current, [index]: optionIndex }));
                    onAnswer(index, optionIndex);
                  }}
                  type="radio"
                />
                <span>{option}</span>
              </label>
            ))}
          </div>
        </>
      )}

      <p className="quiz-wq-saving" role="status">{saving ? "Saving…" : choice !== undefined ? "Saved" : ""}</p>

      <div className="quiz-wq-actions">
        <button disabled={index <= 0} onClick={() => setIndex((value) => value - 1)} type="button">
          Back
        </button>
        {!isLast && (
          <button onClick={() => setIndex((value) => value + 1)} type="button">
            Next
          </button>
        )}
        {isLast && !timeUp && !confirmingFinish && (
          <button className="quiz-primary-button" disabled={saving} onClick={() => setConfirmingFinish(true)} type="button">
            Finish quiz
          </button>
        )}
      </div>

      {confirmingFinish && !timeUp && (
        <div className="quiz-wq-confirm" role="alertdialog" aria-label="Hand in the quiz">
          <p>
            Hand in now? You can&apos;t change your answers afterwards.
            {unanswered > 0 && ` ${unanswered} question${unanswered === 1 ? " is" : "s are"} not answered and will be marked wrong.`}
          </p>
          <div className="quiz-wq-actions">
            <button onClick={() => setConfirmingFinish(false)} type="button">Keep going</button>
            <button className="quiz-primary-button" disabled={saving} onClick={onFinish} type="button">
              {saving ? "Saving…" : "Hand in"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
