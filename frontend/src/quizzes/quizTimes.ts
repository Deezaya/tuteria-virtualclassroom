/** Times shown with quiz results: the live quiz panel and the Quiz results page use the same wording. */

/** "10:42" in the viewer's locale; empty if the value is not a date. */
export function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

/** "26 Dec 2026, 10:42" in the viewer's locale; empty if the value is not a date. */
export function formatDateTime(value: string): string {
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

/** "Completed 10:42", or "Not finished" when the student has not completed the quiz. */
export function completionLabel(completedAt: string | null): string {
  return completedAt ? `Completed ${formatTime(completedAt)}` : "Not finished";
}
