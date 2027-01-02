import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  addSpaceStudent,
  getSpaceAssignments,
  getSpaceClassList,
  removeSpaceStudent,
  setSpaceTeacher,
  type SpaceClassList,
} from "../api/client";
import { AssignSpacePanel, ClassListView, type Assigned } from "./AssignSpacePanel";
import "./assign.css";

/** A panel that slides in from the right. Escape or the backdrop closes it. */
function SpaceDrawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLElement>(null);
  // The latest onClose, so the panel is focused once when it opens and not again on every render.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="assign-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section aria-label={title} aria-modal="true" className="assign-drawer" ref={panelRef} role="dialog" tabIndex={-1}>
        <header className="assign-drawer-head">
          <h2>{title}</h2>
          <button aria-label="Close" className="assign-close" onClick={onClose} type="button">
            <X aria-hidden="true" size={17} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

/**
 * "Assign space" for an existing space (space menu and Settings). Opening it is 1 request; each
 * assign or remove is 1 request and updates the panel from the answer, with no reload.
 */
export function AssignSpaceDrawer({ space, onClose }: { space: { id: string; name: string }; onClose: () => void }) {
  const [value, setValue] = useState<Assigned | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadError("");
    getSpaceAssignments(space.id)
      .then((result) => {
        if (active) setValue({ teacher: result.teacher, students: result.students });
      })
      .catch((cause: unknown) => {
        if (active) setLoadError(cause instanceof Error ? cause.message : "Unable to load this space.");
      });
    return () => {
      active = false;
    };
  }, [space.id, attempt]);

  return (
    <SpaceDrawer onClose={onClose} title={`Assign ${space.name}`}>
      {loadError ? (
        <div className="assign-state" role="alert">
          <p>{loadError}</p>
          <button className="assign-button" onClick={() => setAttempt((count) => count + 1)} type="button">
            Try again
          </button>
        </div>
      ) : !value ? (
        <p aria-live="polite" className="assign-note">Loading...</p>
      ) : (
        <AssignSpacePanel
          actions={{
            setTeacher: async (next) => {
              const result = await setSpaceTeacher(space.id, next?.id ?? null, value.teacher?.id ?? null);
              setValue((current) => (current ? { ...current, teacher: result.teacher } : current));
            },
            addStudent: async (person) => {
              const result = await addSpaceStudent(space.id, person.id);
              setValue((current) =>
                current
                  ? {
                      ...current,
                      students: [...current.students.filter((student) => student.id !== person.id), result.student]
                        .sort((left, right) => left.name.localeCompare(right.name)),
                    }
                  : current,
              );
            },
            removeStudent: async (person) => {
              await removeSpaceStudent(space.id, person.id);
              setValue((current) =>
                current ? { ...current, students: current.students.filter((student) => student.id !== person.id) } : current,
              );
            },
          }}
          value={value}
        />
      )}
    </SpaceDrawer>
  );
}

/** The Teacher's view of their own space: the class list, view only. 1 request. */
export function ClassListDrawer({ space, onClose }: { space: { id: string; name: string }; onClose: () => void }) {
  const [list, setList] = useState<SpaceClassList | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadError("");
    getSpaceClassList(space.id)
      .then((result) => {
        if (active) setList(result);
      })
      .catch((cause: unknown) => {
        if (active) setLoadError(cause instanceof Error ? cause.message : "Unable to load the students.");
      });
    return () => {
      active = false;
    };
  }, [space.id, attempt]);

  return (
    <SpaceDrawer onClose={onClose} title={`Students in ${space.name}`}>
      {loadError ? (
        <div className="assign-state" role="alert">
          <p>{loadError}</p>
          <button className="assign-button" onClick={() => setAttempt((count) => count + 1)} type="button">
            Try again
          </button>
        </div>
      ) : !list ? (
        <p aria-live="polite" className="assign-note">Loading...</p>
      ) : (
        <ClassListView students={list.students} teacher={list.teacher} />
      )}
    </SpaceDrawer>
  );
}
