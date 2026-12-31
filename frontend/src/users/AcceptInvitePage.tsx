import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { acceptAccountInvite, checkAccountInvite, type UserRole } from "../api/client";

type Invite = { name: string; email: string; type: UserRole };

/**
 * The invite link. Opening it checks the invite (1 request); choosing a password activates the
 * account (1 request), which also confirms the email. Then the person signs in normally.
 */
export function AcceptInvitePage({ logo }: { logo: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const token = new URLSearchParams(location.search).get("token") ?? "";
  const [invite, setInvite] = useState<Invite | null>(null);
  const [invalid, setInvalid] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!token) {
      setInvalid("This invite link is incomplete. Open the link from your invite again.");
      return;
    }
    checkAccountInvite(token)
      .then((result) => {
        if (active) setInvite(result.invite);
      })
      .catch((cause: unknown) => {
        if (active) setInvalid(cause instanceof Error ? cause.message : "This invite link is no longer valid.");
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The two passwords are not the same.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { email } = await acceptAccountInvite(token, password);
      navigate("/sign-in", {
        replace: true,
        state: { email, notice: "Your account is ready. Please sign in." },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn’t set up your account. Try again.");
      setBusy(false);
    }
  }

  return (
    <main className="signin-page">
      <header className="signin-brand">{logo}</header>
      {invalid ? (
        <section className="signin-card message-card">
          <h1>Invite not valid</h1>
          <p>{invalid}</p>
          <Link className="primary-button message-button" to="/sign-in">Go to sign in</Link>
        </section>
      ) : !invite ? (
        <section className="signin-card message-card">
          <p aria-live="polite">Checking your invite...</p>
        </section>
      ) : (
        <section className="signin-card" aria-labelledby="invite-heading">
          <h1 id="invite-heading">Welcome, {invite.name.split(/\s+/)[0]}</h1>
          <form className="signin-form" onSubmit={submit}>
            <label htmlFor="invite-email">Email</label>
            <input autoComplete="username" id="invite-email" readOnly type="email" value={invite.email} />
            <label htmlFor="invite-password">New password</label>
            <div className="password-input-wrap">
              <input
                autoComplete="new-password"
                autoFocus
                id="invite-password"
                minLength={8}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters"
                required
                type={showPassword ? "text" : "password"}
                value={password}
              />
              <button
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="password-visibility-toggle"
                onClick={() => setShowPassword((visible) => !visible)}
                type="button"
              >
                {showPassword ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
              </button>
            </div>
            <label htmlFor="invite-confirm">Confirm password</label>
            <input
              autoComplete="new-password"
              id="invite-confirm"
              onChange={(event) => setConfirm(event.target.value)}
              placeholder="Your password again"
              required
              type={showPassword ? "text" : "password"}
              value={confirm}
            />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button signin-submit" disabled={busy} type="submit">
              {busy ? "Setting up..." : "Set password"}
            </button>
          </form>
        </section>
      )}
    </main>
  );
}
