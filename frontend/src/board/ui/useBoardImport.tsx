import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardEngine } from "../engine/BoardEngine";
import { MAX_PDF_BYTES, openPdf, renderPdfPageToBlob } from "../pdf/rasterizePdf";
import { UploadError, type AssetService } from "../sync/assetService";

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

type ImportState =
  | { status: "working"; label: string; done: number; total: number; fraction: number; cancellable: boolean }
  | { status: "error"; message: string }
  | null;

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

/**
 * Adds PDFs and images straight to the board, one at a time, with a
 * progress card. A PDF goes below everything on the board, locked, page by
 * page; Cancel stops after the current page and keeps the pages added.
 */
export function useBoardImport(
  engine: BoardEngine | null,
  assets: AssetService,
  onNotice: (message: string) => void,
) {
  const [state, setState] = useState<ImportState>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

  // Leaving the board stops an import in progress.
  useEffect(() => () => abortRef.current?.abort(), []);

  const addPdf = useCallback(
    async (file: File) => {
      if (!engine) return;
      if (busyRef.current) {
        onNotice("Wait for the current upload to finish.");
        return;
      }
      if (!engine.canAddPdf()) {
        onNotice("Only teachers can add PDFs.");
        return;
      }
      if (file.size > MAX_PDF_BYTES) {
        setState({ status: "error", message: "That PDF is larger than 50 MB. Try a smaller file, or split it into parts." });
        return;
      }
      busyRef.current = true;
      const controller = new AbortController();
      abortRef.current = controller;
      setState({ status: "working", label: "Opening the PDF…", done: 0, total: 1, fraction: 0, cancellable: true });
      let pdf: Awaited<ReturnType<typeof openPdf>> | null = null;
      let done = 0;
      let total = 0;
      let started = false;
      try {
        try {
          pdf = await openPdf(file);
        } catch {
          throw new UploadError("That PDF couldn't be opened. It may be damaged or protected with a password.");
        }
        total = pdf.numPages;
        const pdfId = crypto.randomUUID();
        const placer = engine.beginPdfImport("stack");
        started = true;
        const show = (fraction: number) =>
          setState({
            status: "working",
            label: `Adding page ${done + 1} of ${total}`,
            done,
            total,
            fraction,
            cancellable: true,
          });
        for (let pageNumber = 1; pageNumber <= total; pageNumber += 1) {
          if (controller.signal.aborted) break;
          show(0);
          const page = await renderPdfPageToBlob(pdf, pageNumber);
          if (controller.signal.aborted) break;
          const uploaded = await assets.upload(page.blob, "pdf-page", show, controller.signal);
          const placed = engine.addPdfPage(
            { ...uploaded, mime: "image/jpeg", width: page.width, height: page.height, bytes: page.blob.size },
            placer.next(page.height / page.width),
            { pdfId, pdfName: file.name, pageNumber, locked: true },
          );
          if (!placed) throw new UploadError("Editing was turned off, so the PDF couldn't be finished.");
          done += 1;
        }
        setState(null);
        onNotice(
          controller.signal.aborted
            ? `Stopped. ${done} of ${total} pages were added.`
            : `Added ${done} page${done === 1 ? "" : "s"} from ${file.name}.`,
        );
      } catch (error) {
        if (isAbort(error)) {
          setState(null);
          onNotice(`Stopped. ${done} of ${total} pages were added.`);
        } else {
          const added = done > 0 ? ` ${done} of ${total} pages were added before the problem.` : "";
          setState({ status: "error", message: `${messageOf(error, "Something went wrong.")}${added}` });
        }
      } finally {
        if (started) engine.endPdfImport();
        void pdf?.destroy();
        abortRef.current = null;
        busyRef.current = false;
      }
    },
    [assets, engine, onNotice],
  );

  const addImage = useCallback(
    async (file: File) => {
      if (!engine) return;
      if (busyRef.current) {
        onNotice("Wait for the current upload to finish.");
        return;
      }
      if (!IMAGE_TYPES.includes(file.type)) {
        setState({ status: "error", message: "Choose an image: JPG, PNG or WebP." });
        return;
      }
      busyRef.current = true;
      const show = (fraction: number) =>
        setState({ status: "working", label: "Adding image", done: 0, total: 1, fraction, cancellable: false });
      show(0);
      try {
        await engine.insertImage(file, undefined, show);
        setState(null);
        onNotice("Image added.");
      } catch (error) {
        setState({ status: "error", message: messageOf(error, "Could not add that image.") });
      } finally {
        busyRef.current = false;
      }
    },
    [engine, onNotice],
  );

  const cancel = useCallback(() => abortRef.current?.abort(), []);
  const dismiss = useCallback(() => setState(null), []);

  return { state, addPdf, addImage, cancel, dismiss };
}

/** The small card at the bottom of the board while a file is added. */
export function ImportCard({
  state,
  onCancel,
  onDismiss,
}: {
  state: ImportState;
  onCancel(): void;
  onDismiss(): void;
}) {
  if (!state) return null;
  if (state.status === "error") {
    return (
      <div className="tb-import-card" role="alert">
        <p className="tb-import-error">{state.message}</p>
        <button className="tb-import-button" onClick={onDismiss} type="button">
          Close
        </button>
      </div>
    );
  }
  const percent = Math.round(((state.done + state.fraction) / Math.max(1, state.total)) * 100);
  return (
    <div className="tb-import-card" role="status">
      <div className="tb-import-text">
        <span>{state.label}</span>
        <div
          aria-label="Progress"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={percent}
          className="tb-import-progress"
          role="progressbar"
        >
          <span style={{ width: `${percent}%` }} />
        </div>
      </div>
      {state.cancellable && (
        <button className="tb-import-button" onClick={onCancel} type="button">
          Cancel
        </button>
      )}
    </div>
  );
}
