import { Search } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  getSpaceOptions,
  inviteAccount,
  type Account,
  type InviteDelivery,
  type SpaceOption,
  type UserRole,
} from "../api/client";
import { accountPages, copyToClipboard, type AccountPageKind } from "./accountLabels";
import "./users.css";

const typeCards: Array<{ type: UserRole; title: string; hint: string }> = [
  { type: "admin", title: "Admin", hint: "Full access to everything" },
  { type: "tutor", title: "Teacher", hint: "Starts assigned spaces" },
  { type: "student", title: "Student", hint: "Joins assigned spaces" },
  { type: "parent", title: "Parent", hint: "Watches their child" },
];

/** Teachers and Students can be put on spaces now; Admins run every space; Parents follow their child. */
function takesSpaces(type: UserRole): boolean {
  return type === "tutor" || type === "student";
}

/**
 * "Add user": choose the type first (unless the page already chose it), then the details.
 * Always an invite: the person opens the link, which confirms the email, and chooses a password.
 * Requests: 1 to send the invite, plus 1 the first time a type that takes spaces is chosen.
 */
export function AddUserPage({ kind }: { kind: AccountPageKind }) {
  const page = accountPages[kind];
  const navigate = useNavigate();
  const [type, setType] = useState<UserRole>(page.type ?? "tutor");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [spaceIds, setSpaceIds] = useState<string[]>([]);
  const [spaces, setSpaces] = useState<SpaceOption[] | null>(null);
  const [spacesError, setSpacesError] = useState("");
  /** Filters the loaded space list as you type. No request. */
  const [spaceFilter, setSpaceFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ user: Account; invite: InviteDelivery } | null>(null);

  const wantsSpaces = takesSpaces(type);
  const filterText = spaceFilter.trim().toLowerCase();
  const shownSpaces = (spaces ?? []).filter((space) => space.name.toLowerCase().includes(filterText));

  // The space list is loaded once, only when a type that takes spaces is chosen.
  useEffect(() => {
    if (!wantsSpaces || spaces !== null) return;
    let active = true;
    setSpacesError("");
    getSpaceOptions()
      .then((loaded) => {
        if (active) setSpaces(loaded.spaces);
      })
      .catch((cause: unknown) => {
        if (active) setSpacesError(cause instanceof Error ? cause.message : "Unable to load spaces.");
      });
    return () => {
      active = false;
    };
  }, [wantsSpaces, spaces]);

  function chooseType(next: UserRole) {
    setType(next);
    setSpaceIds([]);
    setError("");
  }

  function toggleSpace(spaceId: string) {
    setSpaceIds((current) =>
      current.includes(spaceId) ? current.filter((id) => id !== spaceId) : [...current, spaceId],
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const created = await inviteAccount({
        type,
        ...(type === "tutor" ? { teacherKind: "human" as const } : {}),
        name: name.trim(),
        email: email.trim(),
        spaceIds: wantsSpaces ? spaceIds : [],
      });
      setResult(created);
      // A space just given this Teacher is no longer free for another one.
      setSpaces(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invite could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  function startAnother() {
    setResult(null);
    setName("");
    setEmail("");
    setSpaceIds([]);
    setError("");
  }

  // Step numbers only when the type is chosen on this page.
  const step = (number: number, title: string) => (page.type ? title : `${number}. ${title}`);

  return (
    <section className="users-page is-narrow">
      <div>
        <p className="users-crumbs">
          <Link to={page.path}>{page.title}</Link> / {page.addLabel}
        </p>
        <div className="users-heading">
          <h1>{page.addLabel}</h1>
        </div>
      </div>

      {result ? (
        <InviteResult invite={result.invite} onAnother={startAnother} user={result.user} />
      ) : (
        <form className="users-card" onSubmit={submit}>
          {!page.type && (
            <div className="users-step">
              <h2>{step(1, "Choose the user type")}</h2>
              <div className="users-type-grid">
                {typeCards.map((card) => (
                  <button
                    aria-pressed={type === card.type}
                    className="users-type-card"
                    key={card.type}
                    onClick={() => chooseType(card.type)}
                    type="button"
                  >
                    <strong>{card.title}</strong>
                    <span>{card.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {type === "tutor" && (
            <div className="users-step">
              <h2>{step(2, "Teacher kind")}</h2>
              <div className="users-kind-grid">
                <button aria-pressed="true" className="users-type-card" type="button">
                  <strong>Human</strong>
                  <span>A person who signs in</span>
                </button>
                <button className="users-type-card" disabled type="button">
                  <strong>
                    AI<span className="users-soon">Coming soon</span>
                  </strong>
                  <span>Set up later</span>
                </button>
              </div>
            </div>
          )}

          <div className="users-step">
            <h2>{step(type === "tutor" ? 3 : 2, "Details")}</h2>
            <div className="users-fields">
              <label className="users-field">
                <span>Full name</span>
                <input
                  autoComplete="off"
                  maxLength={120}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Adaeze Okafor"
                  required
                  value={name}
                />
              </label>
              <label className="users-field">
                <span>Email</span>
                <input
                  autoComplete="off"
                  maxLength={254}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="name@example.com"
                  required
                  type="email"
                  value={email}
                />
              </label>
              {wantsSpaces && (
                <fieldset className="users-field users-field-wide">
                  <legend>Assign to spaces (optional)</legend>
                  {spacesError ? (
                    <p className="users-error">{spacesError}</p>
                  ) : spaces === null ? (
                    <p className="users-note">Loading spaces...</p>
                  ) : spaces.length === 0 ? (
                    <p className="users-note">No spaces yet.</p>
                  ) : (
                    <>
                      <label className="search-box users-space-search">
                        <Search aria-hidden="true" size={17} />
                        <input
                          aria-label="Search spaces"
                          onChange={(event) => setSpaceFilter(event.target.value)}
                          // Enter must not send the invite.
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.preventDefault();
                          }}
                          placeholder="Search spaces"
                          type="search"
                          value={spaceFilter}
                        />
                      </label>
                      {shownSpaces.length === 0 ? (
                        <p className="users-note">No spaces match.</p>
                      ) : (
                        <div className="users-space-list">
                          {shownSpaces.map((space) => {
                            // One Teacher per space: a space that has one cannot take another here.
                            const taken = type === "tutor" && space.teacher !== null;
                            return (
                              <label key={space.id}>
                                <input
                                  checked={spaceIds.includes(space.id)}
                                  disabled={taken}
                                  onChange={() => toggleSpace(space.id)}
                                  type="checkbox"
                                />
                                {space.name}
                                {taken && <small>Teacher: {space.teacher?.name}</small>}
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </fieldset>
              )}
            </div>
            <p className="users-note users-invite-line">We will send an invite to this email.</p>
          </div>

          {error && <p className="users-error" role="alert">{error}</p>}
          <div className="users-actions">
            <button className="secondary-button" onClick={() => navigate(page.path)} type="button">
              Cancel
            </button>
            <button className="primary-button" disabled={busy || !name.trim() || !email.trim()} type="submit">
              {busy ? "Sending..." : "Send invite"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** After "Send invite": emailed, or (until an email service is set up) a link to copy and send. */
export function InviteResult({
  user,
  invite,
  onAnother,
}: {
  user: Pick<Account, "id" | "name" | "email">;
  invite: InviteDelivery;
  onAnother?: () => void;
}) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const days = Math.max(1, Math.round((new Date(invite.expiresAt).getTime() - Date.now()) / 86_400_000));

  async function copy(link: string) {
    setCopyError("");
    try {
      await copyToClipboard(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (cause) {
      setCopyError(cause instanceof Error ? cause.message : "Copy failed.");
    }
  }

  return (
    <div className="users-card" role="status">
      <h2>Invite ready for {user.name}</h2>
      {invite.emailed ? (
        <p className="users-note">Invite sent to {user.email}.</p>
      ) : (
        <>
          <p className="users-note">
            Email is not set up yet. Copy this link and send it to {user.email}. It works once, for {days} days.
          </p>
          <div className="users-link-row">
            <input aria-label="Invite link" onFocus={(event) => event.target.select()} readOnly value={invite.link} />
            <button className="primary-button" onClick={() => void copy(invite.link)} type="button">
              {copied ? "Copied" : "Copy invite link"}
            </button>
          </div>
          {copyError && <p className="users-error" role="alert">{copyError}</p>}
        </>
      )}
      {onAnother && (
        <div className="users-actions start">
          <button className="secondary-button" onClick={onAnother} type="button">
            Add another
          </button>
          <button className="secondary-button" onClick={() => navigate(`/users/${user.id}`)} type="button">
            Open {user.name}
          </button>
        </div>
      )}
    </div>
  );
}
