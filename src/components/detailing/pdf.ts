"use client";
// Shared pdf.js loader + document cache (switching between brochures is instant after first open).
type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
export type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;
export type PdfPage = import("pdfjs-dist").PDFPageProxy;
export type PdfRenderTask = import("pdfjs-dist").RenderTask;
let lib: Promise<PdfJs> | null = null;
const docs = new Map<string, Promise<PdfDoc>>();

export function pdfjs(): Promise<PdfJs> {
  if (!lib) lib = import("pdfjs-dist/legacy/build/pdf.mjs").then(m => { m.GlobalWorkerOptions.workerSrc = workerUrl(m.version); return m; });
  lib.catch(() => { lib = null; });
  return lib;
}
/** The reader's version is part of the address, so a copy kept on the device is never an older reader's worker. */
const workerUrl = (version: string) => `/pdf.worker.min.mjs?v=${encodeURIComponent(version)}`;
/** While online: load the PDF reader and its worker once, so the service worker keeps both for presenting with no connection. */
export async function keepPdfReaderOffline(): Promise<void> {
  const m = await pdfjs();
  await fetch(workerUrl(m.version), { credentials: "same-origin" }).then(r => r.blob());
}
export function loadPdf(url: string): Promise<PdfDoc> {
  let p = docs.get(url);
  if (!p) {
    p = pdfjs().then(m => m.getDocument({ url, withCredentials: true }).promise);
    p.catch(() => docs.delete(url));
    docs.set(url, p);
  }
  return p;
}
export const brochureUrl = (id: string, admin = false) => `/api/products/brochures/${id}${admin ? "?admin=1" : ""}`;

/** Render one page into a canvas so it fits (contain) inside w×h CSS pixels. */
export async function renderPage(doc: PdfDoc, n: number, canvas: HTMLCanvasElement, w: number, h: number, zoom = 1) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const fit = Math.min(w / base.width, h / base.height) * zoom;
  const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, zoom > 1 ? 2 : 2.5);
  const vp = page.getViewport({ scale: fit * dpr });
  canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  canvas.style.width = `${Math.floor(vp.width / dpr)}px`; canvas.style.height = `${Math.floor(vp.height / dpr)}px`;
  const task = page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp, canvas });
  return task;
}

// Offscreen page bitmaps so turning a page swaps instantly (no white flash) and the next page is pre-rendered.
const bitmaps = new Map<string, Promise<HTMLCanvasElement>>();
export function pageBitmap(url: string, doc: PdfDoc, n: number, w: number, h: number, zoom = 1): Promise<HTMLCanvasElement> {
  const k = `${url}|${n}|${w}x${h}|${zoom}`;
  let p = bitmaps.get(k);
  if (!p) {
    const c = document.createElement("canvas");
    p = renderPage(doc, n, c, w, h, zoom).then(t => t.promise).then(() => c);
    p.catch(() => bitmaps.delete(k));
    bitmaps.set(k, p);
    if (bitmaps.size > 24) bitmaps.delete(bitmaps.keys().next().value as string);
  }
  return p;
}
