import { useCallback, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { CalculatorState } from "../model/schema";
import { evaluateExpression } from "./calculatorExpression";

type CalculatorKey = { label: string; value: string; kind: "digit" | "operator" | "utility" | "function" | "equals" };

const BASIC_KEYS: CalculatorKey[] = [
  { label: "AC", value: "clear", kind: "utility" },
  { label: "(", value: "(", kind: "utility" },
  { label: ")", value: ")", kind: "utility" },
  { label: "÷", value: "/", kind: "operator" },
  { label: "7", value: "7", kind: "digit" },
  { label: "8", value: "8", kind: "digit" },
  { label: "9", value: "9", kind: "digit" },
  { label: "×", value: "*", kind: "operator" },
  { label: "4", value: "4", kind: "digit" },
  { label: "5", value: "5", kind: "digit" },
  { label: "6", value: "6", kind: "digit" },
  { label: "−", value: "-", kind: "operator" },
  { label: "1", value: "1", kind: "digit" },
  { label: "2", value: "2", kind: "digit" },
  { label: "3", value: "3", kind: "digit" },
  { label: "+", value: "+", kind: "operator" },
  { label: "0", value: "0", kind: "digit" },
  { label: ".", value: ".", kind: "utility" },
  { label: "√", value: "sqrt(", kind: "utility" },
  { label: "=", value: "equals", kind: "equals" },
];

const ADVANCED_KEYS: CalculatorKey[] = [
  { label: "sin", value: "sin(", kind: "function" },
  { label: "cos", value: "cos(", kind: "function" },
  { label: "tan", value: "tan(", kind: "function" },
  { label: "log", value: "log(", kind: "function" },
  { label: "ln", value: "ln(", kind: "function" },
  { label: "π", value: "pi", kind: "function" },
  { label: "e", value: "e", kind: "function" },
  { label: "^", value: "^", kind: "function" },
  { label: "%", value: "%", kind: "function" },
  { label: "⌫", value: "backspace", kind: "function" },
];

const MAX_EXPRESSION_LENGTH = 300;

/** The calculator after one key is pressed. Pure, so the new state can be shared. */
function pressCalculatorKey(state: CalculatorState, value: string): CalculatorState {
  if (value === "clear") {
    return { ...state, expression: "", result: "", error: "", justEvaluated: false };
  }
  if (value === "backspace") {
    return {
      ...state,
      expression: state.expression.slice(0, -1),
      result: "",
      error: "",
      justEvaluated: false,
    };
  }
  if (value === "equals") {
    try {
      const formatted = formatResult(evaluateExpression(state.expression, state.angleMode));
      return { ...state, result: formatted, error: "", justEvaluated: true };
    } catch (reason) {
      return {
        ...state,
        result: "",
        error: reason instanceof Error ? reason.message : "Could not calculate that.",
        justEvaluated: false,
      };
    }
  }

  const continuePreviousResult = /^[+\-*/^%)]$/.test(value);
  const replaceExpression = state.justEvaluated && !continuePreviousResult;
  return {
    ...state,
    expression: `${replaceExpression ? "" : state.expression}${value}`.slice(0, MAX_EXPRESSION_LENGTH),
    result: "",
    error: "",
    justEvaluated: false,
  };
}

/**
 * The shared calculator. Everyone sees the same display. Only tutors and admins
 * (`canControl`) can press keys; each press is saved with `onChange` so the rest
 * of the class sees it straight away.
 */
export function CalculatorApp({
  active = true,
  canControl,
  state,
  onChange,
  onBackToMainRoom,
}: {
  active?: boolean;
  canControl: boolean;
  state: CalculatorState;
  onChange: (next: CalculatorState) => void;
  onBackToMainRoom?: () => void;
}) {
  const { expression, result, error, angleMode, moreOpen } = state;

  const press = useCallback((value: string) => {
    if (!canControl) return;
    onChange(pressCalculatorKey(state, value));
  }, [canControl, onChange, state]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (!active || !canControl) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches("input, textarea, select"))
    ) {
      return;
    }
    const key = event.key;
    const handle = (value: string) => {
      event.preventDefault();
      event.stopPropagation();
      press(value);
    };
    if (/^[0-9.]$/.test(key) || "+-*/^%()".includes(key)) {
      handle(key);
    } else if (key === "x" || key === "X") {
      handle("*");
    } else if (/^[a-z]$/i.test(key) || key === "π" || key === "√") {
      handle(key.toLowerCase());
    } else if (key === "Enter" || key === "=") {
      if (key === "Enter" && target instanceof HTMLElement && target.closest("button")) return;
      handle("equals");
    } else if (key === "Backspace") {
      handle("backspace");
    } else if (key === "Escape") {
      handle("clear");
    }
  }, [active, canControl, press]);

  return (
    <section
      aria-label="Scientific calculator"
      className="tb-calculator"
      onKeyDown={onKeyDown}
      tabIndex={0}
    >
      {onBackToMainRoom && (
        <button className="tb-calculator-back" onClick={onBackToMainRoom} type="button">
          ‹ Back to Main room
        </button>
      )}
      <div className="tb-calculator-panel">
        <div className="tb-calculator-display">
          <div className="tb-calculator-display-tools">
            <button
              aria-label={`Angle mode: ${angleMode === "deg" ? "degrees" : "radians"}`}
              className="tb-calculator-angle"
              disabled={!canControl}
              onClick={() => onChange({ ...state, angleMode: angleMode === "deg" ? "rad" : "deg" })}
              type="button"
            >
              {angleMode === "deg" ? "DEG" : "RAD"}
            </button>
            <button
              aria-expanded={moreOpen}
              className="tb-calculator-more"
              disabled={!canControl}
              onClick={() => onChange({ ...state, moreOpen: !moreOpen })}
              type="button"
            >
              {moreOpen ? "Less" : "More"}
            </button>
          </div>
          <div aria-live="polite" className="tb-calculator-expression">{expression}</div>
          <div aria-live="polite" className={`tb-calculator-result${error ? " is-error" : ""}`}>
            {error || result || (expression ? "" : "0")}
          </div>
        </div>
        {moreOpen && (
          <div aria-label="More calculator keys" className="tb-calculator-advanced">
            {ADVANCED_KEYS.map((button) => (
              <button
                className={`tb-calculator-key is-${button.kind}`}
                disabled={!canControl}
                key={button.label}
                onClick={() => press(button.value)}
                type="button"
              >
                {button.label}
              </button>
            ))}
          </div>
        )}
        <div aria-label="Calculator keys" className="tb-calculator-keys">
          {BASIC_KEYS.map((button) => (
            <button
              className={`tb-calculator-key is-${button.kind}`}
              disabled={!canControl}
              key={button.label}
              onClick={() => press(button.value)}
              type="button"
            >
              {button.label}
            </button>
          ))}
        </div>
        {!canControl && (
          <p className="tb-calculator-viewing" role="status">
            You’re watching the teacher’s calculator.
          </p>
        )}
      </div>
    </section>
  );
}

function formatResult(value: number): string {
  if (Object.is(value, -0)) return "0";
  return Number(value.toPrecision(12)).toString();
}
