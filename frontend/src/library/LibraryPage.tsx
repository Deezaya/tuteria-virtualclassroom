import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  FileText,
  Image as ImageIcon,
  MoreVertical,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import {
  deleteLibraryFile,
  getLibraryFiles,
  LIBRARY_UPLOAD_LIMITS,
  updateLibraryFile,
  uploadLibraryFile,
  type LibraryFile,
  type LibraryMime,
  type LibraryScope,
  type LibraryVisibility,
} from "../api/client";
import { useAuth } from "../auth/AuthProvider";
import { LibraryQuizzes } from "../quizzes/LibraryQuizzes";
import "./library.css";

const ACCEPTED_MIMES: LibraryMime[] = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

function isLibraryMime(mime: string): mime is LibraryMime {
  return ACCEPTED_MIMES.includes(mime as LibraryMime);
}

function fileTypeLabel(mime: string): string {
  if (mime === "application/pdf") return "PDF";
  if (mime === "image/jpeg") return "JPEG";
  return mime.replace("image/", "").toUpperCase();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let amount = bytes / 1024;
  let unitIndex = 0;
  while (amount >= 1024 && unitIndex < units.length - 1) {
    amount /= 1024;
    unitIndex += 1;
  }
  return `${amount.toFixed(amount < 10 ? 1 : 0)} ${units[unitIndex]}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function uploadProblem(file: File): string | null {
  if (!isLibraryMime(file.type)) {
    return "Choose a PDF, PNG, JPEG, WebP or GIF file.";
  }
  const limit = file.type === "application/pdf"
    ? LIBRARY_UPLOAD_LIMITS.pdf
    : LIBRARY_UPLOAD_LIMITS.image;
  if (file.size > limit) {
    return `${file.name} is too large. The limit is ${file.type === "application/pdf" ? "50 MB for PDFs" : "10 MB for images"}.`;
  }
  return null;
}

export function LibraryPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: "files" | "quizzes" = searchParams.get("tab") === "quizzes" ? "quizzes" : "files";
  const [files, setFiles] = useState<LibraryFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<LibraryScope>("all");
  const [reload, setReload] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [editingFile, setEditingFile] = useState<LibraryFile | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (user?.role !== "admin" && user?.role !== "tutor") {
      setLoading(false);
      return;
    }
    // The Quizzes tab loads its own list; skip the files request until Files is opened.
    if (tab !== "files") return;
    let active = true;
    setLoading(true);
    setError("");
    getLibraryFiles({ search, scope })
      .then(({ files: result }) => {
        if (active) setFiles(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause, "Unable to load the Library."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, user?.role, search, scope, reload, tab]);

  async function handleFiles(selectedFiles: FileList | File[]) {
    const filesToUpload = Array.from(selectedFiles);
    if (filesToUpload.length === 0) return;
    setError("");
    setUploading(true);
    let uploadedAny = false;
    try {
      for (const file of filesToUpload) {
        const problem = uploadProblem(file);
        if (problem) {
          setError(problem);
          continue;
        }
        try {
          await uploadLibraryFile(file);
          uploadedAny = true;
        } catch (cause) {
          setError(messageOf(cause, `Could not upload ${file.name}.`));
          break;
        }
      }
    } finally {
      setUploading(false);
      if (uploadedAny) setReload((count) => count + 1);
    }
  }

  async function changeFile(
    file: LibraryFile,
    changes: { name?: string; visibility?: LibraryVisibility },
  ) {
    setBusyFileId(file.id);
    setError("");
    try {
      const { file: updated } = await updateLibraryFile(file.id, changes);
      setFiles((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (cause) {
      setError(messageOf(cause, "That Library change could not be saved."));
    } finally {
      setBusyFileId(null);
    }
  }

  async function removeFile(file: LibraryFile) {
    if (!window.confirm(`Delete “${file.name}” from the Library? This also deletes the stored file.`)) {
      return;
    }
    setBusyFileId(file.id);
    setError("");
    try {
      await deleteLibraryFile(file.id);
      setFiles((current) => current.filter((item) => item.id !== file.id));
    } catch (cause) {
      setError(messageOf(cause, "That Library file could not be deleted."));
    } finally {
      setBusyFileId(null);
    }
  }

  function openRename(file: LibraryFile) {
    setEditingFile(file);
    setRenameValue(file.name);
    setRenameError("");
  }

  async function submitRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingFile || !renameValue.trim()) return;
    setRenameBusy(true);
    setRenameError("");
    try {
      const { file: updated } = await updateLibraryFile(editingFile.id, { name: renameValue.trim() });
      setFiles((current) => current.map((item) => item.id === updated.id ? updated : item));
      setEditingFile(null);
    } catch (cause) {
      setRenameError(messageOf(cause, "That file could not be renamed."));
    } finally {
      setRenameBusy(false);
    }
  }

  if (!user || (user.role !== "admin" && user.role !== "tutor")) {
    return (
      <section className="library-page">
        <h1>Library</h1>
        <p className="library-state" role="alert">The Library is available to tutors and admins.</p>
      </section>
    );
  }

  return (
    <section className="library-page">
      <header className="library-heading">
        <h1>Library</h1>
        <p>
          {tab === "quizzes"
            ? "Saved quizzes are shared with every tutor and admin."
            : "Files you add to boards are kept here."}
        </p>
      </header>

      <div aria-label="Library sections" className="library-scope-filter library-tabs" role="tablist">
        {(["files", "quizzes"] as const).map((section) => (
          <button
            aria-selected={tab === section}
            className={tab === section ? "active" : ""}
            key={section}
            onClick={() => setSearchParams(section === "quizzes" ? { tab: "quizzes" } : {}, { replace: true })}
            role="tab"
            type="button"
          >
            {section === "files" ? "Files" : "Quizzes"}
          </button>
        ))}
      </div>

      {tab === "quizzes" ? (
        <LibraryQuizzes layout="page" />
      ) : (
      <>
      <input
        accept="application/pdf,image/png,image/jpeg,image/webp,image/gif"
        className="library-hidden-input"
        multiple
        onChange={(event) => {
          const picked = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (picked.length > 0) void handleFiles(picked);
        }}
        ref={fileInputRef}
        type="file"
      />

      <div
        className={`library-dropzone${dragging ? " is-dragging" : ""}${uploading ? " is-uploading" : ""}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          const nextTarget = event.relatedTarget;
          if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
            setDragging(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!uploading) void handleFiles(event.dataTransfer.files);
        }}
      >
        <p>Files you add to boards are kept here.</p>
        <button
          aria-label="Upload files"
          className="library-upload-button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          type="button"
        >
          {uploading ? <span className="library-upload-spinner" aria-hidden="true" /> : <Plus aria-hidden="true" size={23} />}
        </button>
        <span className="library-upload-hint">
          PDF, PNG, JPEG, WebP or GIF · PDFs up to 50 MB · images up to 10 MB · You can also drop files here.
        </span>
      </div>

      <div className="library-toolbar">
        <label className="library-search">
          <Search aria-hidden="true" size={17} />
          <input
            aria-label="Search files by name"
            onChange={(event) => setSearchInput(event.currentTarget.value)}
            placeholder="Search files"
            type="search"
            value={searchInput}
          />
        </label>
        <div aria-label="Filter files" className="library-scope-filter" role="group">
          {(["all", "mine"] as const).map((filter) => (
            <button
              aria-pressed={scope === filter}
              className={scope === filter ? "active" : ""}
              key={filter}
              onClick={() => setScope(filter)}
              type="button"
            >
              {filter === "all" ? "All" : "Mine"}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="library-error" role="alert">{error}</p>}

      {loading ? (
        <p className="library-state" role="status">Loading Library…</p>
      ) : files.length === 0 ? (
        <p className="library-state">
          {search ? "No files match your search." : "No files here yet. Upload a PDF or image to get started."}
        </p>
      ) : (
        <div className="library-grid">
          {files.map((file) => {
            const canManage = user.role === "admin" || file.uploadedBy.id === user.id;
            const isImage = file.mime.startsWith("image/");
            const isBusy = busyFileId === file.id;
            return (
              <article aria-busy={isBusy} className="library-card" key={file.id}>
                {canManage && (
                  <details className="library-card-menu">
                    <summary aria-label={`Actions for ${file.name}`} title="File actions">
                      <MoreVertical aria-hidden="true" size={18} />
                    </summary>
                    <div className="library-card-menu-items" role="menu">
                      <button
                        onClick={(event) => {
                          event.currentTarget.closest("details")?.removeAttribute("open");
                          openRename(file);
                        }}
                        role="menuitem"
                        type="button"
                      >
                        Rename
                      </button>
                      <button
                        disabled={isBusy}
                        onClick={(event) => {
                          event.currentTarget.closest("details")?.removeAttribute("open");
                          void changeFile(file, {
                            visibility: file.visibility === "organisation" ? "private" : "organisation",
                          });
                        }}
                        role="menuitem"
                        type="button"
                      >
                        Make {file.visibility === "organisation" ? "private" : "organisation"}
                      </button>
                      <button
                        className="delete"
                        disabled={isBusy}
                        onClick={(event) => {
                          event.currentTarget.closest("details")?.removeAttribute("open");
                          void removeFile(file);
                        }}
                        role="menuitem"
                        type="button"
                      >
                        Delete
                      </button>
                    </div>
                  </details>
                )}
                <div className={`library-card-preview${isImage ? " image" : " pdf"}`}>
                  <div className="library-type-tile">
                    {isImage ? <ImageIcon aria-hidden="true" size={24} /> : <FileText aria-hidden="true" size={24} />}
                    <span>{isImage ? "IMAGE" : "PDF"}</span>
                  </div>
                </div>
                <div className="library-card-content">
                  <h2 title={file.name}>{file.name}</h2>
                  <p className="library-card-details">
                    {fileTypeLabel(file.mime)} <span aria-hidden="true">·</span> {formatBytes(file.size)}
                  </p>
                  <div className="library-card-tags">
                    <span className={`library-visibility-tag ${file.visibility}`}>
                      {file.visibility === "organisation" ? "Organisation" : "Private"}
                    </span>
                  </div>
                  <p className="library-card-byline">By {file.uploadedBy.name}</p>
                  <p className="library-card-date">Uploaded {formatDate(file.createdAt)}</p>
                </div>
              </article>
            );
          })}
        </div>
      )}
      </>
      )}

      {editingFile && (
        <div
          className="library-dialog-backdrop"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && !renameBusy) setEditingFile(null);
          }}
        >
          <form
            aria-labelledby="library-rename-title"
            aria-modal="true"
            className="library-rename-dialog"
            onSubmit={(event) => void submitRename(event)}
            role="dialog"
          >
            <header>
              <h2 id="library-rename-title">Rename file</h2>
              <button
                aria-label="Close"
                disabled={renameBusy}
                onClick={() => setEditingFile(null)}
                type="button"
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>
            <label>
              File name
              <input
                autoFocus
                maxLength={255}
                onChange={(event) => setRenameValue(event.currentTarget.value)}
                value={renameValue}
              />
            </label>
            {renameError && <p className="library-error" role="alert">{renameError}</p>}
            <footer>
              <button
                className="library-secondary-button"
                disabled={renameBusy}
                onClick={() => setEditingFile(null)}
                type="button"
              >
                Cancel
              </button>
              <button className="library-primary-button" disabled={renameBusy || !renameValue.trim()} type="submit">
                {renameBusy ? "Saving…" : "Save name"}
              </button>
            </footer>
          </form>
        </div>
      )}
    </section>
  );
}
