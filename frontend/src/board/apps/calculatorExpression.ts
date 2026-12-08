export type AngleMode = "deg" | "rad";

type Token =
  | { kind: "number"; value: number }
  | { kind: "name"; value: string }
  | { kind: "operator"; value: string }
  | { kind: "paren"; value: "(" | ")" };

const MAX_EXPRESSION_LENGTH = 256;
const MAX_RESULT_MAGNITUDE = 1e100;
const FUNCTIONS = new Set(["sin", "cos", "tan", "sqrt", "log", "ln"]);

export function evaluateExpression(source: string, angleMode: AngleMode): number {
  if (source.length > MAX_EXPRESSION_LENGTH) {
    throw new Error("Expression is too long.");
  }
  const tokens = tokenize(source);
  if (tokens.length === 0) throw new Error("Enter an expression.");

  let position = 0;
  const peek = () => tokens[position];
  const take = () => tokens[position++];
  const matches = (value: string) => peek()?.value === value;
  const accept = (value: string) => {
    if (!matches(value)) return false;
    take();
    return true;
  };
  const expect = (value: string) => {
    if (!accept(value)) throw new Error(`Expected "${value}".`);
  };

  function parseExpression(): number {
    let value = parseTerm();
    while (matches("+") || matches("-")) {
      const operator = take()?.value;
      const right = parseTerm();
      value = checked(operator === "+" ? value + right : value - right);
    }
    return value;
  }

  function parseTerm(): number {
    let value = parseUnary();
    while (matches("*") || matches("/") || matches("×") || matches("÷")) {
      const operator = take()?.value;
      const right = parseUnary();
      if (operator === "/" || operator === "÷") {
        if (right === 0) throw new Error("Cannot divide by zero.");
        value = checked(value / right);
      } else {
        value = checked(value * right);
      }
    }
    return value;
  }

  function parseUnary(): number {
    if (accept("+")) return parseUnary();
    if (accept("-")) return checked(-parseUnary());
    return parsePower();
  }

  function parsePower(): number {
    const value = parsePostfix();
    if (!accept("^")) return value;
    return checked(Math.pow(value, parseUnary()));
  }

  function parsePostfix(): number {
    let value = parsePrimary();
    while (accept("%")) value = checked(value / 100);
    return value;
  }

  function parsePrimary(): number {
    const token = take();
    if (!token) throw new Error("Expression is incomplete.");
    if (token.kind === "number") return checked(token.value);
    if (token.kind === "paren" && token.value === "(") {
      const value = parseExpression();
      expect(")");
      return value;
    }
    if (token.kind !== "name") throw new Error("Invalid expression.");

    if (token.value === "pi" || token.value === "π") return Math.PI;
    if (token.value === "e") return Math.E;
    if (!FUNCTIONS.has(token.value)) throw new Error(`Unknown function "${token.value}".`);
    if (!accept("(")) throw new Error(`${token.value} needs parentheses.`);
    const argument = parseExpression();
    expect(")");
    return checked(applyFunction(token.value, argument, angleMode));
  }

  const result = parseExpression();
  if (position !== tokens.length) throw new Error("Check the expression.");
  return checked(result);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    const number = /^(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?/.exec(source.slice(index));
    if (number) {
      const value = Number(number[0]);
      if (!Number.isFinite(value)) throw new Error("That number is too large.");
      tokens.push({ kind: "number", value });
      index += number[0].length;
      continue;
    }

    if (/[a-z]/i.test(char) || char === "π" || char === "√") {
      if (char === "π") {
        tokens.push({ kind: "name", value: "pi" });
        index += 1;
        continue;
      }
      if (char === "√") {
        tokens.push({ kind: "name", value: "sqrt" });
        index += 1;
        continue;
      }
      const name = /^[a-z]+/i.exec(source.slice(index))?.[0];
      if (!name) throw new Error("Invalid expression.");
      tokens.push({ kind: "name", value: name.toLowerCase() });
      index += name.length;
      continue;
    }

    if (char === "(" || char === ")") {
      tokens.push({ kind: "paren", value: char });
      index += 1;
      continue;
    }
    if ("+-*/^%×÷−".includes(char)) {
      tokens.push({ kind: "operator", value: char === "−" ? "-" : char });
      index += 1;
      continue;
    }
    throw new Error(`Unsupported character "${char}".`);
  }
  return tokens;
}

function applyFunction(name: string, value: number, angleMode: AngleMode): number {
  switch (name) {
    case "sin":
      return Math.sin(toRadians(value, angleMode));
    case "cos":
      return Math.cos(toRadians(value, angleMode));
    case "tan": {
      const radians = toRadians(value, angleMode);
      if (Math.abs(Math.cos(radians)) < 1e-12) {
        throw new Error("Tangent is undefined at this angle.");
      }
      return Math.tan(radians);
    }
    case "sqrt":
      if (value < 0) throw new Error("Square root needs a non-negative number.");
      return Math.sqrt(value);
    case "log":
      if (value <= 0) throw new Error("Log needs a positive number.");
      return Math.log10(value);
    case "ln":
      if (value <= 0) throw new Error("Ln needs a positive number.");
      return Math.log(value);
    default:
      throw new Error("Unknown function.");
  }
}

function toRadians(value: number, angleMode: AngleMode): number {
  return angleMode === "deg" ? (value * Math.PI) / 180 : value;
}

function checked(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_RESULT_MAGNITUDE) {
    throw new Error("That result is too large or undefined.");
  }
  return value;
}
