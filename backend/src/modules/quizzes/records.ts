import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../db.js";
import {
  completionTime,
  evaluateStudent,
  participantName,
  readSnapshot,
  runSelect,
  type QuestionOutcome,
  type QuizSnapshotQuestion,
  type RunRow,
  type StudentProgress,
} from "./service.js";
import { automaticEnd, type OpenTime } from "./timing.js";

/**
 * Quiz records: every quiz that was started in a class, with each student's mark and who launched it.
 *
 * Signed-in students are one person across every class (their account). Guests only have the name
 * they typed when joining, so each guest is one person inside the class they joined, and never
 * linked to a guest in another class.
 */

export const quizRecordsQuerySchema = z.object({
  spaceId: z.string().uuid().optional(),
  /** "user:<account id>" for a signed-in student, "guest:<class place id>" for a guest. */
  student: z.string().regex(/^(user|guest):[0-9a-fA-F-]{36}$/).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type QuizRecordsQuery = z.infer<typeof quizRecordsQuerySchema>;

type Viewer = { id: string; role: "admin" | "tutor" | "student" };

type StudentRecord = {
  key: string;
  name: string;
  guest: boolean;
  correct: number;
  wrong: number;
  timedOut: number;
  notAnswered: number;
  total: number;
  status: "finished" | "in-progress";
  /** When they completed the quiz (handed in, or answered every question); null if not finished. */
  completedAt: Date | null;
};

type AnswerRow = {
  runId: string;
  participantId: string;
  questionIndex: number;
  selectedOptionIndex: number;
  isCorrect: boolean;
  submittedAt: Date;
};

/** Admins see every space; tutors see the spaces they created (as on the Sessions page). */
function spacesFor(viewer: Viewer): Prisma.SpaceWhereInput {
  return viewer.role === "admin" ? {} : { creatorId: viewer.id };
}

function studentKey(person: { id: string; userId: string | null }): string {
  return person.userId ? `user:${person.userId}` : `guest:${person.id}`;
}

/** Who the student filter means, as a match on class places. */
function studentPlaces(student: string): Prisma.ParticipantWhereInput {
  const [kind, id] = student.split(":") as ["user" | "guest", string];
  return kind === "user"
    ? { userId: id, classRole: { in: ["student", "guest"] } }
    : { id, classRole: "guest" };
}

/**
 * A signed-in student who left and joined again has more than one place in the class: their
 * progress is put together (the first answer to each question counts, as in the class).
 */
function mergeProgress(parts: StudentProgress[]): StudentProgress {
  const answers = new Map<number, StudentProgress["answers"][number]>();
  const opens = new Map<number, OpenTime>();
  let finishedAt: Date | null = null;
  for (const part of parts) {
    for (const answer of part.answers) {
      const known = answers.get(answer.questionIndex);
      if (!known || answer.submittedAt < known.submittedAt) answers.set(answer.questionIndex, answer);
    }
    for (const open of part.opens) {
      const known = opens.get(open.questionIndex);
      if (!known || open.openedAt < known.openedAt) opens.set(open.questionIndex, open);
    }
    if (part.finishedAt && (!finishedAt || part.finishedAt < finishedAt)) finishedAt = part.finishedAt;
  }
  return { answers: [...answers.values()], opens: [...opens.values()], finishedAt };
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/**
 * One page of quiz records, newest first. Page 1 also carries the spaces and students to filter by,
 * so opening the page or changing a filter is one request.
 *
 * Database trips: step 1 runs the quiz list, the spaces and the students side by side; step 2 runs
 * the class places, answers, question openings and hand-ins for that page side by side.
 */
export async function listQuizRecords(viewer: Viewer, query: QuizRecordsQuery) {
  const { spaceId, student, page, limit } = query;
  const spaces = spacesFor(viewer);
  const startedRuns = { quizRuns: { some: { startedAt: { not: null } } } } satisfies Prisma.SessionWhereInput;

  const [runs, spaceOptions, studentOptions] = await Promise.all([
    prisma.quizRun.findMany({
      where: {
        startedAt: { not: null },
        session: {
          space: spaces,
          ...(spaceId ? { spaceId } : {}),
          ...(student ? { participants: { some: studentPlaces(student) } } : {}),
        },
      },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit + 1,
      select: {
        ...runSelect,
        sessionId: true,
        launchedById: true,
        // When the quiz was issued (launched) in the class.
        createdAt: true,
        session: { select: { endedAt: true, space: { select: { id: true, name: true } } } },
      },
    }),
    page === 1
      ? prisma.space.findMany({ where: spaces, orderBy: { name: "asc" }, select: { id: true, name: true } })
      : null,
    page === 1 ? loadStudentOptions(spaces, spaceId, startedRuns) : null,
  ]);

  const hasMore = runs.length > limit;
  const pageRuns = runs.slice(0, limit);
  const runIds = pageRuns.map((run) => run.id);
  const sessionIds = [...new Set(pageRuns.map((run) => run.sessionId))];
  const launcherIds = pageRuns.map((run) => run.launchedById).filter((id): id is string => id !== null);
  const filters = {
    ...(spaceOptions ? { spaces: spaceOptions } : {}),
    ...(studentOptions ? { students: studentOptions } : {}),
  };
  if (pageRuns.length === 0) return { page, hasMore: false, runs: [], ...filters };

  const [places, answers, opens, finishes] = await Promise.all([
    prisma.participant.findMany({
      where: {
        sessionId: { in: sessionIds },
        OR: [
          { classRole: { in: ["student", "guest"] }, admittedAt: { not: null } },
          ...(launcherIds.length ? [{ id: { in: launcherIds } }] : []),
        ],
      },
      select: {
        id: true,
        sessionId: true,
        userId: true,
        displayName: true,
        classRole: true,
        admittedAt: true,
        leftAt: true,
        user: { select: { name: true } },
      },
    }),
    prisma.quizAnswer.findMany({
      where: { runId: { in: runIds } },
      select: {
        runId: true,
        participantId: true,
        questionIndex: true,
        selectedOptionIndex: true,
        isCorrect: true,
        submittedAt: true,
      },
    }),
    prisma.quizQuestionOpen.findMany({
      where: { runId: { in: runIds } },
      select: { runId: true, participantId: true, questionIndex: true, openedAt: true },
    }),
    prisma.quizRunFinish.findMany({
      where: { runId: { in: runIds } },
      select: { runId: true, participantId: true, finishedAt: true },
    }),
  ]);

  const placeById = new Map(places.map((place) => [place.id, place]));
  const placesBySession = groupBy(
    places.filter((place) => place.classRole === "student" || place.classRole === "guest"),
    (place) => place.sessionId,
  );
  const answersByRun = groupBy<AnswerRow>(answers, (answer) => answer.runId);
  const opensByRun = groupBy(opens, (open) => open.runId);
  const finishesByRun = groupBy(finishes, (finish) => finish.runId);
  const now = Date.now();

  const records = pageRuns.map((found) => {
    let questions: QuizSnapshotQuestion[] = [];
    try {
      questions = readSnapshot(found.questionsSnapshot);
    } catch {
      // A damaged question list: the record still shows, with no marks.
    }
    // A quiz still marked running in a class that has ended, or whose time has run out, is over:
    // mark it as it stood then.
    const timeUp = automaticEnd(
      { timerMode: found.timerMode, questionSeconds: found.questionSeconds, totalSeconds: found.totalSeconds, startedAt: found.startedAt },
      questions.length,
    );
    const endsAt = [found.session.endedAt?.getTime(), timeUp !== null && timeUp <= now ? timeUp : undefined]
      .filter((value): value is number => value !== undefined);
    const endedAt = found.endedAt ?? (endsAt.length ? new Date(Math.min(...endsAt)) : null);
    const run: RunRow = endedAt && found.status !== "ended"
      ? { ...found, status: "ended", endedAt }
      : found;
    const startedAt = found.startedAt?.getTime() ?? now;
    const until = endedAt?.getTime() ?? now;

    const runAnswers = answersByRun.get(found.id) ?? [];
    const runOpens = opensByRun.get(found.id) ?? [];
    const runFinishes = finishesByRun.get(found.id) ?? [];
    const active = new Set([
      ...runAnswers.map((row) => row.participantId),
      ...runOpens.map((row) => row.participantId),
      ...runFinishes.map((row) => row.participantId),
    ]);

    // Students in the class while the quiz ran, and anyone who took part in it.
    const people = groupBy(
      (placesBySession.get(found.sessionId) ?? []).filter((place) => {
        if (active.has(place.id)) return true;
        const admitted = place.admittedAt?.getTime();
        return admitted !== undefined
          && admitted <= until
          && (place.leftAt === null || place.leftAt.getTime() >= startedAt);
      }),
      studentKey,
    );

    const students = [...people].map(([key, placesOfPerson]): StudentRecord => {
      const progress = mergeProgress(placesOfPerson.map((place) => ({
        answers: runAnswers.filter((row) => row.participantId === place.id),
        opens: runOpens.filter((row) => row.participantId === place.id),
        finishedAt: runFinishes.find((row) => row.participantId === place.id)?.finishedAt ?? null,
      })));
      const evaluation = evaluateStudent(run, questions.length, progress, now);
      const count = (outcome: QuestionOutcome) => evaluation.outcomes.filter((value) => value === outcome).length;
      const first = placesOfPerson[0];
      return {
        key,
        name: participantName(first),
        guest: first.userId === null,
        correct: count("correct"),
        wrong: count("wrong"),
        timedOut: count("timed-out"),
        notAnswered: count("not-answered"),
        total: questions.length,
        status: evaluation.done ? "finished" : "in-progress",
        completedAt: completionTime(progress, questions.length),
      };
    }).sort((left, right) => right.correct - left.correct || left.name.localeCompare(right.name));

    const launcher = found.launchedById ? placeById.get(found.launchedById) : undefined;
    return {
      id: found.id,
      title: found.title,
      space: found.session.space,
      sessionId: found.sessionId,
      issuedAt: found.createdAt,
      startedAt: found.startedAt,
      endedAt,
      status: endedAt ? ("ended" as const) : ("running" as const),
      launchedBy: launcher ? participantName(launcher) : null,
      timer: {
        mode: found.timerMode,
        questionSeconds: found.questionSeconds,
        totalSeconds: found.totalSeconds,
      },
      questionCount: questions.length,
      studentCount: students.length,
      averageCorrect: students.length
        ? Math.round((students.reduce((sum, row) => sum + row.correct, 0) / students.length) * 10) / 10
        : null,
      // With a student chosen, only their row is sent (the class average still covers everyone).
      students: student ? students.filter((row) => row.key === student) : students,
    };
  });

  return { page, hasMore, runs: records, ...filters };
}

/**
 * Students to filter by: those in a class where a quiz was started. With a space chosen, its
 * guests too (each listed with the day of their class); across all spaces, signed-in students only,
 * since a guest cannot be followed from one class to another.
 */
async function loadStudentOptions(
  spaces: Prisma.SpaceWhereInput,
  spaceId: string | undefined,
  startedRuns: Prisma.SessionWhereInput,
) {
  if (!spaceId) {
    const users = await prisma.user.findMany({
      where: {
        participants: {
          some: {
            classRole: "student",
            admittedAt: { not: null },
            session: { space: spaces, ...startedRuns },
          },
        },
      },
      orderBy: { name: "asc" },
      take: 1000,
      select: { id: true, name: true },
    });
    return users.map((user) => ({ key: `user:${user.id}`, name: user.name, guest: false, joinedAt: null }));
  }

  const places = await prisma.participant.findMany({
    where: {
      classRole: { in: ["student", "guest"] },
      admittedAt: { not: null },
      session: { spaceId, space: spaces, ...startedRuns },
    },
    orderBy: { joinedAt: "desc" },
    take: 1000,
    select: { id: true, userId: true, displayName: true, classRole: true, joinedAt: true, user: { select: { name: true } } },
  });
  const options = new Map<string, { key: string; name: string; guest: boolean; joinedAt: Date | null }>();
  for (const place of places) {
    const key = studentKey(place);
    if (options.has(key)) continue;
    options.set(key, {
      key,
      name: participantName(place),
      guest: place.userId === null,
      joinedAt: place.userId === null ? place.joinedAt : null,
    });
  }
  // Signed-in students first, then guests; each by name.
  return [...options.values()].sort((left, right) =>
    Number(left.guest) - Number(right.guest) || left.name.localeCompare(right.name));
}
