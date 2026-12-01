import type { PDFDocumentProxy } from "pdfjs-dist";

/** Largest PDF the board accepts. */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;
/** Page images for the new board: wide enough to read, small enough for phones. */
const BOARD_PAGE_WIDTH = 1600;
const BOARD_PAGE_QUALITY = 0.8;

/** Draws one page on a white canvas of the given width. */
async function drawPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  width: number,
  canvas: HTMLCanvasElement = document.createElement("canvas"),
): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is not available.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    return canvas;
  } finally {
    page.cleanup();
  }
}

/** One page as a JPEG file ready to upload. */
export async function renderPdfPageToBlob(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = await drawPage(pdf, pageNumber, BOARD_PAGE_WIDTH);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error("Could not draw that page."))),
      "image/jpeg",
      BOARD_PAGE_QUALITY,
    ),
  );
  const size = { width: canvas.width, height: canvas.height };
  // Free the pixels straight away; long PDFs are drawn one page at a time.
  canvas.width = 0;
  canvas.height = 0;
  return { blob, ...size };
}

/** Loads PDF.js on demand and opens the file. */
export async function openPdf(file: File): Promise<PDFDocumentProxy> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  }).promise;
}
