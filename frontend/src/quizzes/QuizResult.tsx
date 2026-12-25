import type { QuizMyResult, QuizQuestionOutcome } from "../api/client";

const OUTCOME_LABELS: Record<QuizQuestionOutcome, string> = {
  correct: "Correct",
  wrong: "Wrong",
  "timed-out": "Time ran out",
  "not-answered": "Not answered",
  pending: "Not marked yet",
};

const RING_RADIUS = 46;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

type Props = {
  result: QuizMyResult;
  onClose?(): void;
  /** Seconds until the result closes by itself, shown next to Close. */
  closingIn?: number;
};

/** "Closing in 10 s…" next to a Close button. */
export function ClosingNote({ seconds }: { seconds: number }) {
  return <span className="quiz-closing-note">Closing in {seconds} s…</span>;
}

/** A student's own mark: only they receive it. */
export function QuizResult({ result, onClose, closingIn }: Props) {
  const share = result.total > 0 ? result.correct / result.total : 0;
  return (
    <div className="quiz-result">
      <div className="quiz-result-score">
        <svg aria-hidden="true" className="quiz-result-ring" viewBox="0 0 110 110">
          <circle className="quiz-result-ring-track" cx="55" cy="55" r={RING_RADIUS} />
          <circle
            className="quiz-result-ring-value"
            cx="55"
            cy="55"
            r={RING_RADIUS}
            strokeDasharray={`${RING_LENGTH * share} ${RING_LENGTH}`}
          />
        </svg>
        <p aria-label={`Your score: ${result.correct} out of ${result.total}`} className="quiz-result-number">
          <strong>{result.correct}</strong>/{result.total}
        </p>
      </div>
      <p className="quiz-result-private">Only you can see your mark.</p>

      <ol className="quiz-result-list">
        {result.questions.map((question, index) => (
          <li className={`quiz-result-item ${question.outcome}`} key={index}>
            <span className="quiz-result-item-number">{index + 1}</span>
            <span className="quiz-result-item-question">{question.question}</span>
            <span className="quiz-result-item-outcome">{OUTCOME_LABELS[question.outcome]}</span>
          </li>
        ))}
      </ol>

      {onClose && (
        <div className="quiz-result-close">
          {closingIn !== undefined && <ClosingNote seconds={closingIn} />}
          <button className="quiz-primary-button" onClick={onClose} type="button">
            Close
          </button>
        </div>
      )}
    </div>
  );
}
