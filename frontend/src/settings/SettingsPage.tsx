import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getOrganisationSettings,
  getSpaces,
  getSpaceSettings,
  saveOrganisationSettings,
  saveSpaceSettings,
  type ClassSettings,
  type PermissionKey,
  type RecordingMode,
  type Space,
} from "../api/client";
import { useAuth } from "../auth/AuthProvider";
import { AssignSpaceDrawer } from "../spaces/SpaceDrawers";
import "./settings.css";

const ALL_SPACES = "all";

const PERMISSION_ROWS: { key: PermissionKey; label: string; hint?: string }[] = [
  { key: "editing", label: "Edit boards", hint: "Main board and documents" },
  { key: "microphone", label: "Microphone" },
  { key: "camera", label: "Camera" },
  { key: "screenShare", label: "Share screen" },
  { key: "raiseHand", label: "Raise hand" },
  { key: "reactions", label: "Reactions" },
  { key: "chat", label: "Chat" },
  { key: "fileUploads", label: "File uploads", hint: "Boards and chat attachments" },
];

const RECORDING_HINTS: Record<RecordingMode, string> = {
  automatic:
    "Automatic. Recording arms when the class opens and starts once a teacher and at least one student or guest have been in together for 10 seconds.",
  manual: "Manual. A teacher starts and stops recording during the class.",
};

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function sameSettings(a: ClassSettings, b: ClassSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      aria-checked={checked}
      aria-label={label}
      className={`settings-switch${checked ? " on" : ""}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      role="switch"
      type="button"
    >
      <span />
    </button>
  );
}

function SettingRow({
  children,
  custom,
  description,
  onReset,
  title,
}: {
  children: React.ReactNode;
  custom?: boolean;
  description?: string;
  onReset?: () => void;
  title: string;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <strong>
          {title}
          {custom && <em className="settings-custom">Custom</em>}
        </strong>
        {description && <span>{description}</span>}
        {custom && onReset && (
          <button className="settings-reset" onClick={onReset} type="button">
            Reset to default
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const canUse = isAdmin || user?.role === "tutor";

  const [spaces, setSpaces] = useState<Space[]>([]);
  const [target, setTarget] = useState<string>("");
  const [spacesLoaded, setSpacesLoaded] = useState(false);
  const [saved, setSaved] = useState<ClassSettings | null>(null);
  const [draft, setDraft] = useState<ClassSettings | null>(null);
  // What "All spaces" is set to, so a Space can show which settings are custom.
  const [organisation, setOrganisation] = useState<ClassSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** Assign space for the chosen space (Admin only); loads only when opened. */
  const [assignOpen, setAssignOpen] = useState(false);

  const dirty = useMemo(
    () => saved !== null && draft !== null && !sameSettings(saved, draft),
    [saved, draft],
  );

  // Load the Spaces this person can edit.
  useEffect(() => {
    if (!canUse) return;
    let active = true;
    getSpaces({ scope: isAdmin ? "all" : "mine", sort: "nameAsc" })
      .then(({ spaces: result }) => {
        if (!active) return;
        setSpaces(result);
        setTarget((current) => current || (isAdmin ? ALL_SPACES : result[0]?.id ?? ""));
        setSpacesLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(messageOf(cause, "Unable to load your Spaces."));
        setSpacesLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [canUse, isAdmin]);

  // Load the settings for the chosen level.
  useEffect(() => {
    if (!canUse || !target) return;
    let active = true;
    setLoading(true);
    setError("");
    setNotice("");
    const load = target === ALL_SPACES
      ? getOrganisationSettings().then(({ settings }) => ({ settings, organisation: settings }))
      : getSpaceSettings(target);
    load
      .then((view) => {
        if (!active) return;
        setSaved(view.settings);
        setDraft(view.settings);
        setOrganisation(view.organisation);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setSaved(null);
        setDraft(null);
        setError(messageOf(cause, "Unable to load these settings."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canUse, target]);

  // Warn before closing the tab with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const changeTarget = useCallback(
    (next: string) => {
      if (dirty && !window.confirm("You have unsaved changes. Discard them?")) return;
      setTarget(next);
    },
    [dirty],
  );

  async function save() {
    if (!draft || !target) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (target === ALL_SPACES) {
        const { settings } = await saveOrganisationSettings(draft);
        setSaved(settings);
        setDraft(settings);
        setOrganisation(settings);
      } else {
        const view = await saveSpaceSettings(target, draft);
        setSaved(view.settings);
        setDraft(view.settings);
        setOrganisation(view.organisation);
      }
      setNotice("Saved. New classes will start with these settings.");
    } catch (cause) {
      setError(messageOf(cause, "Your settings could not be saved."));
    } finally {
      setSaving(false);
    }
  }

  if (!user || !canUse) {
    return (
      <section className="settings-page">
        <h1>Settings</h1>
        <p className="settings-state" role="alert">Settings are available to teachers and admins.</p>
      </section>
    );
  }

  const inSpace = target !== ALL_SPACES;
  const chosenSpace = inSpace ? spaces.find((space) => space.id === target) : undefined;
  const isCustom = (read: (settings: ClassSettings) => unknown): boolean =>
    inSpace && draft !== null && organisation !== null && read(draft) !== read(organisation);

  function update(change: (current: ClassSettings) => ClassSettings) {
    setDraft((current) => (current ? change(current) : current));
    setNotice("");
  }

  return (
    <section className="settings-page">
      <header className="settings-heading">
        <h1>Settings</h1>
      </header>

      <label className="settings-picker">
        <span>Settings for</span>
        <select
          disabled={!spacesLoaded || saving}
          onChange={(event) => changeTarget(event.currentTarget.value)}
          value={target}
        >
          {isAdmin && <option value={ALL_SPACES}>All spaces</option>}
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>{space.name}</option>
          ))}
        </select>
      </label>

      {spacesLoaded && !target && (
        <p className="settings-state">Create a Space first, then come back to set its defaults.</p>
      )}

      <p className="settings-scope-note">
        {inSpace
          ? "Changes here apply to this Space only. Anything you leave alone follows All spaces."
          : "These apply to every Space that has not set its own value."}
      </p>

      {error && <p className="settings-error" role="alert">{error}</p>}
      {notice && <p className="settings-notice" role="status">{notice}</p>}

      {loading && <p className="settings-state" role="status">Loading settings…</p>}

      {!loading && draft && (
        <>
          <div className="settings-card">
            <h2>Recording</h2>
            <SettingRow
              custom={isCustom((s) => s.recordingMode)}
              description={RECORDING_HINTS[draft.recordingMode]}
              onReset={organisation ? () => update((s) => ({ ...s, recordingMode: organisation.recordingMode })) : undefined}
              title="Record classes"
            >
              <div aria-label="Record classes" className="settings-segment" role="group">
                {(["automatic", "manual"] as const).map((mode) => (
                  <button
                    aria-pressed={draft.recordingMode === mode}
                    className={draft.recordingMode === mode ? "active" : ""}
                    key={mode}
                    onClick={() => update((s) => ({ ...s, recordingMode: mode }))}
                    type="button"
                  >
                    {mode === "automatic" ? "Automatic" : "Manual"}
                  </button>
                ))}
              </div>
            </SettingRow>
            <p className="settings-footnote">
              Recording is not available yet. Your choice is saved and will apply once it is.
            </p>
          </div>

          <div className="settings-card">
            <h2>Class defaults</h2>
            <SettingRow
              description="Everyone follows the teacher's board, tab, pan and zoom when class starts."
              title="Leading Mode"
            >
              <span className="settings-soon">Coming soon</span>
            </SettingRow>
            <SettingRow
              custom={isCustom((s) => s.waitingRoom)}
              description="Guests wait until the teacher lets them in. Signed-in students go straight in."
              onReset={organisation ? () => update((s) => ({ ...s, waitingRoom: organisation.waitingRoom })) : undefined}
              title="Waiting room for guests"
            >
              <Switch
                checked={draft.waitingRoom}
                label="Waiting room for guests"
                onChange={(next) => update((s) => ({ ...s, waitingRoom: next }))}
              />
            </SettingRow>
          </div>

          <div className="settings-card">
            <h2>Default permissions</h2>
            <p className="settings-card-note">
              For students and guests. They also apply while no teacher is in the class.
            </p>
            {PERMISSION_ROWS.map((row) => (
              <SettingRow
                custom={isCustom((s) => s.permissions[row.key])}
                description={row.hint}
                key={row.key}
                onReset={organisation
                  ? () => update((s) => ({
                      ...s,
                      permissions: { ...s.permissions, [row.key]: organisation.permissions[row.key] },
                    }))
                  : undefined}
                title={row.label}
              >
                <Switch
                  checked={draft.permissions[row.key]}
                  label={row.label}
                  onChange={(next) =>
                    update((s) => ({ ...s, permissions: { ...s.permissions, [row.key]: next } }))}
                />
              </SettingRow>
            ))}
          </div>

          <div className="settings-actions">
            <button
              className="settings-secondary"
              disabled={!dirty || saving}
              onClick={() => {
                setDraft(saved);
                setNotice("");
              }}
              type="button"
            >
              Discard
            </button>
            <button
              className="settings-primary"
              disabled={!dirty || saving}
              onClick={() => void save()}
              type="button"
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </>
      )}

      {isAdmin && inSpace && chosenSpace && (
        <div className="settings-card settings-assign">
          <h2>Teacher and students</h2>
          <button className="settings-secondary" onClick={() => setAssignOpen(true)} type="button">
            Assign space
          </button>
        </div>
      )}
      {assignOpen && chosenSpace && (
        <AssignSpaceDrawer onClose={() => setAssignOpen(false)} space={chosenSpace} />
      )}
    </section>
  );
}
