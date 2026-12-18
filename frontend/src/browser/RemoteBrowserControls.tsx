import { useState, type FormEvent } from "react";
import { Globe } from "lucide-react";
import {
  navigateRemoteBrowser,
  startRemoteBrowser,
  stopRemoteBrowser,
  type RemoteBrowserStatus,
} from "../api/client";
import "./browser.css";

type Props = {
  sessionId: string;
  status: RemoteBrowserStatus | null;
  onChanged: () => void;
};

/** The BROWSER section of the tutor's Resources panel. */
export function RemoteBrowserControls({ sessionId, status, onChanged }: Props) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      onChanged();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = url.trim();
    if (!status?.active) {
      void run(() => startRemoteBrowser(sessionId, trimmed || undefined));
    } else if (trimmed) {
      void run(async () => {
        await navigateRemoteBrowser(sessionId, trimmed);
        setUrl("");
      });
    }
  }

  if (status && !status.configured) {
    return (
      <div className="classroom-resource-card">
        <span className="classroom-resource-icon"><Globe aria-hidden="true" size={18} /></span>
        <span className="classroom-resource-copy">
          <strong>Remote browser</strong>
          <small>Not available right now.</small>
        </span>
      </div>
    );
  }

  const active = Boolean(status?.active);
  return (
    <form className="classroom-resource-link-form" onSubmit={submit}>
      <p className="classroom-resource-note">
        Everyone sees the same browser. Students can watch only. It stops by itself after about 15 minutes.
      </p>
      <div className="classroom-resource-link-row">
        <input
          aria-label={active ? "Web address to open" : "Web address to start with (optional)"}
          onChange={(event) => setUrl(event.currentTarget.value)}
          placeholder={active ? "https://…" : "Optional start page, e.g. https://…"}
          type="text"
          value={url}
        />
        <button disabled={busy || (active && !url.trim())} type="submit">
          {active ? "Open" : "Start"}
        </button>
      </div>
      {active && (
        <button className="classroom-remote-browser-stop" disabled={busy} onClick={() => void run(() => stopRemoteBrowser(sessionId))} type="button">
          Stop browser for everyone
        </button>
      )}
      {message && <p className="classroom-resource-link-error" role="alert">{message}</p>}
    </form>
  );
}
