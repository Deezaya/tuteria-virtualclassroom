import { EventEmitter } from "node:events";

export type JoinStatusEvent = "admitted" | "denied" | "removed";
export type SessionTimer = {
  mode: "countdown" | "stopwatch";
  startedAt: string;
  endsAt: string | null;
  label: string;
};
/** One student's answer, as the tutor's live results show it. */
export type QuizAnswerEvent = {
  participantId: string;
  displayName: string;
  questionIndex: number;
  selectedOptionIndex: number;
  isCorrect: boolean;
  submittedAt: string;
};

/** Events that must reach tutors and admins only, never students, guests or observers. */
export function isTutorOnlyEvent(event: SessionEvent): boolean {
  return event.type === "quiz-answered";
}

export type SessionEvent =
  | { type: "session-ended" }
  | { type: "timer-changed"; timer: SessionTimer | null; serverNow: string }
  | { type: "quiz-changed"; runId: string }
  /**
   * A student answered (with what they picked) or handed in (`answer` null). Holds other students'
   * answers, so it is sent to tutors and admins only: see `isTutorOnlyEvent`.
   */
  | { type: "quiz-answered"; runId: string; answer: QuizAnswerEvent | null }
  | { type: "breakouts-changed" }
  | { type: "browser-changed" }
  | { type: "announcement"; tutorName: string; text: string };

const joinEvents = new EventEmitter();
joinEvents.setMaxListeners(0);
const sessionEvents = new EventEmitter();
sessionEvents.setMaxListeners(0);

// This emitter is process-local; multiple server instances need Redis or a similar shared event bus.
export function subscribeToJoinStatus(
  participantId: string,
  listener: (status: JoinStatusEvent) => void,
): () => void {
  const eventName = `participant:${participantId}`;
  joinEvents.on(eventName, listener);
  return () => joinEvents.off(eventName, listener);
}

export function emitJoinStatus(
  participantId: string,
  status: JoinStatusEvent,
): void {
  joinEvents.emit(`participant:${participantId}`, status);
}

export function subscribeToSessionEvents(
  sessionId: string,
  listener: (event: SessionEvent) => void,
): () => void {
  const eventName = `session:${sessionId}`;
  sessionEvents.on(eventName, listener);
  return () => sessionEvents.off(eventName, listener);
}

export function emitSessionEvent(sessionId: string, event: SessionEvent): void {
  sessionEvents.emit(`session:${sessionId}`, event);
}
