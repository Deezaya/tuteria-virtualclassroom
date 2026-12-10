import { useEffect, useState } from "react";
import { FileText, Image as ImageIcon } from "lucide-react";
import {
  getLibraryDownloadUrl,
  getLibraryFiles,
  type LibraryFile,
} from "../api/client";
import "./library.css";

type Props = {
  disabled?: boolean;
  onSelect(file: File): void;
};

function messageOf(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "Unable to load Library documents.";
}

export function LibraryDocumentsPicker({ disabled = false, onSelect }: Props) {
  const [files, setFiles] = useState<LibraryFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyFileId, setBusyFileId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getLibraryFiles({ scope: "all" })
      .then(({ files: result }) => {
        if (active) setFiles(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function choose(file: LibraryFile) {
    setBusyFileId(file.id);
    setError("");
    try {
      const { url } = await getLibraryDownloadUrl(file.id);
      const response = await fetch(url);
      if (!response.ok) throw new Error("Could not download that Library file.");
      const blob = await response.blob();
      onSelect(new File([blob], file.name, { type: file.mime }));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusyFileId(null);
    }
  }

  if (loading) {
    return <p className="classroom-resource-note" role="status">Loading Library files…</p>;
  }
  if (error && files.length === 0) {
    return <p className="library-picker-error" role="alert">{error}</p>;
  }
  if (files.length === 0) {
    return <p className="classroom-resource-empty">No Library documents are available yet.</p>;
  }

  return (
    <div className="library-picker">
      {error && <p className="library-picker-error" role="alert">{error}</p>}
      {files.map((file) => (
        <button
          className="library-picker-item"
          disabled={disabled || busyFileId !== null}
          key={file.id}
          onClick={() => void choose(file)}
          type="button"
        >
          <span className="library-picker-icon">
            {file.mime === "application/pdf"
              ? <FileText aria-hidden="true" size={17} />
              : <ImageIcon aria-hidden="true" size={17} />}
          </span>
          <span className="library-picker-copy">
            <strong>{file.name}</strong>
            <small>
              {busyFileId === file.id
                ? "Opening…"
                : `${file.visibility === "organisation" ? "Organisation" : "Private"} · ${file.uploadedBy.name}`}
            </small>
          </span>
        </button>
      ))}
    </div>
  );
}
