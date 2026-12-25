import type { QuizRunResults } from "../api/client";

const STATUS_LABELS: Record<QuizRunResults["students"][number]["status"], string> = {
  "not-started": "Not started",
  "in-progress": "In progress",
  finished: "Finished",
};

/** Every student's mark, for the tutor only. */
export function TutorResultsTable({ results }: { results: QuizRunResults | null }) {
  if (!results) return null;
  if (results.students.length === 0) {
    return <p className="quiz-scores-empty">No students have joined this quiz yet.</p>;
  }
  const timed = results.timer.mode !== "none";
  return (
    <div className="quiz-scores">
      <h3>Scores</h3>
      <div className="quiz-scores-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Student</th>
              <th scope="col">Score</th>
              <th scope="col">Wrong</th>
              {timed && <th scope="col">Time ran out</th>}
              <th scope="col">Not answered</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {results.students.map((student) => (
              <tr key={student.participantId}>
                <th scope="row">{student.displayName}</th>
                <td><strong>{student.correct}</strong> / {student.total}</td>
                <td>{student.wrong}</td>
                {timed && <td>{student.timedOut}</td>}
                <td>{student.notAnswered}</td>
                <td>
                  <span className={`quiz-score-status ${student.status}`}>{STATUS_LABELS[student.status]}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
