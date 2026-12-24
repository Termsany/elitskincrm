import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Server-side PDF files: an HTML page rendered by headless Chromium (playwright-core, no bundled browser).
 * Production (node:22-alpine) uses the apk chromium at /usr/bin/chromium-browser; locally the Playwright browser.
 * CHROMIUM_PATH overrides both. Fonts and the logo are inlined (data URIs), so rendering never touches the network.
 */
const CANDIDATES = ["/usr/bin/chromium-browser", "/usr/bin/chromium", "/opt/pw-browsers/chromium"];
export function chromiumPath(env = process.env.CHROMIUM_PATH, exists: (p: string) => boolean = existsSync): string | undefined {
  if (env?.trim()) return env.trim();
  return CANDIDATES.find(p => exists(p));
}

/** The bundled fonts (src/lib/pdf-assets) and the brand logo, traced into the standalone build by next.config.mjs. */
const ASSETS = path.join(process.cwd(), "src/lib/pdf-assets");
const LOGO = path.join(process.cwd(), "public/brand/logo-full.png");
const ARABIC = "U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC";
const LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
export const PDF_FONT = "'Plex Arabic'";

let cached: Promise<{ fontCss: string; footerFontCss: string; logo: string }> | null = null;
/** @font-face rules for IBM Plex Sans Arabic (400–700, Arabic + Latin) and the logo, as data URIs. Read once per process. */
export function pdfAssets() {
  cached ??= (async () => {
    const face = async (weight: number, subset: "arabic" | "latin") => {
      const b64 = (await readFile(path.join(ASSETS, `plex-arabic-${subset}-${weight}.woff2`))).toString("base64");
      return `@font-face{font-family:${PDF_FONT};font-weight:${weight};font-style:normal;font-display:block;src:url(data:font/woff2;base64,${b64}) format('woff2');unicode-range:${subset === "arabic" ? ARABIC : LATIN}}`;
    };
    const faces = await Promise.all([400, 500, 600, 700].flatMap(w => [face(w, "arabic"), face(w, "latin")]));
    const logo = `data:image/png;base64,${(await readFile(LOGO)).toString("base64")}`;
    // the page footer is a separate document in Chromium: it gets the regular weight only (smaller payload per page)
    return { fontCss: faces.join("\n"), footerFontCss: faces.slice(0, 2).join("\n"), logo };
  })().catch(e => { cached = null; throw e; });
  return cached;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Chromium's page footer: the report line on the right, «صفحة n من N» on the left. */
export function footerTemplate(text: string, fontCss: string) {
  return `<style>${fontCss}</style><div dir="rtl" style="width:100%;margin:0 13mm;font-family:${PDF_FONT},sans-serif;font-size:7.5pt;color:#7a898b;display:flex;justify-content:space-between;align-items:center;border-top:0.5pt solid #e1e6e6;padding-top:2.5mm">
<span>${esc(text)}</span><span>صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></span></div>`;
}

export type PdfJob = { html: string; footer: string };

/** One render at a time per process: Chromium is heavy on the VPS, and the daily job renders the reps one after another. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Renders each page (A4 portrait, backgrounds on) with one browser launch; returns the PDF bytes in order. */
export function renderPdfs(jobs: PdfJob[]): Promise<Buffer[]> {
  if (!jobs.length) return Promise.resolve([]);
  return serial(async () => {
    const [{ chromium }, assets] = await Promise.all([import("playwright-core"), pdfAssets()]);
    const tmp = process.env.TMPDIR || "/tmp";
    const browser = await chromium.launch({
      executablePath: chromiumPath(), headless: true, timeout: 60_000,
      args: ["--no-sandbox", "--headless", "--disable-gpu", "--disable-dev-shm-usage", "--font-render-hinting=none", "--disable-crash-reporter"],
      // the app user has no writable home in the image
      env: { ...process.env, HOME: process.env.HOME && process.env.HOME !== "/" ? process.env.HOME : tmp, XDG_CONFIG_HOME: path.join(tmp, ".chromium"), XDG_CACHE_HOME: path.join(tmp, ".chromium") },
    });
    try {
      const context = await browser.newContext({ offline: true, javaScriptEnabled: false });
      const out: Buffer[] = [];
      for (const job of jobs) {
        const page = await context.newPage();
        try {
          await page.setContent(job.html, { waitUntil: "load", timeout: 60_000 });
          await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
          out.push(Buffer.from(await page.pdf({
            format: "A4", printBackground: true, preferCSSPageSize: false,
            margin: { top: "14mm", bottom: "18mm", left: "13mm", right: "13mm" },
            displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate: footerTemplate(job.footer, assets.footerFontCss),
          })));
        } finally { await page.close(); }
      }
      return out;
    } finally { await browser.close(); }
  });
}

export const renderPdf = async (job: PdfJob) => (await renderPdfs([job]))[0];
