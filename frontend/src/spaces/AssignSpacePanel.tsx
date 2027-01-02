import { Check, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { lookupPeople, type Person, type UserRole } from "../api/client";
import "./assign.css";

export type Assigned = { teacher: Person | null; students: Person[] };

/** What happens when the Admin assigns or removes someone: saved at once, or kept for New space. */
export type AssignActions = {
  setTeacher: (next: Person | null) => Promise<void>;
  addStudent: (person: Person) => Promise<void>;
  removeStudent: (person: Person) => Promise<void>;
};

const PARENT_MESSAGE =
  "Parents join through their child. Link this parent to a child on the Parents page.";
/** Wait this long after the last key before searching, so typing never sends a request per key. */
const SEARCH_PAUSE_MS = 400;

const typeNames: Record<UserRole, string> = {
  admin: "Admin",
  tutor: "Teacher",
  student: "Student",
  parent: "Parent",
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

function PersonLine({ person, showEmail = true }: { person: Pick<Person, "name"> & Partial<Person>; showEmail?: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="assign-avatar">{initials(person.name)}</span>
      <span className="assign-person">
        <strong>{person.name}</strong>
        {showEmail && person.email && <span>{person.email}</span>}
      </span>
    </>
  );
}

function StatusTag({ person }: { person: Person }) {
  if (person.status === "deactivated") return <span className="assign-tag is-off">Deactivated</span>;
  if (person.status === "invited") return <span className="assign-tag">Invite sent</span>;
  return null;
}

/**
 * Assign space: find a person by name or email (any part, not case-sensitive), then make them the
 * Teacher or put them on the class list. The same panel is used in New space, the space menu and
 * Settings. Searching sends 1 request once typing pauses; each assign or remove is 1 request
 * (none in New space, where everything is sent with the space).
 */
export function AssignSpacePanel({ value, actions }: { value: Assigned; actions: AssignActions }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<Person | null>(null);
  const [error, setError] = useState("");

  const text = query.trim();

  useEffect(() => {
    setSearchError("");
    if (text.length < 2) {
      setResults(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      lookupPeople(text, controller.signal)
        .then((found) => {
          setResults(found.people);
          setSearching(false);
        })
        .catch((cause: unknown) => {
          if (controller.signal.aborted) return;
          setSearchError(cause instanceof Error ? cause.message : "Search failed.");
          setSearching(false);
        });
    }, SEARCH_PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [text]);

  async function act(id: string, action: () => Promise<void>) {
    setBusyId(id);
    setError("");
    try {
      await action();
      setReplacing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That did not work.");
    } finally {
      setBusyId(null);
    }
  }

  function makeTeacher(person: Person) {
    if (value.teacher && value.teacher.id !== person.id && replacing?.id !== person.id) {
      setReplacing(person);
      return;
    }
    void act(person.id, () => actions.setTeacher(person));
  }

  const busy = busyId !== null;

  function resultAction(person: Person) {
    if (person.status === "deactivated" || person.type === "admin") return null;
    if (person.type === "parent") return null;
    if (person.type === "tutor") {
      if (value.teacher?.id === person.id) {
        return <span className="assign-tag is-on"><Check aria-hidden="true" size={12} /> Assigned</span>;
      }
      return (
        <button className="assign-button" disabled={busy} onClick={() => makeTeacher(person)} type="button">
          {busyId === person.id ? "Saving..." : "Assign"}
        </button>
      );
    }
    const onList = value.students.some((student) => student.id === person.id);
    if (onList) {
      return (
        <>
          <span className="assign-tag is-on"><Check aria-hidden="true" size={12} /> Assigned</span>
          <button
            className="assign-button"
            disabled={busy}
            onClick={() => void act(person.id, () => actions.removeStudent(person))}
            type="button"
          >
            {busyId === person.id ? "Saving..." : "Remove"}
          </button>
        </>
      );
    }
    return (
      <button
        className="assign-button"
        disabled={busy}
        onClick={() => void act(person.id, () => actions.addStudent(person))}
        type="button"
      >
        {busyId === person.id ? "Saving..." : "Assign"}
      </button>
    );
  }

  return (
    <div className="assign-panel">
      <label className="search-box assign-search">
        <Search aria-hidden="true" size={17} />
        <input
          aria-label="Search by name or email"
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          // Enter must not submit a surrounding form (New space).
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          placeholder="Search by name or email"
          type="search"
          value={query}
        />
      </label>

      {error && <p className="assign-error" role="alert">{error}</p>}

      {replacing && value.teacher && (
        <div className="assign-confirm" role="alertdialog" aria-label="Replace Teacher">
          <p>
            {value.teacher.name} is the Teacher of this space. Replace them with {replacing.name}?
          </p>
          <div>
            <button className="assign-button" disabled={busy} onClick={() => setReplacing(null)} type="button">
              Cancel
            </button>
            <button
              className="assign-button is-primary"
              disabled={busy}
              onClick={() => void act(replacing.id, () => actions.setTeacher(replacing))}
              type="button"
            >
              {busyId === replacing.id ? "Saving..." : "Replace"}
            </button>
          </div>
        </div>
      )}

      {text.length >= 2 && (
        <div aria-live="polite" className="assign-results">
          {searching ? (
            <p className="assign-note">Searching...</p>
          ) : searchError ? (
            <p className="assign-error" role="alert">{searchError}</p>
          ) : results && results.length === 0 ? (
            <p className="assign-note">No one matches “{text}”.</p>
          ) : (
            <ul className="assign-list">
              {(results ?? []).map((person) => (
                <li key={person.id}>
                  <div className="assign-row">
                    <PersonLine person={person} />
                    <span className="assign-tag">{typeNames[person.type]}</span>
                    <StatusTag person={person} />
                    <span className="assign-actions">{resultAction(person)}</span>
                  </div>
                  {person.type === "parent" && <p className="assign-note">{PARENT_MESSAGE}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <section className="assign-section">
        <h3>Teacher</h3>
        {value.teacher ? (
          <ul className="assign-list">
            <li>
              <div className="assign-row">
                <PersonLine person={value.teacher} />
                <StatusTag person={value.teacher} />
                <span className="assign-actions">
                  <button
                    className="assign-button"
                    disabled={busy}
                    onClick={() => void act(value.teacher!.id, () => actions.setTeacher(null))}
                    type="button"
                  >
                    {busyId === value.teacher.id ? "Saving..." : "Remove"}
                  </button>
                </span>
              </div>
            </li>
          </ul>
        ) : (
          <p className="assign-note">No teacher yet</p>
        )}
      </section>

      <section className="assign-section">
        <h3>Students ({value.students.length})</h3>
        {value.students.length === 0 ? (
          <p className="assign-note">No students yet</p>
        ) : (
          <ul className="assign-list">
            {value.students.map((student) => (
              <li key={student.id}>
                <div className="assign-row">
                  <PersonLine person={student} />
                  <StatusTag person={student} />
                  <span className="assign-actions">
                    <button
                      className="assign-button"
                      disabled={busy}
                      onClick={() => void act(student.id, () => actions.removeStudent(student))}
                      type="button"
                    >
                      {busyId === student.id ? "Saving..." : "Remove"}
                    </button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** The class list for the space's Teacher: names only, view only. */
export function ClassListView({
  teacher,
  students,
}: {
  teacher: { id: string; name: string } | null;
  students: Array<{ id: string; name: string }>;
}) {
  return (
    <div className="assign-panel">
      <section className="assign-section">
        <h3>Teacher</h3>
        {teacher ? (
          <ul className="assign-list">
            <li>
              <div className="assign-row"><PersonLine person={teacher} showEmail={false} /></div>
            </li>
          </ul>
        ) : (
          <p className="assign-note">No teacher yet</p>
        )}
      </section>
      <section className="assign-section">
        <h3>Students ({students.length})</h3>
        {students.length === 0 ? (
          <p className="assign-note">No students yet</p>
        ) : (
          <ul className="assign-list">
            {students.map((student) => (
              <li key={student.id}>
                <div className="assign-row"><PersonLine person={student} showEmail={false} /></div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
