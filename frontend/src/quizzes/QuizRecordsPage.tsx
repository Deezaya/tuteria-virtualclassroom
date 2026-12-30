import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  getQuizRecords,
  type QuizRecord,
  type QuizRecordStudent,
  type QuizRecordStudentOption,
} from "../api/client";
import { completionLabel, formatDateTime } from "./quizTimes";
import { formatDuration } from "./useServerClock";

function formatRecordDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatJoinedDay(value: string): string {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(value));
}

function timerLabel(timer: QuizRecord["timer"]): string {
  if (timer.mode === "per_question") return `${formatDuration(timer.questionSeconds ?? 0)} per question`;
  if (timer.mode === "whole_quiz") return `${formatDuration(timer.totalSeconds ?? 0)} in total`;
  return "No timer";
}

function studentLabel(option: QuizRecordStudentOption): string {
  if (!option.guest) return option.name;
  return option.joinedAt ? `${option.name} (guest, ${formatJoinedDay(option.joinedAt)})` : `${option.name} (guest)`;
}

/**
 * Every quiz started in the spaces this person manages: who launched it, the class average, and each
 * student's mark. Filter by space and by student. Opening the page or changing a filter is one request.
 */
export function QuizRecordsPage() {
  const [spaceId, setSpaceId] = useState("");
  const [student, setStudent] = useState("");
  const [runs, setRuns] = useState<QuizRecord[]>([]);
  const [spaces, setSpaces] = useState<Array<{ id: string; name: string }>>([]);
  const [students, setStudents] = useState<QuizRecordStudentOption[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  /** Names of students seen in any list, so a chosen student stays named after the space changes. */
  const knownStudentsRef = useRef(new Map<string, QuizRecordStudentOption>());

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setExpandedId(null);
    getQuizRecords({ spaceId: spaceId || undefined, student: student || undefined, page: 1 })
      .then((result) => {
        if (!active) return;
        setRuns(result.runs);
        setHasMore(result.hasMore);
        setPage(1);
        if (result.spaces) setSpaces(result.spaces);
        if (result.students) {
          for (const option of result.students) knownStudentsRef.current.set(option.key, option);
          setStudents(result.students);
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Unable to load quiz results.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [spaceId, student, reload]);

  async function loadMore() {
    const nextPage = page + 1;
    setLoadingMore(true);
    setError("");
    try {
      const result = await getQuizRecords({ spaceId: spaceId || undefined, student: student || undefined, page: nextPage });
      setRuns((current) => [...current, ...result.runs]);
      setPage(nextPage);
      setHasMore(result.hasMore);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load more quiz results.");
    } finally {
      setLoadingMore(false);
    }
  }

  // The chosen student stays in the list even if the new space's list does not include them.
  const chosen = student ? knownStudentsRef.current.get(student) : undefined;
  const studentOptions = chosen && !students.some((option) => option.key === chosen.key)
    ? [chosen, ...students]
    : students;
  const chosenName = chosen?.name ?? "This student";

  return (
    <section className="sessions-page quiz-records-page">
      <div className="sessions-heading">
        <h1>Quiz results</h1>
        <p>Every quiz run in your spaces, newest first: who launched it and how each student did.</p>
      </div>

      <div className="quiz-records-filters">
        <label className="select-control sessions-select">
          <span className="sr-only">Filter by space</span>
          <select
            aria-label="Filter by space"
            onChange={(event) => {
              setSpaceId(event.target.value);
              // A guest is only known inside one class: choosing another space clears them.
              setStudent((current) => (current.startsWith("guest:") ? "" : current));
            }}
            value={spaceId}
          >
            <option value="">All spaces</option>
            {spaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
          </select>
        </label>
        <label className="select-control sessions-select">
          <span className="sr-only">Filter by student</span>
          <select
            aria-label="Filter by student"
            onChange={(event) => setStudent(event.target.value)}
            value={student}
          >
            <option value="">All students</option>
            {studentOptions.map((option) => (
              <option key={option.key} value={option.key}>{studentLabel(option)}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="quiz-records-note">
        {spaceId
          ? "Guests appear only in the space where they took the quiz."
          : "Guests are listed once you choose a space, since they can't be followed from one class to another."}
      </p>

      {loading ? (
        <div aria-live="polite" className="sessions-state">Loading quiz results...</div>
      ) : error && runs.length === 0 ? (
        <div className="sessions-state sessions-error" role="alert">
          <p>We couldn’t load quiz results. {error}</p>
          <button className="secondary-button" onClick={() => setReload((value) => value + 1)} type="button">Try again</button>
        </div>
      ) : runs.length === 0 ? (
        <div className="sessions-state">
          <strong>No quiz results yet</strong>
          <p>{spaceId || student ? "No quizzes match these filters." : "Quizzes appear here once a teacher starts one in class."}</p>
        </div>
      ) : (
        <>
          {error && <p className="sessions-inline-error" role="alert">{error}</p>}
          <div className="session-list">
            {runs.map((run) => {
              const expanded = expandedId === run.id;
              const mine = student ? run.students[0] : undefined;
              return (
                <article className={`session-item${expanded ? " expanded" : ""}`} key={run.id}>
                  <button
                    aria-expanded={expanded}
                    className="quiz-record-row"
                    onClick={() => setExpandedId((current) => (current === run.id ? null : run.id))}
                    type="button"
                  >
                    <span className="session-space">
                      <strong>{run.title}</strong>
                      <span>{run.space.name} · {formatRecordDate(run.startedAt)}</span>
                    </span>
                    <span className="session-metric">
                      <span>Launched by</span>
                      <strong>{run.launchedBy ?? "Not recorded"}</strong>
                    </span>
                    <span className="session-metric">
                      <span>Timer</span>
                      <strong>{timerLabel(run.timer)}</strong>
                    </span>
                    <span className="session-metric">
                      {student ? (
                        <>
                          <span>{chosenName}</span>
                          <strong>
                            {mine ? `${mine.correct} / ${mine.total} · ${completionLabel(mine.completedAt)}` : "Not in this quiz"}
                          </strong>
                        </>
                      ) : (
                        <>
                          <span>Class average</span>
                          <strong>
                            {run.averageCorrect === null
                              ? "No students"
                              : `${run.averageCorrect} / ${run.questionCount} · ${run.studentCount} ${run.studentCount === 1 ? "student" : "students"}`}
                          </strong>
                        </>
                      )}
                    </span>
                    <span className={`session-status ${run.status === "running" ? "live" : "ended"}`}>
                      {run.status === "running" && <i />}
                      {run.status === "running" ? "Running" : "Ended"}
                    </span>
                    <ChevronRight aria-hidden="true" className="session-chevron" size={17} />
                  </button>
                  {expanded && <RecordScores run={run} student={student} />}
                </article>
              );
            })}
          </div>
          {hasMore && (
            <div className="load-more-wrap">
              <button className="secondary-button" disabled={loadingMore} onClick={() => void loadMore()} type="button">
                {loadingMore ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

const STATUS_LABELS: Record<QuizRecordStudent["status"], string> = {
  finished: "Finished",
  "in-progress": "In progress",
};

/** Every student's mark in one quiz (or the chosen student's), from the list already loaded. */
function RecordScores({ run, student }: { run: QuizRecord; student: string }) {
  const timed = run.timer.mode !== "none";
  return (
    <div className="attendance-panel quiz-record-panel">
      <p className="quiz-record-issued">Issued {formatDateTime(run.issuedAt)}</p>
      {run.students.length === 0 ? (
        <p className="attendance-state">
          {student ? "This student was not in class while this quiz ran." : "No students were in class while this quiz ran."}
        </p>
      ) : (
        <div className="quiz-scores">
          <h3>{student ? "Score" : `Scores · ${run.studentCount} ${run.studentCount === 1 ? "student" : "students"}`}</h3>
          <div className="quiz-scores-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Score</th>
                  <th scope="col">Completed</th>
                  <th scope="col">Wrong</th>
                  {timed && <th scope="col">Time ran out</th>}
                  <th scope="col">Not answered</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {run.students.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">
                      {row.name}
                      {row.guest && <span className="quiz-record-guest">Guest</span>}
                    </th>
                    <td><strong>{row.correct}</strong> / {row.total}</td>
                    <td className={row.completedAt ? "quiz-record-completed" : "quiz-record-unfinished"}>
                      {completionLabel(row.completedAt)}
                    </td>
                    <td>{row.wrong}</td>
                    {timed && <td>{row.timedOut}</td>}
                    <td>{row.notAnswered}</td>
                    <td>
                      <span className={`quiz-score-status ${row.status}`}>{STATUS_LABELS[row.status]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
