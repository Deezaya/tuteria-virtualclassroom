import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  deactivateAccount,
  getAccount,
  reactivateAccount,
  resendAccountInvite,
  updateAccount,
  type Account,
  type InviteDelivery,
  type UserRole,
} from "../api/client";
import { useAuth } from "../auth/AuthProvider";
import { accountPages, accountStatusName, accountTypeBadge, accountTypeName } from "./accountLabels";
import { InviteResult } from "./AddUserPage";
import "./users.css";

const types: UserRole[] = ["admin", "tutor", "student", "parent"];

/** What changing away from a type removes, said before the Admin confirms. */
function typeChangeWarning(from: UserRole): string {
  if (from === "tutor") return "They will no longer be the Teacher of their spaces.";
  if (from === "student") return "They will be taken off their class lists and unlinked from their parents.";
  if (from === "parent") return "Their links to their children will be removed.";
  return "They will lose Admin access.";
}

/**
 * One user: edit the name, change the type, resend the invite, deactivate or reactivate.
 * Opening it is one request; each action is one request and returns the updated user.
 * The server refuses changing or deactivating the last Admin.
 */
export function UserDetailPage() {
  const { userId = "" } = useParams();
  const location = useLocation();
  const { user: me } = useAuth();
  const [account, setAccount] = useState<Account | null>(null);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);

  const [name, setName] = useState("");
  const [nextType, setNextType] = useState<UserRole>("student");
  const [confirmingType, setConfirmingType] = useState(false);
  const [confirmingDeactivate, setConfirmingDeactivate] = useState(false);
  const [busy, setBusy] = useState<"" | "name" | "type" | "invite" | "status">("");
  const [message, setMessage] = useState<{ area: string; text: string; error: boolean } | null>(null);
  const [invite, setInvite] = useState<InviteDelivery | null>(null);

  const backPath = (location.state as { from?: string } | null)?.from ?? "/users";
  const backPage = Object.values(accountPages).find((page) => page.path === backPath) ?? accountPages.users;
  const isMe = me?.id === userId;

  useEffect(() => {
    let active = true;
    setLoadError("");
    getAccount(userId)
      .then(({ user }) => {
        if (!active) return;
        setAccount(user);
        setName(user.name);
        setNextType(user.type);
      })
      .catch((cause: unknown) => {
        if (active) setLoadError(cause instanceof Error ? cause.message : "Unable to load this user.");
      });
    return () => {
      active = false;
    };
  }, [userId, reload]);

  function applied(user: Account, area: string, text: string) {
    setAccount(user);
    setName(user.name);
    setNextType(user.type);
    setMessage({ area, text, error: false });
  }

  async function run(area: typeof busy, action: () => Promise<void>) {
    setBusy(area);
    setMessage(null);
    try {
      await action();
    } catch (cause) {
      setMessage({ area, text: cause instanceof Error ? cause.message : "That did not work.", error: true });
    } finally {
      setBusy("");
    }
  }

  function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("name", async () => {
      const { user } = await updateAccount(userId, { name: name.trim() });
      applied(user, "name", "Name saved.");
    });
  }

  function saveType() {
    void run("type", async () => {
      const { user } = await updateAccount(userId, { type: nextType });
      setConfirmingType(false);
      applied(user, "type", `Now a ${accountTypeName(user.type)}.`);
    });
  }

  function resend() {
    void run("invite", async () => {
      const result = await resendAccountInvite(userId);
      setInvite(result.invite);
      setAccount((current) => (current ? { ...current, status: "invited" } : current));
    });
  }

  function changeStatus(deactivate: boolean) {
    void run("status", async () => {
      const { user } = deactivate ? await deactivateAccount(userId) : await reactivateAccount(userId);
      setConfirmingDeactivate(false);
      setInvite(null);
      applied(user, "status", deactivate ? "Deactivated." : "Reactivated.");
    });
  }

  const note = (area: string) =>
    message?.area === area ? (
      <p className={message.error ? "users-error" : "users-success"} role={message.error ? "alert" : "status"}>
        {message.text}
      </p>
    ) : null;

  if (loadError) {
    return (
      <section className="users-page">
        <div className="users-state" role="alert">
          <strong>We couldn’t open this user.</strong>
          {loadError}
          <div>
            <button className="secondary-button" onClick={() => setReload((value) => value + 1)} type="button">
              Try again
            </button>
          </div>
        </div>
      </section>
    );
  }
  if (!account) {
    return (
      <section className="users-page">
        <div aria-live="polite" className="users-state">Loading...</div>
      </section>
    );
  }

  const deactivated = account.status === "deactivated";
  const waitingForSetup = account.status === "invited" || account.status === "invite-expired";

  return (
    <section className="users-page">
      <div>
        <p className="users-crumbs">
          <Link to={backPage.path}>{backPage.title}</Link> / {account.name}
        </p>
        <div className="users-heading">
          <div>
            <div className="users-detail-title">
              <h1>{account.name}</h1>
              <span className="users-badge">{accountTypeBadge(account)}</span>
              <span className={`users-status ${account.status}`}>{accountStatusName(account.status)}</span>
            </div>
            <p>{account.email}</p>
          </div>
        </div>
      </div>

      <div className="users-layout">
        <div>
          <form className="users-card" onSubmit={saveName}>
            <h2>Name</h2>
            <div className="users-fields">
              <label className="users-field">
                <span>Full name</span>
                <input maxLength={120} onChange={(event) => setName(event.target.value)} required value={name} />
              </label>
              <label className="users-field">
                <span>Email</span>
                <input readOnly value={account.email} />
              </label>
            </div>
            {note("name")}
            <div className="users-actions">
              <button
                className="primary-button"
                disabled={busy !== "" || !name.trim() || name.trim() === account.name}
                type="submit"
              >
                {busy === "name" ? "Saving..." : "Save name"}
              </button>
            </div>
          </form>

          <div className="users-card">
            <h2>Type</h2>
            {isMe ? (
              <p className="users-note">You can’t change your own type.</p>
            ) : (
              <>
                <div className="users-fields">
                  <label className="users-field">
                    <span>User type</span>
                    <select
                      disabled={busy !== ""}
                      onChange={(event) => {
                        setNextType(event.target.value as UserRole);
                        setConfirmingType(false);
                      }}
                      value={nextType}
                    >
                      {types.map((type) => (
                        <option key={type} value={type}>{accountTypeName(type)}</option>
                      ))}
                    </select>
                  </label>
                  {nextType === "tutor" && (
                    <label className="users-field">
                      <span>Teacher kind</span>
                      <select disabled value="human">
                        <option value="human">Human</option>
                        <option value="ai">AI (coming soon)</option>
                      </select>
                    </label>
                  )}
                </div>
                {confirmingType && (
                  <p className="users-info" style={{ marginTop: 14 }}>
                    Change {account.name} from {accountTypeName(account.type)} to {accountTypeName(nextType)}?{" "}
                    {typeChangeWarning(account.type)}
                  </p>
                )}
                {note("type")}
                <div className="users-actions">
                  {confirmingType && (
                    <button className="secondary-button" disabled={busy !== ""} onClick={() => setConfirmingType(false)} type="button">
                      Cancel
                    </button>
                  )}
                  <button
                    className="primary-button"
                    disabled={busy !== "" || nextType === account.type}
                    onClick={() => (confirmingType ? saveType() : setConfirmingType(true))}
                    type="button"
                  >
                    {busy === "type" ? "Saving..." : confirmingType ? "Yes, change type" : "Change type"}
                  </button>
                </div>
              </>
            )}
          </div>

          {(waitingForSetup || invite) && !deactivated && (
            <div className="users-card">
              <h2>Invite</h2>
              {note("invite")}
              <div className="users-actions start">
                <button className="primary-button" disabled={busy !== ""} onClick={resend} type="button">
                  {busy === "invite" ? "Sending..." : "Resend invite"}
                </button>
              </div>
            </div>
          )}
          {invite && <div style={{ marginTop: 16 }}><InviteResult invite={invite} user={account} /></div>}

          <div className="users-card">
            <h2>Account</h2>
            {isMe ? (
              <p className="users-note">You can’t deactivate your own account.</p>
            ) : deactivated ? (
              <>
                {note("status")}
                <div className="users-actions start">
                  <button className="primary-button" disabled={busy !== ""} onClick={() => changeStatus(false)} type="button">
                    {busy === "status" ? "Saving..." : "Reactivate"}
                  </button>
                </div>
              </>
            ) : (
              <>
                {confirmingDeactivate && (
                  <p className="users-info" style={{ marginTop: 12 }}>Deactivate {account.name}?</p>
                )}
                {note("status")}
                <div className="users-actions start">
                  {confirmingDeactivate && (
                    <button className="secondary-button" disabled={busy !== ""} onClick={() => setConfirmingDeactivate(false)} type="button">
                      Cancel
                    </button>
                  )}
                  <button
                    className="destructive-button"
                    disabled={busy !== ""}
                    onClick={() => (confirmingDeactivate ? changeStatus(true) : setConfirmingDeactivate(true))}
                    type="button"
                  >
                    {busy === "status" ? "Saving..." : confirmingDeactivate ? "Yes, deactivate" : "Deactivate"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {account.type !== "parent" && (
        <aside className="users-card users-aside">
          <h2>Spaces</h2>
          {account.type === "admin" ? (
            <p className="users-note">All spaces</p>
          ) : account.spaces.length === 0 ? (
            <p className="users-note">Not assigned to any space yet.</p>
          ) : (
            <ul className="users-spaces">
              {account.spaces.map((space) => (
                <li className="users-badge" key={space.id}>{space.name}</li>
              ))}
            </ul>
          )}
        </aside>
        )}
      </div>
    </section>
  );
}
