import { useEffect, useState } from "react";
import type { QuizTimerMode, QuizTimerSettings } from "../api/client";
import { formatDuration } from "./useServerClock";

const PRESET_SECONDS = [15, 30, 45, 60] as const;
const CUSTOM_SECONDS = { min: 5, max: 600 };
const WHOLE_QUIZ_MINUTES = { min: 1, max: 180 };
/** The student screen for a whole-quiz timer comes in the next step; until then it can't be picked. */
const WHOLE_QUIZ_AVAILABLE = false;

type Props = {
  questionCount: number;
  disabled: boolean;
  /** The chosen settings, or null while what was typed is not a valid time. */
  onChange(settings: QuizTimerSettings | null): void;
};

function wholeNumberIn(value: string, range: { min: number; max: number }): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const number = Number(value);
  return number >= range.min && number <= range.max ? number : null;
}

/** The tutor chooses how the quiz is timed before starting it. */
export function QuizTimerSetup({ questionCount, disabled, onChange }: Props) {
  const [mode, setMode] = useState<QuizTimerMode>("none");
  const [preset, setPreset] = useState<number | "custom">(30);
  const [customSeconds, setCustomSeconds] = useState("90");
  // About a minute a question is a sensible start for the whole quiz.
  const [minutes, setMinutes] = useState(() => String(Math.min(WHOLE_QUIZ_MINUTES.max, Math.max(1, questionCount))));

  const questionSeconds = preset === "custom" ? wholeNumberIn(customSeconds, CUSTOM_SECONDS) : preset;
  const totalMinutes = wholeNumberIn(minutes, WHOLE_QUIZ_MINUTES);
  const settings: QuizTimerSettings | null =
    mode === "none"
      ? { mode: "none" }
      : mode === "per_question"
        ? questionSeconds === null ? null : { mode: "per_question", questionSeconds }
        : totalMinutes === null ? null : { mode: "whole_quiz", totalMinutes };

  const settingsKey = JSON.stringify(settings);
  useEffect(() => {
    onChange(settingsKey === "null" ? null : (JSON.parse(settingsKey) as QuizTimerSettings));
  }, [onChange, settingsKey]);

  const questions = `${questionCount} question${questionCount === 1 ? "" : "s"}`;

  return (
    <fieldset className="quiz-timer-setup" disabled={disabled}>
      <legend>Timer</legend>
      <div className="quiz-timer-modes" role="radiogroup">
        <label className={`quiz-timer-mode${mode === "none" ? " selected" : ""}`}>
          <input checked={mode === "none"} name="quiz-timer-mode" onChange={() => setMode("none")} type="radio" />
          <span>
            <strong>No timer</strong>
            <small>You move everyone along</small>
          </span>
        </label>
        <label className={`quiz-timer-mode${mode === "per_question" ? " selected" : ""}`}>
          <input
            checked={mode === "per_question"}
            name="quiz-timer-mode"
            onChange={() => setMode("per_question")}
            type="radio"
          />
          <span>
            <strong>Per question</strong>
            <small>A countdown on every question</small>
          </span>
        </label>
        <label
          className={`quiz-timer-mode${mode === "whole_quiz" ? " selected" : ""}${WHOLE_QUIZ_AVAILABLE ? "" : " unavailable"}`}
        >
          <input
            checked={mode === "whole_quiz"}
            disabled={!WHOLE_QUIZ_AVAILABLE}
            name="quiz-timer-mode"
            onChange={() => setMode("whole_quiz")}
            type="radio"
          />
          <span>
            <strong>Whole quiz</strong>
            <small>{WHOLE_QUIZ_AVAILABLE ? "One countdown for everything" : "Coming in the next update"}</small>
          </span>
        </label>
      </div>

      {mode === "per_question" && (
        <div className="quiz-timer-options">
          <span className="quiz-timer-options-label">Time for each question</span>
          <div className="quiz-timer-chips">
            {PRESET_SECONDS.map((seconds) => (
              <button
                aria-pressed={preset === seconds}
                className={preset === seconds ? "selected" : ""}
                key={seconds}
                onClick={() => setPreset(seconds)}
                type="button"
              >
                {seconds} s
              </button>
            ))}
            <button
              aria-pressed={preset === "custom"}
              className={preset === "custom" ? "selected" : ""}
              onClick={() => setPreset("custom")}
              type="button"
            >
              Custom
            </button>
          </div>
          {preset === "custom" && (
            <label className="quiz-timer-field">
              Seconds per question ({CUSTOM_SECONDS.min}–{CUSTOM_SECONDS.max})
              <input
                inputMode="numeric"
                onChange={(event) => setCustomSeconds(event.target.value)}
                value={customSeconds}
              />
            </label>
          )}
        </div>
      )}

      {mode === "whole_quiz" && (
        <div className="quiz-timer-options">
          <label className="quiz-timer-field">
            Minutes for the whole quiz ({WHOLE_QUIZ_MINUTES.min}–{WHOLE_QUIZ_MINUTES.max})
            <input inputMode="numeric" onChange={(event) => setMinutes(event.target.value)} value={minutes} />
          </label>
        </div>
      )}

      <div className="quiz-timer-summary" role="status">
        {mode === "none" && (
          <>
            <p><strong>Maximum time:</strong> no limit.</p>
            <p>
              <strong>Students:</strong> answer the question you are showing, and see their own mark when you
              end the quiz.
            </p>
          </>
        )}
        {mode === "per_question" && (
          questionSeconds === null ? (
            <p className="quiz-timer-invalid">
              Enter a whole number of seconds from {CUSTOM_SECONDS.min} to {CUSTOM_SECONDS.max}.
            </p>
          ) : (
            <>
              <p>
                <strong>Maximum time:</strong> {formatDuration(questionCount * questionSeconds)} ({questions} ×{" "}
                {questionSeconds} s).
              </p>
              <p>
                <strong>Students:</strong> each question has {questionSeconds} seconds. Answering moves them
                straight to the next one. If time runs out, the question is marked wrong and the next one starts.
                They can&apos;t go back, and see only their own mark at the end.
              </p>
            </>
          )
        )}
        {mode === "whole_quiz" && (
          totalMinutes === null ? (
            <p className="quiz-timer-invalid">
              Enter a whole number of minutes from {WHOLE_QUIZ_MINUTES.min} to {WHOLE_QUIZ_MINUTES.max}.
            </p>
          ) : (
            <>
              <p><strong>Maximum time:</strong> {formatDuration(totalMinutes * 60)} for all {questions}.</p>
              <p>
                <strong>Students:</strong> one countdown for the whole quiz. They can move between questions and
                change answers until time is up, or hand in early. Unanswered questions are marked wrong. They see
                only their own mark at the end.
              </p>
            </>
          )
        )}
      </div>
    </fieldset>
  );
}
